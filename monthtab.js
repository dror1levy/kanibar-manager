// The calendar tab (יומן): the month in squares, and in each who worked that day by their role, everyone in a colour
// of their own; a day pressed shows its hours. The rules are in month.js.

import { MONTHS_FULL, WEEKDAYS } from './const.js';
import { fmtQty, h } from './dom.js';
import { giveColors, monthView, plusMonths, ROLE_TEXT, rolesFrom, shortNames, weeksOf } from './month.js';
import { emptyPay, plusDays } from './pay.js';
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
  const view = monthView(pay, rolesFrom(pay.people, staff.list ?? []), month);
  const colors = { ...pay.colors };
  if (giveColors(colors, Object.keys(view.people).sort((a, b) => view.people[a].name.localeCompare(view.people[b].name, 'he')), COLORS)) { data.pay = { ...pay, colors }; save(); }
  const color = (who) => `cal-who cal-c${colors[who]}`, short = shortNames(view.people);
  const day = ui.calDay ?? (now.startsWith(month) ? now : null);
  const to = (n) => () => { Object.assign(ui, { calMonth: plusMonths(month, n), calDay: null }); render(); };
  const square = (date) => {
    const n = h('span', { class: 'cal-n' }, +date.slice(8));
    if (!date.startsWith(month)) return h('div', { class: 'cal-day out' }, n);
    // Someone with two shifts in a day is written once, with the hours of both.
    const all = view.days[date] ?? [], list = all.filter((x, i) => all.findIndex((y) => y.who === x.who) === i);
    return h('button', { class: 'cal-day' + (date === now ? ' today' : '') + (date === day ? ' on' : ''), 'aria-pressed': String(date === day), onclick: () => { ui.calDay = date; render(); } }, n,
      list.map((x, i) => [x.role !== list[i - 1]?.role ? h('span', { class: 'cal-role' }, ROLE_TEXT[x.role]) : null, h('span', { class: color(x.who), title: x.name }, h('span', { class: 'cal-name' }, short[x.who]), all.filter((y) => y.who === x.who).map((y) => h('span', { class: 'cal-time' }, times(y))))]));
  };
  return h('div', { class: 'cal-tab' },
    h('div', { class: 'cal-bar' }, h('button', { 'aria-label': 'החודש הקודם', onclick: to(-1) }, '→'),
      h('h2', {}, `${MONTHS_FULL[+month.slice(5) - 1]} ${month.slice(0, 4)}`), h('button', { 'aria-label': 'החודש הבא', disabled: month >= now.slice(0, 7), onclick: to(1) }, '←')),
    h('div', { class: 'cal-grid' }, WEEKDAYS.map((d) => h('div', { class: 'cal-dow' }, d)), weeksOf(month).flatMap((w) => [0, 1, 2, 3, 4, 5, 6].map((i) => square(plusDays(w, i))))),
    Object.keys(view.people).length ? null : h('p', { class: 'muted center' }, 'אין שעות רשומות בחודש הזה. הלוח מציג את השעות שנרשמו בטאב "שכר".'),
    day ? dayCard(day, view.days[day] ?? [], color) : null,
    view.loose.length ? h('div', { class: 'card' }, h('h2', {}, 'שעות של כמה ימים יחד'), h('p', { class: 'muted small' }, 'נרשמו בשכר בלי פירוט לפי יום, אז הן לא מופיעות בלוח.'),
      view.loose.map((x) => h('div', { class: 'item' }, h('span', { class: color(x.who) }, x.name), h('span', {}, `${dm(x.date)} עד ${dm(x.end)}, ${hours(x.hours)}`)))) : null,
    rolesCard(view, color));
}
function dayCard(date, list, color) {
  return h('div', { class: 'card' }, h('h2', {}, `${WEEKDAYS[new Date(date + 'T12:00:00Z').getUTCDay()]} ${dm(date)}`),
    list.length ? list.map((x) => h('div', { class: 'item' }, h('span', {}, h('span', { class: color(x.who) }, x.name), ' ', h('span', { class: 'muted' }, ROLE_TEXT[x.role])),
      h('span', {}, x.from && x.to ? [times(x), ' · '] : null, hours(x.hours), ' ', x.check ? h('span', { class: 'badge pay-late', title: 'חצי מסך של יומיים, שחולק אוטומטית. מתקנים בטאב שכר' }, 'לבדיקה') : null))) : h('p', { class: 'muted' }, 'אין שעות רשומות ביום הזה.'));
}
/** Who nobody said is a cook or a waiter, asked here once; not before the settings' roles were looked for. */
function rolesCard(view, color) {
  const none = Object.entries(view.people).filter(([, p]) => p.role === 'other');
  if (!none.length || !staff.list) return null;
  const set = (id, role) => () => { data.pay = { ...data.pay, people: { ...data.pay.people, [id]: { ...data.pay.people[id], role } } }; save(); render(); };
  return h('div', { class: 'card' }, h('h2', {}, 'מה התפקיד שלהם?'), none.map(([id, p]) => h('div', { class: 'item' }, h('span', { class: color(id) }, p.name),
    h('span', { class: 'cal-pick' }, h('button', { onclick: set(id, 'kitchen') }, 'טבח'), h('button', { onclick: set(id, 'service') }, 'מלצר')))));
}
