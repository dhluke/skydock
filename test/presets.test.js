'use strict';
// ref team-presets test. Usage: node test/presets.test.js  (scratch dirs only; never touches live data)
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { buildDump } = require('../profiles');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'preset-')), PORT = 8990 + Math.floor(Math.random() * 100), B = `http://127.0.0.1:${PORT}`;
const dirs = { profiles: path.join(tmp, 'profiles'), data: path.join(tmp, 'data'), dumps: path.join(tmp, 'dumps') };
let fails = 0; const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
const J = (m, p, b, h) => fetch(B + p, { method: m, headers: Object.assign(b !== undefined ? { 'Content-Type': 'application/json' } : {}, h || {}), body: b !== undefined ? JSON.stringify(b) : undefined }).then(async x => ({ s: x.status, j: await x.json().catch(() => ({})) }));
(async () => {
  const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: Object.assign({}, process.env, { PORT, HOST: '127.0.0.1', PROFILES_DIR: dirs.profiles, DATA_DIR: dirs.data, DUMPS_DIR: dirs.dumps }) });
  await new Promise(r => setTimeout(r, 900));
  try {
    let u = 1; for (const id of ['spyro', 'gill-grunt', 'sky-slicer', 'kaos-trap', 'wash-buckler-top', 'wash-buckler-bottom'])
      await fetch(`${B}/api/dumps?name=${id}.bin`, { method: 'POST', body: buildDump({ xp: 0, gold: 0, uid: Buffer.from([u++, 2, 3, 4]) }) });
    const dumpsBefore = fs.readdirSync(dirs.dumps).map(f => f + crypto.createHash('sha256').update(fs.readFileSync(path.join(dirs.dumps, f))).digest('hex')).join();
    let r = await J('POST', '/api/profiles/3/save', { name: 'Kid A' }); ok(r.s === 200, 'profile 3 saved');
    await J('POST', '/api/profiles/4/save', { name: 'Kid B', confirm: true }); await J('POST', '/api/profiles/3/load');
    for (const [s, id] of [['p1', 'spyro'], ['p2', 'gill-grunt'], ['vehicle', 'sky-slicer'], ['trap', 'kaos-trap']]) await J('POST', '/api/slots/' + s, { figureId: id });
    await J('POST', '/api/slots/p1', { figureId: 'wash-buckler-top', bottomId: 'wash-buckler-bottom' });
    r = await J('POST', '/api/profiles/3/presets', { name: 'Team One' }); ok(r.s === 201 && /^[0-9a-f]{16}$/.test(r.j.preset.id) && Object.keys(r.j.preset.slots).length === 4, 'save current portal as preset');
    const pid = r.j.preset.id;
    ok(fs.existsSync(path.join(dirs.profiles, 'slot_03', 'presets.json')) && (fs.statSync(path.join(dirs.profiles, 'slot_03', 'presets.json')).mode & 0o777) === 0o600, 'stored in slot_03/presets.json, mode 0600');
    r = await J('POST', '/api/profiles/3/presets', { name: 'team one' }); ok(r.s === 201 && r.j.replaced && r.j.preset.id === pid, 'same name replaces (case-insens), id stable');
    r = await J('GET', '/api/profiles/3/presets'); ok(r.s === 200 && r.j.presets.length === 1 && r.j.is_active, 'list');
    r = await J('GET', '/api/profiles/4/presets'); ok(r.s === 200 && r.j.presets.length === 0, 'other profile sees none (scoped)');
    await J('POST', '/api/clear', {}); r = await J('POST', `/api/profiles/3/presets/${pid}/load`);
    ok(r.s === 200 && r.j.slots.p1 && r.j.slots.p1.bottomId === 'wash-buckler-bottom' && r.j.slots.trap && !r.j.skipped.length, 'one-tap load restores all slots incl. swap pair');
    r = await J('POST', `/api/profiles/4/presets/${pid}/load`); ok(r.s === 409, 'load on non-active profile refused');
    r = await J('POST', '/api/profiles/4/presets', { name: 'x' }); ok(r.s === 409, 'save on non-active profile refused');
    for (const [n, b] of [['bad name', { name: '<img onerror=x>' }], ['bad slot key', { name: 'A', slots: { evil: { figureId: 'spyro' } } }], ['traversal id', { name: 'A', slots: { p1: { figureId: '../x' } } }], ['extra field', { name: 'A', slots: { p1: { figureId: 'spyro', path: '/etc' } } }], ['wrong slot type', { name: 'A', slots: { trap: { figureId: 'spyro' } } }], ['unknown fig', { name: 'A', slots: { p1: { figureId: 'nope' } } }], ['empty', { name: 'A', slots: {} }], ['arr', { name: 'A', slots: [] }]]) {
      r = await J('POST', '/api/profiles/3/presets', b); ok(r.s === 400, 'reject ' + n + ' -> ' + r.s);
    }
    for (const p of ['/api/profiles/0/presets', '/api/profiles/51/presets', '/api/profiles/..%2f1/presets', '/api/profiles/03/presets']) { r = await J('GET', p); ok(r.s >= 400, 'bad slot ' + p + ' -> ' + r.s); }
    r = await J('DELETE', '/api/profiles/3/presets/..%2f..%2fx'); ok(r.s === 404, 'delete bad id -> 404');
    r = await J('POST', '/api/profiles/3/presets', { name: 'Evil' }, { Origin: 'http://evil.example' }); ok(r.s === 403, 'cross-origin POST refused');
    for (let i = 0; i < 30; i++) r = await J('POST', '/api/profiles/3/presets', { name: 'P' + i }); ok(r.s === 409, 'cap of 30 presets enforced');
    fs.writeFileSync(path.join(dirs.profiles, 'slot_03', 'presets.json'), '{"version":1,"presets":[{"id":"zz","name":"x","slots":{}},{"id":"0123456789abcdef","name":"Hand","slots":{"p1":{"figureId":"spyro","extra":1}}}]}');
    r = await J('GET', '/api/profiles/3/presets'); ok(r.j.presets.length === 0, 'tampered file entries dropped by schema');
    fs.writeFileSync(path.join(dirs.profiles, 'slot_03', 'presets.json'), JSON.stringify({ version: 1, presets: [
      { id: '0123456789abcdef', name: 'Tamper', slots: { p1: { figureId: 'wash-buckler-top' }, p2: { figureId: 'spyro', bottomId: 'wash-buckler-bottom' }, trap: { figureId: 'kaos-trap' } } },
      { id: ['0123456789abcdef'], name: 'ArrId', slots: { p1: { figureId: 'spyro' } } }, { id: 'fedcba9876543210', name: '   ', slots: { p1: { figureId: 'spyro' } } }] }));
    r = await J('GET', '/api/profiles/3/presets'); ok(r.j.presets.length === 1, 'array id / blank name entries dropped');
    r = await J('POST', '/api/profiles/3/presets/0123456789abcdef/load'); ok(r.s === 200 && r.j.skipped.sort().join() === 'p1,p2' && r.j.slots.trap, 'load skips half-missing swap + stray bottomId');
    await J('DELETE', '/api/profiles/3/presets/0123456789abcdef');
    await J('POST', '/api/profiles/3/presets', { name: 'Team One' }); r = await J('DELETE', '/api/profiles/3/presets/' + (await J('GET', '/api/profiles/3/presets')).j.presets[0].id); ok(r.s === 200, 'delete preset');
    await J('POST', '/api/profiles/3/presets', { name: 'Keep' });
    await J('POST', '/api/profiles/3/reset'); r = await J('GET', '/api/profiles/3/presets'); ok(r.j.presets.length === 1, 'presets survive progress reset');
    await J('POST', '/api/profiles/9/save', { name: 'Copy', confirm: true }); r = await J('GET', '/api/profiles/9/presets'); ok(r.j.presets.length === 1, 'save-as copies presets to new profile');
    await J('DELETE', '/api/profiles/9'); ok(!fs.existsSync(path.join(dirs.profiles, 'slot_09', 'presets.json')), 'clearing a profile removes its presets');
    const dumpsAfter = fs.readdirSync(dirs.dumps).map(f => f + crypto.createHash('sha256').update(fs.readFileSync(path.join(dirs.dumps, f))).digest('hex')).join();
    ok(dumpsBefore === dumpsAfter, 'master dumps untouched');
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(fails ? `${fails} FAILED` : 'ALL OK'); process.exit(fails ? 1 : 0);
})();
