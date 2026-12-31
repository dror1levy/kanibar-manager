// The calendar tab (יומן): the month in squares, and in each who worked that day by their role, everyone in a colour
// of their own; a day pressed opens over the page, to add and change its
// hours, which are the wages' own (data.pay). The rules are in month.js.

import { MONTHS_FULL, WEEKDAYS } from './const.js';
import { fmtQty, fold, h, money, uid } from './dom.js';
import { dropHours, giveColors, isPaid, monthView, plusMonths, putHours, roleOf, ROLE_TEXT, rolesFrom, shortNames, weeksOf } from './month.js';
import { clashes, emptyPay, hoursOf, plusDays, typedNumber } from './pay.js';
import { staffHash } from './paytab.js';
import { call } from './staffadmin.js';
import { data, render, tokenFresh, ui } from './state.js';
import { save } from './store.js';

const COLORS = 10; // .cal-c0 to .cal-c9 in style.css
const today = () => new Date().toLocaleDateString('sv');
const dm = (iso) => `${+iso.slice(8)}.${+iso.slice(5, 7)}`;
const hours = (n) => (n === 1 ? 'שעה' : `${fmtQty(n)} שעות`);
/** From when to when (owner, 2026-12-31); only how many hours when that is all that was written down, with ≈ when
 *  they are a guess (half of two days' total). In a narrow square
 *  the line breaks after the dash. */
const times = (x) => (x.from && x.to ? h('bdi', { dir: 'ltr' }, x.from + '–', h('wbr'), x.to) : (x.check ? '≈ ' : '') + hours(x.hours));

/** The employees of the settings, for their roles alone. Read when the tab opens, at most every ten minutes. */
const staff = { at: 0, list: null };
async function loadRoles() {
  if (!ui.token || !tokenFresh() || Date.now() - staff.at < 600000) return;
  staff.at = Date.now();
  // Without them the calendar still stands, and asks for the roles that are missing.
  try { staff.list = await Promise.all((await call(ui.token, 'employees')).employees.map(async (e) => ({ id: await staffHash(e.person ?? e.key), name: e.name, role: e.role }))); } catch { staff.list ??= []; }
  if (ui.tab === 'month') render();
}

export function monthTab() {
  loadRoles();
  const now = today(), month = ui.calMonth ?? now.slice(0, 7), pay = { ...emptyPay(), ...data.pay };
  const roles = rolesFrom(pay.people, staff.list ?? []), view = monthView(pay, roles, month);
  const colors = { ...pay.colors };
  // Everyone who may be added has a colour too.
  const team = Object.entries(pay.people).filter(([id, p]) => !p.gone || view.people[id]).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he')).map(([id]) => id);
  if (giveColors(colors, team, COLORS)) { data.pay = { ...pay, colors }; save(); }
  const color = (who) => `cal-who cal-c${colors[who]}`, short = shortNames(view.people);
  const day = ui.calDay;
  const to = (n) => () => { Object.assign(ui, { calMonth: plusMonths(month, n), calDay: null, calForm: null }); render(); };
  const square = (date) => {
    const n = h('span', { class: 'cal-n' }, +date.slice(8));
    if (!date.startsWith(month)) return h('div', { class: 'cal-day out' }, n);
    // Someone with two shifts in one role is written once, with the hours of both.
    const all = view.days[date] ?? [], alike = (x) => (y) => y.who === x.who && y.role === x.role, list = all.filter((x, i) => all.findIndex(alike(x)) === i);
    return h('button', { class: 'cal-day' + (date === now ? ' today' : '') + (date === day ? ' on' : ''), 'aria-pressed': String(date === day), onclick: () => { Object.assign(ui, { calDay: date, calForm: null }); render(); } }, h('span', { class: 'cal-top' }, n, date <= now ? h('span', { class: 'cal-plus', 'aria-hidden': 'true' }, '＋') : null),
      list.map((x, i) => [x.role !== list[i - 1]?.role ? h('span', { class: 'cal-role' }, ROLE_TEXT[x.role]) : null, h('span', { class: color(x.who), title: x.name }, h('span', { class: 'cal-name' }, short[x.who]), all.filter(alike(x)).map((y) => h('span', { class: 'cal-time' }, times(y))))]));
  };
  return h('div', { class: 'cal-tab' },
    h('div', { class: 'cal-bar' }, h('button', { 'aria-label': 'החודש הקודם', onclick: to(-1) }, '→'),
      h('h2', {}, `${MONTHS_FULL[+month.slice(5) - 1]} ${month.slice(0, 4)}`), h('button', { 'aria-label': 'החודש הבא', disabled: month >= now.slice(0, 7), onclick: to(1) }, '←')),
    h('div', { class: 'cal-grid' }, WEEKDAYS.map((d) => h('div', { class: 'cal-dow' }, d)), weeksOf(month).flatMap((w) => [0, 1, 2, 3, 4, 5, 6].map((i) => square(plusDays(w, i))))),
    Object.keys(view.people).length ? null : h('p', { class: 'muted center' }, 'אין שעות רשומות בחודש הזה. הלוח מציג את השעות שנרשמו תחת "שכר".'),
    view.loose.length ? h('div', { class: 'card' }, h('h2', {}, 'שעות של כמה ימים יחד'), h('p', { class: 'muted small' }, 'נרשמו בשכר בלי פירוט לפי יום, אז הן לא מופיעות בלוח.'),
      view.loose.map((x) => h('div', { class: 'item' }, h('span', { class: color(x.who) }, x.name), h('span', {}, `${dm(x.date)} עד ${dm(x.end)}, ${hours(x.hours)} `, h('button', { class: 'link small', onclick: () => toWages(x) }, 'עריכה בשכר'))))) : null,
    rolesCard(pay, roles, view, color),
    day ? daySheet(day, view.days[day] ?? [], { pay, color, roles }) : null);
}
const own = () => (data.pay = { ...emptyPay(), ...data.pay });
/** The usual hours of a shift by role (owner, 2026-12-29), a press instead of typing. */
const SHIFTS = { kitchen: [['בוקר', '10:30', '17:00'], ['ערב', '17:00', '23:30'], ['כפולה', '10:30', '23:30']], service: [['בוקר', '11:00', '17:00'], ['ערב', '17:00', '23:00'], ['כפולה', '11:00', '23:00']] };
/** The hours of several days, in the wages tab where they were written; paid ones are in the payments there. */
function toWages(x) {
  const w = data.pay.work[x.id], paid = isPaid(data.pay, x.id);
  Object.assign(ui, { tab: 'pay', payPerson: x.who, payAll: null, payMonth: x.date.slice(0, 7), calForm: null, calDay: null, payForm: paid || !w ? null : { kind: 'work', id: x.id, date: w.date, end: w.end ?? '', from: '', to: '', hours: String(w.hours) } });
  render(); scrollTo(0, 0);
}

