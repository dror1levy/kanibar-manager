// The summary, the invoices' table, the suppliers by month, the fixed expenses, and the documents beside טופלו.

import { asideDocs, asideGroups, asideRows } from './aside.js';
import { FIXED, LOCATIONS, MONTHS, START, typeName, TYPES } from './const.js';
import { fmtDate, h, money } from './dom.js';
import { openCompare } from './fileview.js';
import { signed } from './invoices.js';
import { labels, mark, sourceTag } from './labels.js';
import { goToInvoice, openFile } from './panel.js';
import { phoneList } from './phone.js';
import { rereadAll } from './read.js';
import { bimonth, FIRST_REPORT, outsideReport, picked, reportOf } from './reports.js';
import { unnamedSuppliers } from './settings.js';
import { data, onPhone, render, ui } from './state.js';
import { save } from './store.js';

export function summary(rows) {
  const counted = rows.filter((i) => i.counted);
  const total = counted.reduce((s, i) => s + (signed(i) ?? 0), 0);
  const vat = counted.reduce((s, i) => s + (i.docType === 'credit_note' ? -1 : 1) * Math.abs(i.vat ?? 0), 0);
  const by = new Map();
  for (const i of counted) {
    const c = by.get(i.category) ?? { sum: 0, count: 0, suppliers: new Set() };
    c.sum += signed(i) ?? 0; c.count++; c.suppliers.add(i.key);
    by.set(i.category, c);
  }
  const missing = rows.filter((i) => i.needsCheck || (i.waiting && !i.excluded && !i.dup && !i.early)).length;
  // To the owner a tax invoice and a tax invoice/receipt are the same thing: one figure for both, here only.
  const types = Object.keys(TYPES).filter((t) => t !== 'tax_invoice_receipt').map((t) => t === 'tax_invoice' ? [t, 'tax_invoice_receipt'] : [t])
    .map((ts) => [ts, counted.filter((i) => ts.includes(i.docType ?? 'tax_invoice'))]).filter(([, l]) => l.length);
  const coveredCount = rows.filter((i) => i.covered && !i.excluded).length;
  const noTax = counted.filter((i) => i.noTaxInvoice);
  return h('div', {},
    h('div', { class: 'stats' },
      stat('סה"כ הוצאות', money(total)), stat('מתוכן מע"מ', money(vat)), stat('מסמכים שנספרו', counted.length),
      stat('לבדיקה', missing, missing ? 'warn' : '', () => { ui.tab = 'check'; render(); }),
      noTax.length ? stat('🚩 קבלות בלי חשבונית מס', `${noTax.length} · ${money(noTax.reduce((a, i) => a + (signed(i) ?? 0), 0))}`, 'warn', () => { ui.tab = 'check'; render(); }) : null),
    h('div', { class: 'card types' },
      types.map(([ts, l]) => h('button', { class: 'link', onclick: () => { ui.tab = 'list'; ui.f = { ...ui.f, type: ts, category: [] }; render(); } },
        h('span', { class: `type t-${ts[0]}` }, typeName(ts[0])), ` ${l.length} · ${money(l.reduce((s, i) => s + (signed(i) ?? 0), 0))}`)),
      coveredCount ? h('span', { class: 'muted small' }, `· ${coveredCount} קבלות על חשבוניות שכבר קיימות לא נספרו (פירוט ב"חשבוניות" › "לא נספרו")`) : null),
    h('div', { class: 'cats' }, [...by].sort((a, b) => b[1].sum - a[1].sum).map(([name, c]) =>
      h('button', { class: 'cat', onclick: () => { ui.tab = 'list'; ui.f = { ...ui.f, category: [name] }; render(); } },
        h('div', { class: 'cat-name' }, name), h('div', { class: 'cat-sum' }, money(c.sum)),
        h('div', { class: 'muted' }, `${c.count} חשבוניות · ${c.suppliers.size} ספקים`),
        h('div', { class: 'share' }, h('div', { style: `width:${total ? Math.max(1, (c.sum / total) * 100) : 0}%` }))))));
}
const stat = (label, value, cls = '', onclick) => h(onclick ? 'button' : 'div', { class: `stat ${cls}`, onclick }, h('div', { class: 'muted' }, label), h('div', { class: 'stat-v' }, value));

/** The invoices' table. `aside`: the list of documents that wait, are not counted or were deleted: none is dimmed, the
 *  total is of what is shown, `tags` adds to a row's labels, and `actions` are the panel's buttons for a document. */
