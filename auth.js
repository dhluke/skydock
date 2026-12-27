'use strict';
// Optional API-key authentication + origin policy. Zero dependencies.
// - Auth is ON when a key is configured (env SKYDOCK_API_KEY, or generated in Settings and stored as a SHA-256 hash in data/auth.json, 0600).
//   Off only when no key is configured, or when API_AUTH_ENABLED is explicitly 0/false/off (local LAN testing).
// - Credentials accepted: `Authorization: Bearer <key>`, `X-API-Key: <key>`, or the HttpOnly session cookie issued by POST /api/auth/login
//   (browser UI; the raw key is never kept in browser storage). Keys are never accepted in URLs.
// - Comparison: SHA-256 both sides, then crypto.timingSafeEqual on the equal-length digests.
// - The raw key is never logged and never returned except once, in the response to enable/rotate.
// - v1.0.1: (a) "Remember this browser" sessions (default 30 days, max 90, SLIDING: renewed on use); unchecked = 12 h.
//   (b) a separate Pico W DEVICE TOKEN (data/device.json, hash only) so rotating/resetting the admin key never knocks the Pico offline.
//       Pairings made before 1.0.1 hold the admin key; that still works until the first re-pair (see README, "Migrate the Pico W").
//   (c) a secret-free audit log (data/auth-audit.log: timestamp, event, source address, reason; never a key, cookie or hash).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const OFF = new Set(['0', 'false', 'off', 'no']), ON = new Set(['1', 'true', 'on', 'yes']);
const MIN_KEY = 16, SHORT_MS = 12 * 3600 * 1000, COOKIE = 'skydock_session', DAY = 86400000;
const AUDIT_MAX = 1024 * 1024;

