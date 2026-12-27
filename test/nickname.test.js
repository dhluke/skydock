'use strict';
// Figure nickname decode: sanitising + profile entry plumbing (no server needed).
const assert = require('assert');
const profiles = require('../profiles');
const { buildDump, parseDump, parseName } = profiles;
const d = buildDump({ xp: 6000, gold: 5, seq: 2, uid: Buffer.from([1, 2, 3, 4]) });
const st = parseDump(d);
assert(st && typeof st.name === 'string', 'parseDump returns a string name');
assert.strictEqual(st.name, '', 'synthetic dump has no nickname (no noise shown)');
assert.strictEqual(parseName(Buffer.alloc(10), 0), '');
assert.strictEqual(parseName(d, 5), '');
// Inject an encrypted UTF-16LE nickname into area 0 (blocks 0x0A+0x0C) and read it back; hostile strings must be rejected.
const crypto = require('crypto');
const C = Buffer.concat([Buffer.from([0x20]), Buffer.from('Copyright (C) 2010 Activision. All Rights Reserved. ', 'latin1')]);
function withName(base, name) {
  const b = Buffer.from(base), raw = Buffer.alloc(32); Buffer.from(name, 'utf16le').copy(raw);
  [0x0a, 0x0c].forEach((blk, i) => {
    const k = crypto.createHash('md5').update(Buffer.concat([b.subarray(0, 0x20), Buffer.from([blk]), C])).digest();
    const c = crypto.createCipheriv('aes-128-ecb', k, null); c.setAutoPadding(false);
    Buffer.concat([c.update(raw.subarray(i * 16, i * 16 + 16)), c.final()]).copy(b, blk * 16);
  });
  return b;
}
assert.strictEqual(parseName(withName(d, 'Sparky'), 0), 'Sparky', 'nickname decoded');
assert.strictEqual(parseName(withName(d, '<img onerror=x>'), 0), '', 'markup rejected');
assert.strictEqual(parseName(withName(d, 'Bad\u0007name'), 0), '', 'control chars rejected');
assert.strictEqual(parseName(withName(d, ''), 0), '', 'empty -> catalog fallback');
// Real-game format (verified on a real Imaginator dump): single-byte ASCII, NUL padded, in block 0x0A (area 0) / 0x26 (area 1).
function withAscii(base, name, blk) {
  const b = Buffer.from(base), raw = Buffer.alloc(16); Buffer.from(name, 'latin1').copy(raw);
  const k = crypto.createHash('md5').update(Buffer.concat([b.subarray(0, 0x20), Buffer.from([blk]), C])).digest();
  const c = crypto.createCipheriv('aes-128-ecb', k, null); c.setAutoPadding(false);
  Buffer.concat([c.update(raw), c.final()]).copy(b, blk * 16);
  return b;
}
assert.strictEqual(parseName(withAscii(d, 'COWBOT', 0x0a), 0), 'COWBOT', 'real-format ASCII nickname (area 0)');
assert.strictEqual(parseName(withAscii(d, 'SPARKY 2', 0x26), 1), 'SPARKY 2', 'real-format ASCII nickname (area 1)');
assert.strictEqual(parseName(withAscii(d, 'ABCDEFGHIJKLMNOP', 0x0a), 0), 'ABCDEFGHIJKLMNOP', '16-char name fills the block');
assert.strictEqual(parseName(withAscii(d, '<b>x</b>', 0x0a), 0), '', 'ASCII markup rejected');
assert.strictEqual(parseName(withAscii(d, 'A\u0007B', 0x0a), 0), '', 'ASCII control chars rejected');
assert.strictEqual(parseName(withAscii(d, '', 0x0a), 0), '', 'empty ASCII -> fallback');
const full = buildDump({ xp: 4038, gold: 1447, seq: 3, uid: Buffer.from([1, 2, 3, 4]) });
assert.strictEqual(parseDump(withAscii(full, 'COWBOT', 0x0a)).name, 'COWBOT', 'parseDump uses the active area');
console.log('ALL PASS');
