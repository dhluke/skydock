'use strict';
// ref auth + direct-IP smoke tests. Usage: node test/auth.test.js   (spawns server.js on scratch dirs; never touches real dumps/data)
// Optional: SMOKE_URL=http://<ip>:<port> API_KEY=<key> node test/auth.test.js --remote   (read-only checks against a live deployment)
const http = require('http'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
let fails = 0; const ok = (c, n, x) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  ' + (x ?? ''))); if (!c) fails++; };
const req = (base, method, p, { headers = {}, body } = {}) => new Promise(res => {
  const u = new URL(p, base), r = http.request(u, { method, headers }, rs => { const ch = []; rs.on('data', c => ch.push(c)); rs.on('end', () => { const t = Buffer.concat(ch).toString(); let j; try { j = JSON.parse(t); } catch {} res({ code: rs.statusCode, h: rs.headers, t, j }); }); });
  r.on('error', e => res({ code: 0, t: String(e) })); if (body) r.write(body); r.end();
});
const wsTry = (base, headers = {}) => new Promise(res => {
  const u = new URL('/ws', base), r = http.request(u, { headers: Object.assign({ Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') }, headers) });
  r.on('upgrade', (rs, sock) => { sock.destroy(); res(101); }); r.on('response', rs => { rs.resume(); res(rs.statusCode); }); r.on('error', () => res(0)); r.end();
});
const J = { 'Content-Type': 'application/json' };

async function suite(base, key, label) {
  const B = k => ({ Authorization: 'Bearer ' + k }), X = k => ({ 'X-API-Key': k });
  ok((await req(base, 'GET', '/api/health')).code === 200, label + ' health open');
  ok((await req(base, 'GET', '/')).code === 200, label + ' static UI open (no secrets in bundle)');
  ok((await req(base, 'GET', '/api/library?q=spyro')).code === 401, label + ' missing key -> 401');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: B('wrong-wrong-wrong-wrong') })).code === 401, label + ' wrong bearer -> 401');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: X('wrong-wrong-wrong-wrong') })).code === 401, label + ' wrong X-API-Key -> 401');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: B(key) })).code === 200, label + ' valid bearer -> 200');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: X(key) })).code === 200, label + ' valid X-API-Key -> 200');
  ok((await req(base, 'GET', '/api/library?key=' + key)).code === 401, label + ' key in URL not accepted');
  ok((await req(base, 'POST', '/api/clear', { headers: J, body: '{}' })).code === 401, label + ' POST without key -> 401');
  ok((await req(base, 'GET', '/api/dumps')).code === 401, label + ' /api/dumps protected');
  ok((await req(base, 'GET', '/api/profiles')).code === 401, label + ' /api/profiles protected');
  ok((await req(base, 'GET', '/api/settings')).code === 401, label + ' /api/settings protected');
  ok((await wsTry(base)) === 401, label + ' WS no key -> 401');
  ok((await wsTry(base, B('wrong-wrong-wrong-wrong'))) === 401, label + ' WS wrong key -> 401');
  ok((await wsTry(base, B(key))) === 101, label + ' WS valid key -> 101');
  const bad = await req(base, 'POST', '/api/auth/login', { headers: J, body: JSON.stringify({ key: 'nope-nope-nope-nope' }) });
  ok(bad.code === 401 && !/set-cookie/i.test(Object.keys(bad.h).join()), label + ' login wrong key -> 401, no cookie');
  const good = await req(base, 'POST', '/api/auth/login', { headers: J, body: JSON.stringify({ key }) });
  const ck = (good.h['set-cookie'] || [])[0] || '';
  ok(good.code === 200 && /HttpOnly/.test(ck) && /SameSite=Strict/.test(ck), label + ' login ok sets HttpOnly SameSite cookie', ck.replace(/=[^;]*/, '=[x]'));
  const cookie = ck.split(';')[0];
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: { Cookie: cookie } })).code === 200, label + ' session cookie -> 200');
  ok((await wsTry(base, { Cookie: cookie })) === 101, label + ' WS session cookie -> 101');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: { Cookie: 'skydock_session=1999999999999.' + '0'.repeat(64) } })).code === 401, label + ' forged cookie -> 401');
  ok((await req(base, 'GET', '/api/library?q=spyro', { headers: Object.assign(B(key), { Origin: 'http://evil.example' }) })).code === 403, label + ' untrusted Origin -> 403');
  const o = new URL(base).origin;
  const same = await req(base, 'GET', '/api/library?q=spyro', { headers: Object.assign(B(key), { Origin: o }) });
  ok(same.code === 200 && same.h['access-control-allow-origin'] === o, label + ' same-origin reflected, not *');
  ok((await wsTry(base, Object.assign(B(key), { Origin: 'http://evil.example' }))) === 403, label + ' WS untrusted Origin -> 403');
  const pre = await req(base, 'OPTIONS', '/api/slots/p1', { headers: { Origin: 'http://evil.example' } });
  ok(pre.code === 403 && !pre.h['access-control-allow-origin'], label + ' preflight untrusted -> 403 no ACAO');
  const s = await req(base, 'GET', '/api/settings', { headers: B(key) });
  ok(s.code === 200 && !s.t.includes(key) && s.j.auth.enabled, label + ' settings status never contains the key');
  const h = await req(base, 'GET', '/api/health'); ok(h.j.auth_required === true && !h.t.includes(key), label + ' health reports auth_required');
}