module.exports = function init({ dataDir, env = process.env }) {
  const file = path.join(dataDir, 'auth.json');
  let store = {}; try { store = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  if (store.hash && !/^[0-9a-f]{64}$/.test(store.hash)) throw new Error('auth.json holds a malformed key hash: restore it from a backup, or run tools/reset-auth.sh');   // AGY F-6: fail closed, never fall back to an open portal
  const persist = () => { const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify(store), { mode: 0o600 }); fs.renameSync(t, file); };

  const devFile = path.join(dataDir, 'device.json');
  let dev = {}; try { dev = JSON.parse(fs.readFileSync(devFile, 'utf8')) || {}; } catch {}
  if (!/^[0-9a-f]{64}$/.test(dev.hash || '')) dev = {};
  const persistDev = () => { const t = devFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(dev), { mode: 0o600 }); fs.renameSync(t, devFile); };
  const days = Number.parseInt(env.SKYDOCK_SESSION_DAYS, 10);
  const REMEMBER_MS = (Number.isFinite(days) ? Math.min(90, Math.max(1, days)) : 30) * DAY;   // default 30, clamped to 1..90

  // ---- audit log: JSON lines {t,event,src,reason}. Callers pass only fixed event names / reason codes; fields are sanitised, so a secret cannot slip in via a free-form string.
  const auditFile = path.join(dataDir, 'auth-audit.log'), seen = new Map();
  const tidy = (v, n) => String(v == null ? '' : v).replace(/[^A-Za-z0-9 _.:\-]/g, '').slice(0, n);
  function audit(event, req, reason, throttleMs) {
    const src = req && req.socket ? String(req.socket.remoteAddress || '').replace(/^::ffff:/, '') : (req || 'local');
    if (throttleMs) { const k = event + '|' + src, n = Date.now(), t = seen.get(k); if (t && t > n) return; seen.set(k, n + throttleMs); if (seen.size > 200) for (const [a, b] of seen) if (b < n) seen.delete(a); }
    const line = JSON.stringify({ t: new Date().toISOString(), event: tidy(event, 32), src: tidy(src, 45), reason: tidy(reason, 48) || undefined });
    try {                                   // AGY F-3: never follow a symlink / write to a non-regular file
      let st = null; try { st = fs.lstatSync(auditFile); } catch {}
      if (st && (!st.isFile() || st.isSymbolicLink())) return;
      if (st && st.size > AUDIT_MAX) { try { if (!fs.lstatSync(auditFile + '.1').isFile()) return; } catch {} fs.renameSync(auditFile, auditFile + '.1'); }
      const fd = fs.openSync(auditFile, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
      try { fs.writeSync(fd, line + '\n'); } finally { fs.closeSync(fd); }
    } catch {}
  }

  const flag = String(env.API_AUTH_ENABLED ?? '').trim().toLowerCase();
  if (flag && !OFF.has(flag) && !ON.has(flag)) throw new Error('API_AUTH_ENABLED must be 1/0 (true/false)');
  const optOut = OFF.has(flag);
  let envHash = null;
  if (env.SKYDOCK_API_KEY) {
    if (String(env.SKYDOCK_API_KEY).length < MIN_KEY) throw new Error(`SKYDOCK_API_KEY must be at least ${MIN_KEY} characters`);
    envHash = sha(env.SKYDOCK_API_KEY);
  }
  if (ON.has(flag) && !envHash && !store.hash) throw new Error('API_AUTH_ENABLED=1 but no key configured: set SKYDOCK_API_KEY or enable auth in Settings first');
  const keyHash = () => envHash || (store.hash ? Buffer.from(store.hash, 'hex') : null);
  const enabled = () => !optOut && !!keyHash();
  const sessionKey = () => { const k = keyHash(); return k ? crypto.createHmac('sha256', k).update('skydock-session-v1').digest() : null; };   // rotating the key invalidates every session

  const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
  const keyOk = presented => { const k = keyHash(); return !!(k && typeof presented === 'string' && presented && eq(sha(presented), k)); };

  // token = exp.ttl.mac ; mac = HMAC(sessionKey, "exp.ttl"). ttl is signed so the sliding renewal keeps the browser's chosen lifetime.
  const makeSession = remember => { const ttl = remember ? REMEMBER_MS : SHORT_MS, p = `${Date.now() + ttl}.${ttl}`; return `${p}.${crypto.createHmac('sha256', sessionKey()).update(p).digest('hex')}`; };
  // -> { ok, expired, ttl, renew } ; renew = more than 1/24 of the lifetime has passed since the last renewal (at most ~hourly Set-Cookie)
  const parseSession = tok => {
    const sk = sessionKey(); if (!sk || typeof tok !== 'string') return { ok: false };
    const parts = tok.split('.'); if (parts.length !== 3) return { ok: false }; const [exp, ttl, mac] = parts; if (!/^\d{10,15}$/.test(exp || '') || !/^\d{6,12}$/.test(ttl || '') || !/^[0-9a-f]{64}$/.test(mac || '')) return { ok: false };
    if (!eq(Buffer.from(mac, 'hex'), crypto.createHmac('sha256', sk).update(`${exp}.${ttl}`).digest())) return { ok: false };
    const left = +exp - Date.now(); if (left <= 0) return { ok: false, expired: true };
    return { ok: true, ttl: +ttl, renew: +ttl - left > Math.min(3600000, +ttl / 24) };
  };
  const sessionOk = tok => parseSession(tok).ok;
  // renewal cookie value for a request that authenticated by session, or null (sliding expiry)
  const renewal = req => { const s = parseSession(cookies(req)[COOKIE]); return s.ok && s.renew ? cookieHeader(req, makeSession(s.ttl > SHORT_MS), false, s.ttl > SHORT_MS ? REMEMBER_MS : SHORT_MS) : null; };
  const cookies = req => { const o = {}; for (const p of String(req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); } return o; };
  const bearer = req => { const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i); return m ? m[1] : ''; };
  // credential check: 'key' (header credential), 'session' (cookie) or null
  const deviceOk = presented => !!(dev.hash && typeof presented === 'string' && presented && eq(sha(presented), Buffer.from(dev.hash, 'hex')));
  const check = req => {
    if (!enabled()) return 'open';
    const a = bearer(req), b = String(req.headers['x-api-key'] || '');
    if (keyOk(a) || keyOk(b)) return 'key';
    if (deviceOk(a) || deviceOk(b)) { audit('device-token-used', req, null, 3600000); return 'device'; }
    const c = cookies(req)[COOKIE];
    if (c) { const s = parseSession(c); if (s.ok) return 'session'; if (s.expired) audit('session-expired', req, 'cookie-expired', 600000); }
    return null;
  };
  const isHttps = req => !!req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
  const cookieHeader = (req, tok, clear, ttl) => `${COOKIE}=${clear ? '' : tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${clear ? 0 : Math.round((ttl || SHORT_MS) / 1000)}${isHttps(req) ? '; Secure' : ''}`;

  // failed-attempt limiter (per remote address): 10 failures / minute -> 429
  const fails = new Map();
  const limited = req => { const a = req.socket.remoteAddress || '?', e = fails.get(a); return !!e && e.t > Date.now() && e.n >= 10; };
  const noteFail = req => { const a = req.socket.remoteAddress || '?', now = Date.now(), e = fails.get(a); if (!e || e.t < now) fails.set(a, { n: 1, t: now + 60000 }); else e.n++; if (fails.size > 500) for (const [k, v] of fails) if (v.t < now) fails.delete(k); };

  const generate = () => crypto.randomBytes(32).toString('base64url');
  const status = () => ({
    enabled: enabled(), configured: !!keyHash(), source: envHash ? 'env' : store.hash ? 'settings' : 'none', opted_out: optOut,
    managed_by_env: !!envHash, device_token: !!dev.hash, device_fingerprint: dev.hash ? dev.hash.slice(0, 8) : null, device_at: dev.at || null, remember_days: Math.round(REMEMBER_MS / DAY), fingerprint: keyHash() ? keyHash().toString('hex').slice(0, 8) : null, rotated_at: envHash ? null : store.at || null,
  });
  function enableOrRotate(presetKey) {              // returns the raw key ONCE; presetKey = a key from generate() already pushed to the Pico W (picow-dynamic)
    if (envHash) { const e = new Error('key is managed by the SKYDOCK_API_KEY environment variable'); e.code = 409; throw e; }
    if (presetKey !== undefined && (typeof presetKey !== 'string' || presetKey.length < MIN_KEY)) throw new Error('invalid preset key');
    const k = presetKey || generate(); store = { hash: sha(k).toString('hex'), at: new Date().toISOString() }; persist(); return k;
  }
  // Pico W device token: independent of the admin key. Returned ONCE; only the hash is stored. Commit it only after the device acked it.
  const generateDevice = () => generate();
  function setDeviceToken(tok) {
    if (typeof tok !== 'string' || tok.length < MIN_KEY) throw new Error('invalid device token');
    dev = { hash: sha(tok).toString('hex'), at: new Date().toISOString() }; persistDev();
  }
  const deviceHashHex = () => dev.hash || null;
  function disable() {
    if (envHash) { const e = new Error('key is managed by the SKYDOCK_API_KEY environment variable'); e.code = 409; throw e; }
    store = {}; persist();
  }

  // ---- origin policy (CORS)
  const extra = new Set(String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean));
  const sameHost = req => {
    const o = req.headers.origin; if (!o) return true;
    let u; try { u = new URL(o); } catch { return false; }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.host) return false;   // SecOps F-6: file:, blob:, data: have an empty host and must not match an empty forwarded host
    const xfh = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    return u.host === req.headers.host || (!!xfh && u.host === xfh);
  };
  const originTrusted = req => !req.headers.origin || sameHost(req) || extra.has(String(req.headers.origin).replace(/\/+$/, ''));
  // CORS response headers. Auth off: legacy wildcard. Auth on: reflect only a trusted Origin (never '*'), allow the credential headers.
  const corsHeaders = req => {
    const base = { 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS' };
    if (!enabled()) return Object.assign(base, { 'Access-Control-Allow-Origin': '*' });
    const o = req && req.headers.origin;
    return o && originTrusted(req) ? Object.assign(base, { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' }) : { Vary: 'Origin' };
  };

  return { rememberMs: REMEMBER_MS, audit, renewal, deviceOk, generateDevice, setDeviceToken, deviceHashHex, enabled, check, limited, noteFail, keyOk, makeSession, cookieHeader, sessionOk, status, enableOrRotate, disable, generate, envManaged: () => !!envHash, originTrusted, corsHeaders, sameHost, COOKIE };
};
