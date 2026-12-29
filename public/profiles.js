'use strict';
// Profiles / Save Slots UI. Loaded after app.js (shares its globals: h, $, toast, figures, slots, cfg, ApiError...).
// Profile endpoints are same-origin and token-free by owner decision; only profile state is changed here, never master dumps or the manifest.
const PROF = { active_slot: null, slots: [], overlay: null, rev: 0 };
let profFilter = 'all', profQuery = '', profConfirm = null, profRename = null, profOpen = false, profWsOk = false;

window.profOverlay = (x, id) => {                       // overlay the active profile's stats on a figure/slot view
  const o = PROF.overlay; if (!o || !x || x.crystalId) return x;      // ref: a saved Imaginator carries its own stats
  const e = o.figures[id || x.id];
  if (e && e.level != null) return Object.assign({}, x, { level: e.level, gold: e.gold ?? x.gold, xp: e.xp, profile_modified: !!e.has_modified_dump });
  if (o.fresh) return Object.assign({}, x, { level: 1, gold: 0, xp: 0 });
  return x;
};
async function pj(method, path, body) {
  let r; try { r = await fetch(path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) }); }
  catch { throw Object.assign(new Error('Cannot reach the portal server'), { code: 0 }); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { code: r.status, needs_confirm: j.needs_confirm }); return j;
}
const pad2 = n => String(n).padStart(2, '0');
const ago = iso => { if (!iso) return '—'; const d = new Date(iso), s = (Date.now() - d) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
const activeSlot = () => PROF.slots.find(s => s.slot_number === PROF.active_slot) || null;

async function profRefresh(quiet) {
  try { const j = await pj('GET', '/api/profiles'); Object.assign(PROF, { active_slot: j.active_slot, slots: j.slots, overlay: j.overlay, rev: j.rev }); }
  catch (e) { if (!quiet) toast(e.message, true); }
  renderPill(); if (profOpen) renderProfiles();
}
async function profReload() { await profRefresh(true); if (typeof loadLibrary === 'function') { await loadLibrary(); await refreshSlots(); } if (window.crystalsRefresh) crystalsRefresh(); if (window.trapsRefresh) trapsRefresh(); }

function renderPill() {
  const a = activeSlot(), pill = $('profPill'), ap = $('autoPill');
  $('profPillTxt').textContent = a ? `Slot ${pad2(a.slot_number)}: ${a.name}` : 'No profile · save a slot';
  pill.classList.toggle('on', !!a);
  ap.hidden = !a; if (a) { ap.textContent = a.auto_save ? 'Auto-Save ON' : 'Auto-Save OFF'; ap.setAttribute('aria-pressed', String(a.auto_save)); ap.classList.toggle('on', a.auto_save); }
}
async function toggleAuto() { const a = activeSlot(); if (!a) return; try { await pj('PATCH', '/api/profiles/' + a.slot_number, { auto_save: !a.auto_save }); toast('Auto-Save ' + (!a.auto_save ? 'ON' : 'OFF')); } catch (e) { toast(e.message, true); } profRefresh(true); }

// ---- modal
function ensureModal() {
  if ($('profBg')) return;
  document.body.append(h('div', { id: 'profBg', hidden: true, on: { click: e => { if (e.target.id === 'profBg') closeProfiles(); } } },
    h('div', { id: 'profModal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Profiles and save slots' },
      h('button', { class: 'btn x', 'aria-label': 'Close', on: { click: closeProfiles } }, '✕'),
      h('div', { id: 'profHead' }), h('div', { id: 'profGrid', class: 'pgrid' }))));
}
function openProfiles() { ensureModal(); profOpen = true; profConfirm = null; profRename = null; $('profBg').hidden = false; renderProfiles(); profRefresh(true); }
function closeProfiles() { profOpen = false; if ($('profBg')) $('profBg').hidden = true; }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && profOpen) closeProfiles(); });

