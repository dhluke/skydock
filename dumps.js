'use strict';
// Skylander NFC dump import. Zero dependencies.
// Security model: token-free (ref; trusted LAN open, isolate untrusted networks at the firewall); client filenames never touch the filesystem (stored as <sha256-prefix>.<ext>);
// extension allowlist, size + magic checks, bounded zip reader (no zip64/encryption, per-entry + count caps, zip-slip/`..` rejected).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const MAX_DUMP = 16 * 1024, MAX_ZIP = 16 * 1024 * 1024, MAX_ENTRIES = 2000, MAX_STORED = 5000;
const RAW_EXT = new Set(['.bin', '.dump', '.sky']), TEXT_EXT = new Set(['.nfc']);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/, DUMP_ID_RE = /^[0-9a-f]{32}$/;

// ref: shared bounded zip reader (also used by art.js batch import)
function* zipEntriesGeneric(z, maxEntry, maxEntries, maxTotal = Infinity, want = null) {   // maxTotal: cap on summed declared sizes of every entry that would be inflated; want(name)=false => yielded as {skip} without inflating
  let e = -1; for (let i = z.length - 22; i >= Math.max(0, z.length - 22 - 65535); i--) if (z.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a valid zip');
  let total = 0;
  const count = z.readUInt16LE(e + 10); let off = z.readUInt32LE(e + 16);
  if (count > maxEntries) throw new Error('too many zip entries');
  for (let k = 0; k < count; k++) {
    if (off + 46 > z.length || z.readUInt32LE(off) !== 0x02014b50) throw new Error('corrupt zip directory');
    const flags = z.readUInt16LE(off + 8), method = z.readUInt16LE(off + 10), csz = z.readUInt32LE(off + 20), usz = z.readUInt32LE(off + 24);
    const nl = z.readUInt16LE(off + 28), xl = z.readUInt16LE(off + 30), cl = z.readUInt16LE(off + 32), lho = z.readUInt32LE(off + 42);
    if (off + 46 + nl > z.length) throw new Error('corrupt zip directory');
    const name = z.toString('utf8', off + 46, off + 46 + nl); off += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    if ((flags & 1) || (method !== 0 && method !== 8) || csz === 0xffffffff || usz === 0xffffffff) { yield { name, err: 'unsupported zip entry (encrypted/zip64/method)' }; continue; }
    if (usz > maxEntry) { yield { name, err: 'entry too large (max ' + Math.round(maxEntry / 1024) + ' KB)' }; continue; }
    if (want && !want(name)) { yield { name, skip: true }; continue; }
    total += usz; if (total > maxTotal) { yield { name, capped: true, err: 'batch size cap reached; remaining files not read' }; return; }   // charged before inflating, for every entry
    if (lho + 30 > z.length || z.readUInt32LE(lho) !== 0x04034b50) { yield { name, err: 'corrupt local header' }; continue; }
    const ds = lho + 30 + z.readUInt16LE(lho + 26) + z.readUInt16LE(lho + 28);
    if (ds + csz > z.length) { yield { name, err: 'truncated entry' }; continue; }
    const raw = z.subarray(ds, ds + csz); let data;
    try { data = method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: usz + 1 }); } catch { yield { name, err: 'bad or oversized compressed data' }; continue; }
    if (data.length !== usz) { yield { name, err: 'size mismatch' }; continue; }
    yield { name, data };
  }
}


