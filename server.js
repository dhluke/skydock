'use strict';
// Skylanders Portal emulator: static UI host + reference implementation of the Portal API (mock backend).
// Zero dependencies. The Pico W firmware must implement the same contract (see API.md).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const HOST = process.env.HOST || '127.0.0.1';          // safe default; set HOST=<LAN ip> to use from tablet/phone
const PORT = (() => {   // PORT: integer 1-65535, default 8787; invalid values fail fast (no silent fallback)
  const raw = process.env.PORT;
  if (raw === undefined || raw === '') return 8787;
  if (!/^[1-9]\d{0,4}$/.test(raw) || +raw > 65535) { console.error(`FATAL: invalid PORT ${JSON.stringify(String(raw).slice(0, 20))}: must be an integer 1-65535 (no spaces or leading zeros)`); process.exit(1); }
  return +raw;
})();
const DIRECT_URL = (() => {   // plain-http LAN address for the Pico W; never the https proxy URL. Include the port you set in PORT (e.g. http://192.0.2.10:9000)
  const raw = process.env.SKYDOCK_DIRECT_URL;
  if (raw === undefined || raw === '') return '';
  const m = /^http:\/\/((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)(?::([1-9]\d{0,4}))?\/*$/.exec(raw);
  if (!m || (m[2] && +m[2] > 65535)) { console.error('FATAL: invalid SKYDOCK_DIRECT_URL (expected http://host[:port], port 1-65535, no spaces)'); process.exit(1); }
  return 'http://' + m[1] + (m[2] ? ':' + m[2] : '');
})();
const ROOT = path.join(__dirname, 'public');
const ASSETS = path.join(__dirname, 'assets');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');          // env overrides: tests only (scratch dirs)
const DUMPS = process.env.DUMPS_DIR || path.join(__dirname, 'dumps');
const PROFILES = process.env.PROFILES_DIR || path.join(__dirname, 'profiles');   // ref: separate from master dumps + manifest
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });

// ---- model
const SLOTS = { p1: 'character', p2: 'character', vehicle: 'vehicle', trap: 'trap', item: 'item' };
const CHAR_CATS = new Set(['skylander', 'giant', 'swapforce', 'trapmaster', 'supercharger', 'sensei']);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const library = JSON.parse(fs.readFileSync(path.join(ROOT, 'library.json'), 'utf8'));
const stateFile = path.join(DATA, 'state.json');
let state = { slots: {}, copies: {}, overrides: {} };   // slots: slot -> {figureId,bottomId?}
try { state = Object.assign(state, JSON.parse(fs.readFileSync(stateFile, 'utf8'))); } catch {}
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });

let manifest = {}; try { manifest = JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8')); } catch {}
const art = require('./art')({ dataDir: DATA, base: manifest, find: id => library.find(f => f.id === id), all: () => library });   // ref: batch matching reads the catalog; ref: UI art upload (writes only under data/art)
const dumps = require('./dumps')({ dataDir: DATA, dumpDir: DUMPS, manifest, library });
// ---- ref profiles (50 save slots) + live WebSocket push
const auth = require('./auth')({ dataDir: DATA });          // ref: optional API-key auth + origin policy
const sameOrigin = req => auth.originTrusted(req);   // CSRF guard: browsers send Origin, the Pico does not; extra origins only via ALLOWED_ORIGINS
const hub = require('./ws')({ allowOrigin: req => auth.originTrusted(req) });
const logStore = require('./reqlog').createLogStore(), reqlog = require('./reqlog').createReqLog({ store: logStore });   // observability: request log + Pico W event buffer
const picow = require('./picow')({ auth, onChange: v => hub.broadcast({ type: 'picow', picow: v }) });   // picow-dynamic: live Pico W status + key-push state machine
const profiles = require('./profiles')({ dir: PROFILES, exists: id => !!find(id), onChange: ev => hub.broadcast(ev) });
const { parseTrap } = require('./profiles');   // ref: pure decoder (module export, not part of the per-instance API)
const presets = require('./presets')({ profiles, atomicWrite: require('./profiles').atomicWrite, slotKeys: Object.keys(SLOTS), find: id => find(id), hasDump: f => hasDump(f), slotAccepts: (k, f) => slotAccepts(k, f) });   // ref
const find = id => ID_RE.test(String(id)) && !(String(id) in Object.prototype) ? ((Object.hasOwn(state.copies, id) ? state.copies[id] : null) || library.find(f => f.id === id)) : null;   // SecOps F-4: ids like 'constructor' must never hit inherited properties
// Reconcile (bindump): a figure with no verified master dump is a catalog placeholder and must never be served/loaded.
const hasDump = f => !!f && !!dumps.lookup(f.sourceId || f.id);
const view = f => {
  if (!f) return f; const v = Object.assign({}, f, (Object.hasOwn(state.overrides, f.id) ? state.overrides[f.id] : {})), o = profiles.overlay(f.id);
  v.has_dump = hasDump(f); v.placeholder = !v.has_dump;
  if (o) { v.level = o.level ?? v.level; v.gold = o.gold ?? v.gold; v.xp = o.xp; v.profile_modified = o.modified;
    // Display name priority: custom rename (override differing from the catalog name) > nickname decoded from the dump > catalog name.
    const custom = Object.hasOwn(state.overrides, f.id) && typeof state.overrides[f.id].name === 'string' && state.overrides[f.id].name !== f.name;
    if (o.parsed_name && !custom) { v.catalog_name = v.name; v.name = o.parsed_name; v.name_source = 'dump'; }
  }
  return v;
};
// ref: a Creation Crystal is a playable character in Imaginators (counts against the 2-figure portal limit), so it goes in p1/p2, never in the passive item slot.
const isCrystal = fig => !!fig && fig.category === 'item' && !!profiles.templateElement(fig.id);
function slotAccepts(slot, fig) {
  const need = SLOTS[slot];
  return need === 'character' ? (CHAR_CATS.has(fig.category) || isCrystal(fig)) : need === 'item' ? fig.category === 'item' && !isCrystal(fig) : fig.category === need;
}
// slot currently holding this crystal template (any slot: legacy state may still have it in 'item'); prefers an entry bound to a saved crystal
function crystalSlotOf(figureId) {
  const ks = Object.keys(state.slots).filter(k => state.slots[k] && state.slots[k].figureId === figureId);
  return ks.find(k => state.slots[k].crystalId) || ks[0] || null;
}
// ref: bytes the portal serves for a figure right now (saved Imaginator/trap > active profile copy > master) + where they came from
function servedDump(figureId) {
  const ck = crystalSlotOf(figureId), it = ck ? state.slots[ck] : null, cd = it && it.crystalId ? profiles.crystalDump(it.crystalId) : null;   // saved Imaginator on the portal wins
  const td = !cd && state.slots.trap && state.slots.trap.figureId === figureId && state.slots.trap.trapId ? profiles.trapDump(state.slots.trap.trapId) : null;   // ref: saved trap in the TRAP slot
  const ov = cd || td || profiles.activeDump(figureId); const d = ov ? null : dumps.lookup(figureId);
  const file = ov || (d && d.file); if (!file) return null;
  return { file, source: cd ? 'crystal' : td ? 'trap' : ov ? 'profile' : 'master' };
}
const isTrapFig = fig => !!fig && fig.category === 'trap';
function trapInfo(figureId) {              // ref: who is trapped in what the portal serves for this trap (decoded from the real dump; names come from a static table)
  try { const sd = servedDump(figureId); if (!sd) return null; const t = parseTrap(fs.readFileSync(sd.file));
    return { villain_id: t.villain_id, villain: t.villain, state: t.state, source: sd.source }; } catch { return null; }
}
function slotView(slot) {
  const s = state.slots[slot]; if (!s) return null;
  const top = view(find(s.figureId)); if (!top) return null;
  const bottom = s.bottomId ? view(find(s.bottomId)) : null;
  const tr = s.trapId && slot === 'trap' ? profiles.trapView(s.trapId) : null, trv = slot === 'trap' && isTrapFig(top) ? trapInfo(s.figureId) : null;
  const cr = s.crystalId ? profiles.crystalView(s.crystalId) : null;     // ref: a saved Imaginator is on the portal
  if (cr) return { figureId: s.figureId, bottomId: null, crystalId: cr.id, name: cr.name, element: cr.element, category: top.category, level: cr.level ?? top.level, gold: cr.gold ?? top.gold };
  if (trv) return { figureId: s.figureId, bottomId: null, trapId: tr ? tr.id : null, name: tr ? tr.name : top.name, element: top.element, category: top.category, level: top.level, gold: top.gold,
    villain: trv.villain ? { id: trv.villain_id, name: trv.villain } : null, trap_state: trv.state };
  return { figureId: s.figureId, bottomId: s.bottomId || null,
    name: bottom ? `${top.name} / ${bottom.name}` : top.name, element: top.element, category: top.category, level: top.level, gold: top.gold };
}
const slotsView = () => Object.fromEntries(Object.keys(SLOTS).map(k => [k, slotView(k)]));

// ---- http helpers
const send = (res, code, obj, extra = {}) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, auth.corsHeaders(res.req), extra));
  res.end(body);
};
const readBody = req => new Promise((ok, bad) => {
  let n = 0; const ch = [];
  req.on('data', c => { n += c.length; if (n > 4096) { bad(Object.assign(new Error('body too large'), { code: 413 })); req.destroy(); } else ch.push(c); });
  req.on('end', () => { if (!n) return ok({}); try { const j = JSON.parse(Buffer.concat(ch)); ok(j && typeof j === 'object' ? j : {}); } catch { bad(Object.assign(new Error('invalid JSON'), { code: 400 })); } });
});
const readRaw = (req, max) => new Promise((ok, bad) => {
  const cl = +req.headers['content-length']; if (cl > max) { req.resume(); return bad(Object.assign(new Error('body too large'), { code: 413 })); }
  let n = 0; const ch = [];
  req.on('data', c => { n += c.length; if (n > max) { bad(Object.assign(new Error('body too large'), { code: 413 })); req.destroy(); } else ch.push(c); });
  req.on('end', () => ok(Buffer.concat(ch))); req.on('error', () => bad(Object.assign(new Error('read error'), { code: 400 })));
});
const fail = (code, msg) => Object.assign(new Error(msg), { code });

// ref: after any profile switch/clear, a portal-bound crystalId that is not in the now-active profile is dropped (the blank template stays; next write clones into the new profile)
function tidyCrystal() { let ch = false; for (const it of Object.values(state.slots)) if (it && it.crystalId && !profiles.crystalExists(it.crystalId)) { delete it.crystalId; ch = true; } if (ch) { save(); hub.broadcast({ type: 'slots', slots: slotsView() }); } }

function tidyTrap() { let ch = false; for (const it of Object.values(state.slots)) if (it && it.trapId && !profiles.trapExists(it.trapId)) { delete it.trapId; ch = true; } if (ch) { save(); hub.broadcast({ type: 'slots', slots: slotsView() }); } }

// ---- ref Settings (auth status, front-end URL, art/dump status). Raw keys are returned once, only by enable/rotate.
const settingsFile = path.join(DATA, 'settings.json');
let uiSettings = {}; try { uiSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch {}
const cleanUrl = v => {
  if (v === '' || v == null) return '';
  let u; try { u = new URL(String(v)); } catch { throw fail(400, 'invalid URL'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash || String(v).length > 200) throw fail(400, 'URL must be http(s)://host[:port][/path] with no credentials, query or fragment');
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
};
let artBusy = false;
async function settingsApi(req, res, url) {
  const m = req.method, p = url.pathname;
  if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused');   // SecOps F-3: settings (incl. enabling auth) must never be reachable cross-site, even with auth OFF
  if (m === 'GET' && p === '/api/settings') {
    const artInfo = Object.assign(art.counts(), { figures: library.length, upload: art.available(), limits: art.limits });
    return send(res, 200, { auth: auth.status(), https: !!req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https',
      frontend: { listen_host: HOST, listen_port: PORT, public_url: uiSettings.publicUrl || '', direct_url: DIRECT_URL }, art: artInfo, picow: picow.view(), dumps: dumps.counts(),
      limits: { dump_bytes: dumps.MAX_DUMP, zip_bytes: dumps.MAX_ZIP }, upload: 'POST /api/dumps?name=<file>: extension allowlist, magic/size checks, server-side renaming, zip-slip rejected' });
  }
  if (m === 'POST' && p === '/api/settings/auth') {
    const b = await readBody(req);
    if (b.action === 'enable' || b.action === 'rotate') {
      if (auth.envManaged()) throw fail(409, 'key is managed by the SKYDOCK_API_KEY environment variable');
      const key = auth.generate();                                  // not active yet: hand the Pico W its DEVICE token first, then lock out unauthenticated traffic
      let push = { delivered: false, acked: false, reason: 'device-token-unchanged' };   // v1.0.1: a Pico that already has a device token is not touched by an admin-key change
      if (!auth.status().device_token) {
        const tok = auth.generateDevice();
        push = await picow.push('set', tok);                        // resolves { delivered, acked, reason }; never rejects on an offline device
        if (push.acked) auth.setDeviceToken(tok);                   // commit only when the device confirmed it saved it
      }
      auth.enableOrRotate(key);
      auth.audit(b.action === 'enable' ? 'enable' : 'rotate', req, push.acked ? 'device-token-paired' : push.reason);
      return send(res, 200, { auth: auth.status(), key, note: 'shown once: copy it now', picow: Object.assign({}, push, { status: picow.view() }) }, { 'Set-Cookie': auth.cookieHeader(req, auth.makeSession(true), false, auth.rememberMs) });   // keep the caller signed in
    }
    if (b.action === 'pair-device') {                               // admin-only: (re-)issue the Pico W device token (new Pico, lost pairing). Admin key is unchanged.
      if (!auth.enabled()) throw fail(409, 'enable API auth first');
      const tok = auth.generateDevice(), push = await picow.push('set', tok);
      if (push.acked) auth.setDeviceToken(tok);
      auth.audit('device-pair', req, push.acked ? 'acked' : push.reason);
      return send(res, 200, { auth: auth.status(), picow: Object.assign({}, push, { status: picow.view() }) });
    }
    if (b.action === 'disable') {
      if (auth.envManaged()) throw fail(409, 'key is managed by the SKYDOCK_API_KEY environment variable');
      const push = auth.enabled() && !auth.status().device_token ? await picow.push('clear') : { delivered: false, acked: false, reason: auth.enabled() ? 'device-token-kept' : 'auth-off' };
      auth.disable(); auth.audit('disable', req, push.reason);
      return send(res, 200, { auth: auth.status(), picow: Object.assign({}, push, { status: picow.view() }) }, { 'Set-Cookie': auth.cookieHeader(req, '', true) });
    }
    throw fail(400, "action must be 'enable', 'rotate', 'pair-device' or 'disable'");
  }
  if (m === 'POST' && p === '/api/settings/frontend') {
    const b = await readBody(req); uiSettings.publicUrl = cleanUrl(b.public_url);
    const t = settingsFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(uiSettings), { mode: 0o600 }); fs.renameSync(t, settingsFile);
    return send(res, 200, { public_url: uiSettings.publicUrl });
  }
  throw fail(404, 'not found');
}

async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  if (m === 'OPTIONS') { res.writeHead(auth.enabled() && !auth.originTrusted(req) ? 403 : 204, auth.corsHeaders(req)); return res.end(); }
  if (m === 'GET' && p === '/api/health') return send(res, 200, { ok: true, mode: 'mock-server', version: 1, capabilities: ['slots', 'library', 'swapforce', 'copies', 'dumps', 'profiles', 'ws', 'crystals', 'traps', 'auth', 'presets'], auth_required: auth.enabled() });
  // ---- ref auth gate: everything under /api/ except health + the login endpoints needs a key (or the session cookie) once a key is configured
  if (auth.enabled() && !auth.originTrusted(req)) throw fail(403, 'untrusted origin refused');
  if (m === 'POST' && p === '/api/picow/ack') {                  // authenticated by the NEW key (set) or by the claim IP (clear), not by the gate: see picow.js
    if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused');
    if (auth.limited(req)) throw fail(429, 'too many failed attempts; wait a minute');
    await readBody(req).catch(() => ({}));
    const k = String(req.headers['x-api-key'] || '');
    if (!picow.ack(req, k)) { auth.noteFail(req); throw fail(409, 'no matching pending Pico W update'); }
    return send(res, 200, { ok: true });
  }
  const hdrCred = !!(req.headers.authorization || req.headers['x-api-key']);
  if (auth.enabled() && hdrCred && auth.limited(req)) throw fail(429, 'too many failed attempts; wait a minute');   // AGY F-2: throttle BEFORE evaluating any presented credential, on every route (a valid guess must not outrun the limiter)
  if (m === 'GET' && p === '/api/auth/status') { const w = auth.check(req); if (auth.enabled() && !w && hdrCred) auth.noteFail(req); return send(res, 200, { required: auth.enabled(), authenticated: w === 'open' || w === 'key' || w === 'session' }); }
  if (m === 'POST' && p === '/api/auth/login') {
    if (!auth.enabled()) return send(res, 200, { ok: true, required: false });
    if (auth.limited(req)) throw fail(429, 'too many failed attempts; wait a minute');   // SecOps F-8: throttle before evaluating the candidate key
    const b = await readBody(req);
    if (!auth.keyOk(b.key)) { auth.noteFail(req); auth.audit('sign-in-failed', req, 'invalid-key'); throw fail(401, 'invalid API key'); }
    const rem = b.remember === true;                                // "Remember this browser": long sliding session; unchecked = short (12 h)
    auth.audit('sign-in', req, rem ? 'remember' : 'short');
    return send(res, 200, { ok: true, remember: rem }, { 'Set-Cookie': auth.cookieHeader(req, auth.makeSession(rem), false, rem ? auth.rememberMs : undefined) });
  }
  if (m === 'POST' && p === '/api/auth/logout') { if (auth.enabled() && auth.check(req) === 'session') auth.audit('sign-out', req, null, 10000); return send(res, 200, { ok: true }, { 'Set-Cookie': auth.cookieHeader(req, '', true) }); }
  const how = auth.check(req);
  if (how === 'session') { const rn = auth.renewal(req); if (rn) res.setHeader('Set-Cookie', rn); }   // sliding expiry: renewed on use (at most about hourly)
  if (req.headers['x-skydock-device']) { picow.touch(req, how); if (picow.advertise(req, how)) res.setHeader('X-SkyDock-Cmd', 'provision'); }
  if (m === 'POST' && p === '/api/picow/provision') {            // before the gate on purpose: picow.claim() enforces eligibility itself (valid key, unpaired, or BOOTSEL pairing mode)
    if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused'); if (auth.enabled() && !how && auth.limited(req)) throw fail(429, 'too many failed attempts; wait a minute'); await readBody(req).catch(() => ({})); const cl = picow.claim(req, how); if (auth.enabled() && !how && !cl.pending) auth.noteFail(req); return send(res, 200, cl);   // SecOps F-5: unauthenticated claims that fail are throttled
  }
  if (auth.enabled()) {
    if (!how) {                                        // a valid credential is never throttled; only failures count
      if (auth.limited(req)) throw fail(429, 'too many failed attempts; wait a minute');
      if (req.headers.authorization || req.headers['x-api-key']) { auth.noteFail(req); if (req.headers['x-skydock-device']) auth.audit('device-token-rejected', req, 'bad-credential', 600000); }
      throw Object.assign(fail(401, req.headers.authorization || req.headers['x-api-key'] ? 'invalid API key' : 'API key required'), { headers: { 'WWW-Authenticate': 'Bearer realm="skydock"' } });
    }
  }
  if (how === 'device' && !((m === 'GET' || m === 'HEAD') && !p.startsWith('/api/settings') && !p.startsWith('/api/picow/') || (m === 'POST' && (p.startsWith('/api/portal/sync/') || p === '/api/picow/log')))) throw fail(403, 'device token is not permitted on this endpoint');   // v1.0.1: the Pico's credential reads state and syncs figures only
  if (m === 'POST' && p === '/api/picow/log') {                 // observability: the Pico's recent events (capped, sanitised); never contains keys
    if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused');
    const raw = await readRaw(req, 2048); return send(res, 200, { ok: true, lines: logStore.ingestPico(raw.toString('latin1')) });
  }
  if (m === 'GET' && p === '/api/picow/logs') { if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused'); return send(res, 200, logStore.view({ since: +url.searchParams.get('since') || 0, n: +url.searchParams.get('n') || 200 })); }
  if (m === 'POST' && p === '/api/picow/logs/clear') { if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused'); await readBody(req).catch(() => ({})); return send(res, 200, logStore.clear()); }
  if (m === 'GET' && (p === '/api/picow/status' || p === '/api/picow/files') && !sameOrigin(req)) throw fail(403, 'cross-origin request refused');
  if (m === 'GET' && p === '/api/picow/status') return send(res, 200, picow.view());
  if (m === 'GET' && p === '/api/picow/files') {                 // firmware downloads with live SHA-256 (computed from the files actually served)
    const out = [['flash_nuke', '/downloads/flash_nuke.uf2', 'RP2040 full flash erase (official Raspberry Pi flash_nuke.uf2)'], ['skydock-picow', '/skydock-picow.uf2', 'SkyDock Pico W firmware']].map(([id, u, desc]) => {
      try { const b = fs.readFileSync(path.join(ROOT, u)); return { id, url: u, desc, size: b.length, sha256: require('crypto').createHash('sha256').update(b).digest('hex') }; } catch { return { id, url: u, desc, missing: true }; }
    });
    return send(res, 200, { files: out });
  }
  if (p === '/api/settings' || p.startsWith('/api/settings/')) return settingsApi(req, res, url);
  let pm;
  if (p === '/api/profiles' || p.startsWith('/api/profiles/') || p === '/api/portal/config' || p.startsWith('/api/portal/sync/')) {
    // Intentionally token-free (owner decision ref: trusted LAN open, isolate untrusted networks at the firewall). Same-origin/no-Origin only.
    if (!sameOrigin(req)) throw fail(403, 'cross-origin request refused');
    if (m === 'GET' && p === '/api/portal/config') return send(res, 200, profiles.config());
    if (m === 'GET' && p === '/api/profiles') return send(res, 200, profiles.list());
    if ((pm = p.match(/^\/api\/portal\/sync\/([^/]+)$/)) && m === 'POST') {
      const ct = String(req.headers['content-type'] || '').toLowerCase(); let buf;
      if (ct.startsWith('application/json')) {
        const b = await readBody(req); const d = b.data ?? b.data_b64; if (typeof d !== 'string' || d.length > 1400 || !/^[A-Za-z0-9+/]*={0,2}$/.test(d)) throw fail(400, 'JSON body needs base64 "data"');
        buf = Buffer.from(d, 'base64');
      } else buf = await readRaw(req, 1025);
      const ck = crystalSlotOf(pm[1]), it = ck ? state.slots[ck] : null, onPortal = !!it;
      const sf = find(pm[1]), isT = isTrapFig(sf), ts = isT ? state.slots.trap : null;
      let base = null; if (isT) { try { const sd = servedDump(pm[1]); base = sd ? fs.readFileSync(sd.file) : null; } catch {} }     // ref: what the portal is serving now, for the write guard
      const out = profiles.sync(pm[1], buf, { crystalId: onPortal ? it.crystalId : null, trap: isT, trapId: ts && ts.figureId === pm[1] ? ts.trapId : null, base, name: sf && sf.name, element: sf && sf.element });
      if (out.crystal && onPortal && it.crystalId !== out.crystal_id) { it.crystalId = out.crystal_id; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); }   // first write cloned the blank: portal now tracks the new crystal
      if (out.trap && out.trap_id && ts && ts.figureId === pm[1] && ts.trapId !== out.trap_id) { ts.trapId = out.trap_id; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); }   // ref: first write cloned the template: TRAP slot now tracks the saved trap
      else if (out.trap && out.saved) hub.broadcast({ type: 'slots', slots: slotsView() });                // villain may have changed
      res.skyNote = 'saved=' + !!out.saved + (out.unchanged ? ' unchanged' : '') + (out.reason ? ' reason=' + out.reason : '') + (out.trap ? ' trap' : '');
      return send(res, 200, out);
    }
    // ref team presets (per profile). Same-origin/no-Origin only like the rest of /api/profiles; strict schema in presets.js.
    if ((pm = p.match(/^\/api\/profiles\/([^/]+)\/presets(?:\/([^/]+)(\/load)?)?$/))) {
      const [, slot, pid, load] = pm;
      if (!pid) {
        if (m === 'GET') return send(res, 200, presets.list(slot));
        if (m === 'POST') { const b = await readBody(req); return send(res, 201, presets.save(slot, b, Object.fromEntries(Object.entries(state.slots).map(([k, e]) => [k, { figureId: e.figureId, bottomId: e.bottomId }])))); }
        throw fail(405, 'method not allowed');
      }
      if (load && m === 'POST') {
        const r = presets.resolve(slot, pid); const ns = {}; for (const [k, e] of Object.entries(r.slots)) ns[k] = e.bottomId ? { figureId: e.figureId, bottomId: e.bottomId } : { figureId: e.figureId };
        state.slots = ns; save(); hub.broadcast({ type: 'slots', slots: slotsView() });
        return send(res, 200, { loaded: pid, name: r.preset.name, skipped: r.skipped, slots: slotsView() });
      }
      if (!load && m === 'DELETE') return send(res, 200, presets.remove(slot, pid));
      throw fail(405, 'method not allowed');
    }
    // ref Trap Team traps (per profile; same pattern as Creation Crystals). Master trap dumps are only ever read.
    if ((pm = p.match(/^\/api\/profiles\/([^/]+)\/traps(?:\/([^/]+)(?:\/(load|duplicate))?)?$/))) {
      const [, slot, tid, op] = pm;
      const unbind = id => { const t = state.slots.trap; if (t && t.trapId === id) { delete state.slots.trap; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); } };
      if (!tid) { if (m === 'GET') return send(res, 200, profiles.traps(slot)); throw fail(405, 'method not allowed'); }
      if (!op && m === 'PATCH') {
        const b = await readBody(req);
        if (b.delete === true) { const r = profiles.trapDelete(slot, tid); unbind(tid); return send(res, 200, r); }
        return send(res, 200, { trap: profiles.trapPatch(slot, tid, b) });
      }
      if (!op && m === 'DELETE') { const r = profiles.trapDelete(slot, tid); unbind(tid); return send(res, 200, r); }
      if (op === 'duplicate' && m === 'POST') return send(res, 201, { trap: profiles.trapDuplicate(slot, tid) });
      if (op === 'load' && m === 'POST') {
        const L = profiles.traps(slot), c = L.traps.find(x => x.id === tid); if (!c) throw fail(404, 'unknown trap');
        if (!L.is_active) throw fail(409, 'profile is not active: load it first');
        const fig = find(c.template_id); if (!fig || !isTrapFig(fig)) throw fail(404, 'unknown trap template');
        if (!hasDump(fig)) throw fail(409, `placeholder: no verified dump for '${fig.name}'`);
        const v = profiles.trapTouch(slot, tid);
        state.slots.trap = { figureId: fig.id, trapId: tid }; save(); hub.broadcast({ type: 'slots', slots: slotsView() });
        return send(res, 200, { slot: 'trap', trap: v, figure: slotView('trap') });
      }
      throw fail(405, 'method not allowed');
    }
    // ref Creation Crystals (per profile). Master template dumps are only ever read.
    if ((pm = p.match(/^\/api\/profiles\/([^/]+)\/crystals(?:\/([^/]+)(?:\/(load|duplicate))?)?$/))) {
      const [, slot, cid, op] = pm;
      const unbind = id => { const k = Object.keys(state.slots).find(x => state.slots[x] && state.slots[x].crystalId === id); if (k) { delete state.slots[k]; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); } };
      if (!cid) { if (m === 'GET') return send(res, 200, profiles.crystals(slot)); throw fail(405, 'method not allowed'); }
      if (!op && m === 'PATCH') {
        const b = await readBody(req);
        if (b.delete === true) { const r = profiles.crystalDelete(slot, cid); unbind(cid); return send(res, 200, r); }
        return send(res, 200, { crystal: profiles.crystalPatch(slot, cid, b) });
      }
      if (!op && m === 'DELETE') { const r = profiles.crystalDelete(slot, cid); unbind(cid); return send(res, 200, r); }
      if (op === 'duplicate' && m === 'POST') return send(res, 201, { crystal: profiles.crystalDuplicate(slot, cid) });
      if (op === 'load' && m === 'POST') {
        const L = profiles.crystals(slot), c = L.crystals.find(x => x.id === cid); if (!c) throw fail(404, 'unknown crystal');
        if (!L.is_active) throw fail(409, 'profile is not active: load it first');
        const fig = find(c.template_id); if (!fig) throw fail(404, 'unknown template');
        if (!hasDump(fig)) throw fail(409, `placeholder: no verified dump for '${fig.name}'`);
        const v = profiles.crystalTouch(slot, cid);
        let tgt = (await readBody(req).catch(() => ({}))).slot;        // ref: optional explicit target p1|p2; default = first empty player slot
        if (tgt !== undefined && tgt !== 'p1' && tgt !== 'p2') throw fail(400, "slot must be 'p1' or 'p2'");
        if (!tgt) { const cur = crystalSlotOf(fig.id); tgt = (cur === 'p1' || cur === 'p2') ? cur : !state.slots.p1 ? 'p1' : !state.slots.p2 ? 'p2' : null; if (!tgt) throw fail(409, 'both player slots are occupied: unload one or pass {"slot":"p1"|"p2"} to replace it'); }
        for (const k of Object.keys(state.slots)) if (state.slots[k] && (state.slots[k].crystalId === cid || state.slots[k].figureId === fig.id)) delete state.slots[k];   // one crystal per template on the portal (the dump is served per template)
        state.slots[tgt] = { figureId: fig.id, crystalId: cid }; save(); hub.broadcast({ type: 'slots', slots: slotsView() });
        return send(res, 200, { slot: tgt, crystal: v, figure: slotView(tgt) });
      }
      throw fail(404, 'not found');
    }
    if ((pm = p.match(/^\/api\/profiles\/([^/]+)(?:\/(save|load|reset))?$/))) {
      const [, slot, op] = pm;
      if (m === 'GET' && !op) return send(res, 200, profiles.get(slot));
      if (m === 'POST' && op === 'save') { const b = await readBody(req); const r = profiles.save(slot, b, state.slots); tidyCrystal(); tidyTrap(); return send(res, 200, r); }
      if (m === 'POST' && op === 'load') {
        const r = profiles.load(slot);
        if (r.portal) { const ns = {}; for (const [k, e] of Object.entries(r.portal)) if (Object.hasOwn(SLOTS, k) && e && find(e.figureId) && (!e.bottomId || find(e.bottomId))) ns[k] = e; state.slots = ns; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); }
        tidyCrystal(); tidyTrap(); return send(res, 200, Object.assign(r, { slots: slotsView() }));
      }
      if (m === 'PATCH' && !op) return send(res, 200, profiles.patch(slot, await readBody(req)));
      if (m === 'DELETE' && !op) { const r = profiles.clear(slot); tidyCrystal(); tidyTrap(); return send(res, 200, r); }
      if (m === 'POST' && op === 'reset') { const r = profiles.reset(slot); tidyCrystal(); tidyTrap(); return send(res, 200, r); }
    }
    throw fail(404, 'not found');
  }
  // All /api/dumps routes are token-free (ref owner decision: trusted LAN open, isolate untrusted networks at the firewall). Same-origin/no-Origin only (CSRF guard).
  // Upload safety stays in dumps.js: name sanitising/zip-slip, extension allowlist, size caps.
  const isDump = p === '/api/dumps' || p.startsWith('/api/dumps/');
  if (isDump && !sameOrigin(req)) throw fail(403, 'cross-origin request refused');
  if (m !== 'GET' && !isDump && !sameOrigin(req)) throw fail(403, 'cross-origin request refused');   // ref: no token; same-origin/no-Origin (Pico) only
  if (m === 'GET' && p === '/api/portal/state') return send(res, 200, { ok: true, version: 1, slots: slotsView(), dumps: dumps.counts() });
  if (m === 'POST' && p === '/api/art') {                        // ref: sits behind the auth gate above (API key / session when auth is on) and the same-origin guard
    const id = url.searchParams.get('id') || ''; if (!art.ID_RE.test(id)) throw fail(400, 'invalid figure id');
    if (!art.available()) throw fail(503, 'image engine (sharp) is not installed on this server');
    if (!find(id)) throw fail(404, 'unknown figure id');
    if (artBusy) { req.resume(); throw fail(429, 'another art upload is in progress; try again in a moment'); }   // one decode + buffer at a time (256 MB container)
    artBusy = true; try { const body = await readRaw(req, art.limits.max_bytes); return send(res, 200, await art.ingest(id, body)); } finally { artBusy = false; }
  }
  if (m === 'POST' && p === '/api/art/batch') {                  // ref: ZIP body; ?dry=1 previews (no writes). Same auth gate + same-origin guard as /api/art. Optional X-Art-Map: base64 JSON {entryName: figureId}
    if (!art.available()) throw fail(503, 'image engine (sharp) is not installed on this server');
    const dry = url.searchParams.get('dry') !== '0', mh = req.headers['x-art-map'];
    let map = Object.create(null);
    if (mh) {
      if (typeof mh !== 'string' || mh.length > 24576) throw fail(400, 'selection map too large');
      let j; try { j = JSON.parse(Buffer.from(mh, 'base64').toString('utf8')); } catch { throw fail(400, 'invalid selection map'); }
      if (!j || typeof j !== 'object' || Array.isArray(j)) throw fail(400, 'invalid selection map');
      for (const k of Object.keys(j)) { if (typeof j[k] !== 'string' || !art.ID_RE.test(j[k])) throw fail(400, 'invalid figure id in selection map'); map[k] = j[k]; }
    }
    if (artBusy) { req.resume(); throw fail(429, 'another art upload is in progress; try again in a moment'); }
    artBusy = true; try { const body = await readRaw(req, art.limits.batch_zip_bytes); return send(res, 200, await art.batch(body, { dry, map })); } finally { artBusy = false; }
  }
  if (m === 'GET' && p === '/api/dumps') return send(res, 200, dumps.counts());
  if (m === 'POST' && p === '/api/dumps') {
    const name = url.searchParams.get('name') || ''; if (!name || name.length > 255) throw fail(400, 'name required');
    const body = await readRaw(req, dumps.MAX_ZIP); return send(res, 200, Object.assign(dumps.ingest(name, body), { counts: dumps.counts() }));
  }
  let dm; if (m === 'GET' && (dm = p.match(/^\/api\/dumps\/([a-z0-9_-]{1,64})$/))) {
    const sd = servedDump(dm[1]); if (!sd) throw fail(404, 'unknown dump');
    const buf = fs.readFileSync(sd.file);        // saved crystal/trap or active profile's modified dump wins; master dump is never written
    res.writeHead(200, Object.assign({ 'X-Dump-Source': sd.source, 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, auth.corsHeaders(req))); return res.end(buf);
  }
  if (m === 'GET' && p === '/api/trap-templates') {             // ref: trap crystals we have dumps for, grouped by element, with what the master dump currently holds
    const out = {}; for (const e of profiles.ELEMENTS) out[e] = [];
    for (const f of library) { if (!isTrapFig(f) || !hasDump(f) || !Object.hasOwn(out, f.element)) continue; const sd = dumps.lookup(f.id); let t = null; try { t = sd && parseTrap(fs.readFileSync(sd.file)); } catch {}
      out[f.element].push({ id: f.id, name: f.name, villain: t && t.villain ? { id: t.villain_id, name: t.villain } : null, trap_state: t ? t.state : 'invalid' }); }
    return send(res, 200, { elements: out });
  }
  if (m === 'GET' && p === '/api/crystal-templates') {          // ref: blank Creation Crystals we have dumps for, grouped by element
    const out = {}; for (const e of profiles.ELEMENTS) out[e] = [];
    for (const f of library) { const e = f.category === 'item' && profiles.templateElement(f.id); if (e && hasDump(f)) out[e].push({ id: f.id, name: f.name, legendary: f.id.startsWith('legendary-') }); }
    return send(res, 200, { elements: out });
  }
  if (m === 'GET' && p === '/api/slots') return send(res, 200, { slots: slotsView() });
  if (m === 'GET' && p === '/api/library') {
    const q = (url.searchParams.get('q') || '').toLowerCase(), el = url.searchParams.get('element'), cat = url.searchParams.get('category');
    const all = library.concat(Object.values(state.copies)).map(view)
      .filter(f => (!q || f.name.toLowerCase().includes(q)) && (!el || f.element === el) && (!cat || f.category === cat));
    return send(res, 200, { figures: all });
  }
  let mm;
  if ((mm = p.match(/^\/api\/slots\/([a-z0-9]+)$/))) {
    const slot = mm[1]; if (!Object.hasOwn(SLOTS, slot)) throw fail(404, 'unknown slot');
    if (m === 'POST') {
      const b = await readBody(req);
      const fig = find(b.figureId); if (!fig) throw fail(400, 'invalid or unknown figureId');
      if (!hasDump(fig)) throw fail(409, `placeholder: no verified dump for '${fig.name}'`);
      if (!slotAccepts(slot, fig)) throw fail(409, `figure category '${fig.category}' not accepted by slot '${slot}'`);
      const entry = { figureId: fig.id };
      if (fig.category === 'swapforce') {
        const bot = find(b.bottomId);
        if (fig.half !== 'top' || !bot || bot.category !== 'swapforce' || bot.half !== 'bottom') throw fail(400, 'swapforce needs figureId=top half and bottomId=bottom half');
        if (!hasDump(bot)) throw fail(409, `placeholder: no verified dump for '${bot.name}'`);
        entry.bottomId = bot.id;
      } else if (b.bottomId !== undefined) throw fail(400, 'bottomId only valid for swapforce');
      state.slots[slot] = entry; save(); hub.broadcast({ type: 'slots', slots: slotsView() });
      return send(res, 200, { slot, figure: slotView(slot) });
    }
    if (m === 'DELETE') { delete state.slots[slot]; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); return send(res, 200, { slot, figure: null }); }
  }
  if (m === 'POST' && p === '/api/clear') { state.slots = {}; save(); hub.broadcast({ type: 'slots', slots: slotsView() }); return send(res, 200, { slots: slotsView() }); }
  if ((mm = p.match(/^\/api\/library\/([a-z0-9_-]+)\/copy$/)) && m === 'POST') {
    const src = find(mm[1]); if (!src) throw fail(404, 'unknown figure');
    const base = src.sourceId || src.id; let n = 1; while (state.copies[`${base}-copy${n}`]) n++;
    const id = `${base}-copy${n}`; if (!ID_RE.test(id)) throw fail(400, 'id too long');
    state.copies[id] = Object.assign({}, view(src), { id, sourceId: base, copy: true, name: `${src.name} (copy ${n})` });
    save(); return send(res, 201, { figure: state.copies[id] });
  }
  if ((mm = p.match(/^\/api\/library\/([a-z0-9_-]+)$/)) && m === 'PATCH') {
    const fig = find(mm[1]); if (!fig) throw fail(404, 'unknown figure');
    const b = await readBody(req);
    if (!fig.copy && b.confirmOriginal !== fig.id) throw fail(409, 'editing an original dump requires confirmOriginal=<figureId>; create a copy instead');
    const patch = {};
    if (b.level !== undefined) { if (!Number.isInteger(b.level) || b.level < 1 || b.level > 20) throw fail(400, 'level 1-20'); patch.level = b.level; }
    if (b.gold !== undefined) { if (!Number.isInteger(b.gold) || b.gold < 0 || b.gold > 99999) throw fail(400, 'gold 0-99999'); patch.gold = b.gold; }
    if (b.name !== undefined) { if (typeof b.name !== 'string' || !/^[\p{L}\p{N} ()'.\/-]{1,40}$/u.test(b.name)) throw fail(400, 'invalid name'); patch.name = b.name; }
    if (fig.copy) Object.assign(state.copies[fig.id], patch); else state.overrides[fig.id] = Object.assign(state.overrides[fig.id] || {}, patch);
    save(); return send(res, 200, { figure: view(find(fig.id)) });
  }
  if ((mm = p.match(/^\/api\/library\/([a-z0-9_-]+)$/)) && m === 'DELETE') {
    const fig = find(mm[1]); if (!fig || !fig.copy) throw fail(404, 'only copies can be deleted');
    delete state.copies[fig.id]; for (const k in state.slots) if (state.slots[k].figureId === fig.id || state.slots[k].bottomId === fig.id) delete state.slots[k];
    save(); return send(res, 200, { deleted: fig.id });
  }
  throw fail(404, 'not found');
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
  let rel; try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'bad path' }); }
  if (rel.includes('\0')) return send(res, 400, { error: 'bad path' });
  if (rel === '/') rel = '/index.html';
  if (rel === '/assets/manifest.json') { const body = JSON.stringify(art.merged()), etag = '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"'; if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); } res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'ETag': etag, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); return res.end(req.method === 'HEAD' ? undefined : body); }
  { const cm = /^\/assets\/custom\/([a-z0-9][a-z0-9_-]{0,63})\.png$/.exec(rel);   // ref: uploaded art lives in data/art, served only for ids present in the overlay manifest
    if (cm) { const f = art.file(cm[1]); let real; try { const rd = fs.realpathSync(art.dir); real = f && fs.realpathSync(f); if (!real || !real.startsWith(rd + path.sep) || !fs.statSync(real).isFile()) real = null; } catch { real = null; }
      if (!real) return send(res, 404, { error: 'not found' });
      return fs.readFile(real, (e, buf) => { if (e) return send(res, 404, { error: 'not found' });
        const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"'; if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache', 'ETag': etag, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); res.end(req.method === 'HEAD' ? undefined : buf); }); } }
  const base = rel.startsWith('/assets/') ? ASSETS : ROOT;           // /assets/* -> ./assets, everything else -> ./public
  if (base === ASSETS) rel = rel.slice('/assets'.length);
  const file = path.resolve(base, '.' + rel);
  if (file !== base && !file.startsWith(base + path.sep)) return send(res, 403, { error: 'forbidden' });
  let real; try { const rb = fs.realpathSync(base); real = fs.realpathSync(file); if (!real.startsWith(rb + path.sep) || !fs.statSync(real).isFile()) return send(res, 404, { error: 'not found' }); } catch { return send(res, 404, { error: 'not found' }); }   // symlinks must not escape the served root
  fs.readFile(real, (e, buf) => {
    if (e) return send(res, 404, { error: 'not found' });
    const etag = '"' + require('crypto').createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'ETag': etag, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) reqlog.attach(req, res, url);
    if (url.pathname.startsWith('/api/')) await api(req, res, url); else serveStatic(req, res, url);
  } catch (e) { res.skyNote = typeof e.code === 'number' ? e.message : 'internal error'; send(res, typeof e.code === 'number' && e.code >= 400 && e.code < 600 ? e.code : 500, Object.assign({ error: typeof e.code === 'number' ? e.message : 'internal error' }, e.needs_confirm ? { needs_confirm: true } : {}), e.headers || {}); }
});
server.on('upgrade', (req, socket) => {
  let upath; try { upath = new URL(req.url, 'http://x').pathname; } catch { return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); }   // SecOps F-7: malformed request target must not crash the process
  if (upath !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  if (auth.enabled()) {                               // ref: handshake needs the key header (CLI/Pico) or the session cookie (browser)
    if ((req.headers.authorization || req.headers['x-api-key']) && auth.limited(req)) return socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    const w = auth.check(req);
    if (w === 'device') return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');   // AGY F-1: the Pico device token has no WebSocket scope
    if (!w) { if (auth.limited(req)) return socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); if (req.headers.authorization || req.headers['x-api-key']) auth.noteFail(req); return socket.end('HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Bearer realm="skydock"\r\nConnection: close\r\n\r\n'); }
  }
  hub.upgrade(req, socket);
});
server.listen(PORT, HOST, () => {
  const a = auth.status();
  console.log(`Portal UI + mock API on http://${HOST}:${PORT}; API auth ${a.enabled ? 'ON (' + a.source + ', key fp ' + a.fingerprint + ')' : a.opted_out ? 'OFF (API_AUTH_ENABLED=0)' : 'OFF (no key configured)'}`);
  if (!a.enabled && !/^(127\.|localhost|::1)/.test(HOST)) console.log('WARNING: listening on a non-loopback address with API auth disabled; set SKYDOCK_API_KEY or enable it in Settings');
});
