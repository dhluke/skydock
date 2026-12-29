'use strict';
// Creation Crystals tab. Loaded after profiles.js (shares h, $, toast, pj, ago, EL, PROF, slots, refreshSlots, renderDock, LS).
// Shows the ACTIVE profile's saved Imaginators + blank templates. Master dumps are never touched; all state changes go through /api/profiles/:slot/crystals.
const CR = { list: [], templates: {}, slot: null, editing: null, confirm: null, tab: LS.get('portal.tab', 'fig'), loaded: false };
const cap = s => s[0].toUpperCase() + s.slice(1);
const portalCrystal = id => !!slots && Object.values(slots).some(s => s && s.crystalId === id);   // ref: a crystal sits in Player 1/2 (any slot)
const freePlayerSlot = () => !slots.p1 ? 'p1' : !slots.p2 ? 'p2' : null;

const TABS = [['tabFig', 'fig', 'figView'], ['tabCry', 'cry', 'cryView'], ['tabTrp', 'trp', 'trapView']];     // ref: Traps tab (public/traps.js)
function setTab(t) {
  CR.tab = TABS.some(x => x[1] === t) ? t : 'fig'; LS.set('portal.tab', CR.tab);
  for (const [bid, k, vid] of TABS) { $(vid).hidden = CR.tab !== k; $(bid).setAttribute('aria-selected', String(CR.tab === k)); }
  if (CR.tab === 'cry') crystalsRefresh();
  if (CR.tab === 'trp' && window.trapsRefresh) trapsRefresh();
}
for (const [bid, k] of TABS) $(bid).onclick = () => setTab(k);

