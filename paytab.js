// The wages tab (שכר): who is owed what, a page for each employee with the hours not paid yet, and every payment with
// the hours it covered. Hours come by themselves from the shifts of the employees' app, or are written by hand. The
// rules are in pay.js.

import { fmtDate, fmtQty, fold, h, money, sha256, uid } from './dom.js';
import { byDay, carried, clashes, daysBetween, emptyPay, firstWeek, hoursIn, hoursOf, inMonth, keptOf, ledger, monthOfPayment, otherMonths, payable, payDaily, payments, plusDays, rateOn, span, standing, sundayOf, takeShifts, tipsIn, typedNumber, unpaid, worth } from './pay.js';
import { call } from './staffadmin.js';
import { plusMonths, rolesFrom, waited } from './month.js';
import { data, note, render, tokenFresh, ui } from './state.js';
import { save } from './store.js';
import { MONTHS_FULL, WEEKDAYS } from './const.js';

const EVERY = [[1, 'כל יום'], [7, 'כל שבוע'], [14, 'כל שבועיים'], [30, 'כל חודש'], [0, 'לא קבוע']];
const HOW = ['מזומן', 'העברה בנקאית', 'ביט', "צ'ק", 'אחר'];
const today = () => new Date().toLocaleDateString('sv');
const pay = () => data.pay ?? emptyPay();
const own = () => (data.pay = { ...emptyPay(), ...data.pay });
const keep = () => { save(); render(); };
/** Without the year when it is this one. */
const short = (iso) => (iso.slice(0, 4) === today().slice(0, 4) ? `${+iso.slice(8)}.${+iso.slice(5, 7)}` : fmtDate(iso));
const days = (s) => (!s ? '' : s.from === s.to ? short(s.from) : `${short(s.from)} עד ${short(s.to)}`);
const hoursText = (n) => (n === 1 ? 'שעה' : `${fmtQty(n)} שעות`);
const covers = (lines) => (lines.length ? `${hoursText(hoursIn(lines))}, ${days(span(lines))}` : '');
const signed = (n) => (n < 0 ? 'שולם מראש ' + money(-n) : money(n));
const go = (id) => { quick.clear(); typedTips.clear(); typedBase.clear(); Object.assign(ui, { payPerson: id, payForm: null }); render(); scrollTo(0, 0); };
/** The days switched to paid on this page, line → payment: they stay in the list until it is left, to be switched back. */
const quick = new Map();
/** Tips typed and not kept yet, or not a number: line → text. */
const typedTips = new Map();
/** The same for a day's own pay: line → {text, unit}. */
const typedBase = new Map();
/** The copy of a line that a payment keeps. */
const copyOf = (l) => ({ id: l.id, date: l.date, ...(l.end ? { end: l.end } : {}), ...(l.from && l.to ? { from: l.from, to: l.to } : {}), hours: l.hours, rate: l.rate ?? null, ...(l.role ? { role: l.role } : {}), ...(l.check ? { check: l.check } : {}), ...(l.tips ? { tips: l.tips } : {}), ...(l.base ? { base: l.base } : {}) });
const open = (form) => { ui.payForm = form; render(); };
/** The month on the screen (owner, 2026-12-31: the reports are by month), and its bar. */
const shownMonth = () => ui.payMonth ?? today().slice(0, 7);
const monthName = (m) => `${MONTHS_FULL[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
const toMonth = (m) => { quick.clear(); typedTips.clear(); typedBase.clear(); Object.assign(ui, { payMonth: m, payForm: null }); render(); };
function monthBar() {
  const m = shownMonth();
  return h('div', { class: 'cal-bar' }, h('button', { 'aria-label': 'החודש הקודם', onclick: () => toMonth(plusMonths(m, -1)) }, '→'), h('h2', {}, monthName(m)),
    h('button', { 'aria-label': 'החודש הבא', disabled: m >= today().slice(0, 7), onclick: () => toMonth(plusMonths(m, 1)) }, '←'));
}
const stands = (n) => (n == null ? 'שעות בלי תעריף' : n < 0 ? `שולמו ${money(-n)} מעבר לשעות` : `מגיע ${money(n)}`);
const people = (gone = false) => Object.entries(pay().people).filter(([, p]) => !!p.gone === gone).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'));

// --- the shifts of the employees' app ---------------------------------------------------------------------------
const staff = { at: 0, busy: false, error: null, list: null };
export const staffHash = async (key) => (await sha256(new TextEncoder().encode('kanibar-pay ' + key))).slice(0, 16);
/** The employees of the app: name and hash (of the person, who stays the same when their link is replaced). Their keys (each opens the app as that employee) are never kept. */
async function staffList() {
  const r = await call(ui.token, 'employees');
  staff.list = await Promise.all(r.employees.map(async (e) => ({ name: e.name, active: e.active, role: e.role, id: await staffHash(e.person ?? e.key) })));
}
/** Brings the shifts that are over into the unpaid hours, when the tab opens and at most every ten minutes. */
async function sync(force = false) {
  if (staff.busy || !ui.token || !tokenFresh() || (!force && Date.now() - staff.at < 600000)) return;
  Object.assign(staff, { busy: true, at: Date.now(), error: null });
  try {
    await staffList();
    const now = today(), from = people().filter(([, p]) => p.staff).map(([, p]) => firstWeek(p, now)).sort()[0];
    const ask = [];
    for (let w = from; w && w <= now; w = plusDays(w, 7)) ask.push(w);
    const weeks = [];
    for (let n = 0; n < ask.length; n += 6) weeks.push(...await Promise.all(ask.slice(n, n + 6).map((week) => call(ui.token, 'shifts', { week }))));
    const got = await Promise.all(weeks.map(async ({ shifts: s }) => ({ week: s.week, days: await Promise.all(s.days.map(async (d) => ({ date: d.date,
      slots: Object.fromEntries(await Promise.all(Object.entries(d.slots).map(async ([slot, c]) => [slot, { staff: await Promise.all(c.staff.map(async (x) => ({ key: await staffHash(x.key), from: x.from, to: x.to }))) }]))) }))) })));
    if (got.length && takeShifts(own(), got, now)) save();
  } catch (e) { staff.error = e.message; }
  staff.busy = false;
  // A date or a time being typed loses its place when the page is drawn anew.
  if (ui.tab === 'pay' && !['date', 'time'].includes(document.activeElement?.type)) render();
}

// --- the tab ----------------------------------------------------------------------------------------------------
export function payTab() {
  sync();
  // Not under an open form, whose rows would move.
  if (!ui.payForm && payDaily(own(), today())) save();
  const p = pay().people[ui.payPerson];
  if (ui.payForm?.kind === 'person') return h('div', { class: 'pay' }, personForm());
  if (p) return h('div', { class: 'pay' }, personPage(ui.payPerson, p));
  const tab = (all, label) => h('button', { class: !!ui.payAll === all ? 'on' : '', onclick: () => { ui.payAll = all || null; render(); } }, label);
  return h('div', { class: 'pay' }, Object.keys(pay().paid).length ? h('div', { class: 'sub-tabs', role: 'tablist' }, tab(false, 'עובדים'), tab(true, 'כל התשלומים')) : null,
    ui.payAll && Object.keys(pay().paid).length ? everyPayment() : home());
}
function home() {
  const now = today(), list = people(), gone = people(true);
  const month = shownMonth(), at = new Map([...list, ...gone].map(([id]) => [id, { ...inMonth(pay(), id, month), late: standing(pay(), id, now).late, others: otherMonths(pay(), id, month) }]));
  const here = [...at.values()];
  // Who left stays in the list of a month they worked in or were paid for.
  const there = ([id]) => at.get(id).lines.length > 0 || at.get(id).list.length > 0, left = gone.filter((x) => !there(x)), shown = [...list, ...gone.filter(there)];
  const add = h('button', { class: 'primary', onclick: () => open({ kind: 'person', name: '', every: '7', rate: '', since: sundayOf(now) }) }, '＋ הוספת עובדים');
  if (!list.length && !gone.length) return h('div', { class: 'card center' }, h('p', {}, 'כאן עוקבים אחרי השכר: כמה שעות כל עובד עבד, מה כבר שולם ועבור אילו ימים, ומה עוד מגיע לו.'),
    h('p', { class: 'muted small' }, 'הנתונים נשמרים רק ב-Drive של המסעדה. העובדים לא רואים אותם.'), add);
  const row = ([id, p]) => {
    const s = at.get(id);
    return h('button', { class: 'card pay-row', onclick: () => go(id) },
      h('span', { class: 'pay-name' }, h('strong', {}, p.name), p.gone ? h('span', { class: 'muted small' }, 'כבר לא עובד') : null, s.lines.some((l) => l.check) ? h('span', { class: 'badge pay-late' }, `${s.lines.filter((l) => l.check).length} ימים לבדיקת שעות`) : null, s.late ? h('span', { class: 'badge pay-late' }, 'הגיע הזמן לשלם') : null),
      h('span', { class: 'pay-owed' }, s.owed == null ? h('span', { class: 'muted small' }, 'אין תעריף') : s.owed ? signed(s.owed) : h('span', { class: 'muted' }, 'אין חוב')),
      h('span', { class: 'muted small' }, s.lines.length ? `${hoursText(s.hours)} שלא שולמו, ${days(span(s.lines))}` : 'אין שעות שלא שולמו'),
      h('span', { class: 'muted small pay-last' }, s.list.length ? `שולמו ${money(s.paid)}` : 'לא נרשם תשלום'),
      s.others.length ? h('span', { class: 'muted small pay-others' }, s.others.map((x) => `${monthName(x.month)}: ${stands(x.owed)}`).join(' · ')) : null);
  };
  return [
    monthBar(),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'muted small' }, 'מגיע לעובדים'), h('div', { class: 'stat-v' }, money(here.reduce((n, s) => n + Math.max(0, s.owed ?? 0), 0))),
        here.some((s) => s.owed == null) ? h('div', { class: 'muted small' }, 'בלי מי שאין לו תעריף') : null),
      h('div', { class: 'stat' }, h('div', { class: 'muted small' }, 'שעות שלא שולמו'), h('div', { class: 'stat-v' }, fmtQty(here.reduce((n, s) => n + s.hours, 0)))),
      h('div', { class: 'stat' }, h('div', { class: 'muted small' }, 'שולם על החודש'), h('div', { class: 'stat-v' }, money(here.reduce((n, s) => n + s.paid, 0))))),
    h('div', { class: 'pay-bar' }, add, shiftsState()),
    shown.sort((a, b) => at.get(b[0]).late - at.get(a[0]).late).map(row),
    left.length ? fold('pay-gone', 'כבר לא עובדים', left.map(row)) : null,
  ];
}
/** Everyone's payments in one table by the day they were paid, the last first, with each month's total (owner, 2026-12-28). */
function everyPayment() {
  const rows = Object.keys(pay().people).flatMap((id) => ledger(pay(), id)).sort((a, b) => b.paidOn.localeCompare(a.paidOn));
  return h('div', { class: 'card' }, paidTable(rows, true));
}
/** What the employees' app gave, or why it did not. */
function shiftsState() {
  const linked = people().some(([, p]) => p.staff);
  const again = h('button', { class: 'link small', disabled: staff.busy, onclick: () => { sync(true); render(); } }, staff.busy ? 'קורא את סידור המשמרות…' : 'רענון משמרות');
  if (!ui.token || !tokenFresh()) return h('span', { class: 'muted small' }, 'המשמרות מאפליקציית העובדים יתעדכנו אחרי התחברות.');
  if (staff.error) return h('span', { class: 'small pay-error' }, 'המשמרות לא נקראו: ' + staff.error, again);
  if (!linked) return h('span', { class: 'muted small' }, 'אף עובד לא מקושר לאפליקציית העובדים, אז השעות נרשמות ביד.');
  return again;
}
const editPayment = (person, id) => {
  const x = pay().paid[id];
  Object.assign(ui, { payPerson: person, payMonth: monthOfPayment(x) });
  open({ kind: 'pay', id, month: monthOfPayment(x), date: x.date, amount: String(x.amount), how: x.how, by: x.by ?? '', note: x.note ?? '', close: !!x.close, off: payable(pay(), person, id).filter((l) => !x.lines.some((y) => y.id === l.id)).map((l) => l.id) });
  scrollTo(0, 0);
};
const KIND = { none: 'משכורת, בלי פירוט שעות', advance: 'מקדמה', gap: 'הפרש או יתרה' };
/** The payments, a row for each day of work (ledger in pay.js). What was not written down shows as a line, never a guess.
 *  On a phone a row is a small card with the headings inside it. */
function paidTable(rows, names) {
  const cell = (label, value, attrs = {}) => h('td', { 'data-l': label, ...attrs }, value ?? h('span', { class: 'muted' }, '—'));
  const heads = [names ? 'עובד' : null, 'תאריך עבודה', 'שעות', 'סה"כ שעות', 'לשעה', 'סה"כ תשלום', 'שולם ב', 'מי שילם', ''].filter((x) => x != null);
  return h('div', { class: 'scroll' }, h('table', { class: 'pay-ledger' }, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))),
    h('tbody', {}, rows.map((r, n) => [names && r.paidOn.slice(0, 7) !== rows[n - 1]?.paidOn.slice(0, 7) ? monthRow(rows, r.paidOn.slice(0, 7), heads.length) : null, h('tr', { class: 'led-' + r.kind },
      names ? cell('עובד', h('button', { class: 'link', onclick: () => go(r.person) }, pay().people[r.person]?.name ?? '')) : null,
      cell('תאריך עבודה', r.kind === 'work' ? [lineDays(r), guessed(r)] : h('span', { class: 'muted' }, KIND[r.kind]), { class: 'pay-day' }),
      cell('שעות', r.from && r.to ? lineTimes(r) : null), cell('סה"כ שעות', r.hours == null ? null : fmtQty(r.hours)),
      cell('לשעה', r.rate == null ? null : [r.about ? h('span', { title: 'הסכום חלקי השעות' }, '≈ ') : null, money(r.rate), r.base ? h('div', { class: 'muted small' }, baseText(r.base)) : null]),
      cell('סה"כ תשלום', [h('strong', {}, h('bdi', { dir: 'ltr' }, r.sum < 0 ? '-' + money(-r.sum) : money(r.sum))), r.tips ? h('div', { class: 'muted small' }, `מזה טיפים ${money(r.tips)}`) : null]),
      cell('שולם ב', [short(r.paidOn), h('span', { class: 'muted small' }, ` ${r.how}`), r.auto ? h('div', { class: 'muted small', title: 'עובד שמקבל כל יום, אז היום נחשב ששולם מהקופה. אם לא שולם: עריכה, ואז לא שולם' }, 'נרשם אוטומטית') : null]), cell('מי שילם', r.by || null),
      h('td', { class: 'pay-edit' }, h('button', { class: 'link small', title: r.note || null, onclick: () => editPayment(r.person, r.pay) }, 'עריכה')))]))));
}
const monthRow = (rows, m, wide) => h('tr', { class: 'led-month' }, h('td', { colspan: wide }, `${MONTHS_FULL[+m.slice(5) - 1]} ${m.slice(0, 4)}: ${money(Math.round(rows.filter((x) => x.paidOn.startsWith(m)).reduce((s, x) => s + x.sum, 0) * 100) / 100)}`));
const lineDays = (l) => (l.end ? days({ from: l.date, to: l.end }) : `${WEEKDAYS[new Date(l.date + 'T12:00:00').getDay()]} ${short(l.date)}`);
const lineTimes = (l) => (l.from && l.to ? h('bdi', { dir: 'ltr' }, `${l.from}–${l.to}`) : '');

// --- one employee -----------------------------------------------------------------------------------------------
function personPage(id, p) {
  const now = today(), month = shownMonth(), s = { ...inMonth(pay(), id, month), late: standing(pay(), id, now).late }, others = otherMonths(pay(), id, month), f = ui.payForm, paying = f?.kind === 'pay';
  const lines = paying ? payable(pay(), id, f.id).filter((l) => l.date.startsWith(month) || pay().paid[f.id]?.lines.some((x) => x.id === l.id)) : s.lines, rate = rateOn(p, now), list = payments(pay(), id).reverse(), rows = ledger(pay(), id).filter((r) => r.month === month);
  for (const [k, v] of quick) if (!pay().paid[v]) quick.delete(k);
  const shown = paying ? lines : [...lines, ...[...quick.values()].flatMap((x) => (pay().paid[x].person === id ? pay().paid[x].lines : []))].sort((a, b) => a.date.localeCompare(b.date) || (a.from ?? '').localeCompare(b.from ?? ''));
  return [
    h('button', { class: 'link pay-back', onclick: () => go(null) }, '→ כל העובדים'),
    monthBar(),
    h('div', { class: 'card pay-top' },
      h('div', {}, h('h2', {}, p.name), h('div', { class: 'muted small' }, [rate == null ? 'אין תעריף' : `${money(rate)} לשעה`, 'תשלום ' + (EVERY.find(([n]) => n === (p.every ?? 0))?.[1] ?? ''), p.staff ? 'שעות מסידור המשמרות' : 'שעות ביד'].join(' · ')),
        h('button', { class: 'link small', onclick: () => open({ kind: 'person', id, name: p.name, every: String(p.every ?? 0), rate: rate == null ? '' : String(rate), rateFrom: now, since: p.since, tillFrom: p.every === 1 ? p.tillFrom ?? '' : now, staff: p.staff ?? '' }) }, 'עריכת פרטים')),
      h('div', { class: 'pay-total' }, h('div', { class: 'muted small' }, s.owed != null && s.owed < 0 ? 'שולם מעבר לשעות שרשומות' : `מגיע על ${MONTHS_FULL[+month.slice(5) - 1]}`), h('div', { class: 'stat-v' }, s.owed == null ? '—' : money(Math.abs(s.owed))),
        p.settled?.[month] != null ? h('div', { class: 'muted small' }, 'סימנת שלא מגיע כלום. ', h('button', { class: 'link small', onclick: () => { delete own().people[id].settled[month]; keep(); } }, 'ביטול'))
          : s.owed && !f ? h('button', { class: 'link small', title: 'השעות והתשלומים נשארים כמו שהם', onclick: () => { const w = own().people[id]; w.settled = { ...w.settled, [month]: s.owed }; keep(); } }, 'לסמן שלא מגיע כלום') : null,
        p.settled?.[month] == null && s.earned != null && s.list.length ? h('div', { class: 'muted small' }, `${money(s.earned)} על העבודה, פחות ${money(s.paid)} ששולמו`) : null,
        s.owed != null && tipsIn(s.lines) ? h('div', { class: 'muted small' }, `מזה טיפים ${money(tipsIn(s.lines))}`) : null,
        s.late ? h('span', { class: 'badge pay-late' }, 'הגיע הזמן לשלם') : null)),
    others.length ? h('div', { class: 'card pay-others' }, h('strong', {}, 'חודשים אחרים'), others.map((x) => h('button', { class: 'link', onclick: () => toMonth(x.month) }, `${monthName(x.month)}: ${stands(x.owed)}`))) : null,
    h('div', { class: 'card' },
      h('div', { class: 'pay-head' }, h('h2', {}, paying ? (f.id ? 'השעות של התשלום' : 'על אילו שעות משלמים?') : 'שעות שלא שולמו'), h('span', { class: 'muted small' }, lines.length ? hoursText(hoursIn(lines)) : '')),
      shown.length ? h('table', { class: 'pay-lines' }, h('tbody', {}, shown.map((l) => lineRow(l, paying ? f : null, id)))) : h('p', { class: 'muted' }, paying ? 'אין שעות פתוחות.' : 'אין שעות פתוחות.'),
      !f && shown.length ? h('p', { class: 'muted small' }, 'המתג רושם שהיום הזה שולם במלואו, בתאריך של היום. איך ומי שילם אפשר להשלים בעריכה.' + (s.carry < 0 ? ` כבר ירדו מהחוב ${money(-s.carry)} ששולמו בלי פירוט ימים, אז להדליק רק ליום שקיבל עליו תשלום נוסף.` : '')) : null,
      f?.kind === 'work' ? workForm(id) : null,
      paying ? payForm(id, lines) : f ? null : h('div', { class: 'pay-bar' },
        h('button', { class: 'primary', onclick: () => open({ kind: 'pay', month, date: now, amount: null, how: list.find((x) => x.how && !x.auto)?.how ?? HOW[0], by: list.find((x) => x.by && !x.auto)?.by ?? '', note: '', close: false, off: [] }) }, 'רישום תשלום'),
        h('button', { onclick: () => open({ kind: 'work', date: now.startsWith(month) ? now : month + '-01', end: '', from: '', to: '', hours: '' }) }, '＋ הוספת שעות'), p.staff ? shiftsState() : null)),
    h('h2', { class: 'pay-title' }, 'תשלומים'),
    rows.length ? h('div', { class: 'card' }, paidTable(byDay(rows))) : h('p', { class: 'muted' }, `לא נרשם תשלום על ${monthName(month)}.`),
  ];
}
/** Hours that are a guess: a total of two days divided between them by itself (owner, 2026-12-31). Saving the day's hours takes it off. */
const guessed = (l) => (l.check ? h('div', {}, h('span', { class: 'badge pay-late', title: 'סך השעות של יומיים חולק אוטומטית חצי-חצי. צריך לבדוק כמה שעות היו בדיוק ולתקן בעריכה' }, 'לבדוק שעות'), h('div', { class: 'muted small' }, 'חולק 50-50 אוטומטית')) : null);
/** One press on a day of the unpaid hours: paid in full, or not (owner, 2026-12-31). With no rate the sum is asked for. */
function switchPaid(l, person) {
  const p = own(), was = quick.get(l.id);
  if (!was && typedTips.has(l.id)) return note('הטיפים צריכים להיות מספר.');
  if (!was && typedBase.get(l.id)?.text) return note('שכר הבסיס צריך להיות מספר.');
  // As it is now: its tips or pay may have been written a moment ago, before the page was drawn anew.
  if (!was) l = unpaid(p, person).find((x) => x.id === l.id) ?? l;
  if (was) { delete p.paid[was]; quick.delete(l.id); return keep(); }
  if (l.rate == null) return open({ kind: 'pay', month: l.date.slice(0, 7), date: today(), amount: null, how: '', by: '', note: '', close: false, off: payable(p, person).filter((x) => x.id !== l.id).map((x) => x.id) });
  const id = uid();
  p.paid[id] = { person, date: today(), at: Date.now(), amount: worth([l]), how: '', lines: [copyOf(l)] };
  quick.set(l.id, id);
  keep();
}
/** A day's own pay in place of the employee's rate (owner, 2026-12-31: a percent or a sum), its units and how it reads. */
const UNITS = [['pct', '% מהשכר'], ['hour', '₪ לשעה'], ['day', '₪ ליום']];
const baseText = (b) => (b.pct != null ? `${fmtQty(b.pct)}% מהשכר` : b.hour != null ? 'שכר מיוחד' : `${money(b.day)} ליום`);
/** The fields in the rows of the unpaid days. What is written in one is kept when it is left, and the page drawn anew a moment
 *  later: at once, the press that left it (on the switch beside it, say) would be lost with the old page. While the next
 *  field is in use the sums wait until that one is left. */
let stale = false;
const later = () => setTimeout(() => { if (stale && !document.activeElement?.closest('.pay-tips')) { stale = false; render(); } }, 250);
const kept = () => { stale = true; save(); later(); };
const inRow = (id, label, l, value, placeholder, store) => h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: `${id}-${l.id}`, 'aria-label': `${label}, ${lineDays(l)}`, placeholder, value, onfocus: (e) => e.target.select(), onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); }, onchange: store, onblur: later });
const wrong = () => h('span', { class: 'pay-error', role: 'alert' }, 'צריך לכתוב מספר');
/** The tips of a waiter's day, written in its row (owner, 2026-12-31): they join what is owed for the day and are paid with it. */
function tipsField(l) {
  const store = (e) => {
    const text = e.target.value.trim(), n = text ? typedNumber(text) : 0, w = own().work[l.id];
    if (n == null || !w) { typedTips.set(l.id, text); return render(); }
    typedTips.delete(l.id);
    if (n) w.tips = n; else delete w.tips;
    kept();
  };
  return [h('label', {}, 'טיפים', inRow('pay-tips', 'טיפים', l, typedTips.get(l.id) ?? (l.tips ? String(l.tips) : ''), '₪', store)), typedTips.has(l.id) ? wrong() : null];
}
function baseField(l) {
  const was = typedBase.get(l.id), [unit, n] = Object.entries(l.base ?? {})[0] ?? [rateOn(pay().people[l.person], l.date) == null ? 'hour' : 'pct', ''];
  const pick = h('select', { id: 'pay-unit-' + l.id, 'aria-label': `אחוז או סכום, ${lineDays(l)}`, onblur: later }, UNITS.map(([k, v]) => h('option', { value: k, selected: k === (was?.unit ?? unit) }, l.end && k === 'day' ? '₪ בסך הכול' : v)));
  const store = () => {
    const text = input.value.trim(), x = text ? typedNumber(text) : null, w = own().work[l.id];
    // With no number yet only the unit is remembered; one that is not a number stays, to be corrected.
    if (x == null) typedBase.set(l.id, { text, unit: pick.value }); else typedBase.delete(l.id);
    if (text && (x == null || !w)) return render();
    if (x != null) w.base = { [pick.value]: x }; else if (w) delete w.base;
    kept();
  };
  const input = inRow('pay-base', 'שכר בסיס', l, was?.text || (was ? '' : String(n)), unit === 'pct' && !was ? '100' : '', store);
  pick.onchange = () => { store(); pick.blur(); };
  return [h('div', { class: 'pay-base' }, h('label', { for: 'pay-base-' + l.id }, 'שכר בסיס'), input, pick), was?.text ? wrong() : null];
}
/** The second row of a day: its own pay, for a waiter the tips, and what it all comes to. */
function extraRow(l, f, person, paid) {
  const all = l.tips && l.rate != null ? h('span', { class: 'muted' }, `סה"כ ליום ${money(worth([l]))}`) : null;
  if (f || paid) return l.tips ? h('tr', { class: 'pay-tips' + (paid ? ' paid' : f.off.includes(l.id) ? ' dim' : ' on') }, h('td', { colspan: 6 }, h('div', {}, `טיפים ${money(l.tips)}`, all))) : null;
  const usual = rolesFrom({ [person]: pay().people[person] }, staff.list ?? [])[person];
  return h('tr', { class: 'pay-tips' }, h('td', { colspan: 6 }, h('div', {}, baseField(l), l.tips || waited(pay(), l, pay().people[person], usual) ? tipsField(l) : null, all)));
}
function lineRow(l, f, person) {
  const on = f && !f.off.includes(l.id), sum = l.rate == null ? '' : money(Math.round(l.hours * l.rate * 100) / 100);
  // What it is paid by; on a phone, where five columns don't fit, under the hours.
  const by = () => [l.base?.day != null ? (l.end ? 'סכום' : 'סכום ליום') : l.rate == null ? '' : `× ${money(l.rate)}`, l.base?.pct != null ? h('div', { class: 'small' }, `${fmtQty(l.base.pct)}%`) : null];
  const cells = [h('td', {}, lineDays(l), pay().work[l.id]?.src ? h('span', { class: 'muted small' }, pay().work[l.id].edited ? ' תוקן ביד' : ' מהסידור') : null, l.from && l.to ? h('div', { class: 'small' }, lineTimes(l)) : null, guessed(l)), h('td', { class: 'num' }, hoursText(l.hours), h('div', { class: 'pay-by-phone muted small' }, by())), h('td', { class: 'num muted pay-by' }, by()), h('td', { class: 'num' }, sum)];
  if (f) {
    const tick = () => { f.off = on ? [...f.off, l.id] : f.off.filter((x) => x !== l.id); render(); };
    return [h('tr', { class: on ? 'on' : 'dim', onclick: tick }, h('td', { class: 'pay-tick' }, h('input', { type: 'checkbox', id: 'pay-t-' + l.id, 'aria-label': lineDays(l), checked: on, onclick: (e) => { e.stopPropagation(); tick(); } })), cells), extraRow(l, f, person)];
  }
  const paid = quick.get(l.id);
  return [h('tr', { class: paid ? 'paid' : '' }, cells, h('td', { class: 'num pay-do' },
    h('button', { class: 'pay-switch', role: 'switch', 'aria-checked': String(!!paid), 'aria-label': `${lineDays(l)}: שולם`, onclick: () => switchPaid(l, person) }, h('i', {}), paid ? 'שולם' : 'לא שולם'),
    h('button', { class: 'link small', onclick: () => (paid ? editPayment(person, paid) : open({ kind: 'work', id: l.id, date: l.date, end: l.end ?? '', from: l.from ?? '', to: l.to ?? '', hours: l.from && l.to ? '' : String(l.hours) })) }, 'עריכה'))), extraRow(l, null, person, paid)];
}

