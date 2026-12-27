// ref: Battle Class metadata (figure-meta.json 'bc') sanity.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const pub = path.join(__dirname, '..', 'public');
const meta = JSON.parse(fs.readFileSync(path.join(pub, 'figure-meta.json'), 'utf8')), lib = JSON.parse(fs.readFileSync(path.join(pub, 'library.json'), 'utf8'));
const CLASSES = ['bazooker','bowslinger','brawler','knight','ninja','quickshot','sentinel','smasher','sorcerer','swashbuckler'];
test('bc values are known classes and only on Imaginators senseis', () => {
  const ids = new Map(lib.map(x => [x.id, x]));
  for (const [id, m] of Object.entries(meta)) if ('bc' in m) { assert.ok(CLASSES.includes(m.bc), id); assert.equal(ids.get(id).category, 'sensei', id); }
});
test('every class has senseis; older figures have none', () => {
  for (const c of CLASSES) assert.ok(Object.values(meta).some(m => m.bc === c), c);
  assert.ok(!('bc' in (meta['spyro'] || {})));
  assert.equal(meta['crash-bandicoot'].bc, 'brawler'); assert.equal(meta['pain-yatta'].bc, 'smasher'); assert.equal(meta['egg-bomber-air-strike'].bc, 'brawler');
});
