// Kanibar management (ניהול קניבר): the restaurant's invoices, suppliers and products in one page.
// Finds invoice emails in Gmail (and delivery notes, WhatsApp exports and files shared to the
// installed app), reads each one with Gemini (supplier, date, amounts, product lines), sorts them
// into categories, and shows expenses, platform income, suppliers and products over time.
// Everything is saved as one JSON file in the restaurant's Drive. APP in const.js stays
// 'kanibar-invoices': it is how the saved data is found in Drive.
//
// This file is only the start: it wires the page together, signs in, and listens for what belongs to no one part.
// README.md says which module holds what. The numbers after ?v= are in index.html alone (its import map).

import { renew, renewing } from './auth.js';
import { CONFIG } from './config.js';
import { AUTH, SCOPES } from './const.js';
import { takeInbox, takeShared, waitingImport } from './importer.js';
import { closeViewer } from './panel.js';
import { sendPeople } from './peoplesync.js';
import { staffProductList } from './settings.js';
import { render as drawPage } from './shell.js';
import { syncProducts } from './staffadmin.js';
import { narrow, note, render, tokenFresh, ui, wire } from './state.js';
import { lastLocalSave, loadDrive, pendingSave, save, saveFails } from './store.js';

window.addEventListener('online', () => { if (saveFails) save(); });
// Signed in before, the page stays signed in (as on the other site): Google's token lasts an hour, and the next click
// after it renews it quietly (Google's window only flashes; a popup needs a click, so it never opens by itself).
// Not on the WhatsApp button of the Android app: Google's window would take the tap, and the app's screen would not open.
document.addEventListener('click', (e) => { if (e.target.closest?.('a.wa-button')) return; if (ui.token && (ui.stale || pendingSave) && !tokenFresh() && !renewing) renew().then(render).catch(() => {}); }, true);
async function afterSignIn() {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: 'Bearer ' + ui.token } });
  if (r.status === 401) { ui.stale = true; return render(); }
  ui.email = (await r.json()).emailAddress ?? '';
  if (CONFIG.expectedEmail && ui.email.toLowerCase() !== CONFIG.expectedEmail) note(`מחובר כ-${ui.email}, לא כ-${CONFIG.expectedEmail}. מומלץ להתנתק ולהתחבר עם המייל של המסעדה.`);
  await loadDrive();
  render();
  takeShared().then(() => { const asked = !!ui.askInbox; ui.askInbox = false; return takeInbox(asked); }).catch((e) => note(e.message));
  // The employees' app gets the products when they changed (quietly: it is tried again on the next sign-in).
  syncProducts(ui.token, staffProductList()).catch((e) => console.warn('staff products', e));
  // The phone gets the list of people the same way (what was ticked off on another device too).
  sendPeople().catch((e) => console.warn('people', e));
}

// From here on a redraw anywhere draws this page, and a sign-in anywhere runs the above.
wire(drawPage, afterSignIn);
// Back in front: the data in Drive again at once (what the phone added meanwhile), when the sign-in allows it.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !ui.token || ui.stale || !tokenFresh() || ui.busy || ui.dialog || ui.viewer?.editing || pendingSave) return;
  if (Date.now() - (ui.synced ?? 0) > 20000) loadDrive().then(render).catch(() => {});
});
// Every minute, while the page is in front and nothing here waits to be saved: the data in Drive again, to show what
// another device added (and its import's progress). Only with a fresh token: a popup never opens by itself.
// A newer version of the site: the page loads it when nothing would be lost (an import goes on by itself after it).
const VERSION = new URL(import.meta.url).searchParams.get('v');
setInterval(async () => {
  if (document.hidden || !VERSION) return;
  try {
    const v = /app\.js\?v=(\d+)/.exec(await (await fetch('./?u=' + Date.now(), { cache: 'no-store' })).text())?.[1];
    if (v && +v > +VERSION && !ui.dialog && !pendingSave && !saveFails && (!ui.busy || ui.busy.import)) location.reload();
  } catch { /* offline */ }
}, 120000);
setInterval(() => {
  // The hour of the sign-in ran out while the page was open: the next click anywhere renews it (and reads Drive).
  if (ui.token && !ui.stale && !tokenFresh() && !ui.busy) { ui.stale = true; render(); return; }
  if (document.hidden || !ui.token || ui.stale || !tokenFresh() || ui.busy || ui.dialog || ui.viewer?.editing || pendingSave || Date.now() - lastLocalSave < 15000) return;
  loadDrive().then(render).catch(() => {});
}, 60000);

document.addEventListener('click', () => { if (ui.incMenu) { ui.incMenu = false; render(); } });
// A click anywhere outside the open list closes it.
document.addEventListener('click', (e) => {
  if (e.target.closest('.multi')) return;
  const open = document.querySelectorAll('details.multi[open]');
  open.forEach((d) => { d.open = false; });
  if (ui.multiOpen) { ui.multiOpen = null; if (!open.length) render(); }
});
narrow.addEventListener('change', () => { ui.psheet = null; render(); });
// The date box closes on a click outside it.
document.addEventListener('click', (e) => { if (ui.rp?.open && !e.target.closest?.('.rp, .range-ctl')) { ui.rp.open = false; ui.rp.a = null; render(); } });

// The file panel closes on a click on an empty spot only: not on a control (a field, a button, a menu), and a click
// on another row swaps the file instead.
// The add menu closes on a click elsewhere.
document.addEventListener('click', (e) => { document.querySelectorAll('details.add-menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }); });
document.addEventListener('click', (e) => {
  if (!ui.viewer || e.target.closest?.('.viewer, .compare, [data-file], .overlay, input, select, textarea, button, a, label, summary, .multi')) return;
  closeViewer();
});
window.addEventListener('beforeunload', (e) => { if (ui.busy) { e.preventDefault(); e.returnValue = ''; } });
(async () => {
  // Loaded again (a new version of the site, or back from another page): the same screen as before.
  if (history.state?.place) Object.assign(ui, history.state.place, history.state.keep);
  render();
  try {
    const a = JSON.parse(localStorage.getItem(AUTH) || 'null');
    if (a && a.scopes === SCOPES) { ui.token = a.token; ui.email ||= CONFIG.expectedEmail; if (a.until > Date.now()) await afterSignIn(); else { ui.stale = true; await waitingImport(); } }
  } catch (e) { note(e.message); }
  render();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// One floating tooltip for the marks that say where a value came from: placed by the page, so a scrolling card never cuts it.
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest?.('[data-tip]');
  document.getElementById('tip')?.remove();
  if (!el) return;
  const tip = Object.assign(document.createElement('div'), { id: 'tip', textContent: el.dataset.tip });
  document.body.append(tip);
  const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
  tip.style.left = Math.max(6, Math.min(innerWidth - t.width - 6, r.left + r.width / 2 - t.width / 2)) + 'px';
  tip.style.top = (r.top - t.height - 6 < 6 ? r.bottom + 6 : r.top - t.height - 6) + 'px';
});
