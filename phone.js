// The invoices tab on a phone: the rows, the bars and the sheets.

import { asideDocs, asideGroups, asideRows, passFilters } from './aside.js';
import { ASIDE_TABS, typeName, WEEKDAYS, WHOLE_SUPPLIER } from './const.js';
import { fmtDate, h, money } from './dom.js';
import { openCompare } from './fileview.js';
import { clearFilters, exportDocs, listFilters, reportList, searchBox } from './filters.js';
import { signed, view } from './invoices.js';
import { labels, mark, sourceKind } from './labels.js';
import { goTab, navTabs, syncState } from './nav.js';
import { exportCsv, filing } from './package.js';
import { goToInvoice, openFile } from './panel.js';
import { currentReport, filedAt, inPeriod, outsideReport, picked, reportName, reportOf, shownReport } from './reports.js';
import { data, note, render, ui } from './state.js';
import { save, setDeleted } from './store.js';

// The invoices tab on a phone: a list instead of the table, grouped by date or by supplier (the owner's pick), the
// report and its total above it, and search, filters and order in a bar at the bottom, near the thumb. The filters,
// the reports and the actions are the table's own (listFilters, asideGroups); only the way they are shown differs.
const PGROUP = 'kanibar-phone-group';
const phoneGroup = () => (localStorage.getItem(PGROUP) === 'supplier' ? 'supplier' : 'date');
const PSORTS = {
  date: [['new', 'תאריך: מהחדש לישן'], ['old', 'תאריך: מהישן לחדש'], ['high', 'סכום: מהגבוה לנמוך'], ['low', 'סכום: מהנמוך לגבוה']],
  supplier: [['high', 'סכום: מהגבוה לנמוך'], ['low', 'סכום: מהנמוך לגבוה'], ['name', 'שם הספק: א עד ת']],
};
const phoneSort = () => ui.psort?.[phoneGroup()] ?? PSORTS[phoneGroup()][0][0];
export const openSheet = (name) => { ui.psheet = name; render(); };
const closeSheet = () => { ui.psheet = null; render(); };
const docsCount = (n) => (n === 1 ? 'מסמך אחד' : `${n} מסמכים`);
const countedSum = (rows, aside) => rows.reduce((s, i) => s + (aside || i.counted ? signed(i) ?? 0 : 0), 0);
function dayName(iso) {
  if (!iso) return 'בלי תאריך';
  const [y, m, d] = iso.split('-').map(Number);
  return `יום ${WEEKDAYS[new Date(y, m - 1, d).getDay()]}, ${d}.${m}` + (y === new Date().getFullYear() ? '' : `.${y}`);
}
/** The rows the invoices tab shows now, before any order: one place for the total, the list and the filters' button. */
function shownRows(all) {
  return ASIDE_TABS.includes(ui.tab) ? asideRows(all, ui.tab) : all.filter((i) => inPeriod(i) && (i.counted || ui.showAll) && passFilters(i));
}
/** The phone's filters: [key, title, [[value, label, how many]], picked values, set]. The suppliers are kept as the hidden
 *  ones (as the table's filter does), and shown here like the others: nothing picked is all of them. */
