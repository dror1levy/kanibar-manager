// Which period a document belongs to: the filters' picks, the platforms' period, and the two-month reports to the accountant.

import { ASIDE_TABS, familyOf, FEES, MONTHS_FULL, REPORT_TABS } from './const.js';
import { fmtDate } from './dom.js';
import { view } from './invoices.js';
import { data, ui } from './state.js';

// The list filters: each a set of values picked (empty: all of them; '-' alone: none); ui.f[key].
export const picked = (k) => ui.f?.[k] ?? [];
export const pass = (k, v) => !picked(k).length || picked(k).includes(v);
// The platforms tab has its own period (ui.inc: a month, a year, a range or all), judged by the period a document
// covers (its end), else its date; every other tab uses the year and month filters.
export const dateOk = (d) => {
  d = d || '';
  const c = ui.tab === 'income' && ui.inc;
  if (!c) return pass('year', d.slice(0, 4)) && pass('month', d.slice(5, 7));
  if (c.mode === 'all') return true;
  if (c.mode === 'month') return d.slice(0, 7) === c.month;
  if (c.mode === 'year') return d.slice(0, 4) === c.year;
  return (!c.from || d.slice(0, 10) >= c.from) && (!c.to || d.slice(0, 10) <= c.to);
};
// The report to the accountant goes every two months: Jan-Feb, Mar-Apr ... Nov-Dec, each named by its first month
// ('2026-11'). An invoice belongs to the report of its document's date. One added when that report was already closed
// goes into the report open at the time it was added. A report closes when the owner marks it as filed
// (data.reports[r].filed, the time), or by itself REPORT_GRACE days after its two months end, whichever is first, so
// marking one never moves an invoice that is already in it. The owner can put an invoice in another report by hand (inv.report, kept
// with the invoice in Drive). Nothing was reported before FIRST_REPORT, so what is dated earlier goes into it.
// The date itself never changes; one outside its report's two months is marked (outsideReport).
// What was added before BY_DATE_SINCE went by the time of adding, and stays in the report it went into.
export const FIRST_REPORT = '2026-11';
const REPORT_GRACE = 15 * 864e5;
const BY_DATE_SINCE = Date.parse('2026-12-27');
export const bimonth = (d) => d.slice(0, 5) + String(Math.floor((+d.slice(5, 7) - 1) / 2) * 2 + 1).padStart(2, '0');
const localMonth = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
export const filedAt = (r) => data.reports?.[r]?.filed ?? null;
const closesAt = (r) => Math.min(filedAt(r) ?? Infinity, new Date(+r.slice(0, 4), +r.slice(5, 7) + 1, 1).getTime() + REPORT_GRACE);
/** The first report from r on that is still open at the time t. */
const openFrom = (r, t) => { if (r < FIRST_REPORT) r = FIRST_REPORT; while (closesAt(r) <= t) r = shiftReport(r, 1); return r; };
/** A report can be marked as filed once its two months have begun. */
export const canFile = (r) => r <= bimonth(localMonth(Date.now()));
export const autoReport = (inv) => {
  const dated = /^\d{4}-\d\d/.test(inv.date ?? '') ? bimonth(inv.date) : null;
  if (!inv.added) return dated && dated < FIRST_REPORT ? FIRST_REPORT : dated;
  const addedIn = bimonth(localMonth(inv.added)), next = shiftReport(addedIn, 1);
  // A date far ahead is a misread one: no later than the report after the one it was added in.
  return openFrom(inv.added < BY_DATE_SINCE ? addedIn : !dated ? FIRST_REPORT : dated > next ? next : dated, inv.added);
};
export const reportOf = (inv) => inv.report || autoReport(inv);
export const outsideReport = (inv) => { const r = reportOf(inv); return !!r && /^\d{4}-\d\d/.test(inv.date ?? '') && bimonth(inv.date) !== r; };
/** After invoices were added: a sentence on those dated outside the report they went into, or ''. */
export function outsideNote(since) {
  const out = view().filter((i) => (i.added ?? 0) >= since && !i.excluded && !i.dup && i.status !== 'not' && outsideReport(i));
  if (!out.length) return '';
  if (out.length === 1) return `התאריך על החשבונית (${fmtDate(out[0].date)}) מחוץ לתקופת הדיווח שהיא נכנסה אליו (${reportName(reportOf(out[0]))}). אפשר להעביר אותה לדיווח אחר בפאנל שלה, בשורת "דיווח".`;
  return `${out.length} מהחשבוניות שנוספו מתוארכות מחוץ לתקופת הדיווח שהן נכנסו אליו. הן מסומנות "מחוץ לתקופה" ברשימה, ואפשר להעביר כל אחת לדיווח אחר בפאנל שלה.`;
}
export const shiftReport = (r, n) => { const d = new Date(+r.slice(0, 4), +r.slice(5, 7) - 1 + 2 * n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
export const reportName = (r) => `${MONTHS_FULL[+r.slice(5, 7) - 1]}-${MONTHS_FULL[+r.slice(5, 7)]} ${r.slice(0, 4)}`;
// The report being prepared: the first that is not closed, so in the first half of the month after a report ends it is
// still that one, until it is marked as filed.
export const currentReport = () => openFrom(FIRST_REPORT, Date.now());
export const shownReport = () => ASIDE_TABS.includes(ui.tab) ? ui.asideRep ?? 'all' : ui.rep ?? currentReport();
export const inPeriod = (inv) => REPORT_TABS.includes(ui.tab) ? shownReport() === 'all' || reportOf(inv) === shownReport()
  : dateOk(ui.tab === 'income' ? inv.periodEnd || inv.date : inv.date);
// The newest month any platform document belongs to: the default of the platforms tab (the last report).
export function ensureInc(all) {
  if (ui.inc) return;
  const months = all.filter((i) => (i.notExpense === 'מסמך מכירה של העסק (הכנסה)' && i.buyerTaxId) || i.payout || i.orderReport || (i.category === FEES && familyOf(i.supplier, i.from)))
    .map((i) => (i.periodEnd || i.date || '').slice(0, 7)).filter((m) => /^\d{4}-\d\d$/.test(m)).sort();
  ui.inc = { mode: 'month', month: months.at(-1) || new Date().toISOString().slice(0, 7) };
}
