'use strict';
// Profile & Save System. Zero dependencies.
// 50 save slots, stored ONLY under <profilesDir> (index.json + slot_NN/<figureId>.bin).
// Never touches master dumps (dumps/) or assets/manifest.json. All writes are temp-file + fsync + rename.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const SLOT_COUNT = 50, DUMP_SIZE = 1024;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const NAME_RE = /^[\p{L}\p{N} ()'.&\/_-]{1,40}$/u;
const SLOT_RE = /^(?:[1-9]|[1-4][0-9]|50)$/;           // decimal digits only: no padding, no signs, no dots
const pad = n => String(n).padStart(2, '0');
const fail = (code, msg, extra) => Object.assign(new Error(msg), { code }, extra || {});

// ---- Skylanders tag crypto. Block key = MD5(blocks 0-1 (32 B) || block# (1 B) || 0x35-byte constant).
// ref: the 53-byte constant is 0x20 + 'Copyright (C) 2010 Activision. All Rights Reserved. ' (52 chars). It was previously built as the
// 52 chars + NUL, so every key was wrong and every block decrypted to noise (random XP/gold, almost always Lv 20). Verified on real dumps.
const COPYRIGHT = Buffer.concat([Buffer.from([0x20]), Buffer.from('Copyright (C) 2010 Activision. All Rights Reserved. ', 'latin1')]);
function blockKey(dump, blk) {
  return crypto.createHash('md5').update(Buffer.concat([dump.subarray(0, 0x20), Buffer.from([blk]), COPYRIGHT])).digest();
}
const encrypted = blk => blk >= 8 && blk % 4 !== 3;     // blocks 0-7 and sector trailers are plain
function cryptBlock(dump, blk, enc) {
  const c = (enc ? crypto.createCipheriv : crypto.createDecipheriv)('aes-128-ecb', blockKey(dump, blk), null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(dump.subarray(blk * 16, blk * 16 + 16)), c.final()]);
}
// Cumulative XP needed for level N (index N-1). 1-10 are the Spyro's Adventure values; 11-20 are APPROXIMATE
// (later-game tables differ per game). XP and gold are read exactly; level is derived from XP.
const XP_TABLE = [0, 1000, 2200, 3800, 6000, 9000, 13000, 18200, 24000, 33000, 42500, 53500, 65500, 78500, 92500, 107500, 123500, 140500, 158500, 197500];
const levelFromXp = xp => { let l = 1; for (let i = 0; i < XP_TABLE.length; i++) if (xp >= XP_TABLE[i]) l = i + 1; return l; };
const MAX_XP = 1000000, MAX_GOLD = 65535;
// Area-header CRC16: CRC-CCITT (poly 0x1021, init 0xFFFF) over header bytes 0..13 followed by 05 00, stored u16le at 14..15.
// A wrong key / blank (never-written, all-zero) area fails this with p = 1 - 2^-16, so noise can no longer pose as XP/gold.
function crc16(b) { let r = 0xffff; for (const x of b) { r ^= x << 8; for (let i = 0; i < 8; i++) r = (r & 0x8000) ? ((r << 1) ^ 0x1021) & 0xffff : (r << 1) & 0xffff; } return r; }
const headerOk = b => crc16(Buffer.concat([b.subarray(0, 14), Buffer.from([5, 0])])) === (b[14] | (b[15] << 8));

