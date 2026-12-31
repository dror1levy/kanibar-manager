// The phone's and the browser's back button.

import { closeCompare } from './fileview.js';
import { closeViewer } from './panel.js';
import { render, same, ui } from './state.js';

// The phone's (and the browser's) back button: every screen shown is an entry of the browser's history, and so is each
// thing opened over it (the file panel, the panel enlarged, the comparison, a form, a sheet on the phone). Back closes what is open on top,
// and then goes to the screen before, with its filters and scroll. An entry's state: `d` its index, `place` the
// screen, `keep` what goes along with it, `y` its scroll, `layers` how many things were open over it, and `under[n]`
// the index of the last entry before it with n of them or fewer, where closing by a button returns to.
const PLACE = ['tab', 'platform', 'ptab', 'supplier', 'supProduct', 'meatReport', 'person', 'personOrder', 'payPerson', 'payAll', 'payMonth'];
const PLACE_KEEP = ['f', 'search', 'showAll', 'hiddenSuppliers', 'supPick', 'supMeasure', 'supSel'];
const pickUi = (keys) => Object.fromEntries(keys.map((k) => [k, ui[k] ?? null]));
/** A choice or a form over an order (orderpage.js). */
const overOrder = () => ui.tab === 'people' && !!ui.personOrder && !!(ui.placeForm || ui.orderMove || ui.orderSend || ui.orderDrop || ui.orderName);
const layers = () => [ui.psheet, ui.viewer, ui.viewer?.big, ui.compare, ui.dialog, overOrder(), ui.tab === 'pay' && ui.payForm, ui.tab === 'month' && ui.calDay, ui.tab === 'month' && ui.calForm].filter(Boolean).length;
function closeTop() {
  if (overOrder()) ui.placeForm = ui.orderMove = ui.orderSend = ui.orderDrop = ui.orderName = null;
  else if (ui.tab === 'pay' && ui.payForm) ui.payForm = null;
  else if (ui.tab === 'month' && ui.calForm) ui.calForm = null;
  else if (ui.tab === 'month' && ui.calDay) ui.calDay = null;
  else if (ui.dialog) ui.dialog = null;
  else if (ui.compare) closeCompare();
  else if (ui.viewer?.big) ui.viewer.big = false;
  else if (ui.viewer) closeViewer();
  else ui.psheet = null;
}
let shownKeep = null;   // PLACE_KEEP as last shown, saved on the entry when leaving it
let moving = null;      // 'sync': our own history.go is on its way; 'back': a back press is being carried out
history.scrollRestoration = 'manual';
export function syncHistory(y) {
  if (moving) return;
  const s = history.state, place = pickUi(PLACE), n = layers();
  if (s?.d == null) history.replaceState({ d: 0, place, layers: 0, under: [] }, '');
  const at = history.state;
  if (n < at.layers) { moving = 'sync'; history.go(at.under[n] - at.d); return; }
  if (n > at.layers || !same(place, at.place)) {
    if (shownKeep) history.replaceState({ ...at, keep: shownKeep, y }, '');
    const under = Array.from({ length: n }, (_, i) => (i < at.layers ? at.under[i] : at.d));
    history.pushState({ d: at.d + 1, place, layers: n, under }, '');
  }
  shownKeep = pickUi(PLACE_KEEP);
}
window.addEventListener('popstate', () => {
  if (moving === 'sync') { moving = null; shownKeep = null; return syncHistory(window.scrollY); }
  const s = history.state;
  if (s?.d == null) return;
  moving = 'back';
  const moved = !same(s.place, pickUi(PLACE));
  while (layers() > s.layers) closeTop();
  if (moved) Object.assign(ui, s.place, s.keep);
  render();
  if (moved) window.scrollTo(0, s.y ?? 0);
  moving = null;
  syncHistory(window.scrollY);
});