module.exports = function init({ dataDir, dumpDir, manifest, library }) {
  fs.mkdirSync(dumpDir, { recursive: true, mode: 0o700 });
  const idxFile = path.join(dataDir, 'dumps-index.json');
  let idx = { dumps: {} };                                   // id -> {size,ext,name,figureId|null,at}
  try { idx = Object.assign(idx, JSON.parse(fs.readFileSync(idxFile, 'utf8'))); } catch {}
  const saveIdx = () => { const t = idxFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(idx), { mode: 0o600 }); fs.renameSync(t, idxFile); };

  const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const names = new Map();                                    // slug -> figureId
  for (const f of library) { names.set(f.id, f.id); names.set(slug(f.name), f.id); }
  for (const [id, m] of Object.entries(manifest || {})) { names.set(id, id); if (m && m.name) names.set(slug(m.name), id); }
  const matchName = stem => {
    let s = slug(stem).replace(/-(dump|nfc|sky|skylander|figure|copy|\d+)$/g, '').replace(/^(skylander|dump)-/, '');
    return names.get(slug(stem)) || names.get(s) || null;
  };

  // safe display/match name from an untrusted path: reject traversal; returns {base, ext} or null
  function cleanName(raw) {
    const p = String(raw).replace(/\\/g, '/');
    if (!p || p.length > 255 || /[\x00-\x1f\x7f]/.test(p) || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
    const segs = p.split('/'); if (segs.some(s => s === '..')) return null;
    const base = segs[segs.length - 1]; if (!base || base.startsWith('.') || base.length > 128) return null;
    const ext = path.extname(base).toLowerCase(); return { base, ext, stem: base.slice(0, base.length - ext.length) };
  }
  function validate(buf, ext) {
    if (buf.length === 0 || buf.length > MAX_DUMP) return 'size out of range (max 16 KB)';
    if (TEXT_EXT.has(ext)) return buf.slice(0, 20).toString('latin1') === 'Filetype: Flipper N' ? null : 'not a Flipper .nfc file';
    if (buf.length !== 1024) return 'raw dump must be 1024 bytes (Mifare Classic 1K)';
    return (buf[0] ^ buf[1] ^ buf[2] ^ buf[3]) === buf[4] ? null : 'block 0 check byte (BCC) invalid';
  }
  function store(rawName, buf) {
    const n = cleanName(rawName); const shown = n ? n.base.replace(/[^\p{L}\p{N} ._()'-]/gu, '_').slice(0, 64) : String(rawName).slice(0, 24).replace(/[^\w.-]/g, '_');
    if (!n) return { name: shown, status: 'rejected', reason: 'unsafe name' };
    if (!RAW_EXT.has(n.ext) && !TEXT_EXT.has(n.ext)) return { name: shown, status: 'rejected', reason: 'extension not allowed' };
    const bad = validate(buf, n.ext); if (bad) return { name: shown, status: 'rejected', reason: bad };
    const id = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
    const figureId = matchName(n.stem);
    if (idx.dumps[id]) return { name: shown, status: 'duplicate', id, matched: !!idx.dumps[id].figureId };
    if (Object.keys(idx.dumps).length >= MAX_STORED) return { name: shown, status: 'rejected', reason: 'dump store full' };
    const ext = TEXT_EXT.has(n.ext) ? '.nfc' : '.bin';
    const dest = path.join(dumpDir, id + ext);
    if (path.dirname(dest) !== dumpDir) return { name: shown, status: 'rejected', reason: 'path' };   // belt and braces
    fs.writeFileSync(dest, buf, { mode: 0o600, flag: 'wx' });
    idx.dumps[id] = { size: buf.length, ext, name: shown, figureId, at: Date.now() };
    return { name: shown, status: 'stored', id, matched: !!figureId, figureId };
  }

  const zipEntries = z => zipEntriesGeneric(z, MAX_DUMP, MAX_ENTRIES);

  function ingest(rawName, buf) {
    const n = cleanName(rawName);
    if (n && n.ext === '.zip') {
      if (buf.length > MAX_ZIP) return { results: [{ name: n.base, status: 'rejected', reason: 'zip too large' }] };
      const results = [];
      try {
        for (const en of zipEntries(buf)) {
          const base = String(en.name).replace(/\\/g, '/').split('/').pop();
          if (/^__MACOSX\//.test(en.name) || base.startsWith('.')) continue;     // OS metadata, silently skipped
          results.push(en.err ? { name: String(en.name).slice(0, 64).replace(/[^\w. ()/-]/g, '_'), status: 'rejected', reason: en.err } : store(en.name, en.data));
        }
      } catch (e) { results.push({ name: n.base, status: 'rejected', reason: e.message }); }
      saveIdx(); return { results };
    }
    const r = store(rawName, buf); saveIdx(); return { results: [r] };
  }
  const counts = () => { const v = Object.values(idx.dumps), m = v.filter(d => d.figureId).length; return { total: v.length, matched: m, unmatched: v.length - m }; };
  // lookup by dump id (32 hex) or by figure id; returns {file, ext} inside dumpDir or null
  function lookup(id) {
    let did = DUMP_ID_RE.test(id) ? id : (ID_RE.test(id) ? Object.keys(idx.dumps).find(k => idx.dumps[k].figureId === id) : null);
    if (!did || !idx.dumps[did]) return null;
    return { file: path.join(dumpDir, did + idx.dumps[did].ext), ext: idx.dumps[did].ext, id: did };
  }
  return { ingest, counts, lookup, MAX_ZIP, MAX_DUMP };
};
module.exports.zipEntries = zipEntriesGeneric;
