'use strict';
const EL = { magic:['✦','#8a5cff'], tech:['⚙','#f0a43a'], water:['💧','#3aa0ff'], fire:['🔥','#ff6a3a'], earth:['⛰','#b08a4a'], air:['☁','#9ad6ff'], life:['🌿','#4cd17a'], undead:['💀','#9a8fb8'], light:['☀','#ffe27a'], dark:['☾','#a070d0'] };
const CATS = { skylander:'Skylander', giant:'Giant', swapforce:'Swap Force', trapmaster:'Trap Master', supercharger:'SuperCharger', sensei:'Sensei', vehicle:'Vehicle', trap:'Trap', item:'Item' };
const SLOTS = { p1:['Player 1','character'], p2:['Player 2','character'], vehicle:['Vehicle','vehicle'], trap:['Trap','trap'], item:['Magic Item / Crystal','item'] };
const CHAR = new Set(['skylander','giant','swapforce','trapmaster','supercharger','sensei']);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const isCrystal = f => f.category === 'item' && /-creation-crystal$/.test(f.id);   // ref: playable character in Imaginators -> Player slots, not the passive item slot
const accepts = (slot, f) => SLOTS[slot][1] === 'character' ? (CHAR.has(f.category) || isCrystal(f)) : SLOTS[slot][1] === 'item' ? f.category === 'item' && !isCrystal(f) : f.category === SLOTS[slot][1];

// ---------- settings / local prefs
const LS = { get:(k,d)=>{ try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set:(k,v)=>localStorage.setItem(k, JSON.stringify(v)) };
let cfg = Object.assign({ mode:'live' }, LS.get('portal.cfg2', {}), { baseUrl:'' });   // ref: default Live, always relative /api, no token (new key drops stale mock/IP/token cfg)
try { localStorage.removeItem('portal.cfg'); } catch {}
let favs = new Set(LS.get('portal.favs', []));
const f = { q:'', el:null, cat:null, fav:false, ph:LS.get('portal.showPh', false) === true, game:+LS.get('portal.game', 0) || 0, zone:null, bc:'' };
let moreOpen = false;
// ref: generation filter. Labels are display-only and kept apart from the numeric data (figure-meta.json) so an export can swap them.
const GAMES = { 1:"Spyro's Adventure", 2:'Giants', 3:'Swap Force', 4:'Trap Team', 5:'SuperChargers', 6:'Imaginators' };
const ZONES = { climb:'Climb', speed:'Speed', dig:'Dig', bounce:'Bounce', spin:'Spin', rocket:'Rocket', teleport:'Teleport', stealth:'Stealth' };
// Imaginators Battle Class: key stored as figure-meta 'bc'; figures without one only show under All Classes.
const BCLASSES = { bazooker:'Bazooker', bowslinger:'Bowslinger', brawler:'Brawler', knight:'Knight', ninja:'Ninja', quickshot:'Quickshot', sentinel:'Sentinel', smasher:'Smasher', sorcerer:'Sorcerer', swashbuckler:'Swashbuckler' };
let META = {};
async function loadMeta(){ try { const r = await fetch('figure-meta.json'); if (r.ok) META = await r.json(); } catch {} }
const metaOf = x => META[x.sourceId || x.id] || META[x.id] || {};
// gen 0 = every game; unknown gen = never hidden. Later-game traps/items are kept but flagged (limited use).
const gameFits = (x, g) => { const m = metaOf(x); return !g || m.gen == null || m.gen === 0 || m.gen <= g; };
const bcOf = x => { const k = metaOf(x).bc; return BCLASSES[k] ? k : ''; };
const gameNote = (x, g) => { const m = metaOf(x); return g && m.gen > 0 && m.gen < g && (x.category === 'trap' || x.category === 'item') ? `Limited use in ${GAMES[g]}` : ''; };
let figures = [], slots = {};

// ---------- API adapters (identical contract; see API.md)
class ApiError extends Error { constructor(m, code){ super(m); this.code = code; } }
const mockApi = {
  _s(){ return Object.assign({ slots:{}, copies:{}, overrides:{} }, LS.get('portal.mock', {})); },
  _save(s){ LS.set('portal.mock', s); },
  async _lib(){ if (!this.lib) this.lib = await (await fetch('library.json')).json(); return this.lib; },
  async _find(id, s){ if (!ID_RE.test(String(id))) return null; return s.copies[id] || (await this._lib()).find(x => x.id === id) || null; },
  _view(s, x){ return x && Object.assign({}, x, s.overrides[x.id] || {}); },
  async _slot(s, k){ const e = s.slots[k]; if (!e) return null; const t = this._view(s, await this._find(e.figureId, s)); if (!t) return null;
    const b = e.bottomId ? this._view(s, await this._find(e.bottomId, s)) : null;
    return { figureId:e.figureId, bottomId:e.bottomId||null, name:b?`${t.name} / ${b.name}`:t.name, element:t.element, category:t.category, level:t.level, gold:t.gold }; },
  async _slots(s){ const o = {}; for (const k in SLOTS) o[k] = await this._slot(s, k); return o; },
  async health(){ return { ok:true, mode:'mock-browser', capabilities:['slots','library','swapforce','copies'] }; },
  async library(){ const s = this._s(); return { figures:(await this._lib()).concat(Object.values(s.copies)).map(x => this._view(s, x)) }; },
  async slots(){ return { slots: await this._slots(this._s()) }; },
  async setSlot(slot, body){ const s = this._s(); if (!(slot in SLOTS)) throw new ApiError('unknown slot', 404);
    const fig = await this._find(body.figureId, s); if (!fig) throw new ApiError('invalid or unknown figureId', 400);
    if (!accepts(slot, fig)) throw new ApiError(`slot '${slot}' does not accept ${fig.category}`, 409);
    const e = { figureId:fig.id };
    if (fig.category === 'swapforce') { const b = await this._find(body.bottomId, s);
      if (fig.half !== 'top' || !b || b.half !== 'bottom') throw new ApiError('swapforce needs top + bottom halves', 400); e.bottomId = b.id; }
    s.slots[slot] = e; this._save(s); return { slot, figure: await this._slot(s, slot) }; },
  async clearSlot(slot){ const s = this._s(); delete s.slots[slot]; this._save(s); return { slot, figure:null }; },
  async clear(){ const s = this._s(); s.slots = {}; this._save(s); return { slots: await this._slots(s) }; },
  async copy(id){ const s = this._s(); const src = await this._find(id, s); if (!src) throw new ApiError('unknown figure', 404);
    const base = src.sourceId || src.id; let n = 1; while (s.copies[`${base}-copy${n}`]) n++; const nid = `${base}-copy${n}`;
    s.copies[nid] = Object.assign({}, this._view(s, src), { id:nid, sourceId:base, copy:true, name:`${src.name} (copy ${n})` }); this._save(s); return { figure:s.copies[nid] }; },
  async patch(id, b){ const s = this._s(); const fig = await this._find(id, s); if (!fig) throw new ApiError('unknown figure', 404);
    if (!fig.copy && b.confirmOriginal !== fig.id) throw new ApiError('editing an original requires confirmOriginal', 409);
    const p = {}; if (b.level !== undefined) p.level = b.level; if (b.gold !== undefined) p.gold = b.gold; if (b.name !== undefined) p.name = b.name;
    if (fig.copy) Object.assign(s.copies[id], p); else s.overrides[id] = Object.assign(s.overrides[id] || {}, p);
    this._save(s); return { figure: this._view(s, await this._find(id, s)) }; },
  async remove(id){ const s = this._s(); if (!s.copies[id]) throw new ApiError('only copies can be deleted', 404); delete s.copies[id];
    for (const k in s.slots) if (s.slots[k].figureId === id || s.slots[k].bottomId === id) delete s.slots[k]; this._save(s); return { deleted:id }; },
};
async function http(method, path, body){
  const base = '';
  const h = {}; if (body !== undefined) h['Content-Type'] = 'application/json';
  let r; try { r = await fetch(base + path, { method, headers:h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) }); }
  catch { throw new ApiError('Cannot reach portal at ' + (base || 'this host'), 0); }
  const j = await r.json().catch(() => ({})); if (!r.ok) { if (r.status === 401) showLogin(); throw new ApiError(j.error || 'HTTP ' + r.status, r.status); } return j;
}
const liveApi = {
  health:()=>http('GET','/api/health'), library:()=>http('GET','/api/library'), slots:()=>http('GET','/api/slots'),
  setSlot:(s,b)=>http('POST','/api/slots/'+s,b), clearSlot:s=>http('DELETE','/api/slots/'+s), clear:()=>http('POST','/api/clear',{}),
  copy:id=>http('POST',`/api/library/${id}/copy`,{}), patch:(id,b)=>http('PATCH','/api/library/'+id,b), remove:id=>http('DELETE','/api/library/'+id),
};
async function dumpHttp(method, path, body, name){
  const base = '';   // ref: dumps always go to this server (relative /api path); no token, no Live-mode gate
  const hd = {};
  if (body) hd['Content-Type'] = 'application/octet-stream';
  let r; try { r = await fetch(base + path + (name ? '?name=' + encodeURIComponent(name) : ''), { method, headers:hd, body, signal: AbortSignal.timeout(30000) }); }
  catch { throw new ApiError('Cannot reach portal at ' + (base || 'this host'), 0); }
  const j = await r.json().catch(() => ({})); if (!r.ok) { if (r.status === 401) showLogin(); throw new ApiError(j.error || 'HTTP ' + r.status, r.status); } return j;
}
const api = () => cfg.mode === 'live' ? liveApi : mockApi;

