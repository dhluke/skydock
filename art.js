'use strict';
// ref: in-UI character-art upload. No AI: magic-byte sniffing, bounded decode, EXIF strip, deterministic fit to 300x300 PNG.
// Writes ONLY under <dataDir>/art (the app tree and assets/ stay read-only). Overlay manifest: <dataDir>/art/manifest.json, merged over assets/manifest.json.
// Image engine: `sharp` (optional dependency, node_modules/). Without it the endpoint answers 503 and everything else keeps working.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { zipEntries } = require('./dumps');   // ref: shared bounded zip reader (no zip64/encryption, entry-count + per-entry caps)

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_BYTES = 8 * 1024 * 1024;          // upload body cap
const MAX_INPUT_PX = 16e6;                  // decompression-bomb guard (width*height), checked from the header before decoding
const MAX_SIDE = 8192;                      // per-side header cap
const MIN_SIDE = 32;
const OUT = 300;                            // canonical size from ART_ASSETS.md
const MAX_OUT_BYTES = 1048576;              // ART_ASSETS.md hard limit
const URL_PREFIX = '/assets/custom/';
const MAX_BATCH_ZIP = 32 * 1024 * 1024;     // ref: batch archive cap
const MAX_BATCH_ENTRIES = 150;              // entries read from an archive (more is refused outright)
const MAX_BATCH_INFLATED = 96 * 1024 * 1024;// total bytes decompressed per batch (zip-bomb guard)
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const slugOf = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function sniff(b) {                         // magic bytes decide the format; extension / Content-Type are never trusted
  if (b.length >= 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 16 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
const err = (code, msg) => Object.assign(new Error(msg), { code });

module.exports = function init({ dataDir, base, find, all }) {
  const dir = path.join(dataDir, 'art');
  const mfile = path.join(dir, 'manifest.json');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let sharp = null; try { sharp = require('sharp'); sharp.cache(false); sharp.concurrency(1); } catch {}

  let overlay = Object.create(null);
  try { const j = JSON.parse(fs.readFileSync(mfile, 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) for (const k of Object.keys(j)) overlay[k] = j[k]; } catch {}
  // keep only well-formed overlay rows (id allowlist, fixed URL shape, file present)
  for (const id of Object.keys(overlay)) {
    const e = overlay[id];
    if (!ID_RE.test(id) || !e || e.image !== URL_PREFIX + id + '.png' || !fs.existsSync(path.join(dir, id + '.png'))) delete overlay[id];
  }
  const merged = () => Object.assign({}, base, overlay);   // overlay has a null prototype; ids are own keys only       // overlay wins; base is never written
  const counts = () => { const m = merged(); return { manifest_entries: Object.keys(m).length, uploaded: Object.keys(overlay).length }; };

  const writeAtomic = (file, data) => {
    const tmp = file + '.tmp-' + crypto.randomBytes(6).toString('hex');
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, file); }
    catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  };

  let chain = Promise.resolve();            // serialise writers
  const lock = fn => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };

  // validate only (no resize): returns { kind, w, h }; throws coded errors
  async function check(buf) {
    if (!sharp) throw err(503, 'image engine (sharp) is not installed on this server');
    if (!Buffer.isBuffer(buf) || !buf.length) throw err(400, 'empty upload');
    if (buf.length > MAX_BYTES) throw err(413, `file too large (max ${MAX_BYTES / 1048576} MB)`);
    const kind = sniff(buf); if (!kind) throw err(415, 'not a PNG, JPEG or WebP image (file signature check failed)');
    let meta;
    try { meta = await sharp(buf, { limitInputPixels: MAX_INPUT_PX, failOn: 'error' }).metadata(); } catch { throw err(422, 'image could not be read (corrupt or too large)'); }
    if (meta.format !== kind) throw err(415, 'file signature and image data disagree');
    const w = meta.width, hgt = meta.height;
    if (!w || !hgt || w > MAX_SIDE || hgt > MAX_SIDE || w * hgt > MAX_INPUT_PX) throw err(413, `image dimensions too large (max ${MAX_SIDE} px per side, ${MAX_INPUT_PX / 1e6} MP)`);
    if (w < MIN_SIDE || hgt < MIN_SIDE) throw err(422, `image too small (min ${MIN_SIDE} px per side)`);
    return { kind, w, h: hgt };
  }
  async function render(buf) {
    let png;
    try {
      png = await sharp(buf, { limitInputPixels: MAX_INPUT_PX, failOn: 'error', animated: false })
        .rotate()                                                   // bake in EXIF orientation, then metadata is dropped (sharp strips by default)
        .resize(OUT, OUT, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, withoutEnlargement: false })
        .ensureAlpha().png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
    } catch { throw err(422, 'image could not be processed'); }
    if (png.length > MAX_OUT_BYTES) throw err(422, 'processed image exceeds 1 MB');
    return png;
  }

  async function ingest(id, buf) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw err(400, 'invalid figure id');
    const fig = find(id); if (!fig) throw err(404, 'unknown figure id');
    const { kind } = await check(buf); const png = await render(buf);
    return lock(() => {
      const file = path.join(dir, id + '.png');                     // path comes from the allowlisted id only, never from the upload
      const hadOld = fs.existsSync(file);
      if (hadOld) { try { fs.copyFileSync(file, file + '.bak'); } catch {} }
      writeAtomic(file, png);
      const b = base[id] || {};
      const next = Object.assign(Object.create(null), overlay, { [id]: {
        name: b.name || fig.name || id, element: b.element || fig.element, category: b.category || fig.category,
        image: URL_PREFIX + id + '.png', fallbackElementIcon: b.fallbackElementIcon || (fig.element ? `/assets/images/elements/${fig.element}.png` : undefined),
        source: 'ui-upload', updated: new Date().toISOString() } });
      if (fs.existsSync(mfile)) { try { fs.copyFileSync(mfile, mfile + '.bak'); } catch {} }
      writeAtomic(mfile, JSON.stringify(next, null, 1));
      overlay = next;
      return { id, image: URL_PREFIX + id + '.png', width: OUT, height: OUT, bytes: png.length, from: kind, replaced: hadOld, sha256: crypto.createHash('sha256').update(png).digest('hex').slice(0, 16), art: counts() };
    });
  }


  // ---- ref batch / ZIP import. Filenames only ever MATCH figures (never become paths); targets come from the allowlisted id.
  // Deterministic matching: exact figure id, else exactly one figure whose name slugs the same. Zero or several candidates => "needs-selection" (never guessed).
  const entryName = raw => {
    const p = String(raw).replace(/\\/g, '/');
    if (!p || p.length > 255 || /[\x00-\x1f\x7f]/.test(p) || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
    const segs = p.split('/'); if (segs.some(x => x === '..')) return null;                 // zip-slip / traversal
    const b = segs[segs.length - 1]; if (!b || b.length > 128) return null;
    const ext = path.extname(b).toLowerCase(); return { base: b, ext, stem: b.slice(0, b.length - ext.length) };
  };
  const matchIndex = () => {
    const byId = new Map(), byName = new Map();
    for (const f of (all ? all() : [])) {
      if (!f || !ID_RE.test(f.id)) continue; byId.set(f.id, f);
      if (!/-copy\d+$/.test(f.id) && f.name) { const k = slugOf(f.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(f.id); }
    }
    return { byId, byName };
  };
  const matchStem = (ix, stem) => {
    const raw = String(stem).trim().toLowerCase(), s = slugOf(stem);
    if (ix.byId.has(raw)) return { id: raw }; if (ix.byId.has(s)) return { id: s };
    const c = ix.byName.get(s); if (c && c.length === 1) return { id: c[0] };
    return c ? { candidates: c.slice(0, 8) } : {};
  };
  const shown = s => String(s).replace(/[^\p{L}\p{N} ._()'-]/gu, '_').slice(0, 64);

  async function batch(zbuf, { dry = true, map = {} } = {}) {
    if (!sharp) throw err(503, 'image engine (sharp) is not installed on this server');
    if (!Buffer.isBuffer(zbuf) || zbuf.length < 22) throw err(400, 'empty or invalid archive');
    if (zbuf.length > MAX_BATCH_ZIP) throw err(413, `archive too large (max ${MAX_BATCH_ZIP / 1048576} MB)`);
    if (zbuf.readUInt32LE(0) !== 0x04034b50 && zbuf.readUInt32LE(0) !== 0x06054b50) throw err(415, 'not a ZIP archive');
    const ix = matchIndex(), items = [], temps = [];
    let skipped = 0, truncated = false;
    const figName = id => { const f = ix.byId.get(id); return f ? f.name : undefined; };
    const wanted = name => { const n = entryName(name); return !!n && !/^__MACOSX\//.test(String(name)) && !n.base.startsWith('.') && IMG_EXT.has(n.ext); };   // everything else is never inflated
    const cleanup = () => { for (const t of temps) { try { fs.unlinkSync(t); } catch {} } temps.length = 0; };
    try {
      try {
        for (const en of zipEntries(zbuf, MAX_BYTES, MAX_BATCH_ENTRIES, MAX_BATCH_INFLATED, wanted)) {
          const nm = entryName(en.name), it = { name: shown(nm ? nm.base : String(en.name).slice(0, 24)), key: String(en.name).slice(0, 255) };
          if (!nm) { items.push(Object.assign(it, { status: 'rejected', reason: 'unsafe path in archive' })); continue; }
          if (/^__MACOSX\//.test(String(en.name)) || nm.base.startsWith('.')) { skipped++; continue; }     // OS metadata
          if (!IMG_EXT.has(nm.ext)) { items.push(Object.assign(it, { status: 'rejected', reason: 'not a PNG/JPG/WebP file name' })); continue; }
          if (en.err) { items.push(Object.assign(it, { status: 'rejected', reason: en.err })); if (en.capped) { truncated = true; break; } continue; }
          let target;
          if (Object.hasOwn(map, en.name)) { const mid = map[en.name]; target = typeof mid === 'string' && ix.byId.has(mid) ? { id: mid } : { bad: true }; }
          else target = matchStem(ix, nm.stem);
          if (target.bad) { items.push(Object.assign(it, { status: 'rejected', reason: 'unknown figure id selected' })); continue; }
          if (!target.id) {
            items.push(Object.assign(it, { status: 'needs-selection', reason: target.candidates ? 'filename matches several figures' : 'no figure matches this filename',
              candidates: target.candidates ? target.candidates.map(id => ({ id, name: figName(id) })) : undefined })); continue;
          }
          let info;
          try { info = await check(en.data); } catch (e) { items.push(Object.assign(it, { status: 'rejected', id: target.id, figure: figName(target.id), reason: e.message })); continue; }
          it.id = target.id; it.figure = figName(target.id); it.size = `${info.w}×${info.h}`; it.status = 'ready'; it.warnings = [];
          if (info.w < OUT || info.h < OUT) it.warnings.push(`small source (${info.w}×${info.h}) will be upscaled to ${OUT}×${OUT}`);
          if (info.w !== info.h) it.warnings.push('not square: fitted with transparent padding');
          if (!dry) {                                                    // render to a private temp file now so no image buffers pile up; commit happens once, below
            try { const png = await render(en.data); const t = path.join(dir, '.batch-' + crypto.randomBytes(8).toString('hex') + '.tmp'); fs.writeFileSync(t, png, { mode: 0o600, flag: 'wx' }); temps.push(t); it._tmp = t; it.bytes = png.length; }
            catch (e) { it.status = 'rejected'; it.reason = typeof e.code === 'number' ? e.message : 'could not stage processed image'; delete it.warnings; }
          }
          items.push(it);
        }
      } catch (e) { cleanup(); throw err(typeof e.code === 'number' ? e.code : 422, 'invalid ZIP archive: ' + e.message); }
      // several files for one figure => nobody wins silently
      const byTarget = new Map();
      for (const it of items) if (it.status === 'ready') { if (!byTarget.has(it.id)) byTarget.set(it.id, []); byTarget.get(it.id).push(it); }
      for (const grp of byTarget.values()) if (grp.length > 1) for (const it of grp) {
        it.status = 'needs-selection'; it.reason = 'several files target this figure'; delete it.warnings;
        if (it._tmp) { try { fs.unlinkSync(it._tmp); } catch {} { const ti = temps.indexOf(it._tmp); if (ti >= 0) temps.splice(ti, 1); } delete it._tmp; }
      }
      const ready = items.filter(i => i.status === 'ready');
      if (!dry && ready.length) await lock(() => {                       // ONE manifest write for the whole batch; roll files back if anything fails
        const done = [], next = Object.assign(Object.create(null), overlay), now = new Date().toISOString();
        try {
          for (const it of ready) {
            const file = path.join(dir, it.id + '.png'), had = fs.existsSync(file);
            if (had) fs.copyFileSync(file, file + '.bak');
            done.push({ file, had }); fs.renameSync(it._tmp, file); { const ti = temps.indexOf(it._tmp); if (ti >= 0) temps.splice(ti, 1); }
            const b = base[it.id] || {}, fig = ix.byId.get(it.id) || {};
            next[it.id] = { name: b.name || fig.name || it.id, element: b.element || fig.element, category: b.category || fig.category, image: URL_PREFIX + it.id + '.png',
              fallbackElementIcon: b.fallbackElementIcon || (fig.element ? `/assets/images/elements/${fig.element}.png` : undefined), source: 'ui-upload', updated: now };
            it.replaced = had;
          }
          if (fs.existsSync(mfile)) { try { fs.copyFileSync(mfile, mfile + '.bak'); } catch {} }
          writeAtomic(mfile, JSON.stringify(next, null, 1)); overlay = next;
        } catch (e) {
          for (const d of done.reverse()) { try { if (d.had) fs.renameSync(d.file + '.bak', d.file); else fs.unlinkSync(d.file); } catch {} }
          throw err(500, 'batch could not be saved; no changes were kept');
        }
      });
      for (const it of items) { delete it._tmp; if (!dry && it.status === 'ready') it.status = it.replaced ? 'replaced' : 'stored'; }
      const n = st => items.filter(i => i.status === st).length;
      const summary = { total: items.length, ok: n('ready') + n('stored') + n('replaced'), needs_selection: n('needs-selection'), rejected: n('rejected'), skipped };
      return { dry, items, counts: summary, truncated, art: counts() };
    } finally { cleanup(); }
  }

  return { ingest, batch, merged, counts, dir, available: () => !!sharp, ID_RE, limits: { batch_zip_bytes: MAX_BATCH_ZIP, batch_entries: MAX_BATCH_ENTRIES, max_bytes: MAX_BYTES, max_input_mp: MAX_INPUT_PX / 1e6, out_px: OUT, formats: ['png', 'jpeg', 'webp'] },
    file: id => ID_RE.test(id) && Object.hasOwn(overlay, id) ? path.join(dir, id + '.png') : null };
};
module.exports.sniff = sniff;