/** A day over the page: its hours, each a press away from changing, and everyone who may be added to it. */
function daySheet(date, list, { pay, color, roles }) {
  const f = ui.calForm, close = () => { Object.assign(ui, { calDay: null, calForm: null }); render(); };
  const open = (form) => { ui.calForm = form; render(); };
  const title = `${WEEKDAYS[new Date(date + 'T12:00:00Z').getUTCDay()]} ${dm(date)}`;
  const team = Object.entries(pay.people).filter(([, p]) => !p.gone).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'));
  const row = (x) => (f?.id === x.id ? hoursForm(date, pay, color) : h('button', { class: 'cal-row', 'aria-label': `עריכה: ${x.name}`, onclick: () => open({ id: x.id, who: x.who, role: x.role, from: x.from, to: x.to, hours: x.from && x.to ? '' : String(x.hours) }) },
    h('span', {}, h('span', { class: color(x.who) }, x.name), ' ', h('span', { class: 'muted' }, ROLE_TEXT[x.role])),
    h('span', {}, x.from && x.to ? [times(x), ' · '] : null, hours(x.hours), ' ', x.check ? h('span', { class: 'badge pay-late', title: 'חצי מסך של יומיים, שחולק אוטומטית' }, 'לבדיקה') : null, h('span', { class: 'cal-edit' }, 'עריכה'))));
  return h('div', { class: 'overlay cal-over', onclick: (e) => { if (e.target.classList.contains('overlay')) close(); } },
    h('div', { class: 'dialog cal-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'cal-head' }, h('h2', {}, title), h('button', { 'aria-label': 'סגירה', onclick: close }, '×')),
      list.length ? list.map(row) : h('p', { class: 'muted' }, 'אין שעות רשומות ביום הזה.'),
      f && !f.id ? hoursForm(date, pay, color) : null,
      f || date > today() ? null : h('div', { class: 'cal-add' }, h('strong', {}, 'הוספת עובד'),
        h('div', { class: 'cal-team' }, team.map(([id, p]) => h('button', { class: color(id), onclick: () => { const role = roleOf(p, roles[id]), known = role !== 'both' && !!role; open({ who: id, role: known ? role : null, known, from: '', to: '', hours: '' }); } }, '＋ ' + p.name)),
          h('button', { class: 'link small', onclick: () => { Object.assign(ui, { tab: 'pay', payPerson: null, calDay: null, payForm: { kind: 'person', name: '', every: '7', rate: '', since: date } }); render(); } }, 'עובד שלא ברשימה')))));
}
/** The hours of one person in the day: the role of this shift, a usual shift or typed times, or only how many hours. */
function hoursForm(date, pay, color) {
  const f = ui.calForm, name = pay.people[f.who]?.name ?? '', paid = f.id && isPaid(pay, f.id);
  const missing = (text) => { f.error = text; render(); };
  const store = () => {
    const typed = typedNumber(f.hours), count = typed ?? hoursOf(f.from, f.to);
    if (!ROLE_TEXT[f.role] || f.role === 'other') return missing('צריך לבחור טבח או מלצר.');
    if (f.hours.trim() && !typed) return missing('סך השעות צריך להיות מספר.');
    if (!count) return missing('צריך לכתוב משעה עד שעה, או סך שעות.');
    if (count > 24) return missing('ביום אחד יש רק 24 שעות.');
    const w = { person: f.who, date, role: f.role, ...(typed == null ? { from: f.from, to: f.to } : {}), hours: count };
    if (clashes(pay, w, f.id).length && !confirm(`כבר רשומות ל${name} שעות ביום הזה, באותו זמן. לשמור בכל זאת?`)) return;
    const next = structuredClone(own()), change = putHours(next, f.id ?? uid(), w);
    if (change && !confirm(`היום הזה כבר שולם. הסכום ששולם לא ישתנה, ו-${money(Math.abs(change))} ${change > 0 ? 'יתווספו למה שמגיע ל' : 'ירדו ממה שמגיע ל'}${name}. לשמור?`)) return;
    data.pay = next; ui.calForm = null;
    save(); render();
  };
  const remove = () => {
    if (!dropHours(own(), f.id)) return missing('היום הזה כלול בתשלום שנרשם. כדי להסיר אותו צריך קודם למחוק את התשלום תחת "שכר".');
    ui.calForm = null; save(); render();
  };
  const field = (key, label, attrs) => h('label', {}, h('span', {}, label), h('input', { autocomplete: 'off', ...attrs, id: 'cal-' + key, value: f[key], oninput: (e) => {
    f[key] = e.target.value;
    // One or the other: the last one typed is what counts.
    for (const other of key === 'hours' ? ['from', 'to'] : ['hours']) { f[other] = ''; const el = document.getElementById('cal-' + other); if (el) el.value = ''; }
  } }));
  const pick = (on, label, act) => h('button', { class: on ? 'on' : '', 'aria-pressed': String(!!on), onclick: () => { act(); f.error = null; render(); } }, label);
  return h('div', { class: 'cal-form' }, h('span', { class: color(f.who) }, name), paid ? h('span', { class: 'muted small' }, ' כבר שולם') : null,
    // Asked only of who may be both; for the others it is one press away.
    f.known ? h('div', {}, h('span', { class: 'muted' }, ROLE_TEXT[f.role]), ' ', h('button', { class: 'link small', onclick: () => { f.known = false; render(); } }, 'תפקיד אחר'))
      : h('div', { class: 'cal-pick' }, ['kitchen', 'service'].map((r) => pick(f.role === r, ROLE_TEXT[r], () => { if (f.role !== r && !f.id) Object.assign(f, { from: '', to: '' }); f.role = r; }))),
    SHIFTS[f.role] ? h('div', { class: 'cal-pick' }, SHIFTS[f.role].map(([label, from, to]) => pick(f.from === from && f.to === to, label, () => Object.assign(f, { from, to, hours: '' })))) : null,
    h('div', { class: 'cal-fields' }, field('from', 'משעה', { type: 'time' }), field('to', 'עד שעה', { type: 'time' }), field('hours', 'או סך שעות', { type: 'text', inputmode: 'decimal' })),
    f.error ? h('p', { class: 'pay-error', role: 'alert' }, f.error) : null,
    h('div', { class: 'cal-pick' }, h('button', { class: 'primary', onclick: store }, 'שמירה'), h('button', { onclick: () => { ui.calForm = null; render(); } }, 'ביטול'), f.id ? h('button', { class: 'danger', onclick: remove }, 'הסרה') : null));
}
/** What each employee is: a cook, a waiter, or both, and then every shift asks (owner, 2026-12-31). Open while someone has nothing set. */
function rolesCard(pay, roles, view, color) {
  // Who no longer works here is on it only in a month they worked.
  const team = Object.entries(pay.people).filter(([id, p]) => !p.gone || view.people[id]).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'));
  if (!team.length || !staff.list) return null;
  const set = (id, role) => () => { own().people[id].role = role; save(); render(); };
  const rows = team.map(([id, p]) => h('div', { class: 'item' }, h('span', { class: color(id) }, p.name),
    h('span', { class: 'cal-pick' }, [['kitchen', 'טבח'], ['service', 'מלצר'], ['both', 'גם וגם']].map(([r, label]) => { const on = roleOf(p, roles[id]) === r; return h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), 'aria-label': `${p.name}: ${label}`, onclick: set(id, r) }, label); }))));
  const some = team.some(([id, p]) => !roleOf(p, roles[id]));
  return some ? h('div', { class: 'card' }, h('h2', {}, 'מה התפקיד של כל עובד?'), rows) : fold('cal-roles', 'התפקידים של העובדים', rows);
}