// ---------- tiny DOM helper (text only; never innerHTML with data)
function h(tag, attrs, ...kids){ const e = document.createElement(tag);
  for (const k in (attrs||{})) { const v = attrs[k]; if (k === 'on') for (const ev in v) e.addEventListener(ev, v[ev]); else if (k === 'class') e.className = v; else if (v === true) e.setAttribute(k,''); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); return e; }
const $ = id => document.getElementById(id);
let toastT; function toast(msg, bad){ const t = $('toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 2600); }
const elBadge = e => h('span', { class:'el', style:`color:${EL[e]?.[1]||'#ccc'}` }, (EL[e]?.[0]||'?') + ' ' + e[0].toUpperCase() + e.slice(1));
async function act(fn, ok){ try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); setBadge(e.code === 0 ? 'err' : null); } finally { await refreshSlots(); } }

// ---------- portraits (manifest-driven, safe fallbacks)
let MANIFEST = {}, MVER = '';
const SAFE_IMG = /^\/assets\/(images\/(characters|elements)\/[A-Za-z0-9._-]+|custom\/[a-z0-9][a-z0-9_-]{0,63}\.png)$/;
async function loadManifest(){ try { const r = await fetch('/assets/manifest.json'); if (r.ok) { const t = await r.text(); MANIFEST = JSON.parse(t); MVER = t.length + '-' + (r.headers.get('etag') || '').replace(/\W/g, ''); } } catch {} }
function portrait(id, element, cls){
  const m = MANIFEST[id] || MANIFEST[String(id).replace(/-copy\d+$/, '')] || {}, el = EL[element] ? element : null;
  const src = m.image && SAFE_IMG.test(m.image) && !m.image.includes('..') ? m.image : null;
  const icon = el ? `/assets/images/elements/${el}.png` : null;
  const img = h('img', { class:cls || 'portrait', alt:'', decoding:'async', loading:'lazy', draggable:'false' });
  let stage = 0;
  img.onerror = () => { if (stage === 0 && icon && !img.src.startsWith(location.origin + icon)) { stage = 1; img.classList.add('fb'); img.src = icon; } else { img.onerror = null; img.replaceWith(h('span', { class:'pfb' }, EL[element]?.[0] || '?')); } };
  img.src = (src || icon || '') + (MVER && (src || icon) ? '?v=' + MVER : '');
  if (!src) img.classList.add('fb');
  return img;
}
// ---------- dock
const SLOT_EL = { p1:'magic', p2:'life', vehicle:'fire', trap:'water', item:'crystal' };
const SLOT_ICON = { p1:'⚔', p2:'⚔', vehicle:'⚙', trap:'◈', item:'◆' };
function renderDock(){
  const box = $('slots'); box.replaceChildren();
  for (const k in SLOTS) { const s = slots[k]; const el = s ? s.element : SLOT_EL[k];
    const med = h('div', { class:'medal', 'data-el':el }, h('div', { class:'ring' }), h('div', { class:'face' }, s ? portrait(s.figureId, s.element) : SLOT_ICON[k]),
      s ? h('span', { class:'gem', title:el }, EL[el]?.[0] || '◆') : null);
    const emptyTap = () => { $('q').focus(); $('q').scrollIntoView({ behavior:'smooth', block:'center' }); };
    box.append(h('div', { class:'slot' + (s ? ' full' : ''), 'data-slot':k, 'data-el':el },
      h('div', { class:'lbl' }, SLOTS[k][0]),
      s ? h('div', { class:'medwrap', title:'Tap to unload', on:{ click:() => act(() => api().clearSlot(k), SLOTS[k][0] + ' unloaded') } }, med) : h('div', { class:'medwrap', role:'button', tabindex:'0', on:{ click:emptyTap, keydown:e => { if (e.key === 'Enter') emptyTap(); } } }, med),
      s && k === 'trap' && s.trap_state ? [ h('div', { class:'nm', title:`${s.name} • ${s.villain ? 'Trapped: ' + s.villain.name : 'No villain trapped'}` }, h('span', { class:'nm1' }, s.name), h('span', { class:'nm2 vil' + (s.villain ? ' on' : '') }, s.villain ? 'Trapped: ' + s.villain.name : 'Empty trap')),   // ref: villain decoded from the trap dump (textContent only)
            h('button', { class:'btn mini', on:{ click:() => act(() => api().clearSlot(k), SLOTS[k][0] + ' unloaded') } }, 'Unload') ]
      : s ? [ h('div', { class:'nm', title:`${s.name} • Lv ${s.level}${s.gold ? ' • ' + s.gold + ' gold' : ''}` }, h('span', { class:'nm1' }, s.name), h('span', { class:'nm2' }, `Lv ${s.level}${s.gold ? ' • ' + s.gold + ' gold' : ''}`)), h('div', { class:'bar' }, h('i', { style:`width:${Math.min(100, s.level * 5)}%` })),
            h('button', { class:'btn mini', on:{ click:() => act(() => api().clearSlot(k), SLOTS[k][0] + ' unloaded') } }, 'Unload') ]
        : [ h('div', { class:'empty' }, 'Empty (Tap to place)'), h('div', { class:'bar' }, h('i')) ]));
  }
}
async function refreshSlots(){ try { slots = (await api().slots()).slots || {}; if (window.profOverlay) for (const k in slots) if (slots[k]) slots[k] = profOverlay(slots[k], slots[k].figureId); setBadge('ok'); } catch (e) { setBadge('err'); } renderDock(); }
let badgeSrv = 'ok', picowOnline = null, badgePaused = false;   // badgeSrv: 'ok' | 'err' (portal API unreachable); picowOnline: null (unknown) | true | false (heartbeat expired)
function setBadge(state){ if (state !== undefined) badgeSrv = state === 'err' ? 'err' : 'ok';
  const b = $('modeBadge'); if (cfg.mode !== 'live') { b.className = 'badge'; b.textContent = 'Mock Portal'; return; }
  if (badgeSrv === 'err') { b.className = 'badge err'; b.textContent = 'Portal: unreachable'; }
  else if (picowOnline === true) { b.className = 'badge live'; b.textContent = 'Live: SkyDock'; }
  else if (picowOnline === false) { b.className = 'badge err'; b.textContent = 'SkyDock: offline'; }
  else { b.className = 'badge'; b.textContent = 'SkyDock: checking\u2026'; } }
// the green badge follows the Pico W heartbeat (server marks it offline after ~15 s of silence), not just "the portal answers"
async function refreshPicowBadge(){ if (cfg.mode !== 'live' || badgePaused) return;
  try { const r = await fetch('/api/picow/status', { cache:'no-store' });
    if (r.status === 401) { badgePaused = true; picowOnline = null; badgeSrv = 'ok'; }          // login required: stop polling until boot() passes the auth check
    else if (r.ok) { badgeSrv = 'ok'; picowOnline = !!(await r.json()).online; }
    else { badgeSrv = 'err'; picowOnline = null; } }
  catch { badgeSrv = 'err'; picowOnline = null; }
  setBadge(); }
setInterval(refreshPicowBadge, 5000);

// ---------- library
function chips(box, items, key){ box.replaceChildren(); const mk = (label, val) => { const sp = key === 'el' ? label.indexOf(' ') : -1, name = sp > 0 ? label.slice(sp + 1) : label;
    return h('button', { class:'chip' + (key === 'el' ? ' el-' + val : ''), title:name, 'aria-label':name, 'aria-pressed': String(f[key] === val), on:{ click:() => { f[key] = f[key] === val ? null : val; renderChips(); renderGrid(); } } },
      sp > 0 ? [h('span', { class:'ci', 'aria-hidden':'true' }, label.slice(0, sp)), h('span', { class:'cl' }, ' ' + name)] : label); };
  for (const [v, l] of items) box.append(mk(l, v)); }
// filters living inside the More Filters drawer (Type, Zone ability, placeholders); the badge counts these only
const moreCount = () => (f.cat ? 1 : 0) + (f.zone ? 1 : 0) + (f.ph ? 1 : 0);
const anyFilter = () => !!(f.q.trim() || f.el || f.cat || f.fav || f.zone || f.bc || f.game || f.ph);
function syncBar(){ const n = moreCount(), c = $('moreCnt'); c.hidden = !n; c.textContent = n;
  const mb = $('moreBtn'); mb.setAttribute('aria-expanded', String(moreOpen)); mb.classList.toggle('active', n > 0); mb.title = n ? n + ' active filter' + (n > 1 ? 's' : '') + ' in this drawer' : 'More filters';
  $('moreBox').hidden = !moreOpen; $('favBtn').setAttribute('aria-pressed', String(f.fav)); $('resetBtn').hidden = !anyFilter(); }