async function crystalsRefresh() {
  if (CR.tab !== 'cry' && CR.loaded) return;
  const a = PROF.active_slot; CR.slot = a;
  try {
    if (a) { const [c, t] = await Promise.all([pj('GET', `/api/profiles/${a}/crystals`), pj('GET', '/api/crystal-templates')]); CR.list = c.crystals; CR.templates = t.elements; }
    else { CR.list = []; try { CR.templates = (await pj('GET', '/api/crystal-templates')).elements; } catch {} }
    CR.loaded = true;
  } catch (e) { toast(e.message, true); }
  crystalsRender();
}
const crCall = async (label, fn) => { try { const r = await fn(); if (label) toast(label); return r; } catch (e) { toast(e.message, true); } finally { CR.confirm = null; CR.editing = null; crystalsRender(); } };
const base = id => `/api/profiles/${CR.slot}/crystals/${id}`;
const ops = {
  load: c => crCall(`${c.name} is on the portal`, async () => {
    let tgt = freePlayerSlot();
    if (!tgt) { if (!confirm('Both player slots are in use (a Creation Crystal counts as a Skylander). Replace Player 2 with this crystal?')) throw new Error('Cancelled: unload a figure first'); tgt = 'p2'; }
    await pj('POST', base(c.id) + '/load', { slot: tgt }); await refreshSlots(); }),
  dup: c => crCall('Duplicated', () => pj('POST', base(c.id) + '/duplicate')),
  del: c => crCall('Deleted ' + c.name, () => pj('PATCH', base(c.id), { delete: true })),
  rename: (c, name) => crCall('Renamed', () => pj('PATCH', base(c.id), { name })),
  fav: c => crCall(null, () => pj('PATCH', base(c.id), { favorite: !c.favorite })),
  start: async t => {
    if (!PROF.active_slot) return toast('Open Profiles and save/load a slot first: new Imaginators are saved into the active profile', true);
    let tgt = freePlayerSlot();
    if (!tgt) { if (!confirm('Both player slots are in use (a Creation Crystal counts as a Skylander). Replace Player 2 with the blank crystal?')) return; tgt = 'p2'; }
    try { await pj('POST', '/api/slots/' + tgt, { figureId: t.id }); await refreshSlots(); toast(`Blank ${t.name.replace(/ Creation Crystal$/, '')} on the portal. Play Imaginators to create the save.`); } catch (e) { toast(e.message, true); }
  },
};
function crCard(c) {
  const col = EL[c.element]?.[1] || '#8a5cff', onP = portalCrystal(c.id), ren = CR.editing === c.id, conf = CR.confirm === c.id;
  const head = h('div', { class: 'cc-head' }, h('span', { class: 'cc-el' }, (EL[c.element]?.[0] || '') + ' ' + cap(c.element)),
    onP ? h('span', { class: 'cc-on' }, 'ON PORTAL') : null,
    h('button', { class: 'cc-fav' + (c.favorite ? ' on' : ''), 'aria-pressed': String(c.favorite), 'aria-label': 'Favorite', title: 'Favorite', on: { click: () => ops.fav(c) } }, c.favorite ? '★' : '☆'));
  let body;
  if (conf) body = h('div', { class: 'pconfirm', role: 'alertdialog' }, h('p', null, `Delete ${c.name}? Its save file is removed.`),
    h('div', { class: 'pact-row' }, h('button', { class: 'btn mini danger', on: { click: () => ops.del(c) } }, 'Yes, delete'), h('button', { class: 'btn mini', on: { click: () => { CR.confirm = null; crystalsRender(); } } }, 'Cancel')));
  else if (ren) { const inp = h('input', { type: 'text', maxlength: 40, value: c.custom_name ? c.name : '', placeholder: c.name, 'aria-label': 'Imaginator name' });
    const go = () => ops.rename(c, inp.value.trim() || null); inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); if (e.key === 'Escape') { CR.editing = null; crystalsRender(); } });
    body = h('div', { class: 'pact-row' }, inp, h('button', { class: 'btn mini primary', on: { click: go } }, 'OK'), h('button', { class: 'btn mini', on: { click: () => { CR.editing = null; crystalsRender(); } } }, '✕'));
    setTimeout(() => inp.focus(), 0); }
  else body = h('div', { class: 'pact-row' }, h('button', { class: 'btn mini primary', disabled: onP, on: { click: () => ops.load(c) } }, onP ? 'On Portal' : 'Load to Portal'),
    h('button', { class: 'btn mini', on: { click: () => { CR.editing = c.id; crystalsRender(); } } }, 'Rename'),
    h('button', { class: 'btn mini', on: { click: () => ops.dup(c) } }, 'Duplicate'),
    h('button', { class: 'btn mini danger', on: { click: () => { CR.confirm = c.id; crystalsRender(); } } }, 'Delete'));
  return h('div', { class: 'ccard' + (onP ? ' onp' : ''), style: `--c:${col}`, 'data-cid': c.id }, head,
    h('div', { class: 'cc-name', title: c.name }, c.name),
    h('div', { class: 'cc-stat lvg' }, c.level == null ? 'Lv — · — gold' : `Lv ${c.level} · ${c.gold} gold`),
    h('div', { class: 'cc-meta' }, 'Last played ' + ago(c.last_played_at)), body);
}
function crystalsRender() {
  const v = $('cryView'); if (!v || CR.tab !== 'cry') return;
  if (CR.editing && v.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;   // don't steal focus from an inline rename
  const a = PROF.slots.find(s => s.slot_number === PROF.active_slot);
  const saved = h('section', null, h('h2', { class: 'cc-h' }, 'Saved Imaginators', h('small', null, a ? ` · Slot ${pad2(a.slot_number)} ${a.name}` : '')),
    !a ? h('div', { class: 'empty-msg' }, 'No active profile. Open Profiles and save or load a slot: Imaginators are stored per profile.')
      : CR.list.length ? h('div', { class: 'cgrid' }, CR.list.map(crCard))
      : h('div', { class: 'empty-msg' }, 'No saved Imaginators in this profile yet. Start a new one below, then play: the first write from the console creates the card.'));
  const els = Object.entries(CR.templates).filter(([, l]) => l.length);
  const tpl = h('section', null, h('h2', { class: 'cc-h' }, 'Blank Crystal Templates', h('small', null, ' · master dumps stay read-only')),
    els.length ? h('div', { class: 'tgrid' }, els.flatMap(([el, l]) => l.map(t => {
      const shape = t.name.replace(/^Legendary /, '').replace(/ Creation Crystal$/, '').replace(new RegExp('^' + cap(el) + ' '), '');
      return h('button', { class: 'tcard', style: `--c:${EL[el]?.[1] || '#8a5cff'}`, title: t.name, on: { click: () => ops.start(t) } },
        h('span', { class: 'tc-t' }, `Start New ${cap(el)} Imaginator`), h('span', { class: 'tc-s' }, (t.legendary ? 'Legendary ' : '') + shape));
    }))) : h('div', { class: 'empty-msg' }, 'No blank Creation Crystal dumps imported yet.'));
  v.replaceChildren(saved, tpl);
}

// live updates from the WebSocket (profiles.js onEvent) -> same on PC and tablet without a refresh
function crystalEvent(ev) {
  if (ev.slot !== PROF.active_slot) return;
  const i = ev.crystal ? CR.list.findIndex(c => c.id === ev.crystal.id) : CR.list.findIndex(c => c.id === ev.crystal_id);
  if (ev.type === 'crystal.deleted') { if (i >= 0) CR.list.splice(i, 1); }
  else if (i >= 0) CR.list[i] = ev.crystal; else CR.list.unshift(ev.crystal);
  if (ev.type === 'crystal.created' && ev.crystal) toast(`New Imaginator saved: ${ev.crystal.name}`);
  if (!ev.crystal || ev.type === 'crystal.changed' || ev.type === 'crystal.deleted' || ev.type === 'crystal.created') {   // re-sort: favourites first, then most recently played
    CR.list.sort((a, b) => (b.favorite - a.favorite) || String(b.last_played_at).localeCompare(String(a.last_played_at)));
  }
  const s = PROF.slots.find(y => y.slot_number === ev.slot); if (s) s.crystal_count = CR.list.length;
  crystalsRender();
  if (ev.type === 'crystal.update' && ev.crystal) { const el = document.querySelector(`.ccard[data-cid="${CSS.escape(ev.crystal.id)}"]`); if (el) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); } }
  if (typeof refreshSlots === 'function') refreshSlots();       // dock shows the live name/level/gold of the crystal on the portal
}
setTab(CR.tab);
