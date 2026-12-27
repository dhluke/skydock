'use strict';
// Pico W pairing / key-push state machine tests. Usage: node test/picow.test.js
// Part 1: picow.js unit tests with a mocked auth + clock. Part 2: end-to-end against a spawned server (scratch dirs) with a simulated Pico.
const http = require('http'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
let fails = 0; const ok = (c, n, x) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  ' + (x ?? ''))); if (!c) fails++; };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const fpOf = k => sha(k).slice(0, 8);

// ---------- part 1: unit
function mkAuth() {   // minimal stand-in for auth.js
  const a = { on: false, hash: null };
  return { a, enabled: () => a.on, status: () => ({ enabled: a.on, fingerprint: a.hash ? a.hash.slice(0, 8) : null }), keyOk: k => !!a.hash && sha(k) === a.hash,
    set: k => { a.on = true; a.hash = sha(k); }, clear: () => { a.on = false; a.hash = null; } };
}
const fakeReq = (headers, ip = '192.0.2.7') => ({ headers, socket: { remoteAddress: '::ffff:' + ip } });
const picoHdr = (o = {}) => Object.assign({ 'x-skydock-device': 'picow', 'x-skydock-fw': 'test-1' }, o);

async function unit() {
  const PW = require('../picow');
  let t = 1000, events = 0; const auth = mkAuth();
  const mk = () => PW({ auth, now: () => t, ackTimeoutMs: 50, onlineMs: 10000, onChange: () => events++ });
  const K1 = 'A'.repeat(43), K2 = 'B'.repeat(43);

  // offline: nothing seen -> warn, no pending
  let p = mk(); let r = await p.push('set', K1);
  ok(!r.delivered && !r.acked && r.reason === 'offline', 'offline Pico: push reports offline (no hang)');
  ok(p.view().state === 'offline' && p.view().online === false, 'offline Pico: view = offline');

  // unpaired accept: auth off, Pico has no key
  auth.clear(); p = mk(); p.touch(fakeReq(picoHdr()), 'open');
  ok(p.view().state === 'connected' && !p.view().auth_configured, 'unpaired Pico, auth off: Connected');
  const pr = p.push('set', K1);
  ok(p.advertise(fakeReq(picoHdr()), 'open') === true, 'unpaired: provision hint advertised');
  ok(p.advertise(fakeReq({}), 'open') === false, 'non-Pico request never gets the hint');
  const c = p.claim(fakeReq(picoHdr()), 'open');
  ok(c.pending && c.action === 'set' && c.key === K1 && c.verified === false, 'unpaired: claim returns the key (verified=false: firmware accepts only because it holds no key)');
  ok(p.claim(fakeReq(picoHdr()), 'open').pending === false, 'claim is single use');
  ok(p.ack(fakeReq(picoHdr(), '192.0.2.99'), K1) === false, 'ack from a different IP rejected');
  ok(p.ack(fakeReq(picoHdr()), K2) === false, 'ack with the wrong key rejected');
  ok(p.ack(fakeReq(picoHdr()), K1) === true, 'ack with the new key accepted');
  r = await pr; ok(r.delivered && r.acked, 'unpaired accept: delivered + acked');
  ok(!JSON.stringify(p.view()).includes(K1), 'status never contains the raw key');

  // commit server side, device reports new fingerprint -> Auth Synced
  auth.set(K1); p.touch(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'key');
  ok(p.view().state === 'synced' && p.view().fingerprint === fpOf(K1), 'device fingerprint == server fingerprint: Auth Synced');

  // already paired, reports a key the server does not accept -> reject (needs reset)
  p = mk(); p.touch(fakeReq(picoHdr({ 'x-skydock-key': '0123abcd' })), null);   // 401 on its requests
  ok(p.view().state === 'unpaired', 'paired with an unknown key: Unpaired');
  r = await p.push('set', K2); ok(!r.delivered && r.reason === 'needs-reset', 'already paired, no valid key: push rejected (needs-reset)');
  ok(p.advertise(fakeReq(picoHdr()), null) === false, 'unauthenticated paired Pico gets no hint');

  ok(p.advertise(fakeReq(picoHdr({ 'x-skydock-pair': '1' })), null) === false, 'stale-key Pico not in pairing mode: still no hint');
  // pairing mode (BOOTSEL) overrides
  p.touch(fakeReq(picoHdr({ 'x-skydock-key': '0123abcd', 'x-skydock-pair': '1' })), null);
  ok(p.eligibility().ok && p.eligibility().why === 'pairing-mode', 'BOOTSEL pairing mode: eligible even with a stale key');
  const pm = p.push('set', K2); ok(p.advertise(fakeReq(picoHdr({ 'x-skydock-pair': '1' })), null) === true, 'BOOTSEL pairing mode: hint sent even though its stale key fails auth');
  const cm = p.claim(fakeReq(picoHdr({ 'x-skydock-key': '0123abcd', 'x-skydock-pair': '1' })), null); ok(cm.pending && cm.key === K2 && cm.verified === false, 'BOOTSEL pairing mode: claim returns key, verified=false (firmware accepts because of pairing mode)');
  ok(p.ack(fakeReq(picoHdr()), K2) && (await pm).acked, 'BOOTSEL pairing mode: acked');

  // valid rotation: Pico authenticated with the current key
  auth.set(K1); p = mk(); p.touch(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'key');
  const rot = p.push('set', K2);
  ok(p.advertise(fakeReq(picoHdr()), 'key') === true, 'rotation: hint advertised to the authenticated Pico');
  const c2 = p.claim(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'key');
  ok(c2.pending && c2.key === K2 && c2.verified === true, 'rotation: claim verified=true (request carried the current key)');
  ok(p.ack(fakeReq(picoHdr()), K1) === false && p.ack(fakeReq(picoHdr()), K2) === true, 'rotation: ack must carry the NEW key');
  r = await rot; ok(r.acked, 'rotation: acked');

  // SecOps F-5: an unauthenticated host must not hijack a rotating key or spoof the device record
  auth.set(K1); p = mk(); p.touch(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'key');
  const rot5 = p.push('set', K2), evil = () => fakeReq(picoHdr({ 'x-skydock-pair': '1' }), '192.0.2.99');
  ok(p.advertise(evil(), null) === false, 'F-5: attacker (pair header, no key) gets no provision hint during rotation');
  ok(p.claim(evil(), null).pending === false, 'F-5: attacker claim returns nothing (no key leaked)');
  ok(p.view().ip === '192.0.2.7', 'F-5: attacker request did not replace the device record');
  const c5 = p.claim(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'key');
  ok(c5.pending && c5.key === K2, 'F-5: the real Pico (current key) still gets the rotation');
  p.ack(fakeReq(picoHdr()), K2); await rot5;

  // rotation with a session-only (no key) Pico request is not eligible
  auth.set(K1); p = mk(); p.touch(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K1) })), 'session');
  r = await p.push('set', K2); ok(!r.delivered && r.reason === 'needs-reset', 'rotation without a verified key: refused');

  // disable / clear
  auth.set(K2); p = mk(); p.touch(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K2) })), 'key');
  const dis = p.push('clear');
  const c3 = p.claim(fakeReq(picoHdr({ 'x-skydock-key': fpOf(K2) })), 'key');
  ok(c3.pending && c3.action === 'clear' && c3.key === undefined && c3.verified === true, 'disable: claim returns clear (no key material)');
  ok(p.ack(fakeReq(picoHdr()), ''), 'disable: ack accepted');
  ok((await dis).acked, 'disable: acked');

  // claimed but never acked -> warn, still resolves
  auth.clear(); p = mk(); p.touch(fakeReq(picoHdr()), 'open'); const lost = p.push('set', K1); p.claim(fakeReq(picoHdr()), 'open');
  r = await lost; ok(r.delivered && !r.acked && r.reason === 'no-ack', 'claimed but no ack: resolves with no-ack warning');
  // eligible but never claims (Pico stopped polling)
  p = mk(); p.touch(fakeReq(picoHdr()), 'open'); r = await p.push('set', K1); ok(!r.delivered && r.reason === 'not-claimed', 'never claimed: resolves with not-claimed warning');
  // concurrent push
  p = mk(); p.touch(fakeReq(picoHdr()), 'open'); const first = p.push('set', K1); let threw = false; try { p.push('set', K2); } catch (e) { threw = e.code === 409; }
  ok(threw, 'second push while one is pending -> 409'); await first;
  // online expiry
  p = mk(); p.touch(fakeReq(picoHdr()), 'open'); t += 20000; ok(p.view().state === 'offline', 'silent for > onlineMs: offline');
  // spoofed header from a non-picow value is ignored
  p = mk(); ok(p.touch(fakeReq({ 'x-skydock-device': 'evil' }), 'open') === false && !p.view().online, 'unknown device header ignored');
}