// --- the forms --------------------------------------------------------------------------------------------------
/** A field of the open form; what is typed is kept there, so drawing the page anew loses nothing. */
function field(key, label, attrs = {}) {
  const f = ui.payForm;
  return h('label', {}, h('span', {}, label), h('input', { type: 'text', autocomplete: 'off', ...attrs, id: 'pay-' + key, value: f[key] ?? '', oninput: (e) => { f[key] = e.target.value; if (attrs.live) render(); }, live: null }));
}
const choice = (key, label, options) => h('label', {}, h('span', {}, label), h('select', { id: 'pay-' + key, onchange: (e) => { ui.payForm[key] = e.target.value; render(); } }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(ui.payForm[key]) }, t))));
/** What is missing is said inside the form, where the eyes are. */
const missing = (text) => { ui.payForm.error = text; render(); };
const buttons = (label, act, ...more) => [ui.payForm.error ? h('p', { class: 'pay-error', role: 'alert' }, ui.payForm.error) : null, h('div', { class: 'pay-bar' }, h('button', { class: 'primary', onclick: act }, label), h('button', { onclick: () => open(null) }, 'ביטול'), more)];

/** The months a payment with no hours may be for: the last year, this one, and the one chosen. */
const months = (chosen) => [...new Set([...Array.from({ length: 13 }, (_, n) => plusMonths(today().slice(0, 7), -n)), chosen])].map((m) => [m, monthName(m)]);
function payForm(id, lines) {
  const f = ui.payForm, ticked = lines.filter((l) => !f.off.includes(l.id)), value = worth(ticked), list = payments(pay(), id);
  const month = ticked.length ? monthOfPayment({ lines: ticked }) : f.month, was = list.find((x) => x.id === f.id);
  const before = was?.month === month ? was.before : carried(pay(), id, month);
  const total = value == null ? null : Math.round((value + before) * 100) / 100;
  // The sum follows the ticks until one is typed.
  const amount = f.amount == null ? (total == null || (!ticked.length && total <= 0) ? null : Math.max(0, total)) : typedNumber(f.amount), gap = total == null || amount == null ? 0 : Math.round((total - amount) * 100) / 100;
  const store = () => {
    if (amount == null) return missing('צריך לכתוב כמה שולם.');
    if (!ticked.length && !amount) return missing('צריך לסמן שעות או לכתוב סכום.');
    if (!f.date) return missing('צריך לבחור תאריך.');
    const p = own();
    p.paid[f.id ?? uid()] = { person: id, date: f.date, at: p.paid[f.id]?.at ?? Date.now(), amount, how: f.how, ...(f.by?.trim() ? { by: f.by.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}), ...(f.close && (gap || !ticked.length) ? { close: true } : {}), ...(ticked.length ? {} : { month }),
      lines: ticked.map(copyOf) };
    ui.payForm = null;
    keep();
    note(`נרשם תשלום של ${money(amount)}${ticked.length ? ` עבור ${covers(ticked)}` : ` על ${monthName(month)}`}.`, 'ok');
    scrollTo(0, 0);
  };
  const remove = () => {
    if (!confirm(pay().paid[f.id].auto ? 'לסמן שהיום הזה לא שולם מהקופה? השעות יחזרו להיות לא משולמות.' : 'למחוק את התשלום? השעות שלו יחזרו להיות לא משולמות.')) return;
    const p = own();
    // Without this the day would be taken as paid again.
    if (p.paid[f.id].auto) for (const l of p.paid[f.id].lines) if (p.work[l.id]) p.work[l.id].owed = true;
    delete p.paid[f.id]; ui.payForm = null; keep();
  };
  const way = (v, text) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'pay-gap', id: 'pay-gap-' + v, checked: f.close === v, onchange: () => { f.close = v; render(); } }), text);
  return h('div', { class: 'pay-form' },
    h('p', {}, ticked.length ? `${covers(ticked)}: ` : null, value == null ? 'אין תעריף לשעה, אז כותבים את הסכום ביד.' : h('strong', {}, money(value)), tipsIn(ticked) ? ` (מזה טיפים ${money(tipsIn(ticked))})` : null,
      value != null && before ? (before > 0 ? ` ועוד יתרה קודמת ${money(before)} = ${money(total)}` : ` פחות מקדמה ${money(-before)} = ${total < 0 ? 'עדיין מקדמה ' + money(-total) : money(total)}`) : null),
    h('div', { class: 'pay-fields' },
      h('label', {}, h('span', {}, 'כמה שולם (₪)'), h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: 'pay-amount', onfocus: (e) => { if (f.amount == null) e.target.select(); }, value: f.amount ?? (amount == null ? '' : String(amount)), oninput: (e) => { f.amount = e.target.value; render(); } })),
      field('date', 'תאריך התשלום', { type: 'date' }), choice('how', 'איך', [...HOW.map((x) => [x, x]), ['', 'לא ידוע']]), field('by', 'מי שילם', { list: 'pay-payers' }), field('note', 'הערה'),
      h('datalist', { id: 'pay-payers' }, [...new Set(Object.values(pay().paid).map((x) => x.by).filter(Boolean))].map((x) => h('option', { value: x })))),
    ticked.length ? null : h('div', { class: 'pay-fields' }, choice('month', 'על איזה חודש התשלום', months(f.month))),
    gap && !ticked.length ? h('div', { class: 'pay-gap' }, h('div', {}, 'לא סומנו שעות. מה זה התשלום?'), way(false, 'מקדמה'), way(true, 'משכורת בלי פירוט שעות'), h('div', { class: 'muted small' }, 'בשני המקרים הסכום יורד ממה שמגיע על אותו חודש.')) : null,
    gap && ticked.length ? h('div', { class: 'pay-gap' }, h('div', {}, gap > 0 ? `שולם ${money(gap)} פחות ממה שמגיע.` : `שולם ${money(-gap)} יותר ממה שמגיע.`),
      way(false, gap > 0 ? 'עדיין מגיע לעובד, יתווסף לתשלום הבא' : 'מקדמה, תקוזז מהתשלום הבא'), way(true, gap > 0 ? 'סגור, לא מגיע יותר' : 'תוספת, לא מקזזים')) : null,
    buttons(f.id ? 'שמירה' : 'רשום תשלום', store, f.id ? h('button', { class: 'danger', onclick: remove }, pay().paid[f.id]?.auto ? 'לא שולם' : 'מחיקת התשלום') : null));
}
function workForm(id) {
  const f = ui.payForm, many = () => !!f.end && f.end !== f.date, count = () => (many() ? null : hoursOf(f.from, f.to));
  const store = () => {
    const end = many() ? f.end : null, hours = typedNumber(f.hours) ?? count();
    if (!f.date) return missing('צריך לבחור תאריך.');
    if (end && end < f.date) return missing('התאריך האחרון לפני הראשון.');
    if (!hours) return missing('צריך לכתוב שעת התחלה וסיום, או סך שעות.');
    if (hours > 24 * (end ? daysBetween(f.date, end) + 1 : 1)) return missing('יש כאן יותר שעות ממה שיש בימים האלה.');
    const w = { person: id, date: f.date, ...(end ? { end } : {}), ...(!end && typedNumber(f.hours) == null ? { from: f.from, to: f.to } : {}), hours };
    const twice = clashes(pay(), w, f.id);
    if (twice.length && !confirm(`כבר רשומות שעות בתאריכים האלה (${days(span(twice))}). לשמור בכל זאת?`)) return;
    const p = own(), was = p.work[f.id];
    p.work[f.id ?? uid()] = { ...w, ...(was?.role ? { role: was.role } : {}), ...(was?.src ? { src: was.src, edited: true } : {}), ...keptOf(was) };
    Object.assign(ui, { payForm: null, payMonth: f.date.slice(0, 7) });
    keep();
  };
  // A shift that came from the schedule is kept as removed, or it would come again.
  const remove = () => { const w = own().work[f.id]; if (w?.src) w.off = true; else delete own().work[f.id]; ui.payForm = null; keep(); };
  const times = [field('from', 'משעה', { type: 'time' }), field('to', 'עד שעה', { type: 'time' })], total = field('hours', 'סך שעות (אפשר במקום שעת התחלה וסיום)', { inputmode: 'decimal' });
  // Not by drawing the page anew: a time being typed would lose its place.
  const refresh = (e) => { if (e && f.error) { f.error = null; e.currentTarget.querySelector('.pay-error')?.remove(); } for (const t of times) t.style.display = many() ? 'none' : ''; total.querySelector('input').placeholder = count() ?? ''; };
  refresh();
  return h('div', { class: 'pay-form', oninput: refresh }, h('strong', {}, f.id ? 'עריכת שעות' : 'הוספת שעות'),
    pay().work[f.id]?.check ? h('p', { class: 'small' }, 'השעות כאן הן חצי מסך של יומיים, שחולק אוטומטית. כתוב כמה היו בדיוק ושמור, והסימון יירד. גם שמירה בלי שינוי מאשרת אותן.') : null,
    h('div', { class: 'pay-fields' }, field('date', 'תאריך', { type: 'date' }), field('end', 'עד תאריך (לכמה ימים יחד)', { type: 'date' }), times, total),
    buttons('שמירה', store, f.id ? h('button', { class: 'danger', onclick: remove }, 'הסרה') : null));
}
function personForm() {
  const f = ui.payForm, p = pay().people[f.id];
  // Read at the click: what is typed does not draw the page anew.
  const typed = () => String(f.name).split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const store = () => {
    const rate = typedNumber(f.rate), names = typed();
    if (!names.length) return missing('צריך לכתוב שם.');
    if (f.rate.trim() && !rate) return missing('התעריף צריך להיות מספר.');
    const all = own().people;
    if (f.id) {
      const now = all[f.id];
      if (rate && rate !== rateOn(now, today())) now.rates = { ...now.rates, [Object.keys(now.rates ?? {}).length ? f.rateFrom || today() : now.since ?? today()]: rate };
      // Another employee of the app, or followed from an earlier day: the schedule is read from the start again.
      if ((now.staff ?? '') !== f.staff || now.since !== f.since) delete now.synced;
      Object.assign(now, { name: names.join(' '), every: +f.every, since: f.since || now.since });
      if (+f.every === 1 && f.tillFrom) now.tillFrom = f.tillFrom; else delete now.tillFrom;
      if (f.staff) now.staff = f.staff; else delete now.staff;
    } else {
      const known = new Set(Object.values(all).map((x) => x.name)), since = f.since || today();
      for (const name of new Set(names)) {
        if (known.has(name)) continue;
        const of = (staff.list ?? []).filter((e) => e.name === name && e.active);
        all[uid()] = { name, every: +f.every, since, rates: rate ? { [since]: rate } : {}, ...(of.length === 1 ? { staff: of[0].id } : {}) };
      }
    }
    ui.payForm = null; staff.at = 0;
    keep();
  };
  // Hours or payments on their name are never deleted with them: they only leave the lists.
  const has = f.id && [...Object.values(pay().paid), ...Object.values(pay().work).filter((w) => !w.off)].some((x) => x.person === f.id);
  const leave = () => {
    const d = own();
    if (has || p.gone) { if (p.gone) delete d.people[f.id].gone; else d.people[f.id].gone = true; }
    else {
      if (!confirm(`למחוק את ${p.name} ואת השעות שנרשמו?`)) return;
      delete d.people[f.id];
      for (const [k, w] of Object.entries(d.work)) if (w.person === f.id) delete d.work[k];
    }
    Object.assign(ui, { payForm: null, payPerson: null });
    keep();
  };
  const free = (staff.list ?? []).filter((e) => e.active && !Object.values(pay().people).some((x) => x.name === e.name || x.staff === e.id) && !typed().includes(e.name));
  const changed = f.id && Object.keys(p.rates ?? {}).length > 0 && typedNumber(f.rate) && typedNumber(f.rate) !== rateOn(p, today());
  return h('div', { class: 'card pay-person' }, h('h2', {}, f.id ? 'עריכת פרטים' : 'הוספת עובדים'),
    f.id ? field('name', 'שם') : h('label', {}, h('span', {}, 'שמות, אחד בכל שורה'), h('textarea', { id: 'pay-name', rows: 6, oninput: (e) => { f.name = e.target.value; } }, f.name)),
    !f.id && free.length ? h('button', { class: 'link small', onclick: () => { f.name = [...typed(), ...free.map((e) => e.name)].join('\n'); render(); } }, 'הוסף את מי שבאפליקציית העובדים: ' + free.map((e) => e.name).join(', ')) : null,
    choice('every', 'כל כמה זמן משלמים', EVERY),
    f.every === '1' ? h('p', { class: 'muted small' }, 'כל יום עבודה ייחשב ששולם במזומן מהקופה באותו יום, לפי התעריף. יום שלא שולם אפשר לסמן בטבלת התשלומים.') : null,
    f.id && f.every === '1' ? field('tillFrom', 'נחשב ששולם מתאריך (ריק: כל הימים שעוד פתוחים)', { type: 'date' }) : null,
    field('rate', f.id ? 'תעריף לשעה (₪)' : 'תעריף לשעה (₪), אם הוא זהה לכולם. אפשר גם אחר כך, לכל אחד', { inputmode: 'decimal', live: !!f.id }),
    changed ? field('rateFrom', 'התעריף החדש מתאריך (שעות שכבר שולמו לא משתנות)', { type: 'date' }) : null,
    field('since', 'לעקוב אחרי שעות מתאריך', { type: 'date' }),
    f.id ? choice('staff', 'באפליקציית העובדים (משם מגיעות המשמרות)', [['', 'לא מקושר, שעות ביד'], ...(staff.list ?? []).map((e) => [e.id, e.name]), ...(f.staff && !(staff.list ?? []).some((e) => e.id === f.staff) ? [[f.staff, 'מקושר']] : [])]) : null,
    buttons('שמירה', store, f.id ? h('button', { class: 'danger', onclick: leave }, p.gone ? 'חזר לעבוד' : has ? 'כבר לא עובד' : 'מחיקה') : null));
}
