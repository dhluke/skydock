'use strict';
// Observability: one capped in-memory log store shared by (a) server request logging and (b) Pico W event batches. Zero dependencies.
// Logged: method, path (id-like segments only), status, duration, sync outcome / error text; Pico events as sent by the firmware.
// NEVER stored or served: query strings, headers, cookies, tokens, request bodies / dump bytes, client addresses. Everything also passes through
// scrub() (IPv4, hostnames, long token/hex-like runs, Bearer values) as defence in depth. The store is RAM-only (lost on restart) and capped.
const SEG_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const clean = (s, n) => String(s == null ? '' : s).replace(/[^\x20-\x7e]/g, '').slice(0, n);
const scrub = s => String(s)
  .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
  .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[ip]')
  .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:lan|local|internal|home|net|com|org|io)\b/gi, '[host]')
  .replace(/[A-Za-z0-9+/=_~.]{24,}/g, '[redacted]');
function safePath(pathname) {
  return String(pathname).split('/').map((s, i) => (i === 0 || s === '' || SEG_RE.test(s)) ? s : ':x').join('/').slice(0, 120);
}
const ERR_RE = /\b(fail|failed|error|reject|rejected|lost|miss|unhandled|denied|timeout|down|umount|saved=false|wdt=1)\b|\bhttp=(?:-1|[45]\d\d)\b/i;

function createLogStore({ cap = 800, log = console.log, now = () => new Date().toISOString() } = {}) {
  const buf = []; let id = 0, counters = '', countersAt = null;
  function add(src, tag, text, lvl) {
    const l = scrub(clean(text, 160)); if (!l) return null;
    const e = { id: ++id, t: now(), src, tag, lvl: lvl || (ERR_RE.test(l) ? 'err' : 'info'), l };
    buf.push(e); if (buf.length > cap) buf.shift();
    log('[' + src + '] ' + e.l); return e;
  }
  return {
    add,
    // Pico batch: "#c <counters>" then "<seq> <ms> <tag>: <text>[ xN]" lines (see skydock_evlog.h). Untrusted: sanitised, capped.
    ingestPico(text) {
      let n = 0;
      for (const raw of String(text).split('\n').slice(0, 60)) {
        const line = clean(raw, 140); if (!line) continue;
        if (line.startsWith('#c ')) { counters = scrub(line.slice(3)); countersAt = now(); continue; }
        const m = /^(\d+) (\d+) (?:([a-z]{2,8}): )?(.*)$/.exec(line);
        if (m) { if (add('pico', m[3] || 'ev', '+' + m[2] + 'ms ' + m[4])) n++; }
        else if (add('pico', 'ev', line)) n++;
      }
      return n;
    },
    view({ since = 0, n = 200 } = {}) {
      const items = buf.filter(e => e.id > since); const k = Math.max(1, Math.min(cap, n | 0 || 200));
      return { last_id: id, cap, counters, counters_at: countersAt, entries: items.slice(-k) };
    },
    clear() { buf.length = 0; return { ok: true, last_id: id }; },
    size: () => buf.length,
  };
}

function createReqLog({ store, now = Date.now, quietMs = 30000, max = 400 } = {}) {
  const seen = new Map();                         // routine polls are rate-limited; writes, dump loads and errors always logged
  const ALWAYS = (m, p, code) => m !== 'GET' || p.startsWith('/api/dumps/') || code >= 400;
  function done(req, res, pathname, t0) {
    const m = String(req.method || '?').slice(0, 8), p = safePath(pathname), code = res.statusCode;
    if (p === '/api/picow/log' || p === '/api/picow/logs') return;      // the log viewer / ingest must not fill the log with itself
    const who = req.headers['x-skydock-device'] === 'picow' ? 'picow' : 'ui';
    let note = res.skyNote ? ' ' + clean(res.skyNote, 100) : '';
    if (!ALWAYS(m, p, code)) {
      const k = m + ' ' + p + ' ' + code, t = now(), e = seen.get(k);
      if (e && t - e.at < quietMs) { e.n++; return; }
      if (seen.size >= max) seen.clear();
      note += e && e.n ? ' (+' + e.n + ' similar)' : '';
      seen.set(k, { at: t, n: 0 });
    }
    const tag = /^\/api\/portal\/sync\//.test(p) && m === 'POST' ? 'write' : 'req';
    store.add('server', tag, who + ' ' + m + ' ' + p + ' ' + code + ' ' + (now() - t0) + 'ms' + note, code >= 400 || /saved=false/.test(note) ? 'err' : 'info');
  }
  return { attach(req, res, url) { const t0 = now(); res.on('finish', () => { try { done(req, res, url.pathname, t0); } catch {} }); } };
}
module.exports = { createLogStore, createReqLog, safePath, scrub };
