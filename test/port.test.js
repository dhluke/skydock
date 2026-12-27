'use strict';
// PORT / SKYDOCK_DIRECT_URL validation: invalid values must fail fast (exit 1), valid ones listen on that port. Uses scratch dirs.
const { spawnSync, spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path'), http = require('http');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'skydock-port-'));
const env = x => Object.assign({}, process.env, { PORT: undefined, SKYDOCK_DIRECT_URL: undefined, HOST: '127.0.0.1', DATA_DIR: tmp(), DUMPS_DIR: tmp(), PROFILES_DIR: tmp() }, x);
let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
for (const p of ['abc', '0', '65536', '-1', '80x', '8787.5', '1e3', '08787', ' 8787 ', '8787\n', '00080']) { const r = spawnSync('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: env({ PORT: p }), timeout: 5000 }); ok(r.status === 1 && /invalid PORT/.test(r.stderr + ''), `PORT=${p} rejected`); }
for (const u of ['http://h:0', 'http://h:99999', 'https://h:1', 'http://h/x', 'http://---:8787', 'http://..:8787', 'http://192.0.2.10:08787']) { const r = spawnSync('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: env({ PORT: '18787', SKYDOCK_DIRECT_URL: u }), timeout: 5000 }); ok(r.status === 1, `SKYDOCK_DIRECT_URL=${u} rejected`); }
const port = 20000 + Math.floor(Math.random() * 20000);
const c = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: env({ PORT: String(port), SKYDOCK_DIRECT_URL: `http://192.0.2.10:${port}` }) });
setTimeout(() => http.get({ host: '127.0.0.1', port, path: '/api/health' }, res => { ok(res.statusCode === 200, `custom PORT ${port} serves /api/health`); c.kill(); process.exit(fail ? 1 : 0); }).on('error', e => { ok(false, 'connect ' + e.message); c.kill(); process.exit(1); }), 1500);