export function table(rows, aside = null) {
  if (onPhone()) return phoneList(rows, aside);
  if (!rows.length) return h('div', { class: 'card center muted' }, 'אין חשבוניות בסינון הזה.');
  // Only what is counted adds up; documents shown beside them ("show what is not counted") do not.
  const counted = aside ? rows : rows.filter((i) => i.counted);
  const sum = counted.reduce((s, i) => s + (signed(i) ?? 0), 0);
  // Click a column's title to sort by it; again to turn the order around.
  const SORTS = { date: (i) => i.date ?? '', supplier: (i) => i.supplierName ?? '', type: (i) => typeName(i.docType), category: (i) => i.category ?? '', total: (i) => signed(i) ?? 0 };
  const s = ui.sort ?? { by: 'date', dir: 1 };
  const get = SORTS[s.by];
  const sorted = [...rows].sort((a, b) => { const x = get(a), y = get(b); return s.dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'he')); });
  const head = (title, by) => !by ? h('th', {}, title) : h('th', { class: 'sortable' + (s.by === by ? ' sorted' : ''), title: 'מיון',
    onclick: () => { ui.sort = { by, dir: s.by === by ? -s.dir : by === 'total' || by === 'date' ? -1 : 1 }; render(); } },
    title, h('span', { class: 'arrow' }, s.by === by ? (s.dir > 0 ? ' ▲' : ' ▼') : ' ↕'));
  return h('div', { class: 'card flush scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, head('תאריך', 'date'), head('ספק', 'supplier'), head('סוג', 'type'), head('ח.פ / על שם'), head('קטגוריה', 'category'), head('סה"כ', 'total'))),
    h('tbody', {}, sorted.map((i) => row(i, aside))),
    h('tfoot', {}, h('tr', {}, h('td', { colspan: 5 }, `${counted.length} מסמכים` + (rows.length > counted.length ? ` · ועוד ${rows.length - counted.length} שלא נספרים` : '')), h('td', { class: 'num' }, money(sum))))));
}
// Beside the date, when the invoice is in a report other than the one of its date's two months: the date is outside
// the report's period, so the label says so and why it is there.
function reportTag(i) {
  if (!outsideReport(i)) return null;
  const r = reportOf(i);
  const why = i.report ? 'הועברה ידנית לדיווח הזה.' : r === FIRST_REPORT && bimonth(i.date) < r ? 'תאריך מלפני הדיווח הראשון, ולכן בדיווח הראשון.'
    : bimonth(i.date) < r ? 'נוספה אחרי שהדיווח של התאריך שלה נסגר, ולכן בדיווח שהיה פתוח כשנוספה.' : 'נכנסה לדיווח לפי מועד ההוספה.';
  return h('span', { class: 'tag report-tag', title: `התאריך של החשבונית מחוץ לתקופת הדיווח שהיא משויכת אליו. ${why}` },
    `מחוץ לתקופה · דיווח ${MONTHS[+r.slice(5, 7) - 1]}-${MONTHS[+r.slice(5, 7)]}`);
}
function row(i, aside = null) {
  const m = mark(i);
  // A click on the row opens its file and details in the side panel (the links in it keep their own job).
  return h('tr', { class: ['clickable', !i.counted && !aside ? 'dim' : '', m.class].join(' ').trim(), style: m.style, 'data-file': '1', 'data-id': i.id, title: 'לחץ לפתיחה',
    onclick: (e) => { if (!e.target.closest('a, button')) openFile(i, aside?.actions); } },
    h('td', { class: 'nowrap' }, fmtDate(i.date), reportTag(i)),
    h('td', {}, i.supplierName, sourceTag(i),
      labels(i).filter(([t]) => t !== 'נספר בדוח').map(([t, tone]) => h('span', { class: `badge ${tone} small-badge` }, t)),
      aside?.tags(i),
      aside && i.dupOf ? h('div', { class: 'row-links' },
        h('button', { class: 'link small', onclick: () => openCompare(i, i.dupOf) }, 'השווה'),
        h('button', { class: 'link small', onclick: () => goToInvoice(i.dupOf) }, 'לחשבונית המקורית ←')) : null),
    h('td', { class: 'nowrap' }, h('span', { class: `type t-${i.docType ?? 'tax_invoice'}` }, typeName(i.docType))),
    h('td', {}, i.buyerName || i.buyerTaxId || '—'),
    h('td', {}, i.category, i.location ? h('span', { class: 'tag' }, i.location) : null),
    h('td', { class: 'num' }, money(signed(i))));
}

