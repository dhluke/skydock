'use strict';
// ref Trap Team trap test. Usage: node test/traps.test.js  (spawns server on scratch dirs; never touches live data).
// Real-dump checks run only when the (private, never exported) real-trap-*.bin fixtures exist.
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), assert = require('assert');
const { parseTrap, buildTrapDump, trapWriteProblem, villainName, VILLAINS } = require('../profiles');
let fails = 0; const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

// ---- parser (pure)
const UID = Buffer.from([1, 2, 3, 4]);
let t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 1, villain: 0 }] }));
ok(t.state === 'empty' && t.villain === null && t.villain_id === 0 && t.block1_ok, 'empty trap: no villain');
t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 1, villain: 0 }, { seq: 2, villain: 20 }] }));
ok(t.state === 'villain' && t.villain === 'Sheep Creep' && t.villain_id === 20 && t.area === 1, 'captured Sheep Creep (newest area wins)');
t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 255, villain: 20 }, { seq: 0, villain: 13 }] }));
ok(t.villain === 'Shield Shredder' && t.area === 1, 'sequence wrap-around: seq 0 is newer than 255');
t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 1, villain: 99 }] })); ok(t.villain === 'Villain #99', 'unknown id decodes to a numeric label');
t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 1, villain: 20, flag: 0x7f }] })); ok(t.villain === null && t.villain_id === null, 'out-of-range id is not a villain');
t = parseTrap(buildTrapDump({ uid: UID, areas: [] })); ok(t.state === 'fresh' && t.villain === null && t.area === null, 'noise in both areas = fresh trap, not an error');
ok(parseTrap(Buffer.alloc(10)).state === 'invalid' && parseTrap(null).state === 'invalid' && parseTrap('x').state === 'invalid', 'bad input -> invalid, never throws');
ok(Object.keys(VILLAINS).length === 46 && Object.values(VILLAINS).every(n => /^[A-Za-z0-9 .'-]+$/.test(n)), 'villain table: 46 names, no markup/control characters');
ok(villainName(0) === null && villainName(-1) === null && villainName(1.5) === null && villainName('20') === null, 'villainName rejects non-ids');
{ const a = buildTrapDump({ uid: UID, areas: [{ seq: 5, villain: 20 }] });
  ok(trapWriteProblem(a, a) === null, 'identical write allowed');
  ok(/torn/.test(trapWriteProblem(a, buildTrapDump({ uid: UID, areas: [] }).fill(0, 0, 0) && Buffer.concat([a.subarray(0, 32), buildTrapDump({ uid: UID, areas: [] }).subarray(32)]))), 'torn write (no valid area left) refused');
  ok(/stale/.test(trapWriteProblem(buildTrapDump({ uid: UID, areas: [{ seq: 9, villain: 20 }] }), buildTrapDump({ uid: UID, areas: [{ seq: 2, villain: 20 }] }))) , 'stale sequence refused');
  ok(/identity/.test(trapWriteProblem(a, buildTrapDump({ uid: Buffer.from([9, 9, 9, 9]), areas: [{ seq: 6, villain: 20 }] }))), 'different tag refused');
  ok(trapWriteProblem(a, buildTrapDump({ uid: UID, areas: [{ seq: 6, villain: 13 }] })) === null, 'newer capture allowed'); }

// ---- real dumps (verified offsets)
const FX = n => path.join(__dirname, 'fixtures', n);
// ---- ref regressions (AGY-SecOps F-1/F-2/F-3)
{ const good = buildTrapDump({ uid: UID, areas: [{ seq: 5, villain: 20 }] });
  t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 5, villain: 20, corruptData: true }] })); ok(t.areas[0].ok === false && t.state === 'fresh', 'F-1 valid header + corrupted 0x09-family data block: area invalid');
  ok(/torn/.test(trapWriteProblem(good, buildTrapDump({ uid: UID, areas: [{ seq: 6, villain: 20, corruptData: true }] }))), 'F-1 write with valid header but corrupted data block refused');
  ok(trapWriteProblem(null, Buffer.alloc(1024)) !== null, 'F-1 trapWriteProblem(null, zeros) refused');
  ok(trapWriteProblem(good, Buffer.alloc(1024)) !== null, 'F-1 zero buffer over stored trap refused');
  const two = buildTrapDump({ uid: UID, areas: [{ seq: 7, villain: 20 }, { seq: 6, villain: 13 }] }), one = buildTrapDump({ uid: UID, areas: [{ seq: 7, villain: 20 }] });
  ok(parseTrap(two).areas.every(a => a.ok) && parseTrap(one).areas.filter(a => a.ok).length === 1, 'F-1 fixture sanity: 2 valid areas vs 1');
  ok(/backup save area/.test(trapWriteProblem(two, one)), 'F-1 2 valid areas -> 1 valid area at the same seq refused');
  ok(trapWriteProblem(one, two) === null, 'F-1 1 -> 2 valid areas at same seq allowed');
  t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 3, villain: 20, evolved: true }] })); ok(t.villain_id === 20 && t.villain === 'Sheep Creep' && t.evolved === true, 'F-3 d[0]=20,d[1]=1 -> Sheep Creep (evolved)');
  t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 3, villain: 20 }] })); ok(t.evolved === false, 'F-3 flag 0 -> not evolved');
  t = parseTrap(buildTrapDump({ uid: UID, areas: [{ seq: 3, villain: 20, flag: 2 }] })); ok(t.villain === null && t.villain_id === null, 'F-3 flag > 1 -> not a villain record');
}