// Area header = block 0x08 (area 0) or 0x24 (area 1): XP u24le @0, gold u16le @3, area sequence u8 @9. Newer area wins.
// Returns {level, xp, gold, area} or null if the buffer is not a plausible dump. Each area header's CRC16 is verified (a failing area is ignored).
function parseDump(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== DUMP_SIZE) return null;
  let best = null;
  for (const [area, blk] of [[0, 0x08], [1, 0x24]]) {
    let b; try { b = cryptBlock(buf, blk, false); } catch { return null; }
    const seq = b[9], xp = b[0] | (b[1] << 8) | (b[2] << 16), gold = b[3] | (b[4] << 8);
    if (!headerOk(b) || xp > MAX_XP || gold > MAX_GOLD) continue;       // CRC bad (wrong key / blank / torn write): ignore this area
    if (!best || ((seq - best.seq + 256) % 256 < 128 && seq !== best.seq)) best = { area, seq, xp, gold };
  }
  if (!best) return null;
  return { level: levelFromXp(best.xp), xp: best.xp, gold: best.gold, area: best.area, name: parseName(buf, best.area) };
}
// Imaginator nickname. VERIFIED on a real synced Imaginator dump (Dec 2026): the game stores the name as single-byte ASCII (upper case),
// NUL-padded, at the start of decrypted block 0x0A (area 0) / 0x26 (area 1), 16 bytes max. The earlier ref guess (32 B UTF-16LE over
// 0x0A+0x0C) never matched real data, so it is kept only as a fallback. Anything that is not a short Latin-script name decodes to ''
// so the UI falls back to "<Element> Imaginator #N" instead of showing noise.
const PARSED_NAME_RE = /^(?=.*\p{L})[\p{Script=Latin}\p{N} '.!?&-]{1,16}$/u;
function parseName(buf, area) {
  if (!Buffer.isBuffer(buf) || buf.length !== DUMP_SIZE || (area !== 0 && area !== 1)) return '';
  try {
    const b0 = area ? 0x26 : 0x0a, b1 = area ? 0x28 : 0x0c;
    const first = cryptBlock(buf, b0, false);
    let n = 0; while (n < 16 && first[n]) n++;
    if (n > 0 && first.subarray(n).every(x => x === 0) && first.subarray(0, n).every(x => x >= 0x20 && x <= 0x7e)) {
      const s = first.subarray(0, n).toString('latin1').trim();
      if (PARSED_NAME_RE.test(s)) return s;
    }
    const raw = Buffer.concat([first, cryptBlock(buf, b1, false)]);          // legacy guess: UTF-16LE over two blocks
    let end = 0; while (end + 1 < raw.length && (raw[end] | raw[end + 1])) end += 2;
    const s = raw.subarray(0, end).toString('utf16le').trim();
    return PARSED_NAME_RE.test(s) ? s : '';
  } catch { return ''; }
}
// ---- Trap Team traps. VERIFIED against 114 real trap dumps (46 distinct captured villains, ids 1..46 in game order; the same villain
// decodes to the same id in different traps and in "steamed/rebel/outlaw/red hot" variants). Layout (decrypted with the same block key as above):
//   area header block 0x08 / 0x24 (CRC16 as in parseDump; area sequence u8 @9); the FIRST DATA BLOCK of the area (0x09 / 0x25) starts with the
//   captured villain id u16le; 0 = empty. Block 1 holds the trap type; bytes 14-15 = CRC-CCITT(FFFF) over block 0 + block 1 bytes 0..13.
// A factory-fresh trap has noise in both areas (no valid header): that means "nothing trapped yet", not damage.
const VILLAINS = { 1: 'Chompy Mage', 2: 'Dr. Krankcase', 3: 'Wolfgang', 4: 'Chef Pepper Jack', 5: 'Nightshade', 6: 'Luminous', 7: 'Golden Queen', 8: 'Dreamcatcher', 9: 'Gulper', 10: 'Kaos',
  11: 'Cuckoo Clocker', 12: 'Buzzer Beak', 13: 'Shield Shredder', 14: 'Cross Crow', 15: 'Bone Chompy', 16: 'Brawl and Chain', 17: 'Bomb Shell', 18: 'Masker Mind', 19: 'Chill Bill', 20: 'Sheep Creep',
  21: 'Shrednaught', 22: 'Chomp Chest', 23: 'Broccoli Guy', 24: 'Rage Mage', 25: 'Lob Goblin', 26: 'Chompy', 27: 'Fisticuffs', 28: 'Trolling Thunder', 29: 'Hood Sickle', 30: 'Bruiser Cruiser',
  31: 'Brawlrus', 32: 'Tussle Sprout', 33: 'Krankenstein', 34: 'Scrap Shooter', 35: 'Slobber Trap', 36: 'Grinnade', 37: 'Bad Juju', 38: 'Blaster-Tron', 39: 'Tae Kwon Crow', 40: 'Pain-Yatta',
  41: 'Smoke Scream', 42: 'Eye Five', 43: 'Grave Clobber', 44: 'Threatpack', 45: 'Mab Lobs', 46: 'Eye Scream' };
const MAX_VILLAIN_ID = 255;           // anything above is not a villain id (decoded as "no villain", flagged by villain_id:null)
const villainName = id => !Number.isInteger(id) || id < 1 || id > MAX_VILLAIN_ID ? null : (Object.hasOwn(VILLAINS, id) ? VILLAINS[id] : `Villain #${id}`);   // static table / digits only: never raw dump bytes
const block1Ok = b => Buffer.isBuffer(b) && b.length === DUMP_SIZE && crc16(b.subarray(0, 30)) === (b[30] | (b[31] << 8));
// -> { block1_ok, areas:[{area,ok,seq}|..], area (newest valid or null), seq, villain_id (0 = empty), villain (name|null), state }
// state: 'villain' | 'empty' (valid area, nobody trapped) | 'fresh' (no valid area header: factory-fresh/unformatted trap) | 'invalid' (not a 1 KB image)
function parseTrap(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== DUMP_SIZE) return { block1_ok: false, areas: [], area: null, seq: null, villain_id: null, villain: null, state: 'invalid' };
  const areas = [], vid = {}; let best = null;
  for (const [area, blk] of [[0, 0x08], [1, 0x24]]) {
    let ok = false, seq = null;
    try {
      const h = cryptBlock(buf, blk, false); seq = h[9];
      // ref F-1: the area is valid only if the header CRC (14..15) AND the data CRC (12..13, CRC16 over decrypted blocks +1,+2,+4) both match
      const dd = [1, 2, 4].map(k => cryptBlock(buf, blk + k, false)), dataOk = crc16(Buffer.concat(dd)) === (h[12] | (h[13] << 8));
      ok = headerOk(h) && dataOk;
      // ref F-3: first data byte = villain id (u8); byte 1 = evolved/variant flag (0|1 in real dumps), anything else = not a villain record
      if (ok) vid[area] = dd[0][1] <= 1 ? { id: dd[0][0], evolved: dd[0][1] === 1 } : { id: MAX_VILLAIN_ID + 1, evolved: false };
    } catch { ok = false; }
    areas.push({ area, ok, seq: ok ? seq : null });
    if (ok && (!best || ((seq - best.seq + 256) % 256 < 128 && seq !== best.seq))) best = { area, seq };
  }
  const r = { block1_ok: block1Ok(buf), areas, area: best ? best.area : null, seq: best ? best.seq : null, villain_id: null, villain: null, state: 'fresh' };
  if (!best) return r;
  const { id, evolved } = vid[best.area]; r.villain_id = id <= MAX_VILLAIN_ID ? id : null; r.villain = id === 0 ? null : villainName(id); r.evolved = !!(r.villain && evolved); r.state = r.villain ? 'villain' : 'empty';
  return r;
}
// Write-back guard for trap dumps: refuse images that would regress or corrupt the stored trap. -> reason string or null.
function trapWriteProblem(prev, next) {
  if (!Buffer.isBuffer(next) || next.length !== DUMP_SIZE) return 'bad size';
  if (!block1Ok(next)) return 'invalid block 1 checksum';      // ref F-1: always (also with no stored trap): blank/garbage identity never becomes a saved trap
  if (Buffer.isBuffer(prev) && prev.length === DUMP_SIZE) {
    if (!prev.subarray(0, 32).equals(next.subarray(0, 32))) return 'tag identity (blocks 0-1) differs from the stored trap';
    const a = parseTrap(prev), b = parseTrap(next);
    if (a.area !== null && b.area === null) return 'torn write: no valid save area left';
    if (a.area !== null && b.area !== null && b.seq !== a.seq && (b.seq - a.seq + 256) % 256 >= 128) return 'stale write: save-area sequence went backwards';
    if (b.seq === a.seq && a.areas.filter(x => x.ok).length === 2 && b.areas.filter(x => x.ok).length < 2 && !prev.equals(next)) return 'torn write: backup save area lost at the same sequence';
  }
  return null;
}
const ELEMENTS = ['fire', 'water', 'life', 'earth', 'air', 'tech', 'undead', 'magic', 'light', 'dark'];
const TEMPLATE_RE = /^(?:legendary-)?(fire|water|life|earth|air|tech|undead|magic|light|dark)-[a-z0-9-]+-creation-crystal$/;
const templateElement = id => { const m = TEMPLATE_RE.exec(String(id)); return m ? m[1] : null; };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CRYSTALS = 200;
// test helper: build an encrypted 1 KB image with given stats in area `area` (uid/type fields are synthetic)
function buildDump({ xp, gold, seq = 1, area = 0, uid = Buffer.from([0xde, 0xad, 0xbe, 0xef]) }) {
  const d = Buffer.alloc(DUMP_SIZE); uid.copy(d, 0); d[4] = uid[0] ^ uid[1] ^ uid[2] ^ uid[3];
  const put = (blk, x, g, sq) => {
    const plain = Buffer.alloc(16);
    plain[0] = x & 255; plain[1] = (x >> 8) & 255; plain[2] = (x >> 16) & 255; plain[3] = g & 255; plain[4] = (g >> 8) & 255; plain[9] = sq; const cc = crc16(Buffer.concat([plain.subarray(0, 14), Buffer.from([5, 0])])); plain[14] = cc & 255; plain[15] = cc >> 8;
    const c = crypto.createCipheriv('aes-128-ecb', blockKey(d, blk), null); c.setAutoPadding(false);
    Buffer.concat([c.update(plain), c.final()]).copy(d, blk * 16);
  };
  put(area ? 0x08 : 0x24, 0, 0, seq - 1 & 255); put(area ? 0x24 : 0x08, xp, gold, seq);   // other area = older, empty
  return d;
}