// ---------- part 2: end-to-end
const req = (base, method, p, { headers = {}, body } = {}) => new Promise(res => {
  const u = new URL(p, base), r = http.request(u, { method, headers }, rs => { const ch = []; rs.on('data', c => ch.push(c)); rs.on('end', () => { const t = Buffer.concat(ch).toString(); let j = null; try { j = JSON.parse(t); } catch {} res({ code: rs.statusCode, h: rs.headers, t, j }); }); });
  r.on('error', e => res({ code: 0, t: String(e) })); if (body) r.write(body); r.end();
});
const J = { 'Content-Type': 'application/json' };

// a simulated Pico: polls, follows the X-SkyDock-Cmd hint, applies the same accept rule as the firmware
function pico(base, st) {
  const hdr = () => Object.assign({ 'X-SkyDock-Device': 'picow', 'X-SkyDock-Fw': 'sim-1', 'X-SkyDock-Key': st.key ? fpOf(st.key) : '-' }, st.key ? { 'X-API-Key': st.key } : {}, st.pairing ? { 'X-SkyDock-Pair': '1' } : {});
  const accept = verified => !st.key || st.pairing || verified;           // pair_policy.h
  return {
    async poll() {
      const r = await req(base, 'GET', '/api/slots', { headers: hdr() });
      if (r.h && r.h['x-skydock-cmd'] === 'provision') {
        const c = await req(base, 'POST', '/api/picow/provision', { headers: Object.assign({ 'Content-Length': '0' }, hdr()) });
        if (c.j && c.j.pending && accept(!!c.j.verified)) {
          if (c.j.action === 'set') st.key = c.j.key; else st.key = '';
          await req(base, 'POST', '/api/picow/ack', { headers: Object.assign({ 'Content-Length': '0' }, hdr()) });
        }
      }
      return r.code;
    },
    loop() { const iv = setInterval(() => this.poll(), 150); return () => clearInterval(iv); },
  };
}