function renderChips(){
  chips($('chipsEl'), Object.keys(EL).map(e => [e, EL[e][0] + ' ' + e[0].toUpperCase() + e.slice(1)]), 'el');
  chips($('chipsCat'), Object.entries(CATS), 'cat');
  const nph = figures.filter(x => x.placeholder).length;
  $('chipsCat').append(h('button', { class:'chip', id:'phToggle', title:'Placeholders have no verified dump and cannot be loaded', 'aria-pressed':String(f.ph), on:{ click:() => { f.ph = !f.ph; LS.set('portal.showPh', f.ph); renderChips(); renderGrid(); } } }, (f.ph ? 'Hide' : 'Show') + ' placeholders' + (nph ? ` (${nph})` : '')));
  chips($('chipsZone'), Object.entries(ZONES), 'zone');
  const gs = $('gameSel'); if (!gs.options.length) { gs.append(h('option', { value:'0' }, 'All games')); for (const g in GAMES) gs.append(h('option', { value:g }, `Gen ${g}: ${GAMES[g]}`)); gs.addEventListener('change', () => { f.game = +gs.value; LS.set('portal.game', f.game); renderGrid(); }); }
  gs.value = String(f.game);
  const bs = $('bcSel'); if (!bs.options.length) { bs.append(h('option', { value:'' }, 'All Classes')); for (const k in BCLASSES) bs.append(h('option', { value:k }, BCLASSES[k])); bs.addEventListener('change', () => { f.bc = bs.value; renderGrid(); }); }
  bs.value = f.bc; $('q').value = f.q; syncBar();
}
$('favBtn').addEventListener('click', () => { f.fav = !f.fav; syncBar(); renderGrid(); });
$('moreBtn').addEventListener('click', () => { moreOpen = !moreOpen; syncBar(); });
$('resetBtn').addEventListener('click', () => { Object.assign(f, { q:'', el:null, cat:null, fav:false, ph:false, game:0, zone:null, bc:'' }); LS.set('portal.showPh', false); LS.set('portal.game', 0); renderChips(); renderGrid(); });
function visible(){ const q = f.q.trim().toLowerCase();
  return figures.filter(x => (f.ph || !x.placeholder) && (!q || x.name.toLowerCase().includes(q) || (bcOf(x) && BCLASSES[bcOf(x)].toLowerCase().includes(q))) && (!f.bc || bcOf(x) === f.bc) && (!f.el || x.element === f.el) && (!f.cat || x.category === f.cat) && (!f.fav || favs.has(x.id)) && gameFits(x, f.game) && (!f.zone || metaOf(x).zone === f.zone)); }
function label(x){ return x.half ? `${x.name} (${x.half === 'top' ? 'Top' : 'Bottom'})` : x.name; }
function renderGrid(){ syncBar(); const g = $('grid'); g.replaceChildren(); const list = visible();
  if (!list.length) g.append(h('div', { class:'empty-msg' }, 'No figures match.'));
  for (const x of list.slice(0, 1000)) g.append(h('div', { class:'card' + (x.placeholder ? ' ph' : ''), title:x.placeholder ? 'Placeholder / No Dump' : '', 'data-id':x.id, 'data-el':x.element, role:'button', tabindex:'0', on:{ click:() => pick(x), keydown:e => { if (e.key === 'Enter') pick(x); } } },
    h('div', { class:'art', 'aria-hidden':'true' }, portrait(x.sourceId || x.id, x.element)),
    x.placeholder ? h('div', { class:'phtag' }, x.placeholder_type === 'missing_official' ? 'Missing' : 'No Dump') : null,
    h('button', { class:'fav' + (favs.has(x.id) ? ' on' : ''), 'aria-label':'Favorite', on:{ click:e => { e.stopPropagation(); favs.has(x.id) ? favs.delete(x.id) : favs.add(x.id); LS.set('portal.favs', [...favs]); renderGrid(); } } }, favs.has(x.id) ? '★' : '☆'),
    h('div', { class:'info' }, h('div', { class:'nm' }, label(x)), elBadge(x.element), bcOf(x) ? h('div', { class:'gnote bcls', title:'Imaginators Battle Class' }, BCLASSES[bcOf(x)]) : null, gameNote(x, f.game) ? h('div', { class:'gnote', title:'Works, but only for bonus / gold / racing-boost style use in this game' }, gameNote(x, f.game)) : null, metaOf(x).zone ? h('div', { class:'gnote zone' }, ZONES[metaOf(x).zone] + ' zone') : null, h('div', { class:'meta' }, `${CATS[x.category]} · `, h('span', { class:'lvg' }, `Lv ${x.level} · ${x.gold} gold`), x.copy ? ' · copy' : ''))));
}
async function loadLibrary(){ try { figures = ((await api().library()).figures || []).map(x => window.profOverlay ? profOverlay(x) : x); } catch (e) { figures = []; toast(e.message, true); } renderChips(); renderGrid(); }

// ---------- sheet
function openSheet(title, ...body){ $('sheetBody').replaceChildren(h("h2", null, title), ...body.filter(x => x != null && x !== false)); $('sheetBg').hidden = false; }
let keyHold = false;   // v1.0.1: a freshly generated key is on screen: the sheet cannot be closed until "I saved this key" is ticked
function closeSheet(){ if (keyHold) { toast('Save your key first, then tick "I saved this key"', true); return; } $('sheetBg').hidden = true; $('sheetBody').replaceChildren();   // drops any one-time API key shown in the sheet
  if (typeof stopPicowLive === 'function') stopPicowLive(); }
