'use strict';
// Optional API-key authentication + origin policy. Zero dependencies.
// - Auth is ON when a key is configured (env SKYDOCK_API_KEY, or generated in Settings and stored as a SHA-256 hash in data/auth.json, 0600).
//   Off only when no key is configured, or when API_AUTH_ENABLED is explicitly 0/false/off (local LAN testing).
// - Credentials accepted: `Authorization: Bearer <key>`, `X-API-Key: <key>`, or the HttpOnly session cookie issued by POST /api/auth/login
//   (browser UI; the raw key is never kept in browser storage). Keys are never accepted in URLs.
// - Comparison: SHA-256 both sides, then crypto.timingSafeEqual on the equal-length digests.
// - The raw key is never logged and never returned except once, in the response to enable/rotate.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const OFF = new Set(['0', 'false', 'off', 'no']), ON = new Set(['1', 'true', 'on', 'yes']);
const MIN_KEY = 16, SESSION_MS = 12 * 3600 * 1000, COOKIE = 'skydock_session';

module.exports = function init({ dataDir, env = process.env }) {
  const file = path.join(dataDir, 'auth.json');
  let store = {}; try { store = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const persist = () => { const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify(store), { mode: 0o600 }); fs.renameSync(t, file); };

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

  const makeSession = () => { const exp = String(Date.now() + SESSION_MS), mac = crypto.createHmac('sha256', sessionKey()).update(exp).digest('hex'); return `${exp}.${mac}`; };
  const sessionOk = tok => {
    const sk = sessionKey(); if (!sk || typeof tok !== 'string') return false;
    const [exp, mac] = tok.split('.'); if (!/^\d{10,15}$/.test(exp || '') || !/^[0-9a-f]{64}$/.test(mac || '') || +exp < Date.now()) return false;
    return eq(Buffer.from(mac, 'hex'), crypto.createHmac('sha256', sk).update(exp).digest());
  };
  const cookies = req => { const o = {}; for (const p of String(req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); } return o; };
  const bearer = req => { const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i); return m ? m[1] : ''; };
  // credential check: 'key' (header credential), 'session' (cookie) or null
  const check = req => {
    if (!enabled()) return 'open';
    if (keyOk(bearer(req)) || keyOk(String(req.headers['x-api-key'] || ''))) return 'key';
    if (sessionOk(cookies(req)[COOKIE])) return 'session';
    return null;
  };
  const isHttps = req => !!req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  const cookieHeader = (req, tok, clear) => `${COOKIE}=${clear ? '' : tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${clear ? 0 : SESSION_MS / 1000}${isHttps(req) ? '; Secure' : ''}`;

  // failed-attempt limiter (per remote address): 10 failures / minute -> 429
  const fails = new Map();
  const limited = req => { const a = req.socket.remoteAddress || '?', e = fails.get(a); return !!e && e.t > Date.now() && e.n >= 10; };
  const noteFail = req => { const a = req.socket.remoteAddress || '?', now = Date.now(), e = fails.get(a); if (!e || e.t < now) fails.set(a, { n: 1, t: now + 60000 }); else e.n++; if (fails.size > 500) for (const [k, v] of fails) if (v.t < now) fails.delete(k); };

  const generate = () => crypto.randomBytes(32).toString('base64url');
  const status = () => ({
    enabled: enabled(), configured: !!keyHash(), source: envHash ? 'env' : store.hash ? 'settings' : 'none', opted_out: optOut,
    managed_by_env: !!envHash, fingerprint: keyHash() ? keyHash().toString('hex').slice(0, 8) : null, rotated_at: envHash ? null : store.at || null,
  });
  function enableOrRotate(presetKey) {              // returns the raw key ONCE; presetKey = a key from generate() already pushed to the Pico W (picow-dynamic)
    if (envHash) { const e = new Error('key is managed by the SKYDOCK_API_KEY environment variable'); e.code = 409; throw e; }
    if (presetKey !== undefined && (typeof presetKey !== 'string' || presetKey.length < MIN_KEY)) throw new Error('invalid preset key');
    const k = presetKey || generate(); store = { hash: sha(k).toString('hex'), at: new Date().toISOString() }; persist(); return k;
  }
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

  return { enabled, check, limited, noteFail, keyOk, makeSession, cookieHeader, status, enableOrRotate, disable, generate, envManaged: () => !!envHash, originTrusted, corsHeaders, sameHost, COOKIE };
};
