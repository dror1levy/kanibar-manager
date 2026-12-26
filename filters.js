// The period, the filters above the lists, and the picker of the report.

import { asideDocs, asideGroups } from './aside.js';
import { ASIDE_TABS, CATEGORY_NAMES, LOCATIONS, MONTHS_FULL, TYPES } from './const.js';
import { h } from './dom.js';
import { SOURCES } from './labels.js';
import { currentReport, ensureInc, filedAt, FIRST_REPORT, inPeriod, picked, reportName, reportOf, shiftReport,
  shownReport } from './reports.js';
import { render, ui } from './state.js';
import { rangePicker } from './widgets.js';

export function periodBar(all) {
  ensureInc(all);
  const c = ui.inc, today = new Date().toISOString().slice(0, 7), set = (v) => { ui.inc = v; ui.incMenu = false; render(); };
  const shift = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const label = (m) => `${MONTHS_FULL[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const base = c.mode === 'month' ? c.month : today;
  const last12 = Array.from({ length: 12 }, (_, n) => shift(today, -n));
  const years = [...new Set(all.map((i) => (i.periodEnd || i.date || '').slice(0, 4)).filter(Boolean).concat(today.slice(0, 4)))].sort().reverse();
  const mode = (m, text, v) => h('button', { class: 'subtab' + (c.mode === m ? ' on' : ''), onclick: () => set(v) }, text);
  return h('div', { class: 'period-bar' },
    h('div', { class: 'stepper' },
      h('button', { class: 'step', title: 'חודש קודם', onclick: () => set({ mode: 'month', month: shift(base, -1) }) }, '‹'),
      h('div', { class: 'month-pick' },
        h('button', { class: 'subtab' + (c.mode === 'month' ? ' on' : ''), onclick: (e) => { e.stopPropagation(); ui.incMenu = !ui.incMenu; render(); } },
          c.mode === 'month' ? label(c.month) : 'בחירת חודש', ' ▾'),
        ui.incMenu ? h('div', { class: 'month-menu', onclick: (e) => e.stopPropagation() }, last12.map((m) => h('button', { class: m === c.month && c.mode === 'month' ? 'on' : '', onclick: () => set({ mode: 'month', month: m }) }, label(m) + (m === today ? ' (נוכחי)' : '')))) : null),
      h('button', { class: 'step', title: 'חודש הבא', disabled: c.mode === 'month' && c.month >= today, onclick: () => set({ mode: 'month', month: shift(base, 1) }) }, '›')),
    h('button', { class: 'subtab', title: 'חוזר לדיווח האחרון', onclick: () => { ui.inc = null; ui.incMenu = false; render(); } }, 'הדיווח האחרון'),
    mode('year', c.mode === 'year' ? 'שנת ' + c.year : 'השנה', { mode: 'year', year: c.year ?? today.slice(0, 4) }),
    c.mode === 'year' ? h('select', { onchange: (e) => set({ mode: 'year', year: e.target.value }) }, years.map((y) => h('option', { value: y, selected: y === c.year }, y))) : null,
    h('button', { class: 'subtab range-ctl' + (c.mode === 'range' ? ' on' : ''), onclick: () => { (ui.rp ??= {}).open = true; ui.rp.a = null; set({ mode: 'range', from: c.from ?? '', to: c.to ?? '' }); ui.incMenu = false; } }, 'טווח תאריכים'),
    c.mode === 'range' ? h('span', { class: 'range-ctl' }, rangePicker(c.from || null, c.to || null, (f, t) => { ui.inc = { mode: 'range', from: f ?? '', to: t ?? '' }; render(); })) : null,
    mode('all', 'הכל', { mode: 'all' }));
}

/** The invoices tab's filters, for the table and for the phone: [key, label of all, noun, options]. */
export function listFilters(all) {
  const aside = ASIDE_TABS.includes(ui.tab), docs = aside ? asideDocs(all, ui.tab) : [];
  const groups = aside ? asideGroups(ui.tab) : [], why = 'why-' + ui.tab;
  return [groups.filter((g) => docs.some(g.test)).length > 1 || picked(why).length ? [why, 'כל הסיבות', 'סיבות', groups.map((g) => [g.id, `${g.title} (${docs.filter(g.test).length})`])] : null,
    ['category', 'כל הקטגוריות', 'קטגוריות', CATEGORY_NAMES.map((c) => [c, c])],
    ['location', 'כל המקומות', 'מקומות', [...LOCATIONS.map((l) => [l, l]), ['none', 'ללא מקום']]],
    ['type', 'כל סוגי המסמכים', 'סוגים', Object.entries(TYPES)],
    ['source', 'כל המקורות', 'מקורות', SOURCES]].filter(Boolean);
}
export const clearFilters = () => { ui.f = {}; ui.hiddenSuppliers = []; ui.search = ''; ui.showAll = false; if (ASIDE_TABS.includes(ui.tab)) ui.asideRep = null; render(); };
export const searchBox = () => h('input', { id: 'search', type: 'search', class: ui.search ? 'on' : null, placeholder: 'חיפוש ספק / מספר', 'aria-label': 'חיפוש ספק או מספר', value: ui.search, oninput: (e) => { ui.search = e.target.value; clearTimeout(searchBox.t); searchBox.t = setTimeout(render, 300); } });
/** What the export holds: the documents of the tab in the shown report, whatever the other filters are. */
export const exportDocs = (all) => (ASIDE_TABS.includes(ui.tab) ? asideDocs(all, ui.tab) : all.filter((i) => i.counted)).filter(inPeriod);

/** The reports from the first one to the one after the current, and any later one an invoice was put in. */
export function reportList(all) {
  const last = [shiftReport(currentReport(), 1), ...all.map(reportOf).filter(Boolean)].sort().at(-1);
  const out = [];
  for (let r = FIRST_REPORT; r <= last; r = shiftReport(r, 1)) out.push(r);
  return out;
}
/** Which two-month report the invoices tab shows: the one being prepared at first, a step to either side, or all.
 *  `docs` are the documents counted beside each report's name. */
export function reportPicker(all, docs) {
  const aside = ASIDE_TABS.includes(ui.tab), first = aside ? 'all' : currentReport();
  const cur = currentReport(), r = shownReport(), list = reportList(all);
  const n = (x) => docs.filter((i) => reportOf(i) === x).length;
  const set = (v) => { ui[aside ? 'asideRep' : 'rep'] = v === first ? null : v; render(); };
  return h('div', { class: 'report-pick' + (r === first ? '' : ' on') },
    h('button', { class: 'step', title: 'הדיווח הקודם', disabled: r === 'all' || r <= FIRST_REPORT, onclick: () => set(shiftReport(r, -1)) }, '‹'),
    h('select', { title: 'הדיווח הדו-חודשי לרואה החשבון: החשבוניות ששייכות אליו, גם אם התאריך שלהן מוקדם יותר', onchange: (e) => set(e.target.value) },
      [...list].reverse().map((x) => h('option', { value: x, selected: x === r }, `דיווח ${reportName(x)}${x === cur ? ' (הנוכחי)' : filedAt(x) ? ' (הוגש)' : ''} · ${n(x)}`)),
      h('option', { value: 'all', selected: r === 'all' }, 'כל הדיווחים')),
    h('button', { class: 'step', title: 'הדיווח הבא', disabled: r === 'all' || r >= list.at(-1), onclick: () => set(shiftReport(r, 1)) }, '›'),
    !aside && r !== cur ? h('button', { class: 'link small', onclick: () => set(null) }, 'לדיווח הנוכחי') : null);
}

/** A filter of many choices: a list with a checkbox each, all ticked at first (no filter). Picked values are kept in
 *  ui.f[key]; a filter that leaves anything out is colored, so it is clear it is on. */
export function multiFilter(key, allLabel, noun, options) {
  const sel = picked(key);
  const eff = new Set(sel.length ? sel : options.map(([v]) => v));
  const set = (vals) => { ui.f = { ...ui.f, [key]: vals.length === options.length ? [] : vals.length ? vals : ['-'] }; render(); };
  const toggle = (v, ticked) => { if (ticked) eff.add(v); else eff.delete(v); set(options.map(([o]) => o).filter((o) => eff.has(o))); };
  const shown = options.filter(([v]) => eff.has(v));
  const label = !sel.length ? allLabel : !shown.length ? 'אף אחד' : shown.length === 1 ? shown[0][1] : shown.length <= 2 ? shown.map((o) => o[1]).join(', ') : `${shown.length} ${noun} מתוך ${options.length}`;
  return h('details', { class: 'multi' + (sel.length ? ' on' : ''), open: ui.multiOpen === key, ontoggle: (e) => { if (e.target.open) openOnly(e.target, key); else if (ui.multiOpen === key) ui.multiOpen = null; } },
    h('summary', {}, label),
    h('div', { class: 'multi-list' },
      h('div', { class: 'multi-tools' },
        h('button', { class: 'link', onclick: () => set(options.map(([v]) => v)) }, 'בחר הכל'),
        h('button', { class: 'link', onclick: () => set([]) }, 'נקה')),
      options.map(([v, l]) => h('label', {}, h('input', { type: 'checkbox', checked: eff.has(v), onchange: (e) => toggle(v, e.target.checked) }), l))));
}

/** A dropdown of the suppliers with a checkbox each, all ticked at first: untick to hide a supplier. */
export function supplierFilter(docs) {
  const hidden = new Set(ui.hiddenSuppliers ?? []);
  const list = new Map();
  for (const i of docs) if (!list.has(i.key)) list.set(i.key, i.supplierName);
  const sorted = [...list].sort((a, b) => a[1].localeCompare(b[1], 'he'));
  const set = (keys) => { ui.hiddenSuppliers = [...keys]; render(); };
  const toggle = (k, on) => { if (on) hidden.delete(k); else hidden.add(k); set(hidden); };
  const shown = sorted.filter(([k]) => !hidden.has(k));
  const label = shown.length === sorted.length ? 'כל הספקים' : !shown.length ? 'אף ספק' : shown.length === 1 ? shown[0][1] : `${shown.length} מתוך ${sorted.length} ספקים`;
  return h('details', { class: 'multi' + (hidden.size ? ' on' : ''), open: ui.multiOpen === 'supplier', ontoggle: (e) => { if (e.target.open) openOnly(e.target, 'supplier'); else if (ui.multiOpen === 'supplier') ui.multiOpen = null; } },
    h('summary', {}, label),
    h('div', { class: 'multi-list' },
      h('div', { class: 'multi-tools' },
        h('button', { class: 'link', onclick: () => set([]) }, 'בחר הכל'),
        h('button', { class: 'link', onclick: () => set(sorted.map(([k]) => k)) }, 'נקה')),
      sorted.map(([k, name]) => h('label', {}, h('input', { type: 'checkbox', checked: !hidden.has(k), onchange: (e) => toggle(k, e.target.checked) }), name))));
}
/** One filter list open at a time: opening one closes the others. */
export function openOnly(el, key) {
  ui.multiOpen = key;
  document.querySelectorAll('details.multi[open]').forEach((d) => { if (d !== el) d.open = false; });
}
