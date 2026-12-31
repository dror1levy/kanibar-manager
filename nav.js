// Moving between the tabs: the tabs, the sub-tabs of the invoices, and the button that says when Drive was last read.

import { renew } from './auth.js';
import { ASIDE_TABS, PEOPLE_TABS } from './const.js';
import { h } from './dom.js';
import { waitingForMe } from './people.js';
import { freshSummaries } from './peoplesync.js';
import { data, note, onPhone, render, tokenFresh, ui } from './state.js';
import { loadDrive } from './store.js';

/** When the data was last read from Drive (where the phone's imports arrive), and a refresh. An old sign-in can't
 *  read Drive until it is renewed, which the click on it does. */
export function syncState() {
  const min = ui.synced ? Math.floor((Date.now() - ui.synced) / 60000) : null;
  const stale = ui.stale || !tokenFresh();
  const text = stale ? 'לא מתעדכן: לחץ לרענון' : min == null ? 'רענן' : min < 1 ? 'עודכן עכשיו' : `עודכן לפני ${min} דק'`;
  return h('button', { class: 'sync' + (stale ? ' stale' : ''), disabled: !!ui.busy, title: 'קורא שוב את הנתונים מ-Drive (כולל מה שנוסף בטלפון)',
    onclick: async () => { try { if (stale) await renew(); await loadDrive(); render(); } catch (e) { note(e.message); } } }, '⟳ ', text);
}
const waitingCount = (all) => all.filter((i) => i.needsCheck || i.noTaxInvoice || (i.recheck && !i.excluded) || (i.waiting && !i.excluded && !i.dup && !i.early)).length;
export function navTabs(all) {
  const check = waitingCount(all);
  return [['summary', 'סיכום לפי קטגוריה'], ['fixed', 'הוצאות קבועות'], ['list', ['חשבוניות', check ? h('span', { class: 'tab-badge', title: 'חשבוניות לבדיקה' }, check) : null]], ['income', 'פלטפורמות'], ['suppliers', 'ספקים'], ['products', 'מוצרים'], ['meat', 'בשר ועוף'], ['month', 'אנשים'], ['settings', '⚙ הגדרות']];
}
/** Whether the tab [id] of the row is the one shown, by itself or by a part of it. */
export const tabOn = (id) => ui.tab === id || (id === 'list' && ['check', 'skipped', 'deleted'].includes(ui.tab)) || (id === 'suppliers' && ui.tab === 'grid') || (id === 'month' && PEOPLE_TABS.includes(ui.tab));
export function goTab(id, all) {
  if (ui.tab !== id) Object.assign(ui, { supProduct: null, supPick: null, supMeasure: null, supSel: null, person: null, personForm: null, payPerson: null, payAll: null, payMonth: null, payForm: null, calMonth: null, calDay: null, calForm: null });
  // Into the invoices tab from outside it: "לבדיקה" when anything waits there, otherwise "טופלו".
  const inside = ['list', ...ASIDE_TABS].includes(ui.tab);
  ui.tab = id === 'list' && (inside ? onPhone() : waitingCount(all)) ? (inside ? ui.tab : 'check') : id;
}

/** The parts of the people tab (owner, 2026-12-31, picked from two mockups). */
export function peopleTabs(all) {
  freshSummaries();
  const n = waitingForMe();
  const tab = (id, label, ...more) => h('button', { class: ui.tab === id ? 'on' : '', onclick: () => { Object.assign(ui, { person: null, personOrder: null, payPerson: null, payForm: null }); goTab(id, all); render(); scrollTo(0, 0); } }, label, ...more);
  return h('div', { class: 'sub-tabs', role: 'tablist' }, tab('month', 'יומן'), tab('pay', 'שכר'), tab('people', 'הודעות ומשימות', n ? h('span', { class: 'tab-badge', title: 'דברים שמחכים לך' }, n) : null));
}
// All the invoices: the ones done (first, the default) and the ones to check, two tabs inside it.
export function subTabs(all) {
  const n = waitingCount(all);
  const skipped = all.filter((i) => i.excluded || (i.dup || i.covered || (i.early && i.status !== 'not') || i.notExpense || (i.status === 'not' && !i.deliveryNote))).length;
  const binned = data.invoices.length - all.length;
  const tab = (id, label, ...more) => h('button', { class: ui.tab === id ? 'on' : '', onclick: () => { ui.tab = id; render(); } }, label, ...more);
  // The suppliers: each supplier's page (first, the default) and the table of suppliers by month.
  if (['suppliers', 'grid'].includes(ui.tab)) return h('div', { class: 'sub-tabs', role: 'tablist' }, tab('suppliers', 'ספקים'), tab('grid', 'ספקים לפי חודש'));
  return h('div', { class: 'sub-tabs', role: 'tablist' },
    h('button', { class: 'st-done' + (ui.tab === 'list' ? ' on' : ''), title: 'חשבוניות שנספרות בדוח', onclick: () => { ui.tab = 'list'; render(); } }, h('span', { class: 'st-ico' }, '✓'), 'טופלו'),
    h('button', { class: 'st-check' + (ui.tab === 'check' ? ' on' : ''), title: 'מחכות לפעולה שלך', onclick: () => { ui.tab = 'check'; render(); } }, h('span', { class: 'st-ico' }, '!'), 'לבדיקה', n ? h('span', { class: 'tab-badge' }, n) : null),
    h('button', { class: 'st-skip' + (ui.tab === 'skipped' ? ' on' : ''), title: 'כפילויות, קבלות על חשבוניות קיימות, מסמכים שאינם חשבונית הוצאה ומסמכי מכירה', onclick: () => { ui.tab = 'skipped'; render(); } }, h('span', { class: 'st-ico' }, '–'), 'לא נספרו', h('span', { class: 'tab-count' }, skipped)),
    binned || ui.tab === 'deleted' ? h('button', { class: 'st-del' + (ui.tab === 'deleted' ? ' on' : ''), title: 'חשבוניות שמחקת. אפשר לשחזר אותן מכאן', onclick: () => { ui.tab = 'deleted'; render(); } }, h('span', { class: 'st-ico' }, '×'), 'נמחקו', h('span', { class: 'tab-count' }, binned)) : null);
}