async function doOp(label, fn) { try { await fn(); toast(label); } catch (e) { toast(e.message, true); } profConfirm = null; profRename = null; await profReload(); }
const act2 = {
  save: (s, confirm) => doOp(`Saved to slot ${pad2(s.slot_number)} · now active`, () => pj('POST', `/api/profiles/${s.slot_number}/save`, { confirm: !!confirm, name: s.is_empty ? undefined : s.name })),
  load: s => doOp(`Loaded slot ${pad2(s.slot_number)}: ${s.name}`, () => pj('POST', `/api/profiles/${s.slot_number}/load`)),
  reset: s => doOp(`Slot ${pad2(s.slot_number)} reset to a fresh run (Lv 1)`, () => pj('POST', `/api/profiles/${s.slot_number}/reset`)),
  clear: s => doOp(`Slot ${pad2(s.slot_number)} cleared`, () => pj('DELETE', `/api/profiles/${s.slot_number}`)),
  rename: (s, name) => doOp('Renamed', () => pj('PATCH', `/api/profiles/${s.slot_number}`, { name })),
  auto: s => doOp('Auto-Save ' + (!s.auto_save ? 'ON' : 'OFF'), () => pj('PATCH', `/api/profiles/${s.slot_number}`, { auto_save: !s.auto_save })),
};
const CONFIRM_TXT = { save: 'Overwrite this slot with the current state?', reset: 'Reset to a fresh Lv 1 run? Modified dumps in this slot are deleted.', clear: 'Clear this slot? Name, stats and modified dumps are deleted.' };

function slotCard(s) {
  const n = s.slot_number, conf = profConfirm && profConfirm.n === n ? profConfirm.op : null, ren = profRename === n;
  const cls = 'pcard' + (s.is_empty ? ' empty' : '') + (s.is_active ? ' active' : '');
  const head = h('div', { class: 'phead' }, h('span', { class: 'pbadge' }, '#' + pad2(n)), s.is_active ? h('span', { class: 'pact' }, 'ACTIVE') : null,
    s.is_empty ? null : h('button', { class: 'pauto' + (s.auto_save ? ' on' : ''), title: 'Toggle auto-save for this slot', 'aria-pressed': String(s.auto_save), on: { click: () => act2.auto(s) } }, s.auto_save ? 'Auto ON' : 'Auto OFF'));
  if (s.is_empty) return h('div', { class: cls, 'data-slot': n }, head, h('div', { class: 'pname dim' }, 'Empty slot'),
    h('div', { class: 'pmeta' }, 'No saved progress'), h('div', { class: 'pact-row' }, h('button', { class: 'btn mini primary', on: { click: () => act2.save(s, false) } }, 'Save Here')));
  let body;
  if (conf) body = h('div', { class: 'pconfirm', role: 'alertdialog' }, h('p', null, CONFIRM_TXT[conf]),
    h('div', { class: 'pact-row' }, h('button', { class: 'btn mini danger', on: { click: () => act2[conf](s, true) } }, 'Yes, ' + conf), h('button', { class: 'btn mini', on: { click: () => { profConfirm = null; renderProfiles(); } } }, 'Cancel')));
  else if (ren) { const inp = h('input', { type: 'text', maxlength: 40, value: s.name, 'aria-label': 'Slot name' });
    const go = () => act2.rename(s, inp.value); inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); if (e.key === 'Escape') { profRename = null; renderProfiles(); } });
    body = h('div', { class: 'pact-row' }, inp, h('button', { class: 'btn mini primary', on: { click: go } }, 'OK'), h('button', { class: 'btn mini', on: { click: () => { profRename = null; renderProfiles(); } } }, '✕'));
    setTimeout(() => inp.focus(), 0); }
  else body = h('div', { class: 'pact-row' }, h('button', { class: 'btn mini primary', disabled: s.is_active, on: { click: () => act2.load(s) } }, 'Load'),
    h('button', { class: 'btn mini', on: { click: () => { profConfirm = { n, op: 'save' }; renderProfiles(); } } }, 'Overwrite'),
    h('button', { class: 'btn mini', on: { click: () => { profRename = n; renderProfiles(); } } }, 'Rename'),
    h('button', { class: 'btn mini', on: { click: () => { profConfirm = { n, op: 'reset' }; renderProfiles(); } } }, 'Reset (Lv 1)'),
    h('button', { class: 'btn mini danger', on: { click: () => { profConfirm = { n, op: 'clear' }; renderProfiles(); } } }, 'Clear'));
  return h('div', { class: cls, 'data-slot': n }, head, h('div', { class: 'pname', title: s.name }, s.name),
    h('div', { class: 'pmeta' }, `Updated ${ago(s.updated_at)} · ${s.figure_count} customized figure${s.figure_count === 1 ? '' : 's'}${s.fresh ? ' · fresh run' : ''}`), body);
}
function renderProfiles() {
  if (!profOpen) return; const used = PROF.slots.filter(s => !s.is_empty).length, a = activeSlot();
  const q = profQuery.trim().toLowerCase();
  const list = PROF.slots.filter(s => (profFilter === 'all' || (profFilter === 'used') === !s.is_empty) && (!q || ('#' + pad2(s.slot_number)).includes(q) || String(s.slot_number) === q || s.name.toLowerCase().includes(q)));
  const f = (k, l) => h('button', { class: 'chip', 'aria-pressed': String(profFilter === k), on: { click: () => { profFilter = k; renderProfiles(); } } }, l);
  const search = h('input', { type: 'search', placeholder: 'Search slots…', value: profQuery, 'aria-label': 'Search slots', on: { input: e => { profQuery = e.target.value; const p = e.target.selectionStart; renderProfiles(); const i = $('profHead').querySelector('input'); i.focus(); i.setSelectionRange(p, p); } } });
  $('profHead').replaceChildren(h('h2', null, 'Profiles / Save Slots'),
    h('p', { class: 'hint' }, a ? `Active: Slot ${pad2(a.slot_number)} · ${a.name} · ${a.auto_save ? 'figure progress is auto-saved' : 'auto-save is off'}` : 'No active profile. Save to a slot to start tracking progress. Master dumps are never modified.'),
    h('div', { class: 'ptools' }, f('all', 'All 50'), f('used', `Used ${used}`), f('empty', `Empty ${50 - used}`), search));
  const g = $('profGrid'); g.replaceChildren(...(list.length ? list.map(slotCard) : [h('div', { class: 'empty-msg' }, 'No slots match.')]));
}
$('btnProf').onclick = openProfiles; $('profPill').onclick = openProfiles; $('autoPill').onclick = toggleAuto;