export function grid(rows) {
  const counted = rows.filter((i) => i.counted && i.date);
  const year = picked('year').filter((y) => y !== '-').sort().pop() ?? counted.map((i) => i.date.slice(0, 4)).sort().pop();
  const inYear = counted.filter((i) => i.date.startsWith(year));
  const suppliers = new Map();
  for (const i of inYear) {
    const s = suppliers.get(i.key) ?? { name: i.supplierName, category: i.category, months: Array(12).fill(null).map(() => ({ sum: 0, n: 0 })) };
    const m = s.months[+i.date.slice(5, 7) - 1];
    m.sum += signed(i) ?? 0; m.n++;
    suppliers.set(i.key, s);
  }
  const lastMonth = year === String(new Date().getFullYear()) ? new Date().getMonth() : 11;
  const firstMonth = year === START.slice(0, 4) ? +START.slice(5, 7) - 1 : 0;
  const list = [...suppliers.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return h('div', {},
    h('p', { class: 'muted' }, `שנת ${year}. ספק שמגיש חשבונית ברוב החודשים ובחודש מסוים אין לו — מסומן באדום ("חסר?"). כדאי לבדוק אם החשבונית נמצאת במקום אחר ולהוסיף אותה ידנית.`),
    h('div', { class: 'card flush scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'ספק'), MONTHS.map((m, n) => h('th', { title: m }, n + 1)), h('th', {}, 'סה"כ'))),
      h('tbody', {}, list.map((s) => {
        const active = s.months.filter((m) => m.n).length;
        const regular = active >= Math.max(3, Math.ceil((lastMonth - firstMonth + 1) * 0.6));
        return h('tr', {},
          h('td', {}, h('div', {}, s.name), h('div', { class: 'muted small' }, s.category)),
          s.months.map((m, idx) => h('td', { class: m.n ? 'num' : regular && idx <= lastMonth && idx >= firstMonth ? 'miss' : 'num muted' },
            m.n ? money(Math.round(m.sum)) : regular && idx <= lastMonth && idx >= firstMonth ? 'חסר?' : '')),
          h('td', { class: 'num strong' }, money(Math.round(s.months.reduce((t, m) => t + m.sum, 0)))));
      })))));
}

/** Months from the start of the activity until this month: ['2026-06', ...]. */
function activeMonths() {
  const out = [];
  const now = new Date().toISOString().slice(0, 7);
  for (let [y, m] = START.split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` <= now; m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
}

export function fixed(all) {
  const months = activeMonths();
  const counted = all.filter((i) => i.counted && i.date);
  const unassigned = counted.filter((i) => !i.location && ['שכירות', 'חשמל', 'מים', 'ארנונה'].includes(i.category));
  const monthsOf = (i) => {
    // A bill covers the months of its billing period; otherwise the month of its date.
    if (i.periodStart && i.periodEnd && i.periodStart <= i.periodEnd) return months.filter((m) => m >= i.periodStart.slice(0, 7) && m <= i.periodEnd.slice(0, 7));
    return [i.date.slice(0, 7)];
  };
  const label = (m) => `${MONTHS[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
  const cell = (loc, item, m) => {
    const mine = counted.filter((i) => (loc == null || i.location === loc) && i.category === item);
    const dated = mine.filter((i) => i.date.slice(0, 7) === m);
    if (dated.length) return h('td', { class: 'num ok-cell', title: dated.map((i) => `${i.supplierName} ${i.number ?? ''}`).join('\n') }, money(Math.round(dated.reduce((s, i) => s + (signed(i) ?? 0), 0))));
    const coveredBy = mine.find((i) => monthsOf(i).includes(m));
    if (coveredBy) return h('td', { class: 'center muted small' }, `✓ בחשבון ${label(coveredBy.date.slice(0, 7))}`);
    // Before the first bill of this expense (the business was still being built): not missing yet.
    const first = mine.flatMap(monthsOf).sort()[0];
    if (!first || m < first) return h('td', { class: 'center muted small' }, 'עוד לא');
    return h('td', { class: 'miss' }, 'חסר');
  };
  const setLocation = (i, loc) => { Object.assign(data.invoices.find((x) => x.id === i.id), { location: loc || null }); save(); render(); };
  return h('div', {},
    h('p', { class: 'muted' }, `מאז תחילת הפעילות (${fmtDate(START)}). חשבון דו-חודשי (חשמל, מים, ארנונה) מסמן גם את החודש שהוא מכסה, לפי תקופת החיוב שבחשבון. "עוד לא" = לפני החשבון הראשון של אותה הוצאה (בתקופת השיפוץ, לפני שהחשבון עבר לשם העסק). "חסר" = אחרי שכבר התחילו להגיע חשבונות.`),
    h('div', { class: 'card flush scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'מקום'), h('th', {}, 'הוצאה'), months.map((m) => h('th', {}, label(m))))),
      h('tbody', {}, FIXED.flatMap(([loc, items]) => items.map((item, idx) =>
        h('tr', { class: idx === 0 ? 'group' : '' }, h('td', { class: 'strong' }, idx === 0 ? loc ?? 'כללי' : ''), h('td', {}, item), months.map((m) => cell(loc, item, m)))))))),
    h('div', { class: 'card' },
      h('h2', {}, `הוצאות קבועות בלי מקום (${unassigned.length})`),
      h('p', { class: 'muted' }, 'חשמל, מים וארנונה מגיעים מאותו ספק לשני המקומות, אז צריך לבחור לכל חשבון לאיזה מקום הוא שייך (בדרך כלל כתובת או מספר חוזה בחשבון). שכירות משויכת לבד לפי בעל הנכס: גילה - מחסן, אופיר - מטבח הכנות, משה - מסעדה.'),
      unassigned.length ? unassigned.map((i) => h('div', { class: 'item ' + mark(i).class, style: mark(i).style },
        h('div', {}, h('strong', {}, i.supplierName), ' · ', i.category, ' · ', fmtDate(i.date), ' · ', money(signed(i)),
          i.description ? h('div', { class: 'muted small' }, i.description) : null),
        h('div', { class: 'item-actions' },
          h('select', { onchange: (e) => setLocation(i, e.target.value) }, h('option', { value: '' }, 'בחר מקום'), LOCATIONS.map((l) => h('option', { value: l }, l))),
          i.fileName || i.driveId || i.link ? h('button', { class: 'link', 'data-file': '1', onclick: () => openFile(i) }, 'קובץ') : null))) : h('p', { class: 'muted' }, 'הכל משויך.')));
}
/** לבדיקה, לא נספרו and נמחקו: the same table and filters as טופלו. */
export function asideTab(all, part) {
  const groups = asideGroups(part), why = 'why-' + part;
  const docs = asideDocs(all, part);
  const rows = asideRows(all, part);
  const extras = (i) => groups.filter((g) => g.test(i)).map((g) => g.extra(i)).flat(Infinity).filter(Boolean);
  // A tag that only repeats one of the row's labels is left out.
  const tags = (i) => { const has = labels(i).map(([t]) => t); return extras(i).filter((n) => n.tagName === 'SPAN' && !has.includes(n.textContent)); };
  const only = picked(why).length === 1 ? groups.find((g) => g.id === picked(why)[0]) : null;
  const intro = only?.hint || { skipped: 'מסמכים שנמצאו אבל לא נספרים בהוצאות, כל אחד מהסיבה שכתובה בו. אם משהו כאן כן צריך להיספר, פתח אותו ושנה.',
    deleted: 'חשבוניות שמחקת. הן לא נספרות ולא מופיעות בשום מקום אחר, וסריקה של המייל או ייבוא מווטסאפ לא יביאו אותן שוב. כדי לשחזר, פתח את החשבונית ולחץ "שחזר חשבונית".' }[part];
  const errors = part === 'check' ? docs.filter((i) => i.needsCheck && i.status === 'error' && i.fileName) : [];
  const empty = { check: '✓ אין חשבוניות לבדיקה, הכול טופל.', skipped: 'אין מסמכים שלא נספרו.', deleted: 'אין חשבוניות שנמחקו.' }[part];
  return h('div', {},
    docs.length && intro ? h('p', { class: 'muted' }, intro) : null,
    errors.length ? h('div', { class: 'toolbar' }, h('button', { class: 'primary', disabled: !!ui.busy, onclick: () => rereadAll(errors) }, `קרא שוב את כל מה שנכשל (${errors.length})`)) : null,
    docs.length ? table(rows, { tags, actions: extras }) : h('div', { class: 'card center' }, h('p', {}, empty)),
    part === 'check' ? unnamedSuppliers(all) : null);
}