$('sheetX').onclick = closeSheet; $('sheetBg').addEventListener('click', e => { if (e.target.id === 'sheetBg') closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

function autoSlot(x){
  if (x.category === 'vehicle') return 'vehicle'; if (x.category === 'trap') return 'trap'; if (x.category === 'item' && !isCrystal(x)) return 'item';
  return !slots.p1 ? 'p1' : !slots.p2 ? 'p2' : 'p1';
}
async function load(slot, x, bottom){ closeSheet(); const body = { figureId:x.id }; if (bottom) body.bottomId = bottom.id;
  await act(() => api().setSlot(slot, body), `${SLOTS[slot][0]}: ${bottom ? x.name + ' / ' + bottom.name : x.name}`); }
function pick(x){
  if (x.category === 'swapforce') return mixer(x);
  const targets = Object.keys(SLOTS).filter(k => accepts(k, x));
  const a = autoSlot(x);
  const ph = !!x.placeholder;
  openSheet(x.name, elBadge(x.element), h('p', { class:'hint' }, `${CATS[x.category]}${bcOf(x) ? ' · ' + BCLASSES[bcOf(x)] : ''} · Lv ${x.level} · ${x.gold} gold`),
    ph ? h('p', { class:'warn' }, 'Placeholder / No Dump: no verified dump exists for this figure yet, so it cannot be loaded onto the portal. Import a verified 1,024-byte dump to enable it.') : null,
    h('div', { class:'row' }, h('button', { class:'btn primary', disabled:ph, on:{ click:() => load(a, x) } }, `Auto-assign → ${SLOTS[a][0]}`)),
    !ph && (targets.length > 1 || slots[a]) ? h('div', { class:'row' }, targets.map(k => h('button', { class:'btn', on:{ click:() => load(k, x) } }, (slots[k] ? 'Replace ' : 'Load ') + SLOTS[k][0]))) : null);
}

// ---------- swap force mixer
function mixer(preset){
  let top = preset?.half === 'top' ? preset : null, bottom = preset?.half === 'bottom' ? preset : null, target = !slots.p1 ? 'p1' : !slots.p2 ? 'p2' : 'p1';
  const sf = figures.filter(x => x.category === 'swapforce' && (f.ph || !x.placeholder));
  const body = h('div'); const draw = () => { body.replaceChildren(
    h('div', { class:'cols' }, ['top','bottom'].map(half => h('div', null, h('div', { class:'hint' }, half === 'top' ? 'Top half' : 'Bottom half'),
      h('div', { class:'list' }, sf.filter(x => x.half === half).map(x => h('button', { class:'item', disabled:!!x.placeholder, title:x.placeholder ? 'Placeholder / No Dump' : '', 'aria-pressed':String((half === 'top' ? top : bottom)?.id === x.id), on:{ click:() => { half === 'top' ? top = x : bottom = x; draw(); } } }, `${x.name}${x.copy ? ' (copy)' : ''}${x.placeholder ? ' — no dump' : ''}`)))))),
    h('div', { class:'field' }, h('label', null, 'Target slot'), h('select', { on:{ change:e => target = e.target.value } }, ['p1','p2'].map(k => h('option', { value:k, selected:k === target }, SLOTS[k][0])))),
    h('p', { class:'hint' }, top && bottom ? `Combo: ${top.name} / ${bottom.name}` : 'Pick one Top and one Bottom half.'),
    h('div', { class:'row' }, h('button', { class:'btn primary', disabled:!(top && bottom) || top.placeholder || bottom.placeholder, on:{ click:() => load(target, top, bottom) } }, 'Load combo onto portal'))); };
  openSheet('Swap Force Mixer', body); draw();
}

// ---------- collection
function collection(sel){
  const body = h('div'); let qs = '';
  const draw = () => { const list = figures.filter(x => !qs || x.name.toLowerCase().includes(qs)).slice(0, 80);
    body.replaceChildren(
      h('div', { class:'field' }, h('input', { type:'search', placeholder:'Find figure or copy…', value:qs, on:{ input:e => { qs = e.target.value.toLowerCase(); draw(); body.querySelector('input').focus(); } } })),
      h('div', { class:'list' }, list.map(x => h('button', { class:'item', 'aria-pressed':String(sel?.id === x.id), on:{ click:() => { sel = x; draw(); } } }, `${label(x)} · ${x.element} · Lv ${x.level}${x.copy ? ' · copy' : ''}`))),
      sel ? editor(sel, s => { sel = s; }, draw) : h('p', { class:'hint' }, 'Select a figure to view or edit its metadata. Edits go to a copy; originals stay untouched unless you explicitly confirm.')); };
  openSheet('Collection / Dumps', body, dumpImport()); draw();
}
function editor(x, setSel, redraw){
  let confirmed = false; const lv = h('input', { type:'number', min:1, max:20, value:x.level }), gd = h('input', { type:'number', min:0, max:99999, value:x.gold }), nm = h('input', { type:'text', maxlength:40, value:x.name });
  const body = () => ({ level:+lv.value, gold:+gd.value, name:nm.value });
  const save = async extra => { const r = await act(() => api().patch(x.id, Object.assign(body(), extra)), 'Saved'); if (r) { await loadLibrary(); setSel(figures.find(y => y.id === x.id) || null); redraw(); } };
  const ck = h('input', { type:'checkbox', on:{ change:e => { confirmed = e.target.checked; ob.disabled = !confirmed; } } });
  const ob = h('button', { class:'btn danger', disabled:true, on:{ click:() => save({ confirmOriginal:x.id }) } }, 'Modify original dump');
  return h('div', null, h('h2', null, (x.copy ? 'Edit copy: ' : 'Original: ') + x.name),
    h('div', { class:'field' }, h('label', null, 'Name'), nm), h('div', { class:'row' }, h('div', { class:'field' }, h('label', null, 'Level (1–20)'), lv), h('div', { class:'field' }, h('label', null, 'Gold'), gd)),
    x.copy ? h('div', { class:'row' }, h('button', { class:'btn primary', on:{ click:() => save({}) } }, 'Save copy'),
        h('button', { class:'btn danger', on:{ click:async () => { if (await act(() => api().remove(x.id), 'Copy deleted')) { await loadLibrary(); setSel(null); redraw(); } } } }, 'Delete copy'))
      : [ h('div', { class:'row' }, h('button', { class:'btn primary', on:{ click:async () => { const r = await act(() => api().copy(x.id), 'Copy created'); if (r) { await loadLibrary(); setSel(figures.find(y => y.id === r.figure.id)); redraw(); } } } }, 'Create editable copy (safe)')),
          h('p', { class:'warn' }, 'Originals are read-only by default. Modifying one overwrites the real dump.'),
          h('label', { class:'check' }, ck, 'I understand this changes the original dump'), ob ]);
}

// ---------- dump import (always against this server; token-free)
const DUMP_EXT = ['.bin','.dump','.sky','.nfc','.zip'];
function dumpImport(){
  const out = h('div', { class:'dumpout', role:'status' }), sum = h('p', { class:'hint' }, 'Dumps: …');
  const refresh = async () => {
    try { const c = await dumpHttp('GET', '/api/dumps'); sum.textContent = `Stored dumps: ${c.total} · matched to figures: ${c.matched} · unmatched: ${c.unmatched}`; } catch (e) { sum.textContent = 'Dump store unavailable: ' + e.message; } };
  const upload = async files => {
    const list = [...files]; out.replaceChildren(); let ok = 0, bad = 0;
    for (const file of list) {
      const ext = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
      if (!DUMP_EXT.includes(ext)) { bad++; out.append(h('div', { class:'bad' }, `${file.name.slice(0,48)}: extension not allowed`)); continue; }
      if (file.size > (ext === '.zip' ? 16 * 1024 * 1024 : 16 * 1024)) { bad++; out.append(h('div', { class:'bad' }, `${file.name.slice(0,48)}: too large`)); continue; }
      try { const r = await dumpHttp('POST', '/api/dumps', file, file.name);
        for (const x of r.results) { if (x.status === 'rejected') bad++; else ok++; out.append(h('div', { class:x.status === 'rejected' ? 'bad' : 'good' }, `${x.name}: ${x.status}${x.reason ? ' (' + x.reason + ')' : ''}${x.status === 'stored' ? (x.matched ? ' · matched ' + x.figureId : ' · unmatched') : ''}`)); }
      } catch (e) { bad++; out.append(h('div', { class:'bad' }, `${file.name.slice(0,48)}: ${e.message}`)); if (e.code === 401 || e.code === 403) break; }
    }
    toast(`Import done: ${ok} accepted, ${bad} rejected`, bad > 0 && ok === 0); refresh();
  };
  const pick = h('input', { type:'file', multiple:true, accept:DUMP_EXT.join(','), hidden:true, on:{ change:e => { upload(e.target.files); e.target.value = ''; } } });
  const zone = h('div', { class:'dropzone', tabindex:'0', role:'button', 'aria-label':'Drop dump files here or press to choose', on:{
    click:() => pick.click(), keydown:e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } },
    dragover:e => { e.preventDefault(); zone.classList.add('over'); }, dragleave:() => zone.classList.remove('over'),
    drop:e => { e.preventDefault(); zone.classList.remove('over'); upload(e.dataTransfer.files); } } }, 'Drop .bin / .dump / .sky / .nfc / .zip here, or tap to choose');
  refresh();
  return h('div', { class:'dumpbox' }, h('h2', null, 'Import / Upload Dumps'), zone, pick, sum, out,
    h('p', { class:'hint' }, 'Max 16 KB per dump (raw dumps: 1024 bytes). Zips are unpacked on the server with limits. Files are renamed on the server; only counts are shown.'));
}

