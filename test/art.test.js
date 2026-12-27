'use strict';
// ref art upload tests (needs optional sharp). node test/art.test.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
let sharp; try { sharp = require('sharp'); } catch { console.log('SKIP art tests: sharp not installed'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-'));
const base = { spyro: { name: 'Spyro', element: 'magic', category: 'skylander', image: '/assets/images/characters/spyro.png' } };
const art = require('../art')({ dataDir: dir, base, find: id => ({ spyro: { id: 'spyro', name: 'Spyro', element: 'magic', category: 'skylander' }, 'pop-fizz': { id: 'pop-fizz', name: 'Pop Fizz', element: 'magic', category: 'skylander' } })[id] });
const mk = (w, h, fmt) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } })[fmt]().toBuffer();
const rej = async (p, code, re) => { try { await p; } catch (e) { assert.strictEqual(e.code, code, e.message); if (re) assert(re.test(e.message), e.message); return; } assert.fail('expected rejection ' + code); };
(async () => {
  for (const [fmt, w, h] of [['png', 500, 250], ['jpeg', 640, 640], ['webp', 100, 400]]) {
    const r = await art.ingest('spyro', await mk(w, h, fmt));
    assert.strictEqual(r.width, 300); assert.strictEqual(r.image, '/assets/custom/spyro.png');
    const out = fs.readFileSync(path.join(dir, 'art', 'spyro.png')), m = await sharp(out).metadata();
    assert.strictEqual(m.format, 'png'); assert.strictEqual(m.width, 300); assert.strictEqual(m.height, 300); assert(m.hasAlpha); assert(!m.exif);
  }
  assert.strictEqual(art.merged().spyro.image, '/assets/custom/spyro.png'); assert.strictEqual(art.merged().spyro.source, 'ui-upload'); assert.strictEqual(base.spyro.image, '/assets/images/characters/spyro.png');
  assert.strictEqual(art.counts().uploaded, 1);
  assert(fs.existsSync(path.join(dir, 'art', 'manifest.json.bak')));
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'art')).filter(f => f.includes('.tmp-')), []);
  // EXIF stripped + orientation applied
  const ex = await sharp(await mk(400, 200, 'jpeg')).withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret' } } }).jpeg().toBuffer();
  await art.ingest('pop-fizz', ex); const pm = await sharp(path.join(dir, 'art', 'pop-fizz.png')).metadata(); assert(!pm.exif);
  // rejections
  await rej(art.ingest('../../etc/passwd', await mk(64, 64, 'png')), 400);
  await rej(art.ingest('spyro/../x', await mk(64, 64, 'png')), 400);
  await rej(art.ingest('SPYRO', await mk(64, 64, 'png')), 400);
  await rej(art.ingest('nope-figure', await mk(64, 64, 'png')), 404);
  await rej(art.ingest('spyro', Buffer.from('GIF89a........................')), 415);
  await rej(art.ingest('spyro', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), 415);
  await rej(art.ingest('spyro', Buffer.alloc(0)), 400);
  await rej(art.ingest('spyro', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100, 1)])), 422);   // magic ok, body corrupt
  await rej(art.ingest('spyro', Buffer.alloc(art.limits.max_bytes + 1, 0x89)), 413);
  assert.strictEqual(art.file('constructor'), null); assert.strictEqual(art.file('__proto__'), null);
  await rej(art.ingest('spyro', await mk(16, 16, 'png')), 422);
  const big = await sharp({ create: { width: 4200, height: 4200, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();   // 17.6 MP, tiny file: decompression bomb
  assert(big.length < art.limits.max_bytes); await rej(art.ingest('spyro', big), 422);
  assert.strictEqual(art.counts().uploaded, 2);
  assert.strictEqual(art.file('../x'), null); assert.strictEqual(art.file('nope'), null);
  console.log('art tests OK');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
