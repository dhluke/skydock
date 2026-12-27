'use strict';
// Local-only: map assets/images/characters/* to public/library.json figures; write assets/manifest.json + mapping_report.json.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..'), A = path.join(root, 'assets'), CH = path.join(A, 'images', 'characters');
const lib = JSON.parse(fs.readFileSync(path.join(root, 'public/library.json'), 'utf8'));
const old0 = JSON.parse(fs.readFileSync(path.join(A, 'manifest.json'), 'utf8')); const old = old0.figures || old0;
const EXT = /\.(png|jpe?g|webp)$/i;
const files = fs.readdirSync(CH).filter(f => EXT.test(f) && !f.startsWith('_'));
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’`]/g, '').replace(/&/g, ' and ')
  .replace(/\(([^)]*)\)/g, ' $1 ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const byId = new Map(), bySlug = new Map();
for (const f of files) { byId.set(f.replace(EXT, ''), f); const s = slug(f.replace(EXT, '')); (bySlug.get(s) || bySlug.set(s, []).get(s)).push(f); }
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(CH, f))).digest('hex');
const SAFE = /^\/assets\/images\/characters\/[A-Za-z0-9._-]+$/;
const out = {}, rep = { total: lib.length, matched: 0, exactId: 0, alias: 0, missing: [], ambiguous: [], duplicateImageContent: [], unusedFiles: [] };
const used = new Set();
for (const f of lib) {
  let file = byId.get(f.id), how = 'exact';
  if (!file) {
    const c = bySlug.get(slug(f.id)) || bySlug.get(slug(f.name)) || [];
    if (c.length === 1) { file = c[0]; how = 'alias'; } else if (c.length > 1) rep.ambiguous.push({ id: f.id, candidates: c });
  }
  const image = file && SAFE.test('/assets/images/characters/' + file) ? '/assets/images/characters/' + file : null;
  if (image) { used.add(file); rep.matched++; how === 'exact' ? rep.exactId++ : rep.alias++; } else rep.missing.push(f.id);
  out[f.id] = { name: f.name, element: f.element, category: f.category, image, fallbackElementIcon: `/assets/images/elements/${f.element}.png` };
  if (old[f.id]?.source) out[f.id].source = old[f.id].source;
}
rep.unusedFiles = files.filter(f => !used.has(f));
const h = new Map(); for (const f of files) { const k = hash(f); (h.get(k) || h.set(k, []).get(k)).push(f); }
rep.duplicateImageContent = [...h.values()].filter(v => v.length > 1);
fs.writeFileSync(path.join(A, 'manifest.json'), JSON.stringify(out, null, 1) + '\n');
fs.writeFileSync(path.join(A, 'mapping_report.json'), JSON.stringify(rep, null, 1) + '\n');
console.log(JSON.stringify({ total: rep.total, matched: rep.matched, exactId: rep.exactId, alias: rep.alias, missing: rep.missing.length, ambiguous: rep.ambiguous.length, dupGroups: rep.duplicateImageContent.length, unused: rep.unusedFiles }));
