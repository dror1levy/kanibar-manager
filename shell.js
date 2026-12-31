// The page itself: render() draws it all, with the header, the progress of a running job, the filters and the open tab.

import { asideDocs, passFilters } from './aside.js';
import { signIn } from './auth.js';
import { CONFIG } from './config.js';
import { ASIDE_TABS, MONTHS, REPORT_TABS } from './const.js';
import { dialog } from './dialog.js';
import { caretOf, h, icon, SCROLLERS } from './dom.js';
import { compareView } from './fileview.js';
import { clearFilters, exportDocs, listFilters, multiFilter, periodBar, reportPicker, searchBox, supplierFilter } from './filters.js';
import { syncHistory } from './history.js';
import { importFiles, inAndroidApp, newInvoice, takeInbox, WA_SCREEN } from './importer.js';
import { income } from './income.js';
import { view } from './invoices.js';
import { meatTab } from './meattab.js';
import { goTab, navTabs, subTabs, syncState } from './nav.js';
import { exportCsv, packageCard, filing } from './package.js';
import { viewer } from './panel.js';
import { monthTab } from './monthtab.js';
import { payTab } from './paytab.js';
import { peopleTab } from './people.js';
import { openSheet, phoneFilters, phoneSheet, phoneToast } from './phone.js';
import { ensureInc, inPeriod, picked, shownReport } from './reports.js';
import { scan } from './scan.js';
import { settings } from './settings.js';
import { afterSignIn, data, note, onPhone, SESSION, ui } from './state.js';
import { productsTab, suppliers } from './suppliers.js';
import { asideTab, fixed, grid, summary, table } from './tables.js';

