'use strict';
// ref batch art import tests (needs optional sharp). node test/art-batch.test.js
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), assert = require('assert');
let sharp; try { sharp = require('sharp'); } catch { console.log('SKIP art batch tests: sharp not installed'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artb-'));
const lib = [['spyro', 'Spyro'], ['pop-fizz', 'Pop Fizz'], ['trigger-happy', 'Trigger Happy'], ['dupe-a', 'Twin Star'], ['dupe-b', 'Twin Star'], ['gill-grunt', "Gill Grunt"]]
  .map(([id, name]) => ({ id, name, element: 'magic', category: 'skylander' }));
const art = require('../art')({ dataDir: dir, base: {}, find: id => lib.find(f => f.id === id), all: () => lib });
const mk = (w, h, fmt = 'png') => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } })[fmt]().toBuffer();
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const memo = new Map(), crc = b => { if (memo.has(b)) return memo.get(b); const v = crc0(b); memo.set(b, v); return v; }, crc0 = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const dmemo = new Map();
function zip(files, { claimSize } = {}) {                       // [name, Buffer, deflate?]; claimSize forges the declared uncompressed size
  const loc = [], cen = []; let off = 0;
  for (const [name, data, def] of files) {
    const nb = Buffer.from(name), body = def ? (dmemo.get(data) || (dmemo.set(data, zlib.deflateRawSync(data)), dmemo.get(data))) : data, usz = claimSize || data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(def ? 8 : 0, 8); lh.writeUInt32LE(crc(data), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(usz, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(def ? 8 : 0, 10); ch.writeUInt32LE(crc(data), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(usz, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    loc.push(lh, nb, body); cen.push(ch, nb); off += 30 + nb.length + body.length;
  }
  const c = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(c.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, c, e]);
}
const by = (r, name) => r.items.find(i => i.name === name);
const rej = async (p, code) => { try { await p; } catch (e) { assert.strictEqual(e.code, code, e.message); return; } assert.fail('expected ' + code); };
(async () => {
  const good = await mk(400, 400), wide = await mk(500, 250, 'jpeg'), small = await mk(64, 64, 'webp');
  const z = zip([['Spyro.png', good], ['pop_fizz.JPG', wide, true], ['Trigger Happy.webp', small], ['nobody.png', good], ['twin-star.png', good], ['notes.txt', Buffer.from('hi')],
    ['../../evil.png', good], ['/abs/gill-grunt.png', good], ['C:\\x\\gill-grunt.png', good], ['__MACOSX/._spyro.png', good], ['gill-grunt.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)])]]);
  // dry run: no writes
  let r = await art.batch(z, { dry: true });
  assert.strictEqual(art.counts().uploaded, 0); assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'art')).filter(f => f.endsWith('.png') || f.includes('.tmp')), []);
  assert.strictEqual(by(r, 'Spyro.png').status, 'ready'); assert.strictEqual(by(r, 'Spyro.png').id, 'spyro');
  assert.strictEqual(by(r, 'pop_fizz.JPG').id, 'pop-fizz'); assert(by(r, 'pop_fizz.JPG').warnings.some(w => /not square/.test(w)));
  assert(by(r, 'Trigger Happy.webp').warnings.some(w => /upscaled/.test(w)));
  assert.strictEqual(by(r, 'nobody.png').status, 'needs-selection');
  const tw = by(r, 'twin-star.png'); assert.strictEqual(tw.status, 'needs-selection'); assert.deepStrictEqual(tw.candidates.map(c => c.id).sort(), ['dupe-a', 'dupe-b']);
  assert.strictEqual(by(r, 'notes.txt').status, 'rejected');
  assert(r.items.filter(i => i.status === 'rejected' && /unsafe path/.test(i.reason)).length === 3);   // traversal, absolute, drive letter
  assert.strictEqual(by(r, 'gill-grunt.png').status, 'rejected'); assert.strictEqual(r.counts.skipped, 1);   // __MACOSX skipped silently; corrupt PNG rejected
  assert.strictEqual(r.counts.ok, 3);
  // commit: partial batch, one manifest write, per-item statuses
  r = await art.batch(z, { dry: false });
  assert.strictEqual(r.counts.ok, 3); assert.strictEqual(by(r, 'Spyro.png').status, 'stored'); assert.strictEqual(r.art.uploaded, 3);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'art', 'manifest.json'), 'utf8')); assert.deepStrictEqual(Object.keys(m).sort(), ['pop-fizz', 'spyro', 'trigger-happy']);
  assert(!fs.existsSync(path.join(dir, 'evil.png')) && !fs.existsSync(path.join(dir, '..', 'evil.png')));
  for (const id of Object.keys(m)) { const meta = await sharp(path.join(dir, 'art', id + '.png')).metadata(); assert.strictEqual(meta.width, 300); assert.strictEqual(meta.height, 300); assert(meta.hasAlpha); assert(!meta.exif); }
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'art')).filter(f => f.includes('.tmp')), []);
  // re-run replaces; user selection (map) resolves unmatched/ambiguous; conflicts never resolve silently
  r = await art.batch(zip([['Spyro.png', good], ['nobody.png', good], ['twin-star.png', good]]), { dry: false, map: { 'nobody.png': 'gill-grunt', 'twin-star.png': 'dupe-b' } });
  assert.strictEqual(by(r, 'Spyro.png').status, 'replaced'); assert.strictEqual(by(r, 'nobody.png').id, 'gill-grunt'); assert.strictEqual(by(r, 'twin-star.png').id, 'dupe-b'); assert.strictEqual(art.counts().uploaded, 5);
  r = await art.batch(zip([['a/spyro.png', good], ['b/Spyro.png', good]]), { dry: false });
  assert(r.items.every(i => i.status === 'needs-selection')); assert.strictEqual(r.counts.ok, 0);
  r = await art.batch(zip([['x.png', good]]), { dry: false, map: { 'x.png': '../../etc' } }); assert.strictEqual(by(r, 'x.png').status, 'rejected');
  r = await art.batch(zip([['x.png', good]]), { dry: false, map: { 'x.png': 'no-such-figure' } }); assert.strictEqual(by(r, 'x.png').status, 'rejected');
  // oversized entry (forged header) and real decompression bomb
  r = await art.batch(zip([['spyro.png', good]], { claimSize: 9 * 1024 * 1024 }), { dry: true }); assert.strictEqual(r.items[0].status, 'rejected'); assert(/too large/.test(r.items[0].reason));
  r = await art.batch(zip([['spyro.png', Buffer.alloc(20 * 1024 * 1024, 0), true]]), { dry: true }); assert.strictEqual(r.items[0].status, 'rejected');
  r = await art.batch(zip([['spyro.png', await mk(16, 16)], ['pop-fizz.png', Buffer.from('GIF89a' + 'x'.repeat(40))]]), { dry: true }); assert(r.items.every(i => i.status === 'rejected'));
  // ref F-1: the total-inflated cap is charged for every inflated entry, and unwanted entries are never inflated
  const bomb = Buffer.alloc(art.limits.max_bytes, 0);
  const zJunk = zip(Array.from({ length: 140 }, (_, i) => [i % 2 ? '__MACOSX/._a' + i + '.png' : 'junk' + i + '.txt', bomb, true])), t0 = Date.now();
  r = await art.batch(zJunk, { dry: true });
  assert(Date.now() - t0 < 3000, 'unwanted entries must not be inflated'); assert.strictEqual(r.counts.skipped, 70); assert.strictEqual(r.counts.rejected, 70);
  r = await art.batch(zip(Array.from({ length: 140 }, (_, i) => ['big' + i + '.png', bomb, true])), { dry: true });
  assert.strictEqual(r.truncated, true); assert(r.items.length <= 13, 'stopped at the 96 MB cap'); assert(/cap reached/.test(r.items[r.items.length - 1].reason));
  r = await art.batch(zip(Array.from({ length: 140 }, (_, i) => ['f' + i + '.png', bomb, true]), { claimSize: 1 }), { dry: true });   // forged tiny declared size
  assert.strictEqual(r.truncated, false); assert(r.items.every(i => i.status === 'rejected'));
  // ref F-2/F-3: a failed commit keeps the previous PNG bytes and leaks no filesystem path; no temp left behind
  const mf = path.join(dir, 'art', 'manifest.json'), spy = path.join(dir, 'art', 'spyro.png'), oldBytes = fs.readFileSync(spy);
  fs.renameSync(mf, mf + '.keep'); fs.mkdirSync(mf);                              // manifest write will fail (rename onto a directory)
  try { await rej(art.batch(zip([['spyro.png', await mk(320, 320, 'jpeg')], ['gill-grunt.png', good]]), { dry: false }), 500); }
  finally { fs.rmdirSync(mf); fs.renameSync(mf + '.keep', mf); }
  assert(oldBytes.equals(fs.readFileSync(spy))); assert(!fs.existsSync(path.join(dir, 'art', 'gill-grunt.png')) || art.counts().uploaded === 5);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'art')).filter(f => f.includes('.tmp')), []);
  // whole-archive failures: nothing written
  const before = fs.readFileSync(path.join(dir, 'art', 'manifest.json'), 'utf8');
  await rej(art.batch(Buffer.from('not a zip at all, definitely not a zip'), { dry: false }), 415);
  await rej(art.batch(Buffer.alloc(art.limits.batch_zip_bytes + 1), { dry: false }), 413);
  await rej(art.batch(Buffer.alloc(0), { dry: false }), 400);
  await rej(art.batch(z.subarray(0, z.length - 40), { dry: false }), 422);                               // truncated central directory
  await rej(art.batch(zip(Array.from({ length: art.limits.batch_entries + 1 }, (_, i) => ['f' + i + '.png', Buffer.alloc(4)])), { dry: false }), 422);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'art', 'manifest.json'), 'utf8'), before);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'art')).filter(f => f.includes('.tmp')), []);
  console.log('art batch tests OK');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