// test helper: encrypted trap image. areas = [{ seq, villain }] for area 0 / 1 (omit an entry to leave that area as undecryptable noise = never written)
function buildTrapDump({ uid = Buffer.from([0xca, 0xfe, 0xba, 0xbe]), trapId = 0xd9, variant = 0x3003, areas = [{ seq: 1, villain: 0 }] } = {}) {
  const d = crypto.randomBytes(DUMP_SIZE); d.fill(0, 4, 16); uid.copy(d, 0); d[4] = uid[0] ^ uid[1] ^ uid[2] ^ uid[3];
  const b1 = Buffer.alloc(16); b1.writeUInt16LE(trapId, 0); b1.writeUInt16LE(variant, 12); b1.copy(d, 16);
  const c = crc16(d.subarray(0, 30)); d[30] = c & 255; d[31] = c >> 8;
  const put = (blk, plain) => { const x = crypto.createCipheriv('aes-128-ecb', blockKey(d, blk), null); x.setAutoPadding(false); Buffer.concat([x.update(plain), x.final()]).copy(d, blk * 16); };
  areas.forEach((a, i) => { if (!a) return; const base = i ? 0x24 : 0x08, h = Buffer.alloc(16), v = Buffer.alloc(16), z = Buffer.alloc(16);
    v[0] = a.villain & 255; v[1] = a.flag !== undefined ? a.flag : (a.evolved ? 1 : 0); h[9] = a.seq & 255;
    const dc = crc16(Buffer.concat([v, z, z])); h[12] = dc & 255; h[13] = dc >> 8;       // data CRC over decrypted blocks +1,+2,+4 (ref F-1)
    const cc = crc16(Buffer.concat([h.subarray(0, 14), Buffer.from([5, 0])])); h[14] = cc & 255; h[15] = cc >> 8;
    put(base, h); put(base + 1, v); put(base + 2, z); put(base + 4, a.corruptData ? Buffer.from(z.fill(0x5a)) : z); });
  return d;
}

function atomicWrite(file, data, mode = 0o600) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const fd = fs.openSync(tmp, 'wx', mode);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } catch (e) { fs.closeSync(fd); try { fs.unlinkSync(tmp); } catch {} throw e; }
  fs.closeSync(fd);
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}

