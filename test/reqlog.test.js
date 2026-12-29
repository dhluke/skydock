'use strict';
const test = require('node:test'), assert = require('node:assert');
const { createLogStore, createReqLog, safePath, scrub } = require('../reqlog');
const mk = (m, h = {}) => ({ method: m, headers: h });
const res = (code, note) => ({ statusCode: code, skyNote: note, on(ev, f) { this.f = f; } });
const quiet = () => {};

test('safePath keeps slugs/uuids, masks everything else', () => {
  assert.equal(safePath('/api/portal/sync/lob-star'), '/api/portal/sync/lob-star');
  assert.equal(safePath('/api/x/tok%20en!'), '/api/x/:x');
});
test('scrub removes IPs, hostnames, bearer values and long token/hex runs but keeps ids', () => {
  const s = scrub('from 198.51.100.7:8787 host skydock.example.lan Bearer abcDEF123 key ' + 'a1'.repeat(20) + ' fig lob-star 123e4567-e89b-12d3-a456-426614174000');
  assert.doesNotMatch(s, /192|example|abcDEF|a1a1a1/); assert.match(s, /lob-star/); assert.match(s, /123e4567-e89b/);
});
test('request log: no query/headers/address, picow tagged, sync note kept, writes tagged', () => {
  const st = createLogStore({ log: quiet }), l = createReqLog({ store: st });
  const r = res(200, 'saved=true'); l.attach(mk('POST', { 'x-skydock-device': 'picow', 'x-api-key': 'SECRETKEY' }), r, new URL('http://x/api/portal/sync/lob-star?token=SECRET'));
  r.f(); const e = st.view().entries[0];
  assert.equal(e.tag, 'write'); assert.match(e.l, /^picow POST \/api\/portal\/sync\/lob-star 200 \d+ms saved=true$/); assert.doesNotMatch(JSON.stringify(e), /SECRET/);
});
test('saved=false and 4xx are errors; routine polls rate-limited; log endpoints not self-logged', () => {
  const st = createLogStore({ log: quiet }); let t = 0; const l = createReqLog({ store: st, now: () => t });
  const hit = (m, code, p, note) => { const r = res(code, note); l.attach(mk(m), r, new URL('http://x' + p)); r.f(); };
  hit('GET', 200, '/api/slots'); hit('GET', 200, '/api/slots'); hit('GET', 200, '/api/slots'); assert.equal(st.size(), 1);
  hit('POST', 200, '/api/portal/sync/a', 'saved=false reason=auto-save off'); hit('GET', 404, '/api/zzz'); hit('GET', 200, '/api/picow/logs'); hit('POST', 200, '/api/picow/log');
  const v = st.view().entries; assert.equal(v.length, 3); assert.equal(v[1].lvl, 'err'); assert.equal(v[2].lvl, 'err');
  t = 31000; hit('GET', 200, '/api/slots'); assert.match(st.view().entries[3].l, /\+2 similar/);
});
test('pico batch: counters kept apart, tags parsed, control chars stripped, errors flagged', () => {
  const st = createLogStore({ log: quiet });
  const n = st.ingestPico('#c fw=x up=1s Q=3\n1 100 hid: unhandled 0x2a n=32\n2 150 sync: s0 lob-star http=200\n3 160 load: s0 x FAIL\x1b[0m http=-1\n');
  const v = st.view(); assert.equal(n, 3); assert.equal(v.counters, 'fw=x up=1s Q=3');
  assert.deepEqual(v.entries.map(e => [e.tag, e.lvl]), [['hid', 'err'], ['sync', 'info'], ['load', 'err']]); assert.ok(!v.entries.some(e => /\x1b/.test(e.l)));
});
test('store is capped, view(since) is incremental, clear empties', () => {
  const st = createLogStore({ cap: 5, log: quiet }); for (let i = 0; i < 12; i++) st.add('server', 'req', 'e' + i);
  assert.equal(st.size(), 5); const v = st.view({ since: 10 }); assert.deepEqual(v.entries.map(e => e.id), [11, 12]); st.clear(); assert.equal(st.size(), 0);
});
