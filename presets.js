'use strict';
// Team presets ("Saved Loadouts"), ref. Per profile, stored ONLY at <profilesDir>/slot_NN/presets.json.
// Paths come from profiles.presetPath() (validated slot 1-50); preset ids are server-generated hex, never used in a path.
// Strict schema on read and write; atomic temp+fsync+rename writes; master dumps are never touched.
const fs = require('fs'), crypto = require('crypto');
const MAX_PRESETS = 30, MAX_FILE = 64 * 1024;
const NAME_RE = /^[\p{L}\p{N} ()'.&\/_-]{1,40}$/u;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/, PID_RE = /^[0-9a-f]{16}$/;
const fail = (code, msg) => Object.assign(new Error(msg), { code });

module.exports = function init({ profiles, atomicWrite, slotKeys, find, hasDump, slotAccepts, now = () => new Date().toISOString() }) {
  const keys = new Set(slotKeys);
  // Normalise one slot map; returns a fresh object holding only known keys/fields. Throws 400 on anything unexpected.
  function cleanSlots(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(400, 'slots must be an object');
    const out = {};
    for (const [k, e] of Object.entries(raw)) {
      if (!keys.has(k)) throw fail(400, `unknown slot '${k.slice(0, 20)}'`);
      if (e == null) continue;
      if (typeof e !== 'object' || Array.isArray(e)) throw fail(400, 'slot entry must be an object');
      for (const f of Object.keys(e)) if (f !== 'figureId' && f !== 'bottomId') throw fail(400, `unexpected field '${f.slice(0, 20)}'`);
      if (typeof e.figureId !== 'string' || !ID_RE.test(e.figureId)) throw fail(400, 'invalid figureId');
      const o = { figureId: e.figureId };
      if (e.bottomId != null) { if (typeof e.bottomId !== 'string' || !ID_RE.test(e.bottomId)) throw fail(400, 'invalid bottomId'); o.bottomId = e.bottomId; }
      out[k] = o;
    }
    if (!Object.keys(out).length) throw fail(400, 'a preset needs at least one figure');
    return out;
  }
  function read(p) {
    let txt; try { const st = fs.lstatSync(p.file); if (!st.isFile() || st.size > MAX_FILE) throw fail(500, 'presets file invalid or too large'); txt = fs.readFileSync(p.file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    let j; try { j = JSON.parse(txt); } catch { return []; }
    if (!j || j.version !== 1 || !Array.isArray(j.presets)) return [];
    const out = [];
    for (const x of j.presets.slice(0, MAX_PRESETS)) {           // drop (never repair) anything that fails the schema
      try {
        if (!x || typeof x.id !== 'string' || !PID_RE.test(x.id) || typeof x.name !== 'string' || !NAME_RE.test(x.name) || x.name !== x.name.trim() || !x.name.trim()) continue;
        out.push({ id: x.id, name: x.name, created_at: typeof x.created_at === 'string' ? x.created_at.slice(0, 40) : null, slots: cleanSlots(x.slots) });
      } catch {}
    }
    return out;
  }
  function write(p, list) {
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o750 });
    const data = JSON.stringify({ version: 1, presets: list });
    if (Buffer.byteLength(data) > MAX_FILE) throw fail(500, 'presets payload too large');
    atomicWrite(p.file, data);
  }
  const need = (p, why) => { if (p.empty) throw fail(409, 'profile slot is empty: save a profile there first'); if (why && !p.active) throw fail(409, 'profile is not active: load it first'); };
  const view = (list, p) => ({ slot: p.n, is_active: p.active, max: MAX_PRESETS, presets: list.map(x => ({ id: x.id, name: x.name, created_at: x.created_at, slots: x.slots })) });

  return {
    list(slot) { const p = profiles.presetPath(slot); if (p.empty) return view([], p); return view(read(p), p); },
    // Save: `slots` is the live portal (server state) unless the caller sends an explicit map. Figures must exist and fit their slot.
    save(slot, body, portal) {
      const p = profiles.presetPath(slot); need(p, true);
      if (typeof body.name !== 'string' || !NAME_RE.test(body.name.trim())) throw fail(400, 'name: 1-40 letters, digits, spaces and ( ) \' . & / _ -');
      const slots = cleanSlots(body.slots !== undefined ? body.slots : portal);
      for (const [k, e] of Object.entries(slots)) {
        const fig = find(e.figureId); if (!fig) throw fail(400, `unknown figure in ${k}`);
        if (!slotAccepts(k, fig)) throw fail(400, `${fig.category} does not fit slot ${k}`);
        if (fig.category === 'swapforce') { const b = find(e.bottomId); if (fig.half !== 'top' || !b || b.category !== 'swapforce' || b.half !== 'bottom') throw fail(400, `swapforce in ${k} needs top + bottom`); }
        else if (e.bottomId) throw fail(400, 'bottomId only valid for swapforce');
      }
      const list = read(p); const nm = body.name.trim();
      const same = list.findIndex(x => x.name.toLowerCase() === nm.toLowerCase());
      if (same < 0 && list.length >= MAX_PRESETS) throw fail(409, `at most ${MAX_PRESETS} presets per profile`);
      const rec = { id: same >= 0 ? list[same].id : crypto.randomBytes(8).toString('hex'), name: nm, created_at: now(), slots };
      if (same >= 0) list[same] = rec; else list.push(rec);
      write(p, list); return { preset: rec, replaced: same >= 0 };
    },
    remove(slot, id) {
      const p = profiles.presetPath(slot); need(p, false);
      if (!PID_RE.test(String(id))) throw fail(404, 'unknown preset');
      const list = read(p), n = list.filter(x => x.id !== id);
      if (n.length === list.length) throw fail(404, 'unknown preset');
      write(p, n); return { deleted: id };
    },
    // Resolve a preset into a validated slot map for loading. Entries whose figure is gone or lacks a verified dump are skipped and reported.
    resolve(slot, id) {
      const p = profiles.presetPath(slot); need(p, true);
      if (!PID_RE.test(String(id))) throw fail(404, 'unknown preset');
      const x = read(p).find(r => r.id === id); if (!x) throw fail(404, 'unknown preset');
      const ok = {}, skipped = [];
      for (const [k, e] of Object.entries(x.slots)) {
        const fig = find(e.figureId), bot = e.bottomId ? find(e.bottomId) : null;
        const badSwap = fig && (fig.category === 'swapforce'
          ? (fig.half !== 'top' || !bot || bot.category !== 'swapforce' || bot.half !== 'bottom' || !hasDump(bot))
          : !!e.bottomId);
        if (!fig || !slotAccepts(k, fig) || !hasDump(fig) || badSwap) { skipped.push(k); continue; }
        ok[k] = e;
      }
      return { preset: x, slots: ok, skipped };
    },
  };
};
