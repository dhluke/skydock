'use strict';  // ref: parser against REAL tag images (not buildDump round-trips, which can't catch a wrong key)
const fs = require('fs'), path = require('path'), assert = require('assert');
const { parseDump } = require('../profiles');
if (!fs.existsSync(path.join(__dirname, 'fixtures', 'real-spyro-master.bin'))) { console.log('parse-real: SKIPPED (real fixtures not in export)'); process.exit(0); }
const rd = n => fs.readFileSync(path.join(__dirname, 'fixtures', n));
let r = parseDump(rd('real-crash-lv3.bin'));
assert.deepStrictEqual([r.level, r.xp, r.gold, r.area], [3, 3147, 784, 0], 'Crash Bandicoot = Lv3');
r = parseDump(rd('real-spyro-master.bin'));
assert.deepStrictEqual([r.level, r.xp, r.gold], [1, 0, 0], 'untouched Spyro master = Lv1 / 0 gold');
r = parseDump(rd('real-flameslinger.bin'));
assert.deepStrictEqual([r.level, r.xp, r.gold, r.area], [1, 184, 283, 1], 'Flameslinger: newer area (1) wins');
console.log('parse-real: OK');
