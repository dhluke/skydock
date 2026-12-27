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

  // Enable: key pushed to the unpaired Pico BEFORE the server locks
  const en = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  ok(en.code === 200 && en.j.key && en.j.picow.acked === true && en.j.picow.delivered === true, 'e2e: Enable + Generate Key pushed to the Pico and acked');
  ok(st.key === en.j.key, 'e2e: Pico stored exactly the generated key');
  ok((await req(base, 'GET', '/api/slots')).code === 401, 'e2e: server locked after the push');
  await wait(400);
  S = (await req(base, 'GET', '/api/settings', { headers: { Authorization: 'Bearer ' + en.j.key } })).j;
  ok(S.picow.state === 'synced' && S.picow.fingerprint === S.auth.fingerprint, 'e2e: Auth Synced (Pico fingerprint == server fingerprint)');
  ok(!JSON.stringify(S).includes(en.j.key) && !s.out.includes(en.j.key), 'e2e: key never in status or server log');
  ok(!(await req(base, 'GET', '/api/settings', { headers: { Authorization: 'Bearer ' + en.j.key } })).t.includes(st.key.slice(0, 20)), 'e2e: key not echoed by status');

  // unauthenticated caller cannot claim or ack
  { const r = await req(base, 'POST', '/api/picow/provision', { headers: { 'X-SkyDock-Device': 'picow' } }); ok(r.code === 200 && r.j.pending === false && !r.t.includes('key'), 'e2e: unauthenticated provision claim yields nothing'); }
  ok((await req(base, 'POST', '/api/picow/ack', { headers: { 'X-SkyDock-Device': 'picow', 'X-API-Key': 'wrong-wrong-wrong-wrong' } })).code === 409, 'e2e: ack with nothing pending refused');

  // Rotate with the Pico authenticated by the old key
  const B = k => ({ Authorization: 'Bearer ' + k });
  const rot = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(en.j.key), J), body: '{"action":"rotate"}' });
  ok(rot.code === 200 && rot.j.picow.acked && st.key === rot.j.key && rot.j.key !== en.j.key, 'e2e: Rotate pushed new key through the old-key session and acked');
  await wait(400); ok((await dev.poll()) === 200, 'e2e: Pico keeps working after rotation (no lockout)');

  // Pairing refused when device already holds a key and the server does not know it
  stop(); const stale = { key: 'Z'.repeat(43) }, dev2 = pico(base, stale); await dev2.poll();
  S = (await req(base, 'GET', '/api/settings', { headers: B(rot.j.key) })).j;
  ok(S.picow.state === 'unpaired', 'e2e: a Pico with the wrong key shows Unpaired');
  const rot2 = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot.j.key), J), body: '{"action":"rotate"}' });
  ok(rot2.code === 200 && !rot2.j.picow.delivered && rot2.j.picow.reason === 'needs-reset', 'e2e: stale-key Pico not pushed to; UI told it needs reset/pairing');
  // ... but the same stale Pico in BOOTSEL pairing mode can be re-paired from Settings
  stale.pairing = true; await dev2.poll(); const stopP = dev2.loop();
  const rot3 = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(rot2.j.key), J), body: '{"action":"rotate"}' });
  ok(rot3.code === 200 && rot3.j.picow.acked && stale.key === rot3.j.key, 'e2e: Pico in pairing mode (stale key) re-paired from Settings'); stopP();
  rot2.j.key = rot3.j.key; stale.pairing = false;

  // Disable: Pico was re-paired manually; back to authenticated
  const goodKey = rot2.j.key; stale.key = goodKey; stale.pairing = false; await dev2.poll(); await wait(100);
  const stop2 = dev2.loop();
  const dis = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign(B(goodKey), J), body: '{"action":"disable"}' });
  ok(dis.code === 200 && dis.j.picow.acked && stale.key === '', 'e2e: Disable pushed a clear to the Pico and it acked');
  ok((await req(base, 'GET', '/api/slots')).code === 200, 'e2e: API open after disable');

  // Pico offline at enable time -> warning, still enabled
  stop2(); s.kill(); await wait(300); const s2 = start(); await wait(800);   // fresh server: no Pico has been seen
  const en2 = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  ok(en2.code === 200 && en2.j.key && en2.j.picow.delivered === false && en2.j.picow.reason === 'offline', 'e2e: offline/silent Pico -> clear warning, auth still enabled', JSON.stringify(en2.j.picow));
  s2.kill(); await wait(200); fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  const keep = setInterval(() => {}, 1000);   // picow.js timers are unref'd; keep the test process alive
  await unit(); await e2e();
  clearInterval(keep);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})();
