'use strict';
// v1.0.1 session + audit unit tests (no server). Usage: node test/session.test.js
const fs = require('fs'), os = require('os'), path = require('path');
let fails = 0; const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
const mk = env => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-')); return { d, a: require('../auth')({ dataDir: d, env: Object.assign({}, env) }) }; };
const rq = (cookie, extra) => ({ headers: Object.assign(cookie ? { cookie: 'skydock_session=' + cookie } : {}, extra), socket: { remoteAddress: '::ffff:192.0.2.9' } });

{ const { d, a } = mk({}); const key = a.enableOrRotate();
  const ck = a.makeSession(true), ckS = a.makeSession(false);
  ok(a.check(rq(ck)) === 'session' && a.check(rq(ckS)) === 'session', 'remembered and short sessions validate');
  const hdr = a.cookieHeader(rq(), ck, false, a.rememberMs);
  ok(/Max-Age=2592000/.test(hdr) && /HttpOnly/.test(hdr) && /SameSite=Strict/.test(hdr), 'remember cookie: 30 days, HttpOnly, SameSite=Strict');
  ok(/Max-Age=43200/.test(a.cookieHeader(rq(), ckS, false)), 'short cookie: 12 h');
  ok(a.cookieHeader({ socket: { encrypted: true }, headers: {} }, ck, false, a.rememberMs).includes('; Secure'), 'Secure flag over https');
  ok(a.renewal(rq(ck)) === null, 'fresh session is not renewed');
  const [exp, ttl] = ck.split('.'); ok(+ttl === a.rememberMs, 'ttl is signed into the token');
  ok(a.check(rq(ck.slice(0, -1) + (ck.endsWith('0') ? '1' : '0'))) === null, 'tampered MAC rejected');
  ok(a.check(rq(`${+exp + 1}.${ttl}.${ck.split('.')[2]}`)) === null, 'tampered expiry rejected');
  // sliding: age the session by 2 h -> renewal issued with the same lifetime
  const realNow = Date.now; Date.now = () => realNow() + 2 * 3600 * 1000;
  const rn = a.renewal(rq(ck)); ok(!!rn && /Max-Age=2592000/.test(rn) && a.check(rq(rn.split(';')[0].split('=')[1])) === 'session', 'aged remembered session is renewed with a fresh 30-day expiry');
  Date.now = () => realNow() + 31 * 86400000; ok(a.check(rq(ck)) === null, 'session dead after 30 days if unused'); Date.now = () => realNow() + 13 * 3600000; ok(a.check(rq(ckS)) === null, 'short session dead after 12 h');
  Date.now = realNow;
  const log = fs.readFileSync(path.join(d, 'auth-audit.log'), 'utf8'); ok(/session-expired/.test(log), 'expired cookie logged as session-expired');
  a.enableOrRotate(); ok(a.check(rq(ck)) === null, 'rotating the admin key invalidates sessions');
  ok(!log.includes(key) && !log.includes(ck) && !/[0-9a-f]{40}/.test(log), 'audit log has no key, cookie or hash');
  fs.rmSync(d, { recursive: true, force: true }); }

{ const { d, a } = mk({ SKYDOCK_SESSION_DAYS: '500' }); ok(a.rememberMs === 90 * 86400000, 'SKYDOCK_SESSION_DAYS clamped to 90'); fs.rmSync(d, { recursive: true, force: true }); }
{ const { d, a } = mk({}); const key = a.enableOrRotate(), tok = a.generateDevice(); a.setDeviceToken(tok);
  const st = a.status(); ok(st.device_token && st.device_fingerprint && !JSON.stringify(st).includes(tok), 'status shows device fingerprint only');
  ok(a.check(rq(null, { authorization: 'Bearer ' + tok })) === 'device' && a.check(rq(null, { 'x-api-key': tok })) === 'device', 'device token accepted via Bearer and X-API-Key');
  ok(a.check(rq(null, { authorization: 'Bearer ' + key })) === 'key', 'admin key still accepted');
  a.enableOrRotate(); ok(a.check(rq(null, { authorization: 'Bearer ' + tok })) === 'device', 'device token survives admin key rotation');
  ok((fs.statSync(path.join(d, 'device.json')).mode & 0o777) === 0o600 && !fs.readFileSync(path.join(d, 'device.json'), 'utf8').includes(tok), 'device.json is 0600 and hash-only');
  ok(!!fs.readFileSync(path.join(d, 'auth-audit.log'), 'utf8').match(/device-token-used/) && (fs.statSync(path.join(d, 'auth-audit.log')).mode & 0o777) === 0o600, 'audit log 0600 with device-token-used');
  a.audit('x\nINJECT', rq(), 'a"b\nc'); const last = fs.readFileSync(path.join(d, 'auth-audit.log'), 'utf8').trim().split('\n').pop(); ok(JSON.parse(last).event === 'xINJECT', 'audit fields sanitised (no log injection)');
  fs.rmSync(d, { recursive: true, force: true }); }
{ const { d, a } = mk({}); a.enableOrRotate();
  const tgt = path.join(d, 'target.txt'); fs.writeFileSync(tgt, 'keep'); fs.symlinkSync(tgt, path.join(d, 'auth-audit.log'));
  a.audit('sign-in', rq(), 'x'); ok(fs.readFileSync(tgt, 'utf8') === 'keep', 'audit log never follows a symlink');
  const ck = a.makeSession(true); ok(a.check(rq(ck + '.junk')) === null, 'session token with extra segments rejected');
  fs.rmSync(d, { recursive: true, force: true }); }
{ const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-')); fs.writeFileSync(path.join(d, 'auth.json'), '{"hash":"zz"}');
  let threw = false; try { require('../auth')({ dataDir: d, env: {} }); } catch { threw = true; } ok(threw, 'malformed auth.json hash fails closed (refuses to start)'); fs.rmSync(d, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
