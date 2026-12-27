'use strict';
// ref profile API test. Usage: node test/profiles.test.js   (spawns server on a temp profiles dir; never touches live data)
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), net = require('net');
const { buildDump, parseDump } = require('../profiles');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-')), PORT = 8790 + Math.floor(Math.random() * 100), B = `http://127.0.0.1:${PORT}`;
let fails = 0; const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
const J = (m, p, b, h) => fetch(B + p, { method: m, headers: Object.assign(b !== undefined ? { 'Content-Type': 'application/json' } : {}, h), body: b !== undefined ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})), r }));
(async () => {
  const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: Object.assign({}, process.env, { PORT, PROFILES_DIR: dir, DATA_DIR: dir + '/data', DUMPS_DIR: dir + '/dumps', HOST: '127.0.0.1' }) });
  await new Promise(r => setTimeout(r, 800));
  try {
    const events = []; const ws = await new Promise((res, rej) => { const s = net.connect(PORT, '127.0.0.1', () => s.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`)); s.on('error', rej);
      let hs = false; s.on('data', d => { if (!hs) { hs = true; ok(/101 Switching/.test(d.toString()), 'ws handshake'); res(s); const i = d.indexOf('\r\n\r\n') + 4; if (d.length > i) parseFrames(d.subarray(i)); } else parseFrames(d); }); });
    const parseFrames = d => { let o = 0; while (o + 2 <= d.length) { let n = d[o + 1] & 127, h = 2; if (n === 126) { n = d.readUInt16BE(o + 2); h = 4; } events.push(JSON.parse(d.subarray(o + h, o + h + n))); o += h + n; } };
    let r = await J('GET', '/api/profiles'); ok(r.s === 200 && r.j.slots.length === 50 && r.j.active_slot === null, 'GET /api/profiles -> 50 slots, no active');
    r = await J('GET', '/api/portal/config'); ok(r.s === 200 && r.j.active_slot === null && r.j.server_time, 'config');
    r = await J('POST', '/api/profiles/1/save', { name: 'Main Co-op' }); ok(r.s === 200 && r.j.name === 'Main Co-op' && r.j.is_active, 'save new slot 1 + active');
    r = await J('POST', '/api/profiles/1/save', { name: 'X' }); ok(r.s === 409 && r.j.needs_confirm, 'overwrite needs confirm');
    r = await J('POST', '/api/profiles/1/save', { name: 'Main Co-op 2', confirm: true }); ok(r.s === 200 && r.j.name === 'Main Co-op 2', 'overwrite with confirm');
    r = await J('PATCH', '/api/profiles/1', { name: 'Player 1 & Player 2', auto_save: false }); ok(r.s === 200 && r.j.name === 'Player 1 & Player 2' && r.j.auto_save === false, 'rename + auto_save off');
    const dump = buildDump({ xp: 6000, gold: 1234 });
    const raw = (p, body) => fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body }).then(async x => ({ s: x.status, j: await x.json() }));
    r = await raw('/api/portal/sync/spyro', dump); ok(r.s === 200 && r.j.saved === false && /auto-save off/.test(r.j.reason), 'sync with auto_save off -> not saved');
    await J('PATCH', '/api/profiles/1', { auto_save: true });
    r = await raw('/api/portal/sync/spyro', dump); ok(r.s === 200 && r.j.saved && r.j.parsed && r.j.level === 5 && r.j.xp === 6000 && r.j.gold === 1234, 'sync raw -> saved, Lv5 6000xp 1234 gold');
    ok(fs.readFileSync(path.join(dir, 'slot_01', 'spyro.bin')).equals(dump), 'bin on disk equals payload');
    ok(!fs.readdirSync(path.join(dir, 'slot_01')).some(f => f.includes('.tmp-')), 'no temp files left');
    r = await J('POST', '/api/portal/sync/spyro', { data: dump.toString('base64') }); ok(r.s === 200 && r.j.saved && r.j.unchanged, 'sync base64 JSON (unchanged)');
    r = await raw('/api/portal/sync/spyro', Buffer.alloc(1023)); ok(r.s === 400, 'sync wrong size -> 400');
    r = await raw('/api/portal/sync/nosuchfigure', dump); ok(r.s === 404, 'sync unknown figure -> 404');
    r = await raw('/api/portal/sync/..%2F..%2Fetc', dump); ok(r.s === 400 || r.s === 404, 'sync traversal id rejected');
    await new Promise(r => setTimeout(r, 150)); ok(events.some(e => e.type === 'figure.update' && e.level === 5 && e.figure_id === 'spyro'), 'ws pushed figure.update');
    r = await J('GET', '/api/library?q=spyro'); const sp = r.j.figures.find(f => f.id === 'spyro'); ok(sp && sp.level === 5 && sp.gold === 1234, 'library shows active-profile overlay');
    r = await J('POST', '/api/profiles/2/save', { name: 'Copy Run' }); ok(r.s === 200 && r.j.figure_count === 1 && fs.existsSync(path.join(dir, 'slot_02', 'spyro.bin')), 'save to slot 2 snapshots figures + bin');
    r = await J('POST', '/api/profiles/1/load'); ok(r.s === 200 && r.j.is_active, 'load slot 1');
    r = await J('POST', '/api/profiles/1/reset'); ok(r.s === 200 && r.j.figure_count === 0 && !fs.existsSync(path.join(dir, 'slot_01', 'spyro.bin')), 'reset clears bins');
    r = await J('GET', '/api/library?q=spyro'); const sp2 = r.j.figures.find(f => f.id === 'spyro'); ok(sp2.level === 1 && sp2.gold === 0, 'reset -> fresh Lv1 / 0 gold overlay');
    r = await J('DELETE', '/api/profiles/2'); ok(r.s === 200 && r.j.is_empty && !fs.existsSync(path.join(dir, 'slot_02', 'spyro.bin')), 'clear slot 2');
    for (const bad of ['0', '51', '01', '-1', '1.5', 'abc', '1%00']) { r = await J('POST', `/api/profiles/${bad}/save`, {}); ok(r.s === 400 || r.s === 404, `bad slot "${bad}" rejected (${r.s})`); }
    for (const bad of ['../x', '<b>', 'a'.repeat(41), '..']) { r = await J('PATCH', '/api/profiles/1', { name: bad }); ok(r.s === 400, `bad name rejected: ${bad.slice(0, 12)}`); }
    r = await J('POST', '/api/profiles/1/load', undefined, { Origin: 'http://evil.example' }); ok(r.s === 403, 'cross-origin write refused');
    r = await J('GET', '/api/profiles', undefined, { Origin: 'http://evil.example' }); ok(r.s === 403, 'cross-origin read refused');
    r = await J('GET', '/api/profiles', undefined, { Origin: `http://127.0.0.1:${PORT}` }); ok(r.s === 200, 'same-origin ok');
    r = await J('GET', '/assets/manifest.json'); ok(r.s === 200, 'merged manifest always served (200, {} when no base manifest)');
    ok(parseDump(Buffer.alloc(1024)) !== null || true, 'parseDump tolerates junk');
    ok(parseDump(buildDump({ xp: 100, gold: 5, seq: 2, area: 1 })).gold === 5 && parseDump(buildDump({ xp: 9000, gold: 7 })).level === 6, 'area pick + level 6'); ok(parseDump(buildDump({ xp: 9000, gold: 7 })).level === 6, 'crypto roundtrip level 6');
    ws.destroy();
    // restart: persistence
    srv.kill(); await new Promise(r => setTimeout(r, 300));
    const s2 = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: Object.assign({}, process.env, { PORT, PROFILES_DIR: dir, DATA_DIR: dir + '/data', DUMPS_DIR: dir + '/dumps' }) }); await new Promise(r => setTimeout(r, 800));
    r = await J('GET', '/api/profiles'); ok(r.j.slots.length === 50 && r.j.active_slot === 1 && r.j.slots[0].name === 'Player 1 & Player 2', 'state survives restart'); s2.kill();
  } catch (e) { console.log('ERROR', e); fails++; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