// ---------- ref Upload Character Art (server converts to 300x300 PNG; no AI; figure id comes only from the picker)
const ART_TYPES = ['image/png','image/jpeg','image/webp'], ART_MAX = 8 * 1024 * 1024;
const artSlug = t => String(t || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// ref batch import: several images or one .zip -> server preview (dry run) -> optional per-row figure choice -> one atomic commit. Matching is done by the server (deterministic slug), never guessed.
const crcTab = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = u8 => { let c = -1; for (let i = 0; i < u8.length; i++) c = crcTab[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
async function storeZip(files){               // uncompressed ZIP of [{name, file}] built in the browser so many images go up in one request
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const { name, file } of files) {
    const nb = enc.encode(name), data = new Uint8Array(await file.arrayBuffer()), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nb.length, true);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
    parts.push(lh.buffer, nb, data); cen.push(ch.buffer, nb); off += 30 + nb.length + data.length;
  }
  const cl = cen.reduce((a, b) => a + b.byteLength, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cl, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, e.buffer], { type:'application/zip' });
}
function artBatch(artInfo, onDone){
  const lim = artInfo.limits || {}, box = h('div', { class:'artbatch' }), maxZip = lim.batch_zip_bytes || 32 * 1024 * 1024, maxImg = lim.max_bytes || ART_MAX, maxN = lim.batch_entries || 150;
  let blob = null, map = {}, busy = false;
  const post = async dry => {
    const hd = { 'Content-Type':'application/zip' }, ks = Object.keys(map); if (ks.length) hd['X-Art-Map'] = btoa(unescape(encodeURIComponent(JSON.stringify(map))));
    const r = await fetch('/api/art/batch?dry=' + (dry ? '1' : '0'), { method:'POST', headers:hd, body:blob, signal:AbortSignal.timeout(180000) });
    const j = await r.json().catch(() => ({})); if (!r.ok) { if (r.status === 401) showLogin(); throw new Error(j.error || 'HTTP ' + r.status); } return j;
  };
  const clear = () => { blob = null; map = {}; box.replaceChildren(); };
  const draw = (j, done) => {
    const c = j.counts, rows = j.items.map(it => {
      const cls = it.status === 'rejected' || it.status === 'needs-selection' ? 'bad' : 'good';
      let tail;
      if (it.status === 'needs-selection') {
        const cand = (it.candidates || []).map(x => x.id), opts = (cand.length ? figures.filter(f => cand.includes(f.id)) : figures.filter(f => !/-copy\d+$/.test(f.id)));
        const sel = h('select', { 'aria-label':'Choose figure for ' + it.name, on:{ change:e => { if (e.target.value) map[it.key] = e.target.value; else delete map[it.key]; recheck(); } } },
          h('option', { value:'' }, 'Choose figure…'), ...opts.map(f => h('option', { value:f.id }, `${f.name} (${f.id})`)));
        tail = [` needs selection: ${it.reason}. `, sel];
      } else tail = ` ${it.status === 'ready' ? '→ ' + (it.figure || it.id) + ` (${it.id})` : it.status === 'rejected' ? 'rejected: ' + it.reason : it.status + ' → ' + (it.figure || it.id)}${it.size ? ' · ' + it.size : ''}${(it.warnings || []).length ? ' · ⚠ ' + it.warnings.join('; ') : ''}`;
      return h('div', { class:cls }, h('b', null, it.name), ...[].concat(tail));
    });
    const go = h('button', { class:'btn primary', disabled:busy || done || !c.ok, on:{ click:() => commit() } }, done ? 'Imported' : `Import ${c.ok} image${c.ok === 1 ? '' : 's'}`);
    const cancel = h('button', { class:'btn', on:{ click:clear } }, done ? 'Close' : 'Cancel');
    box.replaceChildren(h('p', { class:'hint' }, `${done ? 'Result' : 'Preview'}: ${c.ok} ${done ? 'saved' : 'ready'} · ${c.needs_selection} need selection · ${c.rejected} rejected${c.skipped ? ' · ' + c.skipped + ' hidden/OS files skipped' : ''}${j.truncated ? ' · stopped early (size cap)' : ''}. Files that are not ready are left out; nothing is guessed.`),
      h('div', { class:'dumpout', role:'status' }, ...rows), h('div', { class:'row' }, go, cancel));
  };
  const recheck = async () => { if (busy || !blob) return; busy = true; try { draw(await post(true)); } catch (e) { toast(e.message, true); } busy = false; };
  const commit = async () => {
    if (busy || !blob) return; busy = true;
    try { const j = await post(false); await loadManifest(); renderGrid(); if (typeof renderDock === 'function') renderDock(); onDone(j.art); busy = false; blob = null; draw(j, true); toast(`Art saved: ${j.counts.ok}`); }
    catch (e) { busy = false; toast(e.message, true); box.prepend(h('div', { class:'bad' }, e.message)); }
  };
  const start = async list => {
    clear(); const note = m => box.append(h('div', { class:'bad' }, m));
    if (!artInfo.upload) return note('Image engine not installed on this server: uploads are disabled.');
    const zips = list.filter(f => /\.zip$/i.test(f.name)), imgs = list.filter(f => /\.(png|jpe?g|webp)$/i.test(f.name));
    list.filter(f => !zips.includes(f) && !imgs.includes(f)).forEach(f => note(`${f.name.slice(0, 48)}: not an image or ZIP, skipped`));
    if (zips.length > 1 || (zips.length && imgs.length)) return note('Choose either one ZIP or several images, not both.');
    let ok;
    if (zips.length) { if (zips[0].size > maxZip) return note(`ZIP is larger than ${maxZip / 1048576} MB.`); blob = zips[0]; ok = true; }
    else {
      const use = imgs.filter(f => { if (f.size > maxImg) { note(`${f.name.slice(0, 48)}: larger than ${maxImg / 1048576} MB, skipped`); return false; } return true; });
      if (!use.length) return; if (use.length > maxN) return note(`Too many files (max ${maxN} per batch).`);
      const seen = new Set(); blob = await storeZip(use.map((f, i) => { let n = f.name.replace(/[\\/]/g, '_'); if (seen.has(n.toLowerCase())) n = (i + 1) + '-' + n; seen.add(n.toLowerCase()); return { name:n, file:f }; }));
      if (blob.size > maxZip) { blob = null; return note(`Selection is larger than ${maxZip / 1048576} MB in total.`); }
    }
    busy = true; box.append(h('div', null, 'Checking files…'));
    try { draw(await post(true)); } catch (e) { clear(); note(e.message); toast(e.message, true); }
    busy = false;
  };
  return { box, start };
}
function artUpload(artInfo, onDone){
  const lim = artInfo.limits || {}, out = h('div', { class:'dumpout', role:'status' }), batch = artBatch(artInfo, onDone);
  let chosen = null, file = null, previewUrl = null;
  const q = h('input', { type:'search', placeholder:'Search figures…', 'aria-label':'Search figures', autocomplete:'off' });
  const list = h('select', { size:'6', 'aria-label':'Figure' });
  const sel = h('p', { class:'hint' }, 'No figure selected.'), prev = h('div', { class:'artprev' });
  const btn = h('button', { class:'btn primary', disabled:true, on:{ click:() => go() } }, 'Upload');
  const upd = () => { btn.disabled = !(chosen && file) || !artInfo.upload; };
  const drawList = () => { const t = q.value.trim().toLowerCase(); const fs = figures.filter(f => !/-copy\d+$/.test(f.id) && (!t || f.name.toLowerCase().includes(t) || f.id.includes(t))).slice(0, 200);
    list.replaceChildren(...fs.map(f => h('option', { value:f.id, selected:chosen === f.id }, `${f.name} (${f.id})`))); };
  const choose = id => { chosen = id; const f = figures.find(x => x.id === id); sel.textContent = f ? `Selected: ${f.name} (${f.id})` : 'No figure selected.'; drawPrev(); upd(); };
  const drawPrev = () => { const cur = chosen ? portrait(chosen, (figures.find(x => x.id === chosen) || {}).element, 'artcur') : null;
    fill(prev, cur ? h('div', null, h('div', { class:'hint' }, 'Current'), cur) : null, previewUrl ? h('div', null, h('div', { class:'hint' }, 'New (preview)'), h('img', { src:previewUrl, alt:'', class:'artcur' })) : null); };
  q.addEventListener('input', drawList); list.addEventListener('change', () => choose(list.value));
  const setFile = f => {
    out.replaceChildren(); if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; } file = null;
    if (!f) return upd();
    if (!ART_TYPES.includes(f.type) && !/\.(png|jpe?g|webp)$/i.test(f.name)) { out.append(h('div', { class:'bad' }, 'Choose a PNG, JPG or WebP file.')); drawPrev(); return upd(); }
    if (f.size > (lim.max_bytes || ART_MAX)) { out.append(h('div', { class:'bad' }, 'File is larger than 8 MB.')); drawPrev(); return upd(); }
    file = f; previewUrl = URL.createObjectURL(f);
    if (!chosen) { const s = artSlug(f.name), hit = figures.find(x => !/-copy\d+$/.test(x.id) && (x.id === s || artSlug(x.name) === s)); if (hit) { q.value = hit.name; drawList(); list.value = hit.id; choose(hit.id); out.append(h('div', { class:'good' }, `Matched filename to ${hit.name}: check it is right.`)); } }
    drawPrev(); upd();
  };
  const go = async () => {
    btn.disabled = true; out.replaceChildren(h('div', null, 'Uploading…'));
    try {
      const r = await fetch('/api/art?id=' + encodeURIComponent(chosen), { method:'POST', headers:{ 'Content-Type':'application/octet-stream' }, body:file, signal:AbortSignal.timeout(60000) });
      const j = await r.json().catch(() => ({})); if (!r.ok) { if (r.status === 401) showLogin(); throw new Error(j.error || 'HTTP ' + r.status); }
      await loadManifest(); renderGrid(); if (typeof renderDock === 'function') renderDock(); onDone(j.art); drawPrev();
      out.replaceChildren(h('div', { class:'good' }, `Saved ${j.id}: ${j.width}×${j.height} PNG, ${Math.round(j.bytes / 1024)} KB (from ${j.from}${j.replaced ? ', replaced previous upload' : ''}).`)); toast('Art saved');
    } catch (e) { out.replaceChildren(h('div', { class:'bad' }, e.message)); toast(e.message, true); }
    upd();
  };
  const route = files => { const l = [...files]; if (l.length === 1 && !/\.zip$/i.test(l[0].name)) { batch.box.replaceChildren(); setFile(l[0]); } else if (l.length) { setFile(null); batch.start(l); } };   // one image = the original single upload; several images or a ZIP = batch
  const pick = h('input', { type:'file', multiple:true, accept:'image/png,image/jpeg,image/webp,application/zip,.png,.jpg,.jpeg,.webp,.zip', hidden:true, on:{ change:e => { route(e.target.files); e.target.value = ''; } } });
  const zone = h('div', { class:'dropzone', tabindex:'0', role:'button', 'aria-label':'Drop character images or a ZIP here, or press to choose', on:{
    click:() => pick.click(), keydown:e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } },
    dragover:e => { e.preventDefault(); zone.classList.add('over'); }, dragleave:() => zone.classList.remove('over'),
    drop:e => { e.preventDefault(); zone.classList.remove('over'); route(e.dataTransfer.files); } } }, 'Drop a PNG / JPG / WebP here, or tap to choose. Several images or a .zip start a batch import.');
  drawList();
  return [h('h2', null, 'Upload Character Art'), q, list, sel, zone, pick, prev, h('div', { class:'row' }, btn), out, batch.box,
    artInfo.upload ? null : h('p', { class:'warn' }, 'Image engine not installed on this server: uploads are disabled.'),
    h('p', { class:'hint' }, `Saved as a ${lim.out_px || 300} × ${lim.out_px || 300} px transparent PNG (fitted, not cropped; EXIF removed). Source: PNG, JPG or WebP, ≤ ${(lim.max_bytes || ART_MAX) / 1048576} MB, ≤ ${lim.max_input_mp || 24} megapixels. Square images with the subject centred work best (see ART_ASSETS.md). Replaces any earlier UI upload for that figure. Batch: pick several images or one ZIP (≤ ${(lim.batch_zip_bytes || 33554432) / 1048576} MB, ≤ ${lim.batch_entries || 150} files). Files are matched to figures by name (the figure id or its name, e.g. spyro.png or Pop Fizz.jpg); anything unclear waits for your choice.`)];
}