(async () => {
  if (process.argv.includes('--remote')) { await suite(process.env.SMOKE_URL, process.env.API_KEY, 'remote'); process.exit(fails ? 1 : 0); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'authtest-')), PORT = 18800 + (process.pid % 100), ENVKEY = crypto.randomBytes(24).toString('base64url');
  const baseEnv = { PATH: process.env.PATH, HOST: '0.0.0.0', PORT: String(PORT), DATA_DIR: tmp + '/data', DUMPS_DIR: tmp + '/dumps', PROFILES_DIR: tmp + '/profiles' };
  const start = env => { const c = cp.spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, baseEnv, env), stdio: ['ignore', 'pipe', 'pipe'] }); c.out = ''; c.stdout.on('data', d => c.out += d); c.stderr.on('data', d => c.out += d); return c; };
  const wait = () => new Promise(r => setTimeout(r, 700));
  const lan = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal);
  // 1) env key
  let s = start({ SKYDOCK_API_KEY: ENVKEY }); await wait();
  await suite(`http://127.0.0.1:${PORT}`, ENVKEY, 'env-key');
  if (lan) { const b = `http://${lan.address}:${PORT}`; ok((await req(b, 'GET', '/')).code === 200 && (await req(b, 'GET', '/api/library', { headers: { Authorization: 'Bearer ' + ENVKEY } })).code === 200 && (await req(b, 'GET', '/api/library')).code === 401, 'direct-IP http://<lan-ip>:port works with key, 401 without'); }
  ok(!s.out.includes(ENVKEY), 'raw key not in server log');
  ok(!fs.existsSync(tmp + '/data/auth.json') || !fs.readFileSync(tmp + '/data/auth.json', 'utf8').includes(ENVKEY), 'env key not written to disk');
  const rs = await req(`http://127.0.0.1:${PORT}`, 'POST', '/api/settings/auth', { headers: Object.assign({ Authorization: 'Bearer ' + ENVKEY }, J), body: '{"action":"rotate"}' });
  ok(rs.code === 409, 'rotate refused when key is env-managed');
  // rate limit
  let last = 0; for (let i = 0; i < 12; i++) last = (await req(`http://127.0.0.1:${PORT}`, 'GET', '/api/slots', { headers: { Authorization: 'Bearer bad-bad-bad-bad-bad' } })).code;
  ok(last === 429, 'repeated wrong keys -> 429', last);
  s.kill(); await new Promise(r => setTimeout(r, 300));
  // 2) no key = open (local LAN default), then enable/rotate/disable via Settings
  s = start({}); await wait(); const base = `http://127.0.0.1:${PORT}`;
  ok(/auth OFF/.test(s.out) && /WARNING/.test(s.out), 'no key: starts open with warning');
  ok((await req(base, 'GET', '/api/library?q=spyro')).code === 200 && (await wsTry(base)) === 101, 'no key: open API + WS');
  const en = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' }); const k1 = en.j && en.j.key;
  ok(en.code === 200 && k1 && k1.length >= 32 && /skydock_session/.test((en.h['set-cookie'] || [''])[0]), 'enable via Settings returns key once + keeps caller signed in');
  const f = tmp + '/data/auth.json'; ok(fs.existsSync(f) && (fs.statSync(f).mode & 0o777) === 0o600 && !fs.readFileSync(f, 'utf8').includes(k1), 'auth.json 0600, stores hash only');
  await suite(base, k1, 'settings-key');
  const rot = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign({ Authorization: 'Bearer ' + k1 }, J), body: '{"action":"rotate"}' }); const k2 = rot.j && rot.j.key;
  ok(rot.code === 200 && k2 && k2 !== k1, 'rotate gives a new key');
  ok((await req(base, 'GET', '/api/slots', { headers: { Authorization: 'Bearer ' + k1 } })).code === 401 && (await req(base, 'GET', '/api/slots', { headers: { Authorization: 'Bearer ' + k2 } })).code === 200, 'old key dead, new key works');
  s.kill(); await new Promise(r => setTimeout(r, 300)); s = start({}); await wait();
  ok((await req(base, 'GET', '/api/slots')).code === 401 && (await req(base, 'GET', '/api/slots', { headers: { Authorization: 'Bearer ' + k2 } })).code === 200, 'auth persists across restart');
  s.kill(); await new Promise(r => setTimeout(r, 300)); s = start({ API_AUTH_ENABLED: '0' }); await wait();
  ok((await req(base, 'GET', '/api/slots')).code === 200 && /OFF \(API_AUTH_ENABLED=0\)/.test(s.out), 'API_AUTH_ENABLED=0 explicit opt-out is open');
  s.kill(); await new Promise(r => setTimeout(r, 300)); s = start({}); await wait();
  const dis = await req(base, 'POST', '/api/settings/auth', { headers: Object.assign({ Authorization: 'Bearer ' + k2 }, J), body: '{"action":"disable"}' });
  ok(dis.code === 200 && (await req(base, 'GET', '/api/slots')).code === 200, 'disable via Settings (needs key) reopens API');
  const pu = await req(base, 'POST', '/api/settings/frontend', { headers: J, body: '{"public_url":"https://portal.example.lan/"}' });
  ok(pu.code === 200 && pu.j.public_url === 'https://portal.example.lan', 'frontend public_url saved');
  ok((await req(base, 'POST', '/api/settings/frontend', { headers: J, body: '{"public_url":"javascript:alert(1)"}' })).code === 400, 'frontend url: non-http scheme rejected');
  ok((await req(base, 'POST', '/api/settings/frontend', { headers: J, body: '{"public_url":"http://u:p@x.example"}' })).code === 400, 'frontend url: credentials rejected');
  // ---- SecOps F-3..F-8 regressions (auth is OFF here: the default state)
  const EV = { Origin: 'http://evil.example' };
  ok((await req(base, 'GET', '/api/settings', { headers: EV })).code === 403, 'F-3 cross-origin GET /api/settings refused with auth OFF');
  ok((await req(base, 'POST', '/api/settings/auth', { headers: Object.assign({}, J, EV), body: '{"action":"enable"}' })).code === 403 && (await req(base, 'GET', '/api/slots')).code === 200, 'F-3 cross-origin enable refused, auth still OFF');
  for (const o of ['file:///tmp/x.html', 'blob:https://evil.example/1', 'data:text/html,x', 'null']) ok((await req(base, 'GET', '/api/settings', { headers: { Origin: o } })).code === 403, 'F-6 opaque Origin refused: ' + o.slice(0, 14));
  ok((await req(base, 'GET', '/api/settings', { headers: { Origin: new URL(base).origin } })).code === 200, 'F-6 same-origin still allowed');
  for (const [m, pth, b] of [['POST', '/api/library/constructor/copy', '{}'], ['PATCH', '/api/library/constructor', '{"level":5}'], ['POST', '/api/slots/constructor', '{"figureId":"spyro"}'], ['DELETE', '/api/slots/constructor'], ['POST', '/api/portal/sync/constructor', '{}'], ['POST', '/api/portal/sync/toString', '{}']]) {
    const r = await req(base, m, pth, { headers: J, body: b }); ok(r.code === 404 || r.code === 400, `F-4 ${m} ${pth} -> ${r.code} (not 2xx)`);
  }
  const raw = await new Promise(res => { const sk = require('net').connect(new URL(base).port, new URL(base).hostname, () => sk.write('GET http://[::1 HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')); let d = ''; sk.on('data', c => d += c); sk.on('close', () => res(d)); sk.on('error', () => res(d)); setTimeout(() => { sk.destroy(); res(d); }, 1500); });
  ok(/^HTTP\/1\.1 400/.test(raw) && (await req(base, 'GET', '/api/health')).code === 200, 'F-7 malformed upgrade target -> 400, server still alive');
  const en8 = await req(base, 'POST', '/api/settings/auth', { headers: J, body: '{"action":"enable"}' });
  const k3 = en8.j && (en8.j.key || en8.j.api_key);
  ok(en8.code === 200 && !!k3, 'F-8 setup: auth enabled via Settings', en8.code);
  if (k3) {
    for (let i = 0; i < 25; i++) await req(base, 'POST', '/api/auth/login', { headers: J, body: JSON.stringify({ key: 'bad-bad-bad-bad-' + i }) });
    const lim = await req(base, 'POST', '/api/auth/login', { headers: J, body: JSON.stringify({ key: k3 }) });
    ok(lim.code === 429, 'F-8 valid key is throttled after repeated failed logins (429)', lim.code);
  }
  s.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})();