const root = document.getElementById('app');
export function render() {
  const all = view();
  if (ui.tab === 'income') ensureInc(all);
  const rows = all.filter(inPeriod);
  // A render in the middle of an edit (a product name, say) must not throw the page back to the top: while a
  // field is focused, the scroll of the page and of every box that scrolls is kept, and the field gets the focus
  // back with its caret where it was. Nothing is kept when no field is being edited, so a tab still opens at its
  // top. The field needs an id of its own for this (see nameInput).
  const act = document.activeElement;
  const keep = act?.id && root.contains(act) ? { id: act.id, ...caretOf(act) } : null;
  const tops = keep ? [...root.querySelectorAll(SCROLLERS)].map((el) => el.scrollTop) : null;
  const pageY = window.scrollY;
  const phone = onPhone();
  if (!phone) ui.psheet = null;
  const sheetWas = root.querySelector('.ph-sheet-body'), sheetY = sheetWas?.scrollTop;
  document.body.classList.toggle('ph', phone);
  document.body.classList.toggle('ph-locked', !!ui.psheet);
  root.replaceChildren(...[
    header(all),
    ui.message ? h('div', { class: `msg ${ui.message.kind}` }, h('span', { class: 'msg-text' }, ui.message.text),
      ui.message.go ? h('button', { class: 'primary', onclick: ui.message.go }, 'קרא עכשיו') : null, h('button', { class: 'x', 'aria-label': 'סגירה', onclick: () => { ui.message = null; render(); } }, '×')) : null,
    ui.busy ? progress() : null,
    elsewhere(),
    !ui.token ? signInCard() : null,
    ...(data.invoices.length ? [['list', 'check', 'skipped', 'deleted', 'suppliers', 'grid'].includes(ui.tab) ? subTabs(all) : null, ['suppliers', 'products', 'meat', 'people', 'pay', 'month', 'settings'].includes(ui.tab) ? null : filters(all), ui.tab === 'list' && ui.pkg && shownReport() !== 'all' ? packageCard(all) : null, body(rows, all)] : [ui.token && !ui.busy ? h('div', { class: 'card center' }, h('p', {}, 'עדיין אין חשבוניות. לחץ "סרוק את המייל" כדי למצוא את כל החשבוניות במייל.')) : null]),
    ui.psheet ? phoneSheet(all) : null,
    phone && ui.toast ? phoneToast() : null,
    ui.dialog ? dialog() : null,
    ui.viewer ? viewer() : null,
    ui.compare ? compareView() : null,
  ].filter(Boolean));
  // A tick in the filters' sheet keeps its place.
  const sheet = root.querySelector('.ph-sheet-body');
  if (sheetY && sheet?.dataset.sheet === sheetWas.dataset.sheet) sheet.scrollTop = sheetY;
  document.body.classList.toggle('viewing', !!ui.viewer);
  document.body.classList.toggle('viewing-big', !!ui.viewer?.big);
  if (keep) {
    const now = [...root.querySelectorAll(SCROLLERS)];
    if (now.length === tops.length) now.forEach((el, n) => { if (tops[n]) el.scrollTop = tops[n]; });
    if (pageY) window.scrollTo(0, pageY);
    const el = document.getElementById(keep.id);
    if (el) { el.focus(); if (keep.start != null) { try { el.setSelectionRange(keep.start, keep.end); } catch { /* not a text field */ } } }
  }
  // The strip of tabs is drawn anew each time: it starts where the open tab can be seen.
  const nav = root.querySelector('header nav'), tab = nav?.querySelector('.tab.on');
  if (tab) nav.scrollLeft += tab.getBoundingClientRect().left + tab.offsetWidth / 2 - nav.getBoundingClientRect().left - nav.clientWidth / 2;
  syncHistory(pageY);
}
function header(all) {
  const phone = onPhone();
  return h('header', {},
    phone ? h('button', { class: 'ph-icon', 'aria-label': 'תפריט', onclick: () => openSheet('nav') }, '☰') : null,
    phone ? h('div', { class: 'title' }, h('h1', {}, 'חשבוניות'), ui.token ? syncState() : null) : h('div', { class: 'title' }, h('h1', {}, 'ניהול קניבר'), ui.email ? h('span', { class: 'muted' }, ui.email) : null, ui.token ? syncState() : null),
    // Invoices from WhatsApp: in the Android app its own screen; elsewhere, what the phone already sent.
    ui.token ? h('div', { class: 'head-actions' },
      inAndroidApp()
        ? h('a', { class: 'wa-button', href: WA_SCREEN, title: 'חשבוניות מווטסאפ', 'aria-label': 'חשבוניות מווטסאפ' }, icon('whatsapp'))
        : h('button', { class: 'wa-button', disabled: !!ui.busy, title: 'חשבוניות שהטלפון העלה מווטסאפ', 'aria-label': 'חשבוניות מווטסאפ', onclick: () => takeInbox(true).catch((e) => note(e.message)) }, icon('whatsapp')),
    // Adding invoices, one menu: the email scan, one invoice by hand, a WhatsApp chat export.
    ui.token ? h('details', { class: 'add-menu' },
      h('summary', { class: 'primary', 'aria-label': 'הוספת חשבוניות' }, phone ? '＋' : '＋ הוספת חשבוניות'),
      h('div', { class: 'add-menu-list' },
        h('button', { disabled: !!ui.busy, onclick: (e) => { e.target.closest('details').open = false; scan(); } }, h('b', {}, icon('mail'), data.lastScan ? 'סרוק מיילים חדשים' : 'סרוק את המייל'),
          h('span', { class: 'muted small' }, data.lastScan ? 'נסרק לאחרונה ' + new Date(data.lastScan).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'חשבוניות וקבלות מהמייל')),
        h('button', { onclick: (e) => { e.target.closest('details').open = false; ui.dialog = { inv: newInvoice() }; render(); } }, h('b', {}, icon('clip'), 'הוספה ידנית'), h('span', { class: 'muted small' }, 'קובץ או צילום של חשבונית. אפשר לבחור כמה קבצים יחד')),
        h('label', { class: 'menu-item' }, h('b', {}, icon('chat'), "ייבוא צ'אט מווטסאפ"), h('span', { class: 'muted small' }, 'קובץ zip שיוצא מווטסאפ עם המדיה. קבצים שכבר יובאו מדלגים עליהם'),
          h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, onchange: (e) => { e.target.closest('details').open = false; importFiles([...e.target.files]); } })))) : null) : null,
    phone ? h('button', { class: 'ph-icon', 'aria-label': 'ייצוא וכלים', onclick: () => openSheet('tools') }, '⋮') : null,
    data.invoices.length && !phone ? h('nav', {},
      navTabs(all).map(([id, label]) => h('button', { class: ui.tab === id || (id === 'list' && ['check', 'skipped', 'deleted'].includes(ui.tab)) || (id === 'suppliers' && ui.tab === 'grid') ? 'tab on' : 'tab', onclick: () => { goTab(id, all); render(); } }, label))) : null,
  );
}