// ---------- ref API auth: login, settings, front-end URL, art/dump status
// The raw API key is never stored in the browser: login exchanges it for an HttpOnly SameSite=Strict session cookie (server-side), and a freshly generated key lives only in this closure while the sheet is open.
const isLocalHost = /^(localhost|127\.|\[?::1\]?$)/.test(location.hostname);
const httpKeyWarning = () => location.protocol === 'http:' && !isLocalHost;
async function copyText(text, input){
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return toast('Copied'); } } catch {}
  const t = input || h('textarea', { style:'position:fixed;opacity:0' }); if (!input) document.body.append(t); t.value = text; t.select();
  try { document.execCommand('copy'); toast('Copied'); } catch { toast('Select and copy manually', true); } if (!input) t.remove();
}
let loginOpen = false;
function showLogin(msg){
  if (loginOpen) return; loginOpen = true;
  const key = h('input', { type:'password', autocomplete:'off', placeholder:'API key', 'aria-label':'API key' }), note = h('p', { class:'warn' }, typeof msg === 'string' && msg ? msg : 'This portal requires an API key.'), rem = h('input', { type:'checkbox', id:'rememberBrowser', checked:true });   // v1.0.1: note is always a real string, never null
  const go = async () => {
    try { const r = await fetch('/api/auth/login', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ key:key.value, remember:rem.checked }) }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { note.textContent = String(j.error || 'Sign-in failed (HTTP ' + r.status + ')'); key.select(); return; }
      key.value = ''; loginOpen = false; closeSheet(); toast('Signed in'); await boot();
    } catch { note.textContent = 'Cannot reach portal'; } };
  key.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  openSheet('API key required', note, h('div', { class:'field' }, h('label', null, 'API key'), key),
    h('label', { class:'hint', style:'display:flex;gap:.5rem;align-items:center' }, rem, 'Remember this browser (stay signed in for ' + (window.__rememberDays || 30) + ' days, renewed each time you use it)'),
    h('div', { class:'row' }, h('button', { class:'btn primary', on:{ click:go } }, 'Sign in')),
    h('p', { class:'hint' }, 'Locked out or lost the key? Keys cannot be recovered, only reset by whoever runs the server. See ', h('a', { href:'https://github.com/dhluke/skydock#troubleshooting-locked-out-by-api-key', target:'_blank', rel:'noopener noreferrer' }, 'Troubleshooting: Locked Out by API Key'), ' in the README (', h('code', null, 'tools/reset-auth.sh'), ').'),
    httpKeyWarning() ? h('p', { class:'warn' }, '⚠ This page is served over plain HTTP: the key travels unencrypted and can be read by anyone on the same network. Use only on a trusted LAN, or put the portal behind HTTPS.') : null);
  setTimeout(() => { key.focus(); const bg = $('sheetBg'); new MutationObserver((_, ob) => { if (bg.hidden) { loginOpen = false; ob.disconnect(); } }).observe(bg, { attributes:true, attributeFilter:['hidden'] }); }, 0);
}
function dlKey(k){ const a = h('a', { href:URL.createObjectURL(new Blob(['SkyDock API key (keep private, do not share):\n' + k + '\n'], { type:'text/plain' })), download:'skydock-api-key.txt' }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
function showHttpBanner(on){
  let b = $('httpWarn'); if (!on) { if (b) b.remove(); return; }
  if (!b) { b = h('div', { id:'httpWarn', class:'warn', role:'alert', style:'margin:0;padding:.4rem .8rem;text-align:center' }, '⚠ API key in use over plain HTTP: bearer keys can be intercepted on shared networks. Use a trusted LAN or HTTPS.'); document.body.prepend(b); }
}
async function authInfo(){ try { return await (await fetch('/api/auth/status')).json(); } catch { return { required:false, authenticated:true }; } }
const fill = (box, ...kids) => box.replaceChildren(...kids.flat().filter(c => c != null && c !== false));
async function sj(method, path, body){ return http(method, path, body); }


// live Pico W status: WebSocket 'picow' frames while the Settings sheet is open (cookie-authenticated), 5 s polling (same cadence as the header badge)
let picowLive = null;
function stopPicowLive(){ if (picowLive) { picowLive.stop(); picowLive = null; } }
function startPicowLive(cb){
  stopPicowLive(); let ws, iv, dead = false;
  const poll = async () => { try { const r = await fetch('/api/picow/status'); if (r.ok) cb(await r.json()); } catch {} };
  try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.type === 'picow') cb(m.picow); } catch {} }; } catch {}
  iv = setInterval(() => { if ($('sheetBg').hidden) return stopPicowLive(); poll(); }, 5000);
  picowLive = { stop(){ if (dead) return; dead = true; clearInterval(iv); try { ws && ws.close(); } catch {} } };
}

