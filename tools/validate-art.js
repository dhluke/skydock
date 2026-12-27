#!/usr/bin/env node
'use strict';
// Read-only art validator: node tools/validate-art.js [assets-dir]
// Checks assets/manifest.json against files on disk (PNG magic, size, dimensions, id rules, path containment). Never writes.
const fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets'));
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/, MAX = 1048576, MIN_PX = 128, MAX_PX = 1024;
const ELEMENTS = new Set('magic tech water fire earth air life undead light dark'.split(' '));
let errs = 0, warns = 0; const bad = (m) => { errs++; console.log('ERROR', m); }, warn = (m) => { warns++; console.log('warn ', m); };
let m; try { m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')); } catch (e) { console.error('cannot read manifest.json:', e.message); process.exit(2); }
if (!m || typeof m !== 'object' || Array.isArray(m)) { console.error('manifest.json must be a JSON object keyed by figure id'); process.exit(2); }
const imgRoot = path.join(root, 'images') + path.sep;
let realImg; try { realImg = fs.realpathSync(path.join(root, 'images')) + path.sep; } catch { console.error('assets/images missing'); process.exit(2); }
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function check(id, url, what) {
  if (typeof url !== 'string' || !/^\/assets\/images\/(characters|elements)\/[A-Za-z0-9_-]+\.png$/.test(url) || url.includes('..')) return bad(`${id}: ${what} "${String(url).slice(0, 80)}" must match /assets/images/<path>.png (no "..")`);
  const f = path.resolve(root, url.slice('/assets/'.length));
  if (!f.startsWith(imgRoot)) return bad(`${id}: ${what} escapes assets/images`);
  let ls; try { ls = fs.lstatSync(f); } catch { return bad(`${id}: ${what} missing file ${url}`); }
  if (ls.isSymbolicLink()) return bad(`${id}: ${url} is a symlink (not allowed)`);
  if (!ls.isFile()) return bad(`${id}: ${url} is not a regular file`);
  let real; try { real = fs.realpathSync(f); } catch { return bad(`${id}: ${url} unreadable`); }
  if (!real.startsWith(realImg)) return bad(`${id}: ${url} resolves outside assets/images`);
  const fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const b = Buffer.alloc(32), n = fs.readSync(fd, b, 0, 32, 0);
    if (n < 24 || !b.subarray(0, 8).equals(SIG) || b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') return bad(`${id}: ${url} is not a valid PNG header`);
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    if (ls.size > MAX) bad(`${id}: ${url} is ${ls.size} bytes (max ${MAX})`);
    if (w < MIN_PX || h < MIN_PX || w > MAX_PX || h > MAX_PX) bad(`${id}: ${url} is ${w}x${h} (allowed ${MIN_PX}-${MAX_PX} px)`);
    else if (Math.abs(w - h) / Math.max(w, h) > 0.25) warn(`${id}: ${url} is ${w}x${h}, not close to square`);
    else if (ls.size > 204800 && what === 'image') warn(`${id}: ${url} is ${(ls.size / 1024) | 0} KB (recommended <= 200 KB)`);
  } finally { fs.closeSync(fd); }
}
for (const [id, e] of Object.entries(m)) {
  if (!ID_RE.test(id)) { bad(`key "${id.slice(0, 40)}" violates ${ID_RE}`); continue; }
  if (!e || typeof e !== 'object') { bad(`${id}: entry is not an object`); continue; }
  if (!e.name) warn(`${id}: no name`);
  if (e.element && !ELEMENTS.has(e.element)) bad(`${id}: unknown element "${e.element}"`);
  if (e.image) check(id, e.image, 'image'); else if (!e.fallbackElementIcon) bad(`${id}: neither image nor fallbackElementIcon`);
  if (e.fallbackElementIcon) check(id, e.fallbackElementIcon, 'fallbackElementIcon');
}
for (const el of ELEMENTS) check('element-icon', `/assets/images/elements/${el}.png`, 'icon');
console.log(`${Object.keys(m).length} entries, ${errs} errors, ${warns} warnings`); process.exit(errs ? 1 : 0);