function init({ dir, now = () => new Date().toISOString(), exists = () => true, onChange = () => {} }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const root = fs.realpathSync(dir);
  const idxFile = path.join(root, 'index.json');
  const blank = n => ({ slot_number: n, name: '', is_empty: true, auto_save: true, created_at: null, updated_at: null, last_played_at: null, fresh: false, portal: null, figures: {}, crystals: {}, crystal_seq: {}, traps: {}, trap_seq: {} });
  let idx = { version: 1, rev: 0, active_slot: null, slots: {} };
  try { idx = Object.assign(idx, JSON.parse(fs.readFileSync(idxFile, 'utf8'))); }
  catch (e) { if (e.code !== 'ENOENT') { try { fs.renameSync(idxFile, `${idxFile}.corrupt-${Date.now()}`); } catch {} } }
  for (let n = 1; n <= SLOT_COUNT; n++) idx.slots[n] = Object.assign(blank(n), idx.slots[n], { slot_number: n });
  if (!Object.hasOwn(idx.slots, idx.active_slot) || idx.slots[idx.active_slot].is_empty) idx.active_slot = null;
  // leftover temp files from a crash mid-write are garbage by construction (rename never happened)
  const sweep = d => { try { for (const f of fs.readdirSync(d)) if (/^\..*\.tmp-/.test(f)) fs.unlinkSync(path.join(d, f)); } catch {} };
  sweep(root); for (let n = 1; n <= SLOT_COUNT; n++) { sweep(path.join(root, `slot_${pad(n)}`)); sweep(path.join(root, `slot_${pad(n)}`, 'crystals')); sweep(path.join(root, `slot_${pad(n)}`, 'traps')); }
  const persist = () => { idx.rev++; atomicWrite(idxFile, JSON.stringify(idx)); };
  if (!fs.existsSync(idxFile)) persist();
  // ref: re-derive level/xp/gold of every saved .bin from the file itself (fixes values written by the old broken key). Returns #entries changed.
  function reparse() {
    let changed = 0;
    for (let n = 1; n <= SLOT_COUNT; n++) {
      const s = idx.slots[n]; if (!s || s.is_empty) continue;
      for (const [id, e] of Object.entries(s.figures)) {
        if (!e.has_modified_dump || !ID_RE.test(id)) continue;
        let buf; try { buf = fs.readFileSync(path.join(slotDir0(n), id + '.bin')); } catch { continue; }
        const st = parseDump(buf), v = st ? { level: st.level, xp: st.xp, gold: st.gold, parsed_name: st.name } : { level: null, xp: null, gold: null, parsed_name: '' };
        if (e.level !== v.level || e.xp !== v.xp || e.gold !== v.gold || (e.parsed_name || '') !== v.parsed_name) { Object.assign(e, v); changed++; }
      }
    }
    for (let n = 1; n <= SLOT_COUNT; n++) {                 // ref: saved Creation Crystals
      const s = idx.slots[n]; if (!s || s.is_empty) continue;
      for (const [id, e] of Object.entries(s.crystals || {})) {
        if (!UUID_RE.test(id)) continue;
        let buf; try { buf = fs.readFileSync(path.join(slotDir0(n), 'crystals', id + '.bin')); } catch { continue; }
        const st = parseDump(buf), v = { level: st ? st.level : null, xp: st ? st.xp : null, gold: st ? st.gold : null, parsed_name: st ? st.name : '' };
        if (e.level !== v.level || e.xp !== v.xp || e.gold !== v.gold || e.parsed_name !== v.parsed_name) { Object.assign(e, v); changed++; }
      }
    }
    if (changed) persist();
    return changed;
  }
  function slotDir0(n) { return path.join(root, `slot_${pad(n)}`); }
  try { const c = reparse(); if (c) console.log(`[profiles] reparsed ${c} saved figure(s)`); } catch (e) { console.error('[profiles] reparse failed:', e.message); }

  const slotNum = s => { if (!SLOT_RE.test(String(s))) throw fail(400, 'slot must be 1-50'); return +s; };
  const slotDir = n => path.join(root, `slot_${pad(n)}`);
  const binPath = (n, figId) => {
    if (!ID_RE.test(String(figId))) throw fail(400, 'invalid figure id');
    const p = path.join(slotDir(n), figId + '.bin');
    if (path.dirname(p) !== slotDir(n)) throw fail(400, 'invalid path');
    return p;
  };
  const wipeDir = n => { wipeCrystals(n); wipeTraps(n); const d = slotDir(n); try { for (const f of fs.readdirSync(d)) if (/\.bin$/.test(f) || /^\..*\.tmp-/.test(f)) fs.unlinkSync(path.join(d, f)); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const crDir = n => path.join(slotDir(n), 'crystals');
  // ref: per-profile team presets live in slot_NN/presets.json (survives reset; removed on clear / replaced on save-as)
  const presetFile = n => path.join(slotDir(n), 'presets.json');
  const dropPresets = n => { try { fs.unlinkSync(presetFile(n)); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const wipeCrystals = n => { try { for (const f of fs.readdirSync(crDir(n))) if (/\.bin$/.test(f) || /^\..*\.tmp-/.test(f)) fs.unlinkSync(path.join(crDir(n), f)); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const trDir = n => path.join(slotDir(n), 'traps');
  const wipeTraps = n => { try { for (const f of fs.readdirSync(trDir(n))) if (/\.bin$/.test(f) || /^\..*\.tmp-/.test(f)) fs.unlinkSync(path.join(trDir(n), f)); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const trPath = (n, id) => { if (!UUID_RE.test(String(id))) throw fail(400, 'invalid trap id'); return path.join(trDir(n), id + '.bin'); };
  const crPath = (n, id) => { if (!UUID_RE.test(String(id))) throw fail(400, 'invalid crystal id'); return path.join(crDir(n), id + '.bin'); };
  const figCount = s => Object.values(s.figures).filter(x => x.has_modified_dump).length;
  const summary = s => ({ slot_number: s.slot_number, name: s.name, is_empty: s.is_empty, is_active: idx.active_slot === s.slot_number, auto_save: s.auto_save,
    created_at: s.created_at, updated_at: s.updated_at, last_played_at: s.last_played_at, figure_count: figCount(s), crystal_count: Object.keys(s.crystals || {}).length, trap_count: Object.keys(s.traps || {}).length, fresh: s.fresh });
  const cleanName = (v, dflt) => {
    if (v === undefined || v === null || v === '') return dflt;
    if (typeof v !== 'string' || !NAME_RE.test(v.trim()) || v.includes('..')) throw fail(400, 'invalid name (1-40 letters, digits, space and ( ) \' . & / _ -)');
    return v.trim();
  };
  const active = () => idx.active_slot ? idx.slots[idx.active_slot] : null;

  // ---- ref Creation Crystals: saved per profile under slot_NN/crystals/<uuid>.bin; the master template dump is never written.
  const crView = (n, id, e) => {
    const name = e.name || e.parsed_name || e.fallback_name;
    return { id, template_id: e.template_id, element: e.element, name, custom_name: !!e.name, name_source: e.name ? 'custom' : e.parsed_name ? 'dump' : 'fallback',
      favorite: !!e.favorite, level: e.level, xp: e.xp, gold: e.gold, created_at: e.created_at, updated_at: e.updated_at, last_played_at: e.last_played_at, slot: n };
  };
  const crStats = buf => { const st = parseDump(buf); return { level: st ? st.level : null, xp: st ? st.xp : null, gold: st ? st.gold : null, parsed_name: st ? st.name : '' }; };
  function crCreate(a, templateId, buf, extra) {
    if (Object.keys(a.crystals).length >= MAX_CRYSTALS) throw fail(409, `crystal limit reached (${MAX_CRYSTALS} per profile)`);
    const element = templateElement(templateId), t = now(); let id; do id = crypto.randomUUID(); while (a.crystals[id]);
    fs.mkdirSync(crDir(a.slot_number), { recursive: true, mode: 0o750 }); atomicWrite(crPath(a.slot_number, id), buf);
    const nseq = (a.crystal_seq[element] || 0) + 1; a.crystal_seq[element] = nseq;
    a.crystals[id] = Object.assign({ template_id: templateId, element, fallback_name: `${element[0].toUpperCase() + element.slice(1)} Imaginator #${nseq}`, name: null, favorite: false,
      created_at: t, updated_at: t, last_played_at: t }, crStats(buf), extra);
    return id;
  }
  function syncCrystal(a, templateId, buf, crystalId) {
    const n = a.slot_number, t = now(); let id = crystalId && UUID_RE.test(String(crystalId)) && a.crystals[crystalId] ? crystalId : null, created = false, same = false;
    if (id) {
      try { same = fs.readFileSync(crPath(n, id)).equals(buf); } catch {}
      if (!same) { fs.mkdirSync(crDir(n), { recursive: true, mode: 0o750 }); atomicWrite(crPath(n, id), buf); }
      Object.assign(a.crystals[id], crStats(buf), { updated_at: t, last_played_at: t });
    } else {
      // ref: portal binding can be lost (template re-loaded, preset/profile switch). Before cloning, reuse this profile's crystal of the same template whose name matches the incoming dump.
      const st = parseDump(buf), nm = st && st.name ? st.name.toLowerCase() : '';
      const dup = nm && Object.entries(a.crystals).filter(([, e]) => e.template_id === templateId && (e.parsed_name || '').toLowerCase() === nm).sort((x, y) => String(y[1].updated_at).localeCompare(String(x[1].updated_at)))[0];
      if (dup) {
        id = dup[0];
        try { same = fs.readFileSync(crPath(n, id)).equals(buf); } catch {}
        if (!same) { fs.mkdirSync(crDir(n), { recursive: true, mode: 0o750 }); atomicWrite(crPath(n, id), buf); }
        Object.assign(a.crystals[id], crStats(buf), { updated_at: t, last_played_at: t });
      } else { id = crCreate(a, templateId, buf); created = true; }       // first write onto a blank template: clone, never overwrite
    }
    a.updated_at = t; persist();
    const view = crView(n, id, a.crystals[id]);
    const out = { saved: true, unchanged: same, crystal: true, crystal_id: id, crystal_created: created, parsed: view.level != null, active_slot: n, figure_id: templateId, level: view.level, xp: view.xp, gold: view.gold, name: view.name, updated_at: t };
    onChange({ type: created ? 'crystal.created' : 'crystal.update', slot: n, crystal: view, rev: idx.rev });
    return out;
  }
  const crGet = (s, id) => { const n = slotNum(s), x = idx.slots[n]; if (!UUID_RE.test(String(id)) || !x.crystals[id]) throw fail(404, 'unknown crystal'); return [n, x, x.crystals[id]]; };

  // ---- Trap Team traps: saved per profile under slot_NN/traps/<uuid>.bin (same pattern as Creation Crystals; master dumps never written).
  const MAX_TRAPS = 200, TRAP_ELEMENTS = new Set(ELEMENTS);
  const trView = (n, id, e) => ({ id, template_id: e.template_id, element: e.element, name: e.name || e.fallback_name, custom_name: !!e.name, favorite: !!e.favorite,
    villain_id: e.villain_id ?? null, villain: e.villain || null, trap_state: e.trap_state || 'fresh', created_at: e.created_at, updated_at: e.updated_at, last_played_at: e.last_played_at, slot: n });
  const trStats = buf => { const t = parseTrap(buf); return { villain_id: t.villain_id, villain: t.villain, trap_state: t.state, uid: buf.subarray(0, 4).toString('hex') }; };
  function trCreate(a, templateId, buf, extra) {
    if (Object.keys(a.traps).length >= MAX_TRAPS) throw fail(409, `trap limit reached (${MAX_TRAPS} per profile)`);
    const t = now(); let id; do id = crypto.randomUUID(); while (a.traps[id]);
    const element = TRAP_ELEMENTS.has(extra && extra.element) ? extra.element : null;
    fs.mkdirSync(trDir(a.slot_number), { recursive: true, mode: 0o750 }); atomicWrite(trPath(a.slot_number, id), buf);
    const nseq = (a.trap_seq[templateId] || 0) + 1; a.trap_seq[templateId] = nseq;
    const base = extra && NAME_RE.test(String(extra.name || '')) ? extra.name : 'Trap';
    a.traps[id] = Object.assign({ template_id: templateId, element, fallback_name: `${base} #${nseq}`, name: null, favorite: false, created_at: t, updated_at: t, last_played_at: t },
      trStats(buf), extra && extra.keep ? extra.keep : {});
    return id;
  }
  function syncTrap(a, templateId, buf, ctx) {
    const n = a.slot_number, t = now(); let id = ctx.trapId && UUID_RE.test(String(ctx.trapId)) && a.traps[ctx.trapId] ? ctx.trapId : null, created = false, same = false;
    if (!id) {       // lost portal binding (template re-loaded / profile switch): reuse this profile's record of the same template + tag + captured villain before cloning
      const st = trStats(buf);
      // ref F-2: templates share the master uid, so only reuse a record whose stored image the new write can legitimately follow (no stale/torn refusal)
      const fwd = k => { try { return trapWriteProblem(fs.readFileSync(trPath(n, k)), buf) === null; } catch { return false; } };
      const dup = Object.entries(a.traps).filter(([k, e]) => e.template_id === templateId && e.uid === st.uid && (e.villain_id ?? null) === st.villain_id && fwd(k)).sort((x, y) => String(y[1].updated_at).localeCompare(String(x[1].updated_at)))[0];
      if (dup) id = dup[0];
    }
    let prev = null; if (id) { try { prev = fs.readFileSync(trPath(n, id)); } catch {} } else if (Buffer.isBuffer(ctx.base)) prev = ctx.base;
    const bad = trapWriteProblem(prev, buf);
    if (bad) return { saved: false, reason: bad, trap: true, active_slot: n, figure_id: templateId };       // 200 + saved:false: the Pico drops its dirty flag and keeps its own RAM image
    if (id) {
      same = !!prev && prev.equals(buf);
      if (!same) { fs.mkdirSync(trDir(n), { recursive: true, mode: 0o750 }); atomicWrite(trPath(n, id), buf); }
      Object.assign(a.traps[id], trStats(buf), same ? {} : { updated_at: t }, { last_played_at: t });
    } else { id = trCreate(a, templateId, buf, { element: ctx.element, name: ctx.name }); created = true; }
    a.updated_at = t; persist();
    const view = trView(n, id, a.traps[id]);
    onChange({ type: created ? 'trap.created' : 'trap.update', slot: n, trap: view, rev: idx.rev });
    return { saved: true, unchanged: same, trap: true, trap_id: id, trap_created: created, active_slot: n, figure_id: templateId, villain_id: view.villain_id, villain: view.villain, name: view.name, updated_at: t };
  }
  const trGet = (s, id) => { const n = slotNum(s), x = idx.slots[n]; if (!UUID_RE.test(String(id)) || !x.traps[id]) throw fail(404, 'unknown trap'); return [n, x, x.traps[id]]; };

  const api = {
    templateElement, ELEMENTS,
    crystals: s => { const n = slotNum(s), x = idx.slots[n];
      return { slot: n, is_active: idx.active_slot === n, crystals: Object.entries(x.crystals).map(([id, e]) => crView(n, id, e)).sort((a, b) => (b.favorite - a.favorite) || String(b.last_played_at).localeCompare(String(a.last_played_at))) }; },
    crystalView(id) { const a = active(); return a && UUID_RE.test(String(id)) && a.crystals[id] ? crView(a.slot_number, id, a.crystals[id]) : null; },
    crystalExists: id => { const a = active(); return !!(a && UUID_RE.test(String(id)) && a.crystals[id]); },
    crystalDump(id) { const a = active(); if (!a || !UUID_RE.test(String(id)) || !a.crystals[id]) return null; const p = crPath(a.slot_number, id); return fs.existsSync(p) ? p : null; },
    crystalPatch(s, id, body) {
      const [n, x, e] = crGet(s, id);
      if (body.name === undefined && body.favorite === undefined) throw fail(400, 'nothing to change');
      if (body.favorite !== undefined && typeof body.favorite !== 'boolean') throw fail(400, 'favorite must be boolean');
      if (body.name !== undefined) { if (body.name !== null && typeof body.name !== 'string') throw fail(400, 'invalid name'); e.name = body.name === null || body.name === '' ? null : cleanName(body.name); }   // ''/null = back to parsed/fallback name
      if (body.favorite !== undefined) e.favorite = body.favorite;
      e.updated_at = now(); x.updated_at = e.updated_at; persist();
      const v = crView(n, id, e); onChange({ type: 'crystal.changed', slot: n, crystal: v, rev: idx.rev }); return v;
    },
    crystalDelete(s, id) {
      const [n, x] = crGet(s, id);
      try { fs.unlinkSync(crPath(n, id)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      delete x.crystals[id]; x.updated_at = now(); persist();
      onChange({ type: 'crystal.deleted', slot: n, crystal_id: id, rev: idx.rev }); return { deleted: id, slot: n };
    },
    crystalDuplicate(s, id) {
      const [n, x, e] = crGet(s, id); const t = now();
      let buf; try { buf = fs.readFileSync(crPath(n, id)); } catch { throw fail(409, 'crystal file missing'); }
      const nm = `${e.name || e.parsed_name || e.fallback_name} (copy)`;
      const nid = crCreate(x, e.template_id, buf, { name: NAME_RE.test(nm) ? nm : null, favorite: false });
      x.updated_at = t; persist(); const v = crView(n, nid, x.crystals[nid]); onChange({ type: 'crystal.created', slot: n, crystal: v, rev: idx.rev }); return v;
    },
    crystalTouch(s, id) {                     // mark as played when loaded onto the portal (active profile only)
      const [n, x, e] = crGet(s, id); if (idx.active_slot !== n) throw fail(409, 'profile is not active: load it first');
      e.last_played_at = now(); persist(); const v = crView(n, id, e); onChange({ type: 'crystal.changed', slot: n, crystal: v, rev: idx.rev }); return v;
    },
    traps: s => { const n = slotNum(s), x = idx.slots[n];
      return { slot: n, is_active: idx.active_slot === n, traps: Object.entries(x.traps).map(([id, e]) => trView(n, id, e)).sort((a, b) => (b.favorite - a.favorite) || String(b.last_played_at).localeCompare(String(a.last_played_at))) }; },
    trapView(id) { const a = active(); return a && UUID_RE.test(String(id)) && a.traps[id] ? trView(a.slot_number, id, a.traps[id]) : null; },
    trapExists: id => { const a = active(); return !!(a && UUID_RE.test(String(id)) && a.traps[id]); },
    trapDump(id) { const a = active(); if (!a || !UUID_RE.test(String(id)) || !a.traps[id]) return null; const p = trPath(a.slot_number, id); return fs.existsSync(p) ? p : null; },
    trapPatch(s, id, body) {
      const [n, x, e] = trGet(s, id);
      if (body.name === undefined && body.favorite === undefined) throw fail(400, 'nothing to change');
      if (body.favorite !== undefined && typeof body.favorite !== 'boolean') throw fail(400, 'favorite must be boolean');
      if (body.name !== undefined) { if (body.name !== null && typeof body.name !== 'string') throw fail(400, 'invalid name'); e.name = body.name === null || body.name === '' ? null : cleanName(body.name); }
      if (body.favorite !== undefined) e.favorite = body.favorite;
      e.updated_at = now(); x.updated_at = e.updated_at; persist();
      const v = trView(n, id, e); onChange({ type: 'trap.changed', slot: n, trap: v, rev: idx.rev }); return v;
    },
    trapDelete(s, id) {
      const [n, x] = trGet(s, id);
      try { fs.unlinkSync(trPath(n, id)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      delete x.traps[id]; x.updated_at = now(); persist();
      onChange({ type: 'trap.deleted', slot: n, trap_id: id, rev: idx.rev }); return { deleted: id, slot: n };
    },
    trapDuplicate(s, id) {
      const [n, x, e] = trGet(s, id); const t = now();
      let buf; try { buf = fs.readFileSync(trPath(n, id)); } catch { throw fail(409, 'trap file missing'); }
      const nm = `${e.name || e.fallback_name} (copy)`;
      const nid = trCreate(x, e.template_id, buf, { element: e.element, name: e.fallback_name.replace(/ #\d+$/, ''), keep: { name: NAME_RE.test(nm) ? nm : null, favorite: false } });
      x.updated_at = t; persist(); const v = trView(n, nid, x.traps[nid]); onChange({ type: 'trap.created', slot: n, trap: v, rev: idx.rev }); return v;
    },
    trapTouch(s, id) {
      const [n, x, e] = trGet(s, id); if (idx.active_slot !== n) throw fail(409, 'profile is not active: load it first');
      e.last_played_at = now(); persist(); const v = trView(n, id, e); onChange({ type: 'trap.changed', slot: n, trap: v, rev: idx.rev }); return v;
    },
    SLOT_COUNT, parseDump, reparse,
    // ref: presets plumbing (validated slot only; the preset store never builds paths itself)
    presetPath(s) { const n = slotNum(s); return { n, file: presetFile(n), dir: slotDir(n), active: idx.active_slot === n, empty: idx.slots[n].is_empty }; },
    list: () => ({ active_slot: idx.active_slot, rev: idx.rev, slots: Object.values(idx.slots).map(summary), overlay: active() ? { slot: idx.active_slot, fresh: active().fresh, figures: active().figures } : null }),
    get: s => { const n = slotNum(s), x = idx.slots[n]; return Object.assign(summary(x), { figures: x.figures, portal: x.portal }); },
    config: () => { const a = active(); return { ok: true, active_slot: idx.active_slot, active_name: a ? a.name : null, auto_save: a ? a.auto_save : false, rev: idx.rev, server_time: now() }; },
    // value shown for a figure under the active profile (or null = no overlay)
    overlay(figId) {
      const a = active(); if (!a) return null;
      const e = Object.hasOwn(a.figures, figId) ? a.figures[figId] : undefined;
      if (e) return { level: e.level, xp: e.xp, gold: e.gold, modified: !!e.has_modified_dump, parsed_name: e.parsed_name || '' };
      return a.fresh ? { level: 1, xp: 0, gold: 0, modified: false } : null;
    },
    activeDump(figId) {                                 // path of the active slot's modified dump for a figure, or null
      const a = active(); if (!a || !Object.hasOwn(a.figures, figId) || !a.figures[figId].has_modified_dump) return null;
      const p = binPath(a.slot_number, figId); return fs.existsSync(p) ? p : null;
    },
    save(s, body, currentPortal) {
      const n = slotNum(s), x = idx.slots[n], t = now();
      if (!x.is_empty && body.confirm !== true) throw fail(409, 'slot is occupied: resend with confirm=true to overwrite', { needs_confirm: true });
      const name = cleanName(body.name, x.is_empty ? `Profile ${pad(n)}` : x.name);
      const src = active();
      fs.mkdirSync(slotDir(n), { recursive: true, mode: 0o750 });
      if (src && src.slot_number !== n) {            // snapshot the active profile into the target slot
        wipeDir(n); const figs = {};
        for (const [id, e] of Object.entries(src.figures)) {
          if (e.has_modified_dump) { try { atomicWrite(binPath(n, id), fs.readFileSync(binPath(src.slot_number, id))); } catch (er) { if (er.code === 'ENOENT') { figs[id] = Object.assign({}, e, { has_modified_dump: false }); continue; } throw er; } }
          figs[id] = Object.assign({}, e);
        }
        x.figures = figs; x.fresh = src.fresh;
        const crs = {}; fs.mkdirSync(crDir(n), { recursive: true, mode: 0o750 });
        for (const [id, e] of Object.entries(src.crystals || {})) {
          try { atomicWrite(crPath(n, id), fs.readFileSync(crPath(src.slot_number, id))); crs[id] = Object.assign({}, e); } catch (er) { if (er.code !== 'ENOENT') throw er; }
        }
        x.crystals = crs; x.crystal_seq = Object.assign({}, src.crystal_seq);
        const trs = {}; fs.mkdirSync(trDir(n), { recursive: true, mode: 0o750 });
        for (const [id, e] of Object.entries(src.traps || {})) {
          try { atomicWrite(trPath(n, id), fs.readFileSync(trPath(src.slot_number, id))); trs[id] = Object.assign({}, e); } catch (er) { if (er.code !== 'ENOENT') throw er; }
        }
        x.traps = trs; x.trap_seq = Object.assign({}, src.trap_seq);
        try { atomicWrite(presetFile(n), fs.readFileSync(presetFile(src.slot_number))); } catch (er) { if (er.code !== 'ENOENT') throw er; if (er.code === 'ENOENT') dropPresets(n); }
      } else if (!src) { wipeDir(n); dropPresets(n); x.figures = {}; x.fresh = false; x.crystals = {}; x.crystal_seq = {}; x.traps = {}; x.trap_seq = {}; }
      x.name = name; x.is_empty = false; x.created_at = x.created_at || t; x.updated_at = t; x.last_played_at = t;
      if (typeof body.auto_save === 'boolean') x.auto_save = body.auto_save;
      x.portal = currentPortal ? JSON.parse(JSON.stringify(currentPortal)) : null;
      idx.active_slot = n; persist(); onChange({ type: 'profile.active', ...api.config() });
      return api.get(n);
    },
    load(s) {
      const n = slotNum(s), x = idx.slots[n]; if (x.is_empty) throw fail(409, 'slot is empty');
      x.last_played_at = now(); idx.active_slot = n; persist();
      onChange({ type: 'profile.active', ...api.config() });
      return api.get(n);
    },
    patch(s, body) {
      const n = slotNum(s), x = idx.slots[n]; if (x.is_empty) throw fail(409, 'slot is empty: save to it first');
      if (body.name === undefined && body.auto_save === undefined) throw fail(400, 'nothing to change');
      if (body.auto_save !== undefined && typeof body.auto_save !== 'boolean') throw fail(400, 'auto_save must be boolean');
      if (body.name !== undefined) { if (typeof body.name !== 'string') throw fail(400, 'invalid name'); x.name = cleanName(body.name); }
      if (body.auto_save !== undefined) x.auto_save = body.auto_save;
      x.updated_at = now(); persist(); onChange({ type: 'profile.changed', ...api.config() });
      return api.get(n);
    },
    clear(s) {
      const n = slotNum(s);
      wipeDir(n); dropPresets(n); idx.slots[n] = blank(n); if (idx.active_slot === n) idx.active_slot = null;
      persist(); onChange({ type: 'profile.active', ...api.config() }); return summary(idx.slots[n]);
    },
    reset(s) {
      const n = slotNum(s), x = idx.slots[n]; if (x.is_empty) throw fail(409, 'slot is empty');
      wipeDir(n); x.figures = {}; x.crystals = {}; x.crystal_seq = {}; x.traps = {}; x.trap_seq = {}; x.fresh = true; x.portal = null; x.updated_at = now(); persist();
      onChange({ type: 'profile.active', ...api.config() }); return api.get(n);
    },
    // Pico W write intercept. Returns {saved, reason?, ...}. Throws only on bad input.
    sync(figId, buf, ctx = {}) {
      if (!ID_RE.test(String(figId))) throw fail(400, 'invalid figure id');
      if (!Buffer.isBuffer(buf) || buf.length !== DUMP_SIZE) throw fail(400, `payload must be exactly ${DUMP_SIZE} bytes`);
      if (!exists(figId)) throw fail(404, 'unknown figure');
      const a = active();
      if (!a) return { saved: false, reason: 'no active profile' };
      if (!a.auto_save) return { saved: false, reason: 'auto-save off', active_slot: a.slot_number };
      if (templateElement(figId)) return syncCrystal(a, figId, buf, ctx.crystalId);
      if (ctx.trap) return syncTrap(a, figId, buf, ctx);                            // ref: Trap Team traps never touch a.figures / master   // ref: Creation Crystals never touch a.figures / master
      const p = binPath(a.slot_number, figId), prev = Object.hasOwn(a.figures, figId) ? a.figures[figId] : undefined;
      let same = false; try { same = fs.readFileSync(p).equals(buf); } catch {}
      if (!same) { fs.mkdirSync(slotDir(a.slot_number), { recursive: true, mode: 0o750 }); atomicWrite(p, buf); }
      const st = parseDump(buf), t = now();
      a.figures[figId] = { level: st ? st.level : (prev ? prev.level : null), xp: st ? st.xp : (prev ? prev.xp : null), gold: st ? st.gold : (prev ? prev.gold : null), parsed_name: st ? st.name : (prev ? prev.parsed_name || '' : ''), has_modified_dump: true, updated_at: t };
      a.updated_at = t; persist();
      const out = { saved: true, unchanged: same, parsed: !!st, active_slot: a.slot_number, figure_id: figId, ...a.figures[figId] };
      onChange({ type: 'figure.update', slot: a.slot_number, figure_id: figId, level: out.level, xp: out.xp, gold: out.gold, parsed_name: out.parsed_name, parsed: !!st, updated_at: t, rev: idx.rev });
      return out;
    },
  };
  return api;
}
module.exports = init; module.exports.parseDump = parseDump; module.exports.buildDump = buildDump; module.exports.atomicWrite = atomicWrite; module.exports.parseName = parseName; module.exports.templateElement = templateElement; module.exports.parseTrap = parseTrap; module.exports.buildTrapDump = buildTrapDump; module.exports.trapWriteProblem = trapWriteProblem; module.exports.villainName = villainName; module.exports.VILLAINS = VILLAINS;
