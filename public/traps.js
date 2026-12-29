'use strict';
// TRAPS tab. Same pattern as Creation Crystals: the ACTIVE profile's saved traps + blank-trap templates.
// Loaded after crystals.js (shares h, $, toast, pj, ago, EL, PROF, slots, refreshSlots, CR, cap). Master dumps are never touched;
// every change goes through /api/profiles/:slot/traps. The trapped villain name is decoded server-side from the real dump (static name table)
// and rendered with text nodes only (no innerHTML).
const TR = { list: [], templates: {}, slot: null, editing: null, confirm: null, loaded: false };
const portalTrap = id => !!slots && !!slots.trap && slots.trap.trapId === id;
const trBase = id => `/api/profiles/${TR.slot}/traps/${encodeURIComponent(id)}`;
const villainLine = (v, cls) => h('div', { class: (cls || 'tr-vil') + (v ? ' on' : '') }, v ? 'Trapped: ' + v : 'Empty (no villain trapped)');
const STATE_NOTE = { fresh: 'Factory-fresh trap dump (the game formats it on first use)', invalid: 'Dump not readable' };

async function trapsRefresh() {
  if (CR.tab !== 'trp' && TR.loaded) return;
  const a = PROF.active_slot; TR.slot = a;
  try {
    if (a) { const [c, t] = await Promise.all([pj('GET', `/api/profiles/${a}/traps`), pj('GET', '/api/trap-templates')]); TR.list = c.traps; TR.templates = t.elements; }
    else { TR.list = []; try { TR.templates = (await pj('GET', '/api/trap-templates')).elements; } catch {} }
    TR.loaded = true;
  } catch (e) { toast(e.message, true); }
  trapsRender();
}
const trCall = async (label, fn) => { try { const r = await fn(); if (label) toast(label); return r; } catch (e) { toast(e.message, true); } finally { TR.confirm = null; TR.editing = null; trapsRender(); } };
const trOps = {
  load: c => trCall(`${c.name} is on the portal`, async () => { await pj('POST', trBase(c.id) + '/load', {}); await refreshSlots(); }),
  dup: c => trCall('Duplicated', () => pj('POST', trBase(c.id) + '/duplicate')),
  del: c => trCall('Deleted ' + c.name, () => pj('PATCH', trBase(c.id), { delete: true })),
  rename: (c, name) => trCall('Renamed', () => pj('PATCH', trBase(c.id), { name })),
  fav: c => trCall(null, () => pj('PATCH', trBase(c.id), { favorite: !c.favorite })),
  start: async t => {
    if (!PROF.active_slot) return toast('Open Profiles and save/load a slot first: captured villains are saved into the active profile', true);
    try { await pj('POST', '/api/slots/trap', { figureId: t.id }); await refreshSlots(); toast(`${t.name} is on the portal. Capture a villain: the first write from the console creates the card.`); } catch (e) { toast(e.message, true); }
  },
};
function trCard(c) {
  const col = EL[c.element]?.[1] || '#8a5cff', onP = portalTrap(c.id), ren = TR.editing === c.id, conf = TR.confirm === c.id;
  const head = h('div', { class: 'cc-head' }, h('span', { class: 'cc-el' }, (EL[c.element]?.[0] || '') + ' ' + (c.element ? cap(c.element) : 'Trap')),
    onP ? h('span', { class: 'cc-on' }, 'ON PORTAL') : null,
    h('button', { class: 'cc-fav' + (c.favorite ? ' on' : ''), 'aria-pressed': String(c.favorite), 'aria-label': 'Favorite', title: 'Favorite', on: { click: () => trOps.fav(c) } }, c.favorite ? '★' : '☆'));
  let body;
  if (conf) body = h('div', { class: 'pconfirm', role: 'alertdialog' }, h('p', null, `Delete ${c.name}? Its save file is removed.`),
    h('div', { class: 'pact-row' }, h('button', { class: 'btn mini danger', on: { click: () => trOps.del(c) } }, 'Yes, delete'), h('button', { class: 'btn mini', on: { click: () => { TR.confirm = null; trapsRender(); } } }, 'Cancel')));
  else if (ren) { const inp = h('input', { type: 'text', maxlength: 40, value: c.custom_name ? c.name : '', placeholder: c.name, 'aria-label': 'Trap name' });
    const go = () => trOps.rename(c, inp.value.trim() || null); inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); if (e.key === 'Escape') { TR.editing = null; trapsRender(); } });
    body = h('div', { class: 'pact-row' }, inp, h('button', { class: 'btn mini primary', on: { click: go } }, 'OK'), h('button', { class: 'btn mini', on: { click: () => { TR.editing = null; trapsRender(); } } }, '✕'));
    setTimeout(() => inp.focus(), 0); }
  else body = h('div', { class: 'pact-row' }, h('button', { class: 'btn mini primary', disabled: onP, on: { click: () => trOps.load(c) } }, onP ? 'On Portal' : 'Load to Portal'),
    h('button', { class: 'btn mini', on: { click: () => { TR.editing = c.id; trapsRender(); } } }, 'Rename'),
    h('button', { class: 'btn mini', on: { click: () => trOps.dup(c) } }, 'Duplicate'),
    h('button', { class: 'btn mini danger', on: { click: () => { TR.confirm = c.id; trapsRender(); } } }, 'Delete'));
  return h('div', { class: 'ccard' + (onP ? ' onp' : ''), style: `--c:${col}`, 'data-tid': c.id }, head,
    h('div', { class: 'cc-name', title: c.name }, c.name), villainLine(c.villain && c.villain),
    STATE_NOTE[c.trap_state] ? h('div', { class: 'tr-note' }, STATE_NOTE[c.trap_state]) : null,
    h('div', { class: 'cc-meta' }, 'Last played ' + ago(c.last_played_at)), body);
}
function trapsRender() {
  const v = $('trapView'); if (!v || CR.tab !== 'trp') return;
  if (TR.editing && v.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;   // don't steal focus from an inline rename
  const a = PROF.slots.find(s => s.slot_number === PROF.active_slot);
  const saved = h('section', null, h('h2', { class: 'cc-h' }, 'Saved Traps', h('small', null, a ? ` · Slot ${pad2(a.slot_number)} ${a.name}` : '')),
    !a ? h('div', { class: 'empty-msg' }, 'No active profile. Open Profiles and save or load a slot: traps are stored per profile.')
      : TR.list.length ? h('div', { class: 'cgrid' }, TR.list.map(trCard))
      : h('div', { class: 'empty-msg' }, 'No saved traps in this profile yet. Put a trap on the portal below, then capture a villain: the first write from the console creates the card.'));
  const els = Object.entries(TR.templates).filter(([, l]) => l.length);
  const tpl = h('section', null, h('h2', { class: 'cc-h' }, 'Trap Templates', h('small', null, ' · master dumps stay read-only; a captured villain in a template is shown as-is')),
    els.length ? h('div', { class: 'tgrid' }, els.flatMap(([el, l]) => l.map(t =>
      h('button', { class: 'tcard', style: `--c:${EL[el]?.[1] || '#8a5cff'}`, title: t.name, on: { click: () => trOps.start(t) } },
        h('span', { class: 'tc-t' }, t.name), h('span', { class: 'tc-s' }, cap(el) + ' · ' + (t.villain ? 'holds ' + t.villain.name : t.trap_state === 'fresh' ? 'fresh' : 'empty'))))))
      : h('div', { class: 'empty-msg' }, 'No trap dumps imported yet.'));
  v.replaceChildren(saved, tpl);
}

// live updates from the WebSocket (profiles.js onEvent)
function trapEvent(ev) {
  if (ev.slot !== PROF.active_slot) return;
  const i = ev.trap ? TR.list.findIndex(c => c.id === ev.trap.id) : TR.list.findIndex(c => c.id === ev.trap_id);
  if (ev.type === 'trap.deleted') { if (i >= 0) TR.list.splice(i, 1); }
  else if (ev.trap) { if (i >= 0) TR.list[i] = ev.trap; else TR.list.unshift(ev.trap); }
  if (ev.type === 'trap.created' && ev.trap) toast(`New trap saved: ${ev.trap.name}`);
  TR.list.sort((a, b) => (b.favorite - a.favorite) || String(b.last_played_at).localeCompare(String(a.last_played_at)));
  const s = PROF.slots.find(y => y.slot_number === ev.slot); if (s) s.trap_count = TR.list.length;
  trapsRender();
  if (ev.type === 'trap.update' && ev.trap) { const el = document.querySelector(`.ccard[data-tid="${CSS.escape(ev.trap.id)}"]`); if (el) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); } }
  if (typeof refreshSlots === 'function') refreshSlots();
}
window.trapsRefresh = trapsRefresh; window.trapsRender = trapsRender; window.trapEvent = trapEvent;
if (CR.tab === 'trp') trapsRefresh();