if (fs.existsSync(FX('real-trap-sheep-creep-oak-eagle.bin'))) {
  const rd = n => parseTrap(fs.readFileSync(FX(n)));
  let r = rd('real-trap-sheep-creep-oak-eagle.bin'); ok(r.villain === 'Sheep Creep' && r.villain_id === 20 && r.block1_ok && r.areas.every(a => a.ok), 'REAL Oak Eagle dump holding Sheep Creep -> "Sheep Creep", block-1 CRC + both area CRCs valid');
  r = rd('real-trap-shield-shredder-oak-eagle.bin'); ok(r.villain === 'Shield Shredder' && r.villain_id === 13, 'REAL same trap, later capture -> "Shield Shredder"');
  r = rd('real-trap-broccoli-guy-weed-whacker.bin'); ok(r.villain === 'Broccoli Guy' && r.villain_id === 23, 'REAL Weed Whacker holding Broccoli Guy');
  r = rd('real-trap-fresh-emerald-energy.bin'); ok(r.state === 'fresh' && r.villain === null && r.block1_ok, 'REAL factory-fresh Emerald Energy: no villain, identity intact');
  r = rd('real-trap-torn-riot-shield-shredder.bin'); ok(r.areas[1].ok === false && r.block1_ok, 'REAL torn Riot Shield Shredder: second area invalid');
  { const all = ['sheep-creep-oak-eagle', 'shield-shredder-oak-eagle', 'broccoli-guy-weed-whacker', 'fresh-emerald-energy', 'torn-riot-shield-shredder'].map(n => parseTrap(fs.readFileSync(FX(`real-trap-${n}.bin`))));
    ok(JSON.stringify(all.map(r => r.areas.map(a => a.ok))) === JSON.stringify([[true, true], [true, true], [true, true], [false, false], [true, false]]), 'F-1 all 5 real fixtures: area validity unchanged with data CRC');
    const bg = Buffer.from(fs.readFileSync(FX('real-trap-broccoli-guy-weed-whacker.bin'))); bg[8 * 16] ^= 0xff;      // ruin area 0 header -> area 1 (seq 3, byte1 = 1) is newest
    r = parseTrap(bg); ok(r.area === 1 && r.villain_id === 20 && r.villain === 'Sheep Creep' && r.evolved, 'F-3 REAL broccoli-guy dump area 1 (14 01) -> Sheep Creep evolved'); }
  const sc = fs.readFileSync(FX('real-trap-sheep-creep-oak-eagle.bin')), ss = fs.readFileSync(FX('real-trap-shield-shredder-oak-eagle.bin')), fresh = fs.readFileSync(FX('real-trap-fresh-emerald-energy.bin'));
  ok(trapWriteProblem(sc, ss) === null, 'REAL Sheep Creep -> Shield Shredder (same tag, later) accepted');
  ok(trapWriteProblem(ss, sc) !== null, 'REAL going back in time refused');
  ok(/identity/.test(trapWriteProblem(sc, fresh)), 'REAL different tag refused');
} else console.log('traps: real-dump checks SKIPPED (private fixtures not in export)');

