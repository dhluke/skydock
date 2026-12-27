'use strict';
// Team Presets UI. Loaded after profiles.js (shares h, $, toast, openSheet, closeSheet, pj, PROF, refreshSlots, figures).
// All text via h()/textContent; preset data comes from the active profile only.
let preBusy = false;
async function openPresets() {
  const slot = PROF.active_slot, body = h('div');
  if (!slot) { openSheet('Team Presets', h('p', { class: 'hint' }, 'Load or save a profile first: presets are stored per profile.')); return; }
  const nameOf = id => (figures.find(x => x.id === id) || {}).name || id;
  const draw = async () => {
    let d; try { d = await pj('GET', `/api/profiles/${slot}/presets`); } catch (e) { body.replaceChildren(h('p', { class: 'warn' }, e.message)); return; }
    const nm = h('input', { type: 'text', maxlength: '40', placeholder: 'Preset name (e.g. Fire team)', 'aria-label': 'Preset name' });
    const save = async () => { if (preBusy) return; preBusy = true; try { const r = await pj('POST', `/api/profiles/${slot}/presets`, { name: nm.value.trim() }); toast(r.replaced ? 'Preset updated' : 'Preset saved'); await draw(); } catch (e) { toast(e.message, true); } finally { preBusy = false; } };
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    body.replaceChildren(
      h('p', { class: 'hint' }, `Saves the figures on the portal right now (all 5 slots) to the active profile. ${d.presets.length}/${d.max} used.`),
      h('div', { class: 'row' }, nm, h('button', { class: 'btn primary', on: { click: save } }, 'Save current portal')),
      h('div', { class: 'plist' }, d.presets.length ? d.presets.map(p => h('div', { class: 'prow' },
        h('div', null, h('div', { class: 'pn' }, p.name), h('div', { class: 'ps' }, Object.entries(p.slots).map(([k, e]) => e.bottomId ? `${nameOf(e.figureId)} / ${nameOf(e.bottomId)}` : nameOf(e.figureId)).join(' · '))),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', on: { click: async () => { try { const r = await pj('POST', `/api/profiles/${slot}/presets/${p.id}/load`); closeSheet(); toast(r.skipped.length ? `Loaded ${p.name} (${r.skipped.length} unavailable skipped)` : `Loaded ${p.name}`); await refreshSlots(); } catch (e) { toast(e.message, true); } } } }, 'Load'),
          h('button', { class: 'btn danger mini', 'aria-label': 'Delete preset ' + p.name, on: { click: async () => { if (!confirm(`Delete preset "${p.name}"?`)) return; try { await pj('DELETE', `/api/profiles/${slot}/presets/${p.id}`); await draw(); } catch (e) { toast(e.message, true); } } } }, 'Delete'))))
        : [h('p', { class: 'hint' }, 'No presets yet.')]));
  };
  openSheet(`Team Presets · ${(PROF.slots.find(s => s.slot_number === slot) || {}).name || 'Profile ' + slot}`, body); await draw();
}
$('btnPre').addEventListener('click', openPresets);