async function e2e() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'picowtest-')), PORT = 18900 + (process.pid % 100);
  const env = { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(PORT), DATA_DIR: tmp + '/data', DUMPS_DIR: tmp + '/dumps', PROFILES_DIR: tmp + '/profiles' };
  const start = () => { const c = cp.spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] }); c.out = ''; c.stdout.on('data', d => c.out += d); c.stderr.on('data', d => c.out += d); return c; };
  const wait = ms => new Promise(r => setTimeout(r, ms)), base = `http://127.0.0.1:${PORT}`;
  const s = start(); await wait(800);
  const st = { key: '' }, dev = pico(base, st); const stop = dev.loop();
  await wait(400);
  let S = (await req(base, 'GET', '/api/settings')).j;
  ok(S.picow.online && S.picow.state === 'connected' && S.picow.fw === 'sim-1' && S.picow.auth_configured === false, 'e2e: Pico shows Connected, unpaired, fw reported');

  // Enable: a DEVICE TOKEN (not the admin key) is pushed to the unpaired Pico BEFORE the server locks
  const B = k => ({ Authorization: 'Bearer ' + k });
  const en = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  ok(en.code === 200 && en.j.key && en.j.picow.acked === true && en.j.picow.delivered === true, 'e2e: Enable pushed a device token to the Pico and it acked');
  ok(st.key && st.key !== en.j.key, 'e2e: Pico stores a device token that is NOT the admin key');
  ok((await req(base, 'GET', '/api/slots')).code === 401, 'e2e: server locked after the push');
  await wait(400);
  S = (await req(base, 'GET', '/api/settings', { headers: B(en.j.key) })).j;
  ok(S.picow.state === 'synced' && S.picow.fingerprint === S.auth.device_fingerprint && S.picow.fingerprint !== S.auth.fingerprint, 'e2e: Auth Synced against the device fingerprint');
  ok(!JSON.stringify(S).includes(en.j.key) && !JSON.stringify(S).includes(st.key) && !s.out.includes(en.j.key) && !s.out.includes(st.key), 'e2e: neither key nor device token in status or server log');
  ok((await req(base, 'GET', '/api/slots', { headers: B(st.key) })).code === 200, 'e2e: device token can read slots');
  ok((await req(base, 'GET', '/api/settings', { headers: B(st.key) })).code === 403, 'e2e: device token cannot read settings');
  ok((await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(st.key), J), body: '{"action":"disable"}' })).code === 403, 'e2e: device token cannot disable auth');
  ok((await req(base, 'POST', '/api/clear', { headers: B(st.key) })).code === 403, 'e2e: device token cannot clear the portal');
  { const r = await req(base, 'POST', '/api/picow/provision', { headers: { 'X-SkyDock-Device': 'picow' } }); ok(r.code === 200 && r.j.pending === false && !r.t.includes('key'), 'e2e: unauthenticated provision claim yields nothing'); }
  ok((await req(base, 'POST', '/api/picow/ack', { headers: { 'X-SkyDock-Device': 'picow', 'X-API-Key': 'wrong-wrong-wrong-wrong' } })).code === 409, 'e2e: ack with nothing pending refused');

  // Rotate the admin key: the Pico is not touched and keeps working with the SAME device token
  const tok0 = st.key;
  const rot = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(en.j.key), J), body: '{"action":"rotate"}' });
  ok(rot.code === 200 && rot.j.key !== en.j.key && rot.j.picow.reason === 'device-token-unchanged' && st.key === tok0, 'e2e: Rotate does not touch the Pico (device token unchanged)');
  ok((await req(base, 'GET', '/api/slots', { headers: B(en.j.key) })).code === 401, 'e2e: old admin key rejected after rotate');
  await wait(400); ok((await dev.poll()) === 200, 'e2e: Pico keeps working after rotation (no lockout)');
  S = (await req(base, 'GET', '/api/settings', { headers: B(rot.j.key) })).j; ok(S.picow.state === 'synced', 'e2e: Pico still Synced after rotation');

  // Online re-pair of a v1.0.1 Pico (not in BOOTSEL): must be acked (AGY F-4), and the device token has no WebSocket scope (AGY F-1)
  { const before = st.key; const rpo = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot.j.key), J), body: '{"action":"pair-device"}' });
    ok(rpo.code === 200 && rpo.j.picow.acked && st.key !== before, 'e2e: online re-pair of a device-token Pico is acked and rotates the token');
    ok(!rpo.t.includes(st.key), 'e2e: pair-device response does not leak the token');
    const wsTry = (hdr) => new Promise(res => { const r = http.request(new URL('/ws', base), { headers: Object.assign({ Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') }, hdr) }); r.on('upgrade', (rs, sock) => { sock.destroy(); res(101); }); r.on('response', rs => { rs.resume(); res(rs.statusCode); }); r.on('error', () => res(0)); r.end(); });
    ok((await wsTry(B(st.key))) === 403, 'e2e: device token refused on /ws');
    ok((await wsTry(B(rot.j.key))) === 101, 'e2e: admin key still accepted on /ws');
    // logout flood must not grow the audit log (AGY F-5)
    const lf = path.join(tmp, 'data', 'auth-audit.log'), n0 = fs.statSync(lf).size; for (let i = 0; i < 20; i++) await req(base, 'POST', '/api/auth/logout'); ok(fs.statSync(lf).size === n0, 'e2e: unauthenticated logout does not write to the audit log');
    await wait(100); }

  // Audit log: events recorded, zero secrets
  { const log = fs.readFileSync(path.join(tmp, 'data', 'auth-audit.log'), 'utf8');
    ok(/"event":"enable"/.test(log) && /"event":"rotate"/.test(log) && /"event":"device-token-used"/.test(log), 'e2e: audit log has enable / rotate / device-token-used');
    ok(![en.j.key, rot.j.key, tok0, sha(en.j.key), sha(rot.j.key), sha(tok0)].some(v => log.includes(v)), 'e2e: audit log contains no key, token or hash'); }

  // Pairing refused when the device holds a token the server does not know; allowed in BOOTSEL pairing mode
  stop(); const stale = { key: 'Z'.repeat(43) }, dev2 = pico(base, stale); await dev2.poll();
  S = (await req(base, 'GET', '/api/settings', { headers: B(rot.j.key) })).j;
  ok(S.picow.state === 'unpaired', 'e2e: a Pico with the wrong token shows Unpaired');
  const rp1 = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot.j.key), J), body: '{"action":"pair-device"}' });
  ok(rp1.code === 200 && !rp1.j.picow.delivered && rp1.j.picow.reason === 'needs-reset', 'e2e: stale Pico not pushed to; UI told it needs reset/pairing');
  stale.pairing = true; await dev2.poll(); const stopP = dev2.loop();
  const rp2 = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot.j.key), J), body: '{"action":"pair-device"}' });
  ok(rp2.code === 200 && rp2.j.picow.acked && stale.key !== 'Z'.repeat(43), 'e2e: Pico in pairing mode re-paired (new device token)'); stopP(); stale.pairing = false;
  ok((await req(base, 'GET', '/api/slots', { headers: B(stale.key) })).code === 200 && (await req(base, 'GET', '/api/slots', { headers: B(tok0) })).code === 401, 'e2e: new device token works, old one revoked');

  // Disable admin auth: the Pico keeps its device token
  const stop2 = dev2.loop(), tok1 = stale.key;
  const dis = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot.j.key), J), body: '{"action":"disable"}' });
  ok(dis.code === 200 && dis.j.picow.reason === 'device-token-kept' && stale.key === tok1, 'e2e: Disable keeps the Pico device token');
  ok((await req(base, 'GET', '/api/slots')).code === 200, 'e2e: API open after disable');
  stop2();

  // Reset path: auth.json removed (what tools/reset-auth.sh does) + restart => device.json survives, a new admin key does not orphan the Pico
  s.kill(); await wait(300); fs.renameSync(path.join(tmp, 'data', 'auth.json'), path.join(tmp, 'data', 'auth.json.bak')); const sR = start(); await wait(800);
  ok(fs.existsSync(path.join(tmp, 'data', 'device.json')), 'e2e: device.json survives an auth reset');
  const en3 = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  ok(en3.code === 200 && en3.j.picow.reason !== 'x' && (await req(base, 'GET', '/api/slots', { headers: B(tok1) })).code === 200, 'e2e: after reset + new admin key the old device token still works');
  sR.kill(); await wait(300);

  // Legacy pairing (pre-1.0.1): the Pico holds the ADMIN key. It must keep working, and migrate to a device token on the next rotate
  fs.rmSync(tmp + '/data', { recursive: true, force: true }); fs.mkdirSync(tmp + '/data', { mode: 0o700 });
  const legacyKey = 'L'.repeat(43); fs.writeFileSync(tmp + '/data/auth.json', JSON.stringify({ hash: sha(legacyKey), at: new Date().toISOString() }), { mode: 0o600 });
  const sL = start(); await wait(800); const lg = { key: legacyKey }, dev3 = pico(base, lg); const stop3 = dev3.loop(); await wait(500);
  ok((await dev3.poll()) === 200, 'legacy: a Pico holding the admin key still works');
  S = (await req(base, 'GET', '/api/settings', { headers: B(legacyKey) })).j; ok(S.picow.state === 'synced' && S.auth.device_token === false, 'legacy: shown Synced before migration');
  const mig = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(legacyKey), J), body: '{"action":"rotate"}' });
  ok(mig.code === 200 && mig.j.picow.acked && lg.key !== legacyKey && lg.key !== mig.j.key, 'legacy: first rotate migrates the Pico to a device token');
  await wait(400); ok((await dev3.poll()) === 200 && (await req(base, 'GET', '/api/slots', { headers: B(legacyKey) })).code === 401, 'legacy: Pico works with its token, old key dead');
  stop3(); sL.kill(); await wait(200);

  // Pico offline at enable time -> warning, still enabled
  fs.rmSync(tmp + '/data', { recursive: true, force: true }); fs.mkdirSync(tmp + '/data', { mode: 0o700 }); const s2 = start(); await wait(800);   // fresh server: no Pico has been seen
  const en2 = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  ok(en2.code === 200 && en2.j.key && en2.j.picow.delivered === false && en2.j.picow.reason === 'offline', 'e2e: offline/silent Pico -> clear warning, auth still enabled', JSON.stringify(en2.j.picow));
  // limiter covers /api/auth/status and gated routes before the credential is evaluated (AGY F-2)
    for (let i = 0; i < 11; i++) await req(base, 'GET', '/api/auth/status', { headers: B('wrong-wrong-wrong-' + i) });
    ok((await req(base, 'GET', '/api/auth/status', { headers: B(en2.j.key) })).code === 429 && (await req(base, 'GET', '/api/slots', { headers: B(en2.j.key) })).code === 429, 'e2e: after 10 failures even a valid key is throttled on /api/auth/status and /api/slots');
  s2.kill(); await wait(200); fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  const keep = setInterval(() => {}, 1000);   // picow.js timers are unref'd; keep the test process alive
  await unit(); await e2e();
  clearInterval(keep);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})();