// ---- live updates (WebSocket, polling fallback when blocked by a proxy)
function tween(el, from, to, fmt) { if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) return void (el.textContent = fmt(to)); const t0 = performance.now(); const step = t => { const k = Math.min(1, (t - t0) / 600); el.textContent = fmt(Math.round(from + (to - from) * k)); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }
function liveFigure(ev) {
  if (ev.slot !== PROF.active_slot || ev.level == null) return;
  if (PROF.overlay) PROF.overlay.figures[ev.figure_id] = { level: ev.level, xp: ev.xp, gold: ev.gold, parsed_name: ev.parsed_name || "", has_modified_dump: true, updated_at: ev.updated_at };
  const x = figures.find(y => y.id === ev.figure_id); const oldL = x ? x.level : ev.level, oldG = x ? x.gold : ev.gold;
  if (x) { x.level = ev.level; x.gold = ev.gold; x.xp = ev.xp; x.profile_modified = true; }
  for (const k in slots) if (slots[k] && (slots[k].figureId === ev.figure_id || slots[k].bottomId === ev.figure_id) && slots[k].figureId === ev.figure_id) { slots[k].level = ev.level; slots[k].gold = ev.gold; }
  const card = document.querySelector(`.card[data-id="${CSS.escape(ev.figure_id)}"]`);
  if (card) { const el = card.querySelector('.lvg'); if (el) tween(el, oldG, ev.gold, g => `Lv ${ev.level} · ${g} gold`); card.classList.remove('pulse'); void card.offsetWidth; card.classList.add('pulse'); setTimeout(() => card.classList.remove('pulse'), 1600); }
  if (typeof renderDock === 'function') renderDock();
  const s = PROF.slots.find(y => y.slot_number === ev.slot); if (s) { s.updated_at = ev.updated_at; s.figure_count = Object.values(PROF.overlay.figures).filter(e => e.has_modified_dump).length; }
  if (profOpen) renderProfiles();
}
function onEvent(ev) { if (!ev || !ev.type) return; if (ev.type.startsWith('crystal.')) { if (window.crystalEvent) crystalEvent(ev); return; } if (ev.type.startsWith('trap.')) { if (window.trapEvent) trapEvent(ev); return; }
  if (ev.type === 'slots') { if (typeof refreshSlots === 'function') Promise.resolve(refreshSlots()).then(() => { if (window.crystalsRender) crystalsRender(); if (window.trapsRender) trapsRender(); }); return; } if (ev.type === 'figure.update') liveFigure(ev); else profReload(); }
let ws, wsTry = 0;
function connectWs() {
  try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); } catch { return; }
  ws.onopen = () => { profWsOk = true; wsTry = 0; profRefresh(true); };
  ws.onmessage = m => { try { onEvent(JSON.parse(m.data)); } catch {} };
  ws.onclose = () => { profWsOk = false; setTimeout(connectWs, Math.min(30000, 1000 * 2 ** wsTry++)); };
  ws.onerror = () => ws.close();
}
setInterval(async () => { if (profWsOk || document.hidden) return; try { const c = await pj('GET', '/api/portal/config'); if (c.rev !== PROF.rev) profReload(); } catch {} }, 5000);
profRefresh(true).then(() => { if (typeof loadLibrary === 'function') { loadLibrary(); refreshSlots(); } }); connectWs();