// Diagnostics log viewer (Pico W events + server requests). All text is rendered via text nodes (h() -> createTextNode), never HTML.
let logsTimer = null;
function logsView(box){
  if (logsTimer) { clearInterval(logsTimer); logsTimer = null; }
  const FILT = { all:['All', () => true], pico:['Pico', e => e.src === 'pico'], hid:['HID', e => e.tag === 'hid'], writes:['Writes', e => e.tag === 'write' || e.tag === 'sync'], errors:['Errors', e => e.lvl === 'err'] };
  let entries = [], last = 0, filt = 'all', counters = '', busy = false;
  const list = h('pre', { class:'logbox', tabindex:'0' }), stat = h('p', { class:'hint' }), btns = h('div', { class:'row' });
  const shown = () => entries.filter(FILT[filt][1]);
  const line = e => `${(e.t || '').slice(11, 19)} ${e.src === 'pico' ? 'PICO ' : 'SRV  '}${e.lvl === 'err' ? '! ' : '  '}${e.tag === 'req' || e.tag === 'write' ? '' : e.tag + ': '}${e.l}`;
  const draw = () => {
    const rows = shown(); list.textContent = rows.length ? rows.map(line).join('\n') : 'No log entries yet.';
    list.scrollTop = list.scrollHeight; stat.textContent = (counters ? 'Pico: ' + counters + ' · ' : 'No Pico batch received yet · ') + rows.length + ' / ' + entries.length + ' shown';
    btns.replaceChildren(...Object.entries(FILT).map(([k, [name]]) => h('button', { class:'btn mini', 'aria-pressed':String(k === filt), on:{ click:() => { filt = k; draw(); } } }, name)),
      h('button', { class:'btn mini', on:{ click:async () => { try { await navigator.clipboard.writeText(shown().map(line).join('\n')); toast('Copied ' + shown().length + ' lines'); } catch { toast('Copy blocked by the browser; select the text instead', true); } } } }, 'Copy'),
      h('button', { class:'btn mini', on:{ click:async () => { try { await sj('POST', '/api/picow/logs/clear', {}); entries = []; draw(); toast('Logs cleared'); } catch (e) { toast(e.message, true); } } } }, 'Clear'));
  };
  const pull = async () => {
    if ($('sheetBg').hidden || !box.isConnected) { clearInterval(logsTimer); logsTimer = null; return; }
    if (busy) return; busy = true;
    try { const r = await sj('GET', '/api/picow/logs?since=' + last + '&n=800'); if (r.last_id < last) { entries = []; last = 0; } if (r.entries.length) { entries = entries.concat(r.entries).slice(-800); } last = r.last_id; counters = r.counters || ''; draw(); }
    catch (e) { stat.textContent = 'Logs unavailable: ' + e.message; } finally { busy = false; }
  };
  fill(box, h('h2', null, 'Diagnostics log'), h('p', { class:'hint' }, 'Live (every 2 s): Pico W events (HID commands, loads, write-backs, re-presents) and SkyDock requests. Kept in server memory only (last 800), secrets/IPs scrubbed.'), btns, list, stat);
  draw(); pull(); logsTimer = setInterval(pull, 2000);
}
async function settings(){
  const mode = h('select', null, h('option', { value:'live', selected:cfg.mode === 'live' }, 'SkyDock (this server)'), h('option', { value:'mock', selected:cfg.mode === 'mock' }, 'Mock portal (this browser only)'));
  const backend = h('div', null, h('div', { class:'field' }, h('label', null, 'Backend'), mode),
    h('div', { class:'row' }, h('button', { class:'btn', on:{ click:async () => { try { const r = await liveApi.health(); toast('Connected: ' + (r.mode || 'ok') + (r.auth_required ? ' · key required' : '')); } catch (e) { toast(e.message, true); } } } }, 'Test connection'),
      h('button', { class:'btn primary', on:{ click:async () => { cfg = { mode:mode.value, baseUrl:'' }; LS.set('portal.cfg2', cfg); closeSheet(); await boot(); } } }, 'Save')));
  const picowBox = h('div', { class:'dumpbox' }), urlBox = h('div', { class:'dumpbox' }), artBox = h('div', { class:'dumpbox' }), artUpBox = h('div', { class:'dumpbox' }), logsBox = h('div', { class:'dumpbox' });
  openSheet('Settings', backend, picowBox, logsBox, urlBox, artBox, artUpBox, dumpImport());
  stopPicowLive();
  let S; try { S = await sj('GET', '/api/settings'); } catch (e) { fill(picowBox, h('p', { class:'hint' }, 'Server settings unavailable: ' + e.message)); return; }
  let PWF = {}; try { const r = await fetch('/api/picow/files'); if (r.ok) for (const f of (await r.json()).files) PWF[f.id] = f; } catch {}
  let fresh = null;                                       // key shown once after enable/rotate; lives only in this closure
  const directUrl = S.frontend.direct_url || (location.protocol === 'http:' ? location.origin : `http://${location.hostname}:${S.frontend.listen_port}`);   // Pico W is http-only: never the https/proxy origin
  // used by drawPicow() step 3 ("Enable + Generate Key", Rotate, Disable): must live in the settings() scope
  let authBusy = false;                                   // blocks double clicks while a key push (up to ~12 s) is in flight
  const act = async action => { if (authBusy) return; authBusy = true; try { toast('Working… (pushing to Pico W if connected)'); const r = await sj('POST', '/api/settings/auth', { action }); S.auth = r.auth; fresh = r.key || null; keyHold = !!fresh; if (r.picow && r.picow.status) S.picow = r.picow.status; pushMsg = pushOutcome(action, r.picow); drawUrl(); drawPicow(); showHttpBanner(S.auth.enabled && httpKeyWarning()); toast((action === 'disable' ? 'API auth disabled' : action === 'pair-device' ? 'Pico W device token re-issued' : 'New key generated: copy it now') + ' · ' + pushMsg.text, pushMsg.level !== 'ok'); } catch (e) { toast(e.message, true); } finally { authBusy = false; } };
  const snip = (label, text) => { const ta = h('input', { readonly:true, value:text, 'aria-label':label, style:'width:100%;font:.8rem monospace' }); return h('div', { class:'field' }, h('label', null, label), h('div', { class:'row' }, ta, h('button', { class:'btn mini', on:{ click:() => copyText(text, ta) } }, 'Copy'))); };
  let pushMsg = null, usbBusy = false;
  const pushOutcome = (action, pw) => {
    if (!pw) return { level:'info', text:'' };
    if (pw.acked) return { level:'ok', text: action === 'disable' ? 'Pico W confirmed: key cleared' : 'Pico W confirmed: device token saved on the device' };
    if (pw.reason === 'device-token-unchanged' || pw.reason === 'device-token-kept') return { level:'ok', text:'Pico W unaffected: it uses its own device token' };
    const why = { offline:'Pico W is offline', 'needs-reset':'Pico W holds a key this server does not accept', 'not-claimed':'Pico W did not pick up the update in time', 'no-ack':'Pico W did not confirm the update', 'auth-off':'', 'device-token-unchanged':'', 'device-token-kept':'' }[pw.reason] || 'Pico W not updated';
    return { level:'warn', text: why ? why + ': pair it manually (hold BOOTSEL ~3 s, then use the setup page or the USB fallback below)' : '' };
  };
  const ago = iso => { if (!iso) return null; const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 90 ? s + ' s ago' : s < 5400 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };
  // live connectivity (online, from /api/picow/status heartbeat) takes precedence over auth_synced
  const pillOf = pw => {
    if (!pw.online) { const bits = [pw.fingerprint && pw.auth_configured ? `key ${pw.fingerprint} synced on last check-in` : null, pw.last_seen ? 'last seen ' + ago(pw.last_seen) : 'not seen in the last 15 s'].filter(Boolean); return { label:'Offline', kind:'err', detail:bits.join(' · ') }; }
    const base = [`fw ${pw.fw || '?'}`, pw.ip, pw.auth_configured ? `key ${pw.fingerprint}` : 'no key on device', pw.pairing_mode ? 'pairing mode' : null].filter(Boolean).join(' · ');
    const [label, kind] = { synced:['Connected · Auth synced', 'ok'], connected:['Connected', 'info'], unpaired:[pw.auth_configured ? 'Connected · Key pending' : 'Connected · no key on device', 'warn'] }[pw.state] || ['Connected', 'info'];
    return { label, kind, detail:base };
  };
  const pillRow = h('div', { class:'row' }), drawPill = () => { const p = pillOf(S.picow || {}); fill(pillRow, h('span', { class:'pwpill ' + p.kind, role:'status' }, p.label), h('span', { class:'hint' }, p.detail)); };
  const drawPicow = () => {
    const dl = (id, name, url) => { const f = PWF[id]; return h('div', { class:'row', style:'flex-wrap:wrap' },
      h('a', { class:'btn primary', href:url, download:name, style:'display:block;text-align:center;text-decoration:none;padding:.6rem' }, 'Download ' + name),
      h('span', { class:'hint', style:'font:.72rem monospace;word-break:break-all' }, f && f.sha256 ? 'SHA-256 ' + f.sha256 + ' · ' + f.size + ' bytes' : 'checksum unavailable')); };
    const a = S.auth; drawPill();
    const advanced = h('details', null, h('summary', null, 'Advanced / USB fallback'),
      h('p', { class:'hint' }, 'Power users: run the interactive wizard on a PC with the Pico W plugged in (masked prompts, config file kept 0600):'),
      h('div', { class:'row' }, h('input', { readonly:true, value:'python3 scripts/configure-picow.py --push-serial <PORT>', 'aria-label':'USB wizard command', style:'width:100%;font:.8rem monospace' }),
        h('button', { class:'btn mini', on:{ click:() => copyText('python3 scripts/configure-picow.py --push-serial <PORT>') } }, 'Copy')),
      h('p', { class:'hint' }, 'The Pico must be in CONFIG (serial) mode. Serial commands: WIFI ssid|password · HOST url · APIKEY <key> · APIKEY CLEAR · STATUS (the key is never echoed back).'),
      (navigator.serial && window.isSecureContext)
        ? h('div', { class:'row' }, h('button', { class:'btn mini', disabled:usbBusy || (!fresh && a.enabled), title: fresh || !a.enabled ? '' : 'Generate or rotate a key first: the raw key is only available right after that',
            on:{ click:() => usbPush(fresh) } }, fresh ? 'Push new key via USB (Web Serial)' : 'Clear key via USB (Web Serial)'), h('span', { class:'hint' }, ' Chrome/Edge only; the key goes straight from this page to the device.'))
        : h('p', { class:'hint' }, 'Web Serial push needs Chrome/Edge over https:// or localhost (this page: ' + location.protocol + '//' + location.host + ').'));
    fill(picowBox, h('h2', null, 'Pico W setup & pairing'),
      h('p', { class:'hint' }, h('b', null, '1 · Clean flash. '), 'Do 1A first if this Pico W was ever flashed before (old Wi-Fi, keys or pairing flags are erased).'),
      h('p', { class:'hint' }, h('b', null, 'Step 1A · Full wipe: '), 'hold BOOTSEL, plug the Pico W into a PC, drag ', h('code', null, 'flash_nuke.uf2'), ' onto the ', h('code', null, 'RPI-RP2'), ' drive and wait for it to reboot and re-appear as ', h('code', null, 'RPI-RP2'), ' (it erases the whole flash and shows as an empty drive).'),
      dl('flash_nuke', 'flash_nuke.uf2', '/downloads/flash_nuke.uf2'),
      h('p', { class:'hint' }, h('b', null, 'Step 1B · Fresh flash: '), 'with the drive mounted again (hold BOOTSEL and re-plug if it is not), drag ', h('code', null, 'skydock-picow.uf2'), ' onto ', h('code', null, 'RPI-RP2'), '. It reboots by itself.'),
      dl('skydock-picow', 'skydock-picow.uf2', '/skydock-picow.uf2'),
      h('p', { class:'hint' }, h('b', null, '2 · Connect Wi-Fi. '), 'On a phone or PC join the ', h('b', null, 'SkyDock-Setup'), ' Wi-Fi (setup page opens at ', h('code', null, 'http://192.168.4.1'), '). Enter your Wi-Fi and this server’s address, then Save. To redo setup: plug the Pico in, then hold BOOTSEL ~3 s within the first 10 s.'),
      h('div', { class:'row' }, h('input', { readonly:true, value:directUrl, 'aria-label':'This server URL', style:'width:100%;font:.8rem monospace' }), h('button', { class:'btn mini', on:{ click:() => copyText(directUrl) } }, 'Copy direct URL')),
      location.protocol === 'https:' ? h('p', { class:'warn' }, 'The Pico W speaks plain http:// only: give it the direct http:// address of this server, not an https:// proxy URL.') : null,
      h('p', { class:'hint' }, h('b', null, '3 · Live status & API auth. ')),
      pillRow,
      h('div', { class:'row' },
        !a.configured ? h('button', { class:'btn primary', on:{ click:() => act('enable') } }, 'Enable + Generate Key') : null,
        a.configured && !a.managed_by_env ? h('button', { class:'btn', on:{ click:() => { if (confirm('Rotate the key? The Pico W keeps working: it uses its own device token (the first rotation after upgrading also migrates an older Pico).')) act('rotate'); } } }, 'Rotate Key') : null,
        a.enabled ? h('button', { class:'btn', title:'Issue a new Pico W device token (new or re-flashed Pico). The admin key does not change.', on:{ click:() => { if (confirm('Re-pair the Pico W? Hold BOOTSEL ~3 s on a Pico that is not yet paired, or keep a paired one online. The admin key is unchanged.')) act('pair-device'); } } }, 'Re-pair Pico W') : null,
        a.configured && !a.managed_by_env ? h('button', { class:'btn danger', on:{ click:() => { if (confirm('Disable API authentication? A connected Pico W is told to forget its key.')) act('disable'); } } }, 'Disable Auth') : null),
      a.managed_by_env ? h('p', { class:'hint' }, 'The key comes from the server environment (SKYDOCK_API_KEY): it cannot be pushed to the Pico W from here. Use the USB fallback.') : null,
      fresh ? h('div', { class:'keybox', style:'border:2px solid #ffd37a;border-radius:10px;padding:.7rem;margin:.5rem 0' },
        h('p', { class:'warn' }, 'Save this key now. It is stored on the server only as a hash and will never be shown again.'),
        snip('New API key', fresh),
        h('div', { class:'row' }, h('button', { class:'btn mini', on:{ click:() => dlKey(fresh) } }, 'Download .txt')),
        h('label', { class:'hint', style:'display:flex;gap:.5rem;align-items:center' }, h('input', { type:'checkbox', id:'keySaved', on:{ change:e => { $('keyDone').disabled = !e.target.checked; } } }), 'I saved this key'),
        h('div', { class:'row' }, h('button', { class:'btn primary', id:'keyDone', disabled:true, on:{ click:() => { if (!$('keySaved').checked) return; fresh = null; keyHold = false; drawPicow(); toast('Key hidden'); } } }, 'Done'))) : null,
      a.enabled ? [snip('Authorization header', `Authorization: Bearer ${fresh || '<your-key>'}`), snip('X-API-Key header', `X-API-Key: ${fresh || '<your-key>'}`)] : null,
      a.enabled ? h('div', { class:'row' }, h('button', { class:'btn mini', on:{ click:async () => { try { await fetch('/api/auth/logout', { method:'POST' }); } catch {} location.reload(); } } }, 'Sign out this browser')) : null,
      pushMsg && pushMsg.text ? h('p', { class: pushMsg.level === 'ok' ? 'good' : 'warn', role:'status' }, (pushMsg.level === 'ok' ? '✔ ' : '⚠ ') + pushMsg.text) : null,
      a.enabled && httpKeyWarning() ? h('p', { class:'warn' }, '⚠ API Auth is on over plain http://: the key is sent unencrypted every time the Pico W or a browser talks to this server. Use only on a trusted LAN, or put the portal behind HTTPS (the Pico W itself still needs http).') : null,
      advanced);
  };
  async function usbPush(key){
    usbBusy = true; drawPicow(); let port;
    try {
      port = await navigator.serial.requestPort(); await port.open({ baudRate:115200 });
      const w = port.writable.getWriter(), r = port.readable.getReader(), line = key ? 'APIKEY ' + key : 'APIKEY CLEAR';
      await w.write(new TextEncoder().encode(line + '\n')); w.releaseLock();
      let buf = ''; const t0 = Date.now(); const dec = new TextDecoder();
      while (Date.now() - t0 < 4000 && !/\[cfg\]/.test(buf)) { const x = await Promise.race([r.read(), new Promise(res => setTimeout(() => res({ timeout:true }), 1500))]); if (x.timeout || x.done) break; buf += dec.decode(x.value); }
      r.releaseLock(); toast(/\[cfg\] api key (saved|cleared)/.test(buf) ? (key ? 'Key saved on the Pico W' : 'Key cleared on the Pico W') : 'No confirmation: is the Pico W in CONFIG mode?', !/\[cfg\] api key/.test(buf));
    } catch (e) { toast(e && e.name === 'NotFoundError' ? 'No port selected' : 'USB push failed: ' + (e && e.message || e), true); }
    finally { try { if (port) await port.close(); } catch {} usbBusy = false; drawPicow(); }
  }
  const drawUrl = () => {
    const pub = h('input', { type:'url', placeholder:'https://portal.example.lan  (optional reverse-proxy URL)', value:S.frontend.public_url || '', 'aria-label':'Reverse-proxy URL' });
    const direct = directUrl, prev = h('div');   // the Pico W speaks plain http only: never offer the https/proxy origin as the direct URL
    const draw = () => { const p = pub.value.trim().replace(/\/+$/, ''); fill(prev, 
      h('p', { class:'hint' }, 'Direct (no proxy, no custom CA): ', h('b', null, direct)), p ? h('p', { class:'hint' }, 'Via reverse proxy: ', h('b', null, p)) : null,
      h('p', { class:'hint' }, `Server listens on ${S.frontend.listen_host}:${S.frontend.listen_port}. Use the direct URL for the Pico W configurator (--frontend-url).`),
      S.auth.enabled && /^http:/.test(p || direct) ? h('p', { class:'warn' }, '⚠ That URL is plain HTTP: the API key would be sent unencrypted.') : null); };
    pub.addEventListener('input', draw); draw();
    fill(urlBox, h('h2', null, 'Front-UI address'), h('div', { class:'field' }, h('label', null, 'Reverse-proxy URL (optional)'), pub), prev,
      h('div', { class:'row' }, h('button', { class:'btn mini', on:{ click:() => copyText(direct) } }, 'Copy direct URL'),
        h('button', { class:'btn mini', on:{ click:async () => { try { const r = await sj('POST', '/api/settings/frontend', { public_url:pub.value.trim() }); S.frontend.public_url = r.public_url; pub.value = r.public_url; draw(); toast('Saved'); } catch (e) { toast(e.message, true); } } } }, 'Save URL')));
  };
  const L = S.limits, art = S.art;
  fill(artBox, h('h2', null, 'Art & dump status'),
    h('p', { class:'hint' }, `Dumps stored: ${S.dumps.total} · matched: ${S.dumps.matched} · unmatched: ${S.dumps.unmatched}`),
    h('p', { class:'hint arts' }, `Art manifest: ${art.manifest_entries} images for ${art.figures} figures${art.uploaded ? ' (' + art.uploaded + ' uploaded in the UI)' : ''}. Upload character art below (PNG/JPG/WebP, converted on the server), or prepare it at build time in assets/images/ (see ART_ASSETS.md). Dumps are uploaded further down.`),
    h('p', { class:'hint' }, `Upload checks: extension allowlist, magic/size validation (≤ ${L.dump_bytes / 1024} KB per dump, ≤ ${L.zip_bytes / 1048576} MB per zip), server-side renaming, path traversal / zip-slip rejected.`));
  fill(artUpBox, artUpload(S.art, a => { S.art.manifest_entries = a.manifest_entries; S.art.uploaded = a.uploaded; const p = artBox.querySelector('.arts'); if (p) p.textContent = `Art manifest: ${a.manifest_entries} images for ${S.art.figures} figures${a.uploaded ? ' (' + a.uploaded + ' uploaded in the UI)' : ''}.`; }));
  logsView(logsBox);
  drawPicow(); drawUrl(); startPicowLive(st => { S.picow = st; picowOnline = !!st.online; setBadge(); drawPill(); if (!picowBox.contains(document.activeElement)) drawPicow(); });   // don't rebuild while the user is selecting/focused in the box (one-time key inputs)
}

$('btnMixer').onclick = () => mixer(); $('btnColl').onclick = () => collection(); $('btnSet').onclick = settings;
$('btnClear').onclick = () => act(() => api().clear(), 'Portal cleared');
$('q').addEventListener('input', e => { f.q = e.target.value; renderGrid(); });
async function boot(){
  renderChips(); setBadge(); const a = cfg.mode === 'live' ? await authInfo() : { required:false };
  showHttpBanner(a.required && httpKeyWarning());
  if (a.required && !a.authenticated) { showLogin(); return; }
  badgePaused = false; refreshPicowBadge();
  await loadManifest(); await loadMeta(); await loadLibrary(); await refreshSlots(); }
boot();