// ---- server: saved traps, dedupe, write guard
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trap-')), PORT = 8990 + Math.floor(Math.random() * 100), B = `http://127.0.0.1:${PORT}`;
const dirs = { profiles: path.join(tmp, 'profiles'), data: path.join(tmp, 'data'), dumps: path.join(tmp, 'dumps') };
const J = (m, p, b) => fetch(B + p, { method: m, headers: b !== undefined ? { 'Content-Type': 'application/json' } : {}, body: b !== undefined ? JSON.stringify(b) : undefined }).then(async x => ({ s: x.status, j: await x.json().catch(() => ({})) }));
const sync = (id, body) => fetch(`${B}/api/portal/sync/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body }).then(async x => ({ s: x.status, j: await x.json() }));
(async () => {
  const srv = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: Object.assign({}, process.env, { PORT, HOST: '127.0.0.1', PROFILES_DIR: dirs.profiles, DATA_DIR: dirs.data, DUMPS_DIR: dirs.dumps }) });
  await new Promise(r => setTimeout(r, 900));
  try {
    const T = 'weed-whacker', master = buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 1, villain: 0 }] });
    let r = await fetch(`${B}/api/dumps?name=${T}.bin`, { method: 'POST', body: master }).then(x => x.json()); ok(r.results[0].status === 'stored' && r.results[0].matched, 'blank trap master ingested');
    const dumpFile = path.join(dirs.dumps, fs.readdirSync(dirs.dumps)[0]), baseHash = sha(fs.readFileSync(dumpFile));
    r = await J('GET', '/api/trap-templates'); const tpl = r.j.elements.life.find(x => x.id === T); ok(r.s === 200 && tpl && tpl.villain === null && tpl.trap_state === 'empty', 'trap templates list the master with "no villain"');
    await J('POST', '/api/profiles/7/save', { name: 'Scratch A' }); await J('POST', '/api/profiles/8/save', { name: 'Scratch B', confirm: true }); await J('POST', '/api/profiles/7/load');
    r = await J('GET', '/api/profiles/7/traps'); ok(r.s === 200 && r.j.traps.length === 0, 'no traps initially');
    r = await J('POST', '/api/slots/trap', { figureId: T }); ok(r.s === 200 && r.j.figure.villain === null && r.j.figure.trap_state === 'empty', 'TRAP slot shows empty trap');
    const cap1 = buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 1, villain: 0 }, { seq: 2, villain: 20 }] });
    r = await sync(T, cap1); ok(r.s === 200 && r.j.saved && r.j.trap_created && r.j.villain === 'Sheep Creep' && /^Weed Whacker #1$/.test(r.j.name), 'first write clones the template into a saved trap holding Sheep Creep');
    const tid = r.j.trap_id;
    ok(sha(fs.readFileSync(dumpFile)) === baseHash, 'master trap dump untouched');
    ok(sha(fs.readFileSync(path.join(dirs.profiles, 'slot_07', 'traps', tid + '.bin'))) === sha(cap1) && !fs.existsSync(path.join(dirs.profiles, 'slot_07', T + '.bin')), 'trap file under slot_07/traps/, no figure-style bin');
    r = await J('GET', '/api/slots'); ok(r.j.slots.trap.trapId === tid && r.j.slots.trap.villain && r.j.slots.trap.villain.name === 'Sheep Creep', 'TRAP slot shows the trapped villain');
    r = await sync(T, cap1); ok(r.j.saved && r.j.unchanged && !r.j.trap_created && r.j.trap_id === tid, 're-sent identical write: no new record');
    const cap2 = buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 3, villain: 20 }, { seq: 2, villain: 20 }] });
    r = await sync(T, cap2); ok(r.j.saved && !r.j.trap_created && r.j.trap_id === tid, 'rapid follow-up write updates in place');
    r = await J('GET', '/api/profiles/7/traps'); ok(r.j.traps.length === 1 && r.j.traps[0].villain === 'Sheep Creep', 'still exactly one saved trap');
    const served = await fetch(`${B}/api/dumps/${T}`); ok(served.headers.get('x-dump-source') === 'trap' && sha(Buffer.from(await served.arrayBuffer())) === sha(cap2), 're-read after write-back returns the saved trap bytes');
    const torn = Buffer.concat([cap2.subarray(0, 32), crypto.randomBytes(992)]);
    r = await sync(T, torn); ok(r.s === 200 && r.j.saved === false && /torn/.test(r.j.reason), 'torn write refused (200, saved:false)');
    r = await sync(T, buildTrapDump({ uid: Buffer.from([7, 7, 7, 7]), variant: 0x300a, areas: [{ seq: 9, villain: 13 }] })); ok(r.j.saved === false && /identity/.test(r.j.reason), 'foreign tag refused');
    r = await sync(T, buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 1, villain: 5 }, { seq: 2, villain: 5 }] })); ok(r.j.saved === false && /stale/.test(r.j.reason), 'stale (rolled back) write refused');
    const after = await fetch(`${B}/api/dumps/${T}`).then(x => x.arrayBuffer()); ok(sha(Buffer.from(after)) === sha(cap2), 'refused writes did not change the saved trap');
    r = await sync(T, Buffer.alloc(100)); ok(r.s === 400, 'wrong size rejected');
    // lost portal binding must not clone a second record
    await J('DELETE', '/api/slots/trap'); await J('POST', '/api/slots/trap', { figureId: T });
    r = await sync(T, cap2); ok(r.j.saved && !r.j.trap_created && r.j.trap_id === tid, 'unbound sync of the same trap reuses the saved record (no duplicate)');
    r = await J('GET', '/api/slots'); ok(r.j.slots.trap.trapId === tid, 'portal re-bound to the saved trap');
    r = await J('PATCH', `/api/profiles/7/traps/${tid}`, { name: 'Sheepy', favorite: true }); ok(r.s === 200 && r.j.trap.name === 'Sheepy' && r.j.trap.favorite && r.j.trap.custom_name, 'rename + favorite');
    for (const bad of ['<img src=x onerror=1>', '../x', 'a\u0000b']) { r = await J('PATCH', `/api/profiles/7/traps/${tid}`, { name: bad }); ok(r.s === 400, 'bad name rejected: ' + JSON.stringify(bad).slice(0, 24)); }
    r = await J('PATCH', `/api/profiles/7/traps/..%2f..`, { name: 'x' }); ok(r.s === 404 || r.s === 400, 'bad trap id rejected');
    r = await J('POST', `/api/profiles/7/traps/${tid}/duplicate`); ok(r.s === 201 && r.j.trap.id !== tid && r.j.trap.name === 'Sheepy (copy)' && r.j.trap.villain === 'Sheep Creep', 'duplicate -> independent copy');
    const dup = r.j.trap.id;
    r = await J('POST', `/api/profiles/7/traps/${dup}/load`); ok(r.s === 200 && r.j.figure.trapId === dup, 'load saved trap onto the portal');
    r = await sync(T, buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 4, villain: 13 }, { seq: 2, villain: 20 }] })); ok(r.j.trap_id === dup && !r.j.trap_created && r.j.villain === 'Shield Shredder', 'writes go to the loaded copy');
    r = await J('GET', '/api/profiles/7/traps'); const orig = r.j.traps.find(x => x.id === tid); ok(orig.villain === 'Sheep Creep' && r.j.traps.length === 2, 'original unchanged by copy writes');
    r = await J('POST', '/api/profiles/8/load'); ok(r.s === 200, 'switch to profile 8');
    r = await J('GET', '/api/profiles/8/traps'); ok(r.j.traps.length === 0, 'zero carry-over into profile 8');
    r = await J('GET', '/api/slots'); ok(!r.j.slots.trap || !r.j.slots.trap.trapId, 'portal no longer bound to profile-7 trap');
    r = await J('POST', `/api/profiles/7/traps/${tid}/load`); ok(r.s === 409, 'cannot load a trap of a non-active profile');
    r = await J('PATCH', `/api/profiles/8/traps/${tid}`, { favorite: false }); ok(r.s === 404, 'profile 8 cannot touch profile 7 trap');
    await J('POST', '/api/profiles/7/load');
    r = await J('PATCH', `/api/profiles/7/traps/${tid}`, { delete: true }); ok(r.s === 200 && !fs.existsSync(path.join(dirs.profiles, 'slot_07', 'traps', tid + '.bin')), 'delete removes file');
    r = await J('GET', '/api/profiles/7/traps'); ok(r.j.traps.length === 1, 'one trap left');
    r = await J('POST', '/api/profiles/9/save', { name: 'Snapshot' }); r = await J('GET', '/api/profiles/9/traps'); ok(r.j.traps.length === 1 && fs.readdirSync(path.join(dirs.profiles, 'slot_09', 'traps')).length === 1, 'save-as snapshots saved traps');
    // ref F-2: a fresh blank template shares the master uid: a new capture must not be matched to (and refused by) an advanced saved trap
    await J('POST', '/api/slots/trap', { figureId: T });
    r = await sync(T, buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 10, villain: 20 }, { seq: 9, villain: 13 }] })); ok(r.j.saved, 'F-2 setup: bound trap advanced to seq 10 (Sheep Creep)');
    const adv = r.j.trap_id, act = r.j.active_slot;
    await J('DELETE', '/api/slots/trap'); await J('POST', '/api/slots/trap', { figureId: T });      // blank template reloaded, binding lost
    r = await sync(T, buildTrapDump({ uid: UID, variant: 0x300a, areas: [{ seq: 1, villain: 0 }, { seq: 2, villain: 20 }] }));
    ok(r.j.saved === true && r.j.trap_created === true && r.j.trap_id !== adv && r.j.villain === 'Sheep Creep', 'F-2 fresh-template capture of the same villain at a lower seq saves as a NEW trap (not refused as stale)');
    r = await J('GET', `/api/profiles/${act}/traps`); ok(r.j.traps.find(x => x.id === adv), 'F-2 advanced trap untouched');
    await fetch(`${B}/api/dumps?name=spyro.bin`, { method: 'POST', body: require('../profiles').buildDump({ xp: 1000, gold: 1 }) });
    r = await sync('spyro', require('../profiles').buildDump({ xp: 1000, gold: 1 })); ok(r.j.saved && !r.j.trap, 'regular figure sync unaffected');
  } catch (e) { console.log('FAIL exception', e); fails++; }
  srv.kill(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'traps: ALL OK'); process.exit(fails ? 1 : 0);
})();