function signInCard() {
  return h('div', { class: 'card center' },
    h('p', {}, `התחבר עם חשבון Google של המסעדה (${CONFIG.expectedEmail}).`),
    h('p', { class: 'muted' }, 'האתר רק קורא מיילים (לא שולח ולא מוחק), ושומר את הסיכום בתיקייה "קניבר - חשבוניות" ב-Drive.'),
    h('button', { class: 'primary', onclick: () => signIn().then(() => { ui.stale = false; return afterSignIn(); }).catch((e) => note(e.message)) }, 'התחברות עם Google'));
}

const fmtAgo = (min) => min < 60 ? `לפני ${min} דק'` : min < 1440 ? `לפני ${Math.round(min / 60)} שעות` : `לפני ${Math.round(min / 1440)} ימים`;
/** An import running on another device (the phone, with a WhatsApp export): its progress, from the data in Drive. */
function elsewhere() {
  const m = data.importing;
  if (!m || m.by === SESSION || ui.busy || Date.now() - m.at > 7 * 86400000) return null;
  const pct = m.total ? Math.round((m.done / m.total) * 100) : 0, ago = Math.round((Date.now() - m.at) / 60000);
  // No word from it for a few minutes (a file takes seconds, a slow-down wait a minute): the app there was closed.
  if (ago >= 4) return h('div', { class: 'card elsewhere' },
    h('div', {}, `⏸ הייבוא מווטסאפ ${m.device}${m.chat ? ` (${m.chat})` : ''} נעצר אחרי ${m.done} מתוך ${m.total}`),
    m.total ? h('div', { class: 'bar' }, h('div', { style: `width:${pct}%` })) : null,
    h('div', { class: 'muted small' }, `כנראה האפליקציה שם נסגרה (${fmtAgo(ago)}). הקבצים שנשארו מחכים שם, והייבוא ימשיך כשתפתח אותה שוב.`));
  return h('div', { class: 'card elsewhere' },
    h('div', {}, `📱 מייבא מווטסאפ ${m.device}${m.chat ? ` (${m.chat})` : ''} — ${m.done} מתוך ${m.total}`),
    m.total ? h('div', { class: 'bar' }, h('div', { style: `width:${pct}%` })) : null,
    h('div', { class: 'muted small' }, (ago < 1 ? 'עודכן עכשיו' : `עודכן לפני ${ago} דק'`) + ' · החשבוניות מופיעות כאן תוך דקה מרגע שנקראו'));
}