function phoneFilterList(all) {
  const aside = ASIDE_TABS.includes(ui.tab), docs = (aside ? asideDocs(all, ui.tab) : all.filter((i) => i.counted || ui.showAll)).filter(inPeriod);
  const groups = aside ? asideGroups(ui.tab) : [];
  const is = { category: (i) => i.category, location: (i) => i.location ?? 'none', type: (i) => i.docType ?? 'tax_invoice', source: sourceKind };
  const titles = { category: 'קטגוריה', location: 'מקום', type: 'סוג מסמך', source: 'מקור' };
  const out = listFilters(all).map(([key, , , options]) => [key, titles[key] ?? 'סיבה',
    options.map(([v, l]) => (is[key] ? [v, l, docs.filter((i) => is[key](i) === v).length] : [v, groups.find((g) => g.id === v).title, docs.filter(groups.find((g) => g.id === v).test).length])),
    picked(key).filter((v) => v !== '-'), (vals) => { ui.f = { ...ui.f, [key]: vals }; render(); }]);
  const names = new Map(docs.map((i) => [i.key, i.supplierName])), hidden = new Set(ui.hiddenSuppliers ?? []);
  const keys = [...names.keys()];
  out.push(['supplier', 'ספק', [...names].sort((a, b) => a[1].localeCompare(b[1], 'he')).map(([k, n]) => [k, n, docs.filter((i) => i.key === k).length]),
    keys.some((k) => hidden.has(k)) ? keys.filter((k) => !hidden.has(k)) : [],
    (vals) => { ui.hiddenSuppliers = vals.length ? keys.filter((k) => !vals.includes(k)) : []; render(); }]);
  return out.map(([k, t, options, sel, set]) => [k, t, options.filter(([v, , n]) => n || sel.includes(v)), sel, set]);
}
/** Above the list: the report with its total, the grouping, and the filters that are on. Below it, fixed: the bar. */
export function phoneFilters(all) {
  const aside = ASIDE_TABS.includes(ui.tab), rows = shownRows(all), r = shownReport(), group = phoneGroup();
  const list = phoneFilterList(all), on = list.filter(([, , , sel]) => sel.length);
  const setGroup = (g) => { localStorage.setItem(PGROUP, g); render(); };
  const seg = (g, label) => h('button', { class: group === g ? 'on' : null, 'aria-pressed': String(group === g), onclick: () => setGroup(g) }, label);
  const n = on.length + (!aside && ui.showAll ? 1 : 0);
  const count = aside ? rows.length : rows.filter((i) => i.counted).length;
  return h('div', { class: 'ph-top' },
    h('div', { class: 'ph-sum' },
      h('button', { class: 'ph-report', onclick: () => openSheet('report') }, r === 'all' ? 'כל הדיווחים' : `דיווח ${reportName(r)}`, ' ▾'),
      h('div', { class: 'ph-total' }, h('b', {}, h('bdi', {}, money(Math.round(countedSum(rows, aside) * 100) / 100))),
        h('span', {}, docsCount(count) + (rows.length > count ? ` · ועוד ${rows.length - count} שלא נספרים` : '')))),
    h('div', { class: 'ph-seg', role: 'group', 'aria-label': 'איך לסדר את הרשימה' }, seg('date', 'לפי תאריך'), seg('supplier', 'לפי ספק')),
    n ? h('div', { class: 'ph-on' },
      on.map(([, title, options, sel, set]) => h('button', { 'aria-label': `הסר סינון ${title}`, onclick: () => set([]) },
        (sel.length === 1 ? options.find(([v]) => v === sel[0])?.[1] ?? title : `${title}: ${sel.length}`) + ' ✕')),
      !aside && ui.showAll ? h('button', { onclick: () => { ui.showAll = false; render(); } }, 'גם מה שלא נספר ✕') : null,
      h('button', { class: 'link', onclick: clearFilters }, 'נקה הכול')) : null,
    h('div', { class: 'ph-dock' },
      searchBox(),
      h('button', { class: n ? 'on' : null, onclick: () => openSheet('filter') }, n ? `סינון (${n})` : 'סינון'),
      h('button', { onclick: () => openSheet('sort') }, 'מיון')));
}
/** A quick action's click, with a way back: what it changed in the invoices is kept until the toast goes. */
function undoable(i, click) {
  const was = new Map(data.invoices.map((x) => [x, { ...x }]));
  click();
  const changed = [...was].map(([x, old]) => [x, [...new Set([...Object.keys(old), ...Object.keys(x)])].filter((k) => k !== 'touched' && old[k] !== x[k]).map((k) => [k, old[k]])]).filter(([, k]) => k.length);
  if (!changed.length) return;
  const now = view().find((x) => x.id === i.id), toast = { at: Date.now() };
  toast.text = (changed.length > 1 ? `כל החשבוניות של ${i.supplierName}` : i.supplierName) + ': ' + (now ? labels(now)[0][0] : 'עודכן');
  toast.undo = () => {
    for (const [x, keys] of changed) {
      const cur = data.invoices.find((y) => y.id === x.id); // the list may have come again from Drive meanwhile
      if (cur) for (const [k, v] of keys) if (v === undefined) delete cur[k]; else cur[k] = v;
    }
    ui.toast = null; ui.message = null; save(); render();
  };
  ui.toast = toast; render();
  setTimeout(() => { if (ui.toast === toast) { ui.toast = null; document.querySelector('.ph-toast')?.remove(); } }, 7000);
}
export const phoneToast = () => h('div', { class: 'ph-toast', role: 'status' }, h('span', {}, ui.toast.text), h('button', { onclick: ui.toast.undo }, 'בטל'));
/** One invoice in the list. Inside its supplier's group the date takes the place of the name. */
function phoneRow(i, aside, ids, { bySupplier = false, dated = false } = {}) {
  const m = mark(i), kind = typeName(i.docType);
  // What is wrong in words, the general state only when nothing more exact is said.
  let says = labels(i).filter(([t]) => t !== 'נספר בדוח');
  says.push(...(aside?.tags(i) ?? []).map((n) => [n.textContent, n.classList.contains('warn') ? 'warn' : 'muted']));
  if (says.length > 1) says = says.filter(([t]) => !['ממתין לאישור', 'צריך השלמה', 'הוחזרה לבדיקה'].includes(t));
  if (outsideReport(i)) says.push(['מחוץ לתקופה', 'muted']);
  const quick = aside ? aside.actions(i).filter((n) => n.tagName !== 'SPAN' && n.textContent !== WHOLE_SUPPLIER) : [];
  // The quick actions are the panel's own; those that change the invoice can be taken back. The rest are in the panel.
  const buttons = quick.slice(0, 2).map((n) => {
    if (n.tagName === 'A') return h('a', { href: n.href, target: '_blank', rel: 'noopener' }, n.textContent);
    return h('button', { class: ui.tab === 'check' && ['אשר', 'טופל, לספור'].includes(n.textContent) ? 'primary' : null, onclick: () => undoable(i, () => n.click()) }, n.textContent);
  });
  if (aside && i.dupOf) buttons.unshift(h('button', { onclick: () => openCompare(i, i.dupOf) }, 'השווה'), h('button', { onclick: () => goToInvoice(i.dupOf) }, 'למקורית'));
  if (i.deleted) buttons.push(h('button', { onclick: () => { setDeleted(i.id, false); note('החשבונית שוחזרה.', 'ok'); } }, 'שחזר חשבונית'));
  const tone = says.some(([, t]) => t === 'warn') ? 'warn' : says.every(([, t]) => t === 'ok') ? 'ok' : 'muted';
  return h('div', { class: `ph-row ${m.class} ${!i.counted && !aside ? 'dim' : ''}`, style: m.style, 'data-file': '1', 'data-id': i.id },
    h('button', { class: 'ph-open', onclick: () => openFile(i, aside?.actions, ids) },
      h('span', { class: 'ph-line' }, h('span', { class: 'ph-name' }, bySupplier ? fmtDate(i.date) : i.supplierName),
        h('bdi', { class: 'ph-amount' + (signed(i) < 0 ? ' credit' : '') }, money(signed(i)))),
      h('span', { class: 'ph-meta' }, (bySupplier ? [kind, i.number, i.location] : [dated ? fmtDate(i.date) : null, kind, i.category, i.location]).filter(Boolean).join(' · ')),
      says.length ? h('span', { class: 'ph-says ' + tone }, says.map(([t]) => t).join(' · ')) : null),
    buttons.length ? h('div', { class: 'ph-acts' }, buttons) : null);
}
export function phoneList(rows, aside) {
  if (!rows.length) return h('div', { class: 'ph-empty' }, h('b', {}, 'אין חשבוניות בסינון הזה'),
    ui.search ? h('p', { class: 'muted' }, `חיפוש: "${ui.search}"`) : null, h('button', { onclick: clearFilters }, 'נקה סינון'));
  const sort = phoneSort(), total = (i) => signed(i) ?? 0, newest = (a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''));
  const group = (key) => { const m = new Map(); for (const i of rows) m.set(key(i), [...(m.get(key(i)) ?? []), i]); return [...m]; };
  if (phoneGroup() === 'supplier') {
    const groups = group((i) => i.key).map(([key, list]) => ({ key, list: list.sort(newest), sum: countedSum(list, aside) }));
    groups.sort((a, b) => (sort === 'name' ? a.list[0].supplierName.localeCompare(b.list[0].supplierName, 'he') : sort === 'low' ? a.sum - b.sum : b.sum - a.sum));
    // What waits for a decision is shown open; elsewhere the suppliers' totals come first.
    const isOpenGroup = (g) => ui.popen?.[ui.tab + g.key] ?? ui.tab === 'check';
    const ids = groups.filter(isOpenGroup).flatMap((g) => g.list.map((i) => String(i.id))), max = Math.max(1, ...groups.map((g) => g.sum));
    return h('div', { class: 'ph-list' }, groups.map((g) => {
      const open = isOpenGroup(g);
      const whole = open && aside ? g.list.flatMap((i) => aside.actions(i)).filter((n) => n.textContent === WHOLE_SUPPLIER) : [];
      return h('section', { class: 'ph-group' },
        h('button', { class: 'ph-open', 'aria-expanded': String(open), onclick: () => { ui.popen = { ...ui.popen, [ui.tab + g.key]: !open }; render(); } },
          h('span', { class: 'ph-line' }, h('span', { class: 'ph-name' }, g.list[0].supplierName), h('bdi', { class: 'ph-amount' }, money(Math.round(g.sum * 100) / 100))),
          h('span', { class: 'ph-line ph-meta' }, h('span', {}, [docsCount(g.list.length), g.list[0].category].filter(Boolean).join(' · ')), h('span', { 'aria-hidden': 'true' }, open ? '▴' : '▾')),
          aside ? null : h('span', { class: 'ph-bar' }, h('i', { style: `width:${Math.max(0, (g.sum / max) * 100)}%` }))),
        open ? g.list.map((i) => phoneRow(i, aside, ids, { bySupplier: true })) : null,
        open && whole.length > 1 ? h('div', { class: 'ph-acts ph-whole' }, h('button', { onclick: () => undoable(g.list[0], () => whole[0].click()) }, `${WHOLE_SUPPLIER} (${whole.length})`)) : null);
    }));
  }
  if (sort === 'high' || sort === 'low') {
    const list = [...rows].sort((a, b) => (sort === 'high' ? total(b) - total(a) : total(a) - total(b))), ids = list.map((i) => String(i.id));
    return h('div', { class: 'ph-list' }, list.map((i) => phoneRow(i, aside, ids, { dated: true })));
  }
  const days = group((i) => i.date ?? '').sort((a, b) => (sort === 'old' ? a[0].localeCompare(b[0]) : b[0].localeCompare(a[0])));
  const ids = days.flatMap(([, list]) => list.map((i) => String(i.id)));
  return h('div', { class: 'ph-list' }, days.map(([d, list]) => h('section', {},
    h('div', { class: 'ph-day' }, h('span', {}, dayName(d)), list.length > 1 ? h('bdi', {}, money(Math.round(countedSum(list, aside) * 100) / 100)) : null),
    list.map((i) => phoneRow(i, aside, ids)))));
}
/** What opens from the bottom of the screen: the menu of the tabs, the tools, the reports, the order, the filters. */
export function phoneSheet(all) {
  const aside = ASIDE_TABS.includes(ui.tab), rows = shownRows(all), what = ui.psheet, file = aside ? null : filing(all);
  const pick = (label, small, on, onclick) => h('button', { class: 'ph-pick' + (on ? ' on' : ''), 'aria-pressed': String(!!on), onclick }, h('span', {}, label, small ? h('small', {}, small) : null), on ? '✓' : null);
  const then = (fn) => () => { ui.psheet = null; fn(); render(); };
  const parts = {
    nav: () => ['ניהול קניבר', [navTabs(all).map(([id, label]) => pick(label, null, id === 'list', then(() => goTab(id, all)))), ui.token ? h('div', { class: 'ph-sync' }, syncState()) : null, ui.email ? h('p', { class: 'muted small' }, ui.email) : null]],
    tools: () => ['כלים', [
      pick('ייצוא לאקסל (CSV)', `${aside ? 'כל המסמכים בלשונית' : 'כל המסמכים שנספרים'}, בדיווח שנבחר`, false, then(() => exportCsv(exportDocs(all)))),
      !aside && shownReport() !== 'all' ? pick('חבילה לרואה חשבון', 'תיקייה ב-Drive עם כל המסמכים של הדיווח', !!ui.pkg, then(() => { ui.pkg = !ui.pkg; ui.shared = null; scrollTo(0, 0); })) : null,
      !aside && file ? pick(file.label, file.title, file.filed, then(file.act)) : null]],
    report: () => {
      const docs = aside ? asideDocs(all, ui.tab) : all.filter((i) => i.counted), first = aside ? 'all' : currentReport();
      const set = (v) => then(() => { ui[aside ? 'asideRep' : 'rep'] = v === first ? null : v; });
      return ['דיווח לרואה החשבון', [...reportList(all).reverse().map((r) => pick(reportName(r), (r === currentReport() ? 'הנוכחי · ' : filedAt(r) ? 'הוגש · ' : '') + docsCount(docs.filter((i) => reportOf(i) === r).length), shownReport() === r, set(r))),
        pick('כל הדיווחים', docsCount(docs.length), shownReport() === 'all', set('all'))]];
    },
    sort: () => ['מיון', PSORTS[phoneGroup()].map(([id, label]) => pick(label, null, phoneSort() === id, then(() => { ui.psort = { ...ui.psort, [phoneGroup()]: id }; })))],
    filter: () => ['סינון', [phoneFilterList(all).filter(([, , options]) => options.length).map(([, title, options, sel, set]) => h('section', {}, h('h3', {}, title),
      h('div', { class: 'ph-chips' }, options.map(([v, label, n]) => h('button', { class: sel.includes(v) ? 'on' : null, 'aria-pressed': String(sel.includes(v)),
        onclick: () => set(sel.includes(v) ? sel.filter((x) => x !== v) : [...sel, v]) }, `${label} (${n})`))))),
      aside ? null : h('label', { class: 'ph-check' }, h('input', { type: 'checkbox', checked: !!ui.showAll, onchange: (e) => { ui.showAll = e.target.checked; render(); } }), 'הצג גם מה שלא נספר')],
      [h('button', { onclick: clearFilters }, 'נקה'), h('button', { class: 'primary', onclick: closeSheet }, rows.length ? `הצג ${docsCount(rows.length)}` : 'אין מסמכים מתאימים')]],
  };
  const [title, content, foot] = parts[what]();
  return h('div', { class: 'ph-over', onclick: (e) => { if (e.target.classList.contains('ph-over')) closeSheet(); } },
    h('div', { class: 'ph-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'ph-sheet-head' }, h('h2', {}, title), h('button', { class: 'ph-icon', 'aria-label': 'סגירה', onclick: closeSheet }, '✕')),
      h('div', { class: 'ph-sheet-body', 'data-sheet': what }, content),
      foot ? h('div', { class: 'ph-sheet-foot' }, foot) : null));
}