// The steps of a WhatsApp import, from sharing the file to the data in Drive.
const WA_STEPS = ['קבלת הקובץ ששיתפת', 'פתיחת הזיפ', 'מציאת התמונות וקבצי ה-PDF שאפשר שיהיו חשבוניות', 'כל קובץ בתורו: קריאה, שמירה ב-Drive והוספה לרשימה', 'סיום'];
function progress() {
  const b = ui.busy;
  if (b.steps) {
    const pct = b.total ? Math.round((b.done / b.total) * 100) : 0;
    return h('div', { class: 'card import-steps' },
      h('div', { class: 'strong' }, b.text),
      h('ol', { class: 'steps' }, WA_STEPS.map((t, n) => {
        const state = n < b.steps.at ? 'done' : n === b.steps.at ? 'active' : 'todo';
        const detail = n === 3 && b.steps.at === 3 && b.total ? [`קובץ ${Math.min(b.done + 1, b.total)} מתוך ${b.total}${b.phase ? ': ' + b.phase : ''}`, b.last ? `הקודם: ${b.last}` : ''].filter(Boolean).join(' · ') : b.steps.notes?.[n] ?? '';
        return h('li', { class: state }, h('span', { class: 'step-mark' }, state === 'done' ? '✓' : String(n + 1)),
          h('div', {}, h('div', { class: 'step-title' }, t), detail ? h('div', { class: 'muted small' }, detail) : null,
            n === 3 && state === 'active' && b.total ? h('div', { class: 'bar' }, h('div', { style: `width:${pct}%` })) : null));
      })),
      h('div', { class: 'muted small' }, b.hint ?? ''));
  }
  const pct = b.total ? Math.round((b.done / b.total) * 100) : 0;
  return h('div', { class: 'card' },
    h('div', {}, b.text, b.total ? ` — ${b.done} מתוך ${b.total}` : ''),
    b.total ? h('div', { class: 'bar' }, h('div', { style: `width:${pct}%` })) : null,
    b.wait ? h('div', { class: 'muted' }, `Gmail ביקש להאט, ממתין ${b.wait} שניות...`) : null,
    h('div', { class: 'muted' }, b.hint ?? 'אפשר להשאיר את הדף פתוח. אם נסגר, הסריקה תמשיך מאיפה שעצרה.'));
}
function filters(all) {
  if (onPhone()) return phoneFilters(all);
  if (ui.tab === 'income') return periodBar(all);
  const years = [...new Set(all.map((i) => i.date?.slice(0, 4)).filter(Boolean))].sort().reverse();
  const aside = ASIDE_TABS.includes(ui.tab), done = ui.tab === 'list', list = done || aside, byReport = REPORT_TABS.includes(ui.tab);
  const docs = aside ? asideDocs(all, ui.tab) : all.filter((i) => i.counted), file = done ? filing(all) : null;
  const dated = !byReport && !['suppliers', 'products'].includes(ui.tab); // the suppliers pages have their own dates
  const on = (dated && (picked('year').length || picked('month').length)) || (list && (['category', 'location', 'type', 'source'].some((k) => picked(k).length) || ui.hiddenSuppliers?.length || ui.search)) ||
    (done && ui.showAll) || (aside && (picked('why-' + ui.tab).length || ui.asideRep));
  return h('div', { class: 'filters' },
    byReport ? reportPicker(all, docs) : null,
    dated ? multiFilter('year', 'כל השנים', 'שנים', years.map((y) => [y, y])) : null,
    dated ? multiFilter('month', 'כל החודשים', 'חודשים', MONTHS.map((m, i) => [String(i + 1).padStart(2, '0'), m])) : null,
    list ? listFilters(all).map((f) => multiFilter(...f)) : null,
    list ? supplierFilter(docs) : null,
    list ? searchBox() : null,
    done ? h('label', { class: 'check show-all' + (ui.showAll ? ' on' : '') }, h('input', { type: 'checkbox', checked: !!ui.showAll, onchange: (e) => { ui.showAll = e.target.checked; render(); } }), 'הצג גם מה שלא נספר') : null,
    on ? h('button', { class: 'clear-filters', onclick: clearFilters, title: 'מבטל את כל הסינונים' }, '✕ נקה סינון') : null,
    h('button', { onclick: () => exportCsv(list ? exportDocs(all) : docs.filter(inPeriod)) }, 'ייצוא לאקסל (CSV)'),
    done && shownReport() !== 'all' ? h('button', { class: ui.pkg ? 'on' : null, title: 'תיקייה ב-Drive עם כל המסמכים של הדיווח ורשימה שלהם', onclick: () => { ui.pkg = !ui.pkg; ui.shared = null; render(); } }, 'חבילה לרואה חשבון') : null,
    file ? h('button', { class: file.filed ? 'on' : null, title: file.title, onclick: file.act }, file.label) : null);
}
function body(rows, all) {
  if (ui.tab === 'summary') return summary(rows);
  if (ui.tab === 'grid') return grid(rows);
  if (ui.tab === 'fixed') return fixed(all);
  if (ASIDE_TABS.includes(ui.tab)) return asideTab(all, ui.tab);
  if (ui.tab === 'settings') return settings(all);
  if (ui.tab === 'income') return income(rows, all);
  if (ui.tab === 'suppliers') return suppliers(all);
  if (ui.tab === 'products') return productsTab(all);
  if (ui.tab === 'meat') return meatTab(all);
  if (ui.tab === 'people') return peopleTab();
  if (ui.tab === 'pay') return payTab();
  if (ui.tab === 'month') return monthTab();
  return table(rows.filter((i) => (i.counted || ui.showAll) && passFilters(i)));
}
