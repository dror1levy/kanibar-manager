// The rules of the wages tab (שכר): which hours are still unpaid, what they come to, and what each payment covered.
// Pure: no page and no Drive, so tests/pay.test.js can run them.
//
// data.pay = {
//   people: {id: {name, every (days between payments, 0 = not regular), rates: {date: ₪ an hour from that date},
//                 since (the first day followed), staff (hash of the employees' app key), synced (last week taken), gone,
//                 settled? ({month: ₪}: the owner said nothing is due for it, when this much was), tillFrom? (paid every day: from which day it is taken as paid; none: from the start),
//                 role? ('kitchen', 'service' or 'both'; set in the calendar tab, before the one in the settings)}},
//   work: {id: {person, date, end?, from?, to?, hours, role? (of these hours), src?: 'shift', edited?, off?,
//                check? ('half': a guess, half of two days' total; to be checked),
//                tips? (₪ owed to a waiter for that day, beside the hours),
//                base? (another pay for that day: {pct: % of the rate}, {hour: ₪ an hour} or {day: ₪ for all of it}),
//                owed? (the owner said this day was not paid from the till)}},
//   paid: {id: {person, date, at, amount, how, by (who paid), note, close, auto? (payDaily's), month? ("2026-12": the one it is for, when it has no hours), lines: [{id, date, end?, from?, to?, hours, rate, base?}]}},
//   colors: {who: number} (the calendar tab's)
// }
// Everything is a map by id, so the merge with Drive (merge3) joins what two devices added. A payment holds a copy of
// the hours it covered with their rate: a later change of a rate or a shift never changes what was paid.

export const emptyPay = () => ({ people: {}, work: {}, paid: {} });
const round = (n) => Math.round(n * 100) / 100;
const DAY = 864e5;
export const plusDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY);
/** The Sunday of [date]'s week. */
export const sundayOf = (date) => plusDays(date, -new Date(date + 'T12:00:00Z').getUTCDay());

const minutes = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? ''); return m ? +m[1] * 60 + +m[2] : null; };
/** The hours from [from] to [to]; an end at or before the start is after midnight. Null when one is missing. */
export function hoursOf(from, to) {
  const [a, b] = [minutes(from), minutes(to)];
  if (a == null || b == null || a === b) return null;
  return round((b > a ? b - a : b + 1440 - a) / 60);
}
/** A number as typed ("1,250.50", "₪40"), or null when it is not one. */
export function typedNumber(s) {
  const t = String(s ?? '').replace(/[₪,\s]/g, '');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? round(+t) : null;
}

/** The rate on [date]: the last one set to start by then. Days before the first rate go by the first. */
export function rateOn(person, date) {
  const from = Object.keys(person?.rates ?? {}).sort();
  if (!from.length) return null;
  return person.rates[from.filter((d) => d <= date).at(-1) ?? from[0]];
}
/**
 * What an hour of a day is paid by: the person's [rate], or what the owner set for that day alone (2026-12-31), as a percent
 * of the rate, another sum an hour, or one sum for the day. The last is left unrounded, so that times the hours it is the sum again.
 */
export function rateFor(w, rate) {
  const b = w.base;
  if (b?.day != null) return w.hours ? b.day / w.hours : null;
  if (b?.hour != null) return b.hour;
  return b?.pct != null && rate != null ? round(rate * b.pct / 100) : rate;
}
/** What the owner wrote on a day beside its hours, which a change of the hours keeps. */
export const keptOf = (w) => ({ ...(w?.owed ? { owed: true } : {}), ...(w?.tips ? { tips: w.tips } : {}), ...(w?.base ? { base: w.base } : {}) });
const byDate = (a, b) => a.date.localeCompare(b.date) || (a.from ?? '').localeCompare(b.from ?? '') || a.id.localeCompare(b.id);
/** The hours no payment covers, oldest first, each with its rate today. [except]: a payment being edited. */
export function unpaid(pay, pid, except = null) {
  const covered = new Set(Object.entries(pay.paid).filter(([id]) => id !== except).flatMap(([, p]) => p.lines.map((l) => l.id)));
  const own = new Set(except ? pay.paid[except]?.lines.map((l) => l.id) : []);
  return Object.entries(pay.work).filter(([id, w]) => w.person === pid && !w.off && !covered.has(id) && !own.has(id))
    .map(([id, w]) => ({ ...w, id, rate: rateFor(w, rateOn(pay.people[pid], w.date)) })).sort(byDate);
}
/** The lines a payment may cover: its own as they were paid (when edited), and all that is unpaid. */
export const payable = (pay, pid, except = null) => [...(except ? pay.paid[except]?.lines ?? [] : []), ...unpaid(pay, pid, except)].sort(byDate);
export const hoursIn = (lines) => round(lines.reduce((n, l) => n + l.hours, 0));
export const tipsIn = (lines) => round(lines.reduce((n, l) => n + (l.tips ?? 0), 0));
/** What the lines come to, their tips too, or null when one of them has no rate. */
export const worth = (lines) => (lines.some((l) => l.rate == null) ? null : round(lines.reduce((n, l) => n + l.hours * l.rate + (l.tips ?? 0), 0)));

/** The month a payment is for: of the hours it covered (the last of them); with none, the one written on it or the one it was paid in. */
export const monthOfPayment = (p) => (p.lines.length ? p.lines.map((l) => l.date).sort().at(-1) : p.month ?? p.date).slice(0, 7);
/** What the owner wrote off by saying that nothing is due for a month (2026-12-31), so that what comes after still counts. */
const opening = (pay, pid) => Object.fromEntries(Object.entries(pay.people[pid]?.settled ?? {}).map(([m, n]) => [m, -n]));
/**
 * A person's payments, oldest first, each with its `month`, `due` (what its hours came to), `before` and `after`: what was
 * still owed to them for that month (minus: paid beyond its hours) before and after it. Each month stands by itself
 * (owner, 2026-12-31: the reports are by month). Every payment counts, one with no hours too, whatever it is called (same
 * day). One with hours that is marked `close` leaves nothing of the month to carry on; hours with no rate are taken as
 * worth what was paid.
 */
export function payments(pay, pid) {
  const carry = opening(pay, pid);
  return Object.entries(pay.paid).filter(([, p]) => p.person === pid).map(([id, p]) => ({ ...p, id }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at || a.id.localeCompare(b.id))
    .map((p) => {
      const month = monthOfPayment(p), due = worth(p.lines), before = carry[month] ?? 0;
      carry[month] = p.close && p.lines.length ? 0 : due == null ? before : round(before + due - p.amount);
      return { ...p, month, due, before, after: carry[month] };
    });
}
/** What the payments leave owed (minus: paid beyond the hours), of one month or of all of them. */
export function carried(pay, pid, month = null) {
  const last = new Map([...Object.entries(opening(pay, pid)), ...payments(pay, pid).map((p) => [p.month, p.after])]);
  return month ? last.get(month) ?? 0 : round([...last.values()].reduce((n, x) => n + x, 0));
}
/**
 * One month of a person: its open hours, its payments, what was earned in it (null: hours with no rate), what was paid for
 * it, and what is owed after all of that. Hours of several days together are of the month they begin in.
 */
export function inMonth(pay, pid, month) {
  const lines = unpaid(pay, pid).filter((l) => l.date.startsWith(month)), list = payments(pay, pid).filter((p) => p.month === month);
  const value = worth(lines), carry = carried(pay, pid, month), paid = round(list.reduce((n, p) => n + p.amount, 0));
  return { lines, list, carry, paid, hours: hoursIn(lines), earned: value == null ? null : round(value + list.reduce((n, p) => n + (p.due ?? p.amount), 0)),
    owed: value == null ? null : round(value + carry) };
}
/** The months of a person that are not settled, but for [month], the oldest first: [{month, owed}]. */
export function otherMonths(pay, pid, month) {
  const all = new Set([...unpaid(pay, pid).map((l) => l.date.slice(0, 7)), ...payments(pay, pid).map((p) => p.month)]);
  return [...all].filter((m) => m !== month).sort().map((m) => ({ month: m, owed: inMonth(pay, pid, m).owed })).filter((x) => x.owed !== 0);
}
/**
 * The payments as the owner reads them (2026-12-28): a row for each day of work, with its date and time, its hours, the
 * rate, its sum, when it was paid and by whom; the last payment first. The rows of a payment always add up to what was
 * paid: a `gap` row holds what was paid beside its hours (a rest from before, an advance, a rounding). A payment with no
 * hours is one row (`none`: wages, `advance`), its day, hours and rate empty. Hours paid with no rate set get the sum
 * divided by them (`about`).
 */
export function ledger(pay, pid) {
  return payments(pay, pid).reverse().flatMap((p) => {
    const of = { pay: p.id, person: p.person, paidOn: p.date, by: p.by ?? '', how: p.how, note: p.note ?? '', month: p.month, ...(p.auto ? { auto: true } : {}) };
    if (!p.lines.length) return [{ ...of, kind: p.close ? 'none' : 'advance', sum: p.amount }];
    const about = p.due == null ? Math.max(0, p.amount - tipsIn(p.lines)) / hoursIn(p.lines) : null;
    const rows = [...p.lines].sort(byDate).map((l) => { const rate = about == null ? l.rate : round(about); return { ...of, kind: 'work', date: l.date, end: l.end, from: l.from, to: l.to, hours: l.hours, check: l.check, ...(l.base ? { base: l.base } : {}), ...(l.tips ? { tips: l.tips } : {}), rate, about: about != null, sum: round(l.hours * (about ?? l.rate) + (l.tips ?? 0)) }; });
    const gap = round(p.amount - rows.reduce((n, r) => n + r.sum, 0));
    // Agorot lost in dividing a sum by its hours belong to the last day, not to a row of their own.
    if (gap && about != null) rows.at(-1).sum = round(rows.at(-1).sum + gap);
    return gap && about == null ? [...rows, { ...of, kind: 'gap', sum: gap }] : rows;
  });
}
/**
 * Who is paid every day is taken to have got the money of each day from the till that same day (owner, 2026-12-31): a
 * payment is written for it, marked `auto`. Not for hours with no rate or of several days together, nor for a day the
 * owner said was not paid (`owed`). Such a payment gives way to one the owner wrote for the same hours, which another
 * device may bring. True when something changed.
 */
export function payDaily(pay, today) {
  let changed = false;
  const byHand = new Set(Object.values(pay.paid).filter((p) => !p.auto).flatMap((p) => p.lines.map((l) => l.id)));
  for (const [id, p] of Object.entries(pay.paid)) {
    if (p.auto && p.lines.some((l) => byHand.has(l.id) || pay.work[l.id]?.owed)) { delete pay.paid[id]; changed = true; }
  }
  for (const [pid, person] of Object.entries(pay.people)) {
    if (person.every !== 1) continue;
    for (const { id, date, end, from, to, hours, rate, role, check, tips, base, owed } of unpaid(pay, pid)) {
      if (rate == null || end || owed || date > today || date < (person.tillFrom ?? '')) continue;
      const key = `t-${pid}-${date}`, line = { id, date, ...(from && to ? { from, to } : {}), hours, rate, ...(role ? { role } : {}), ...(check ? { check } : {}), ...(tips ? { tips } : {}), ...(base ? { base } : {}) };
      // A second shift of the day joins its payment; one the owner has changed stays as it is.
      const was = pay.paid[key], at = !was || was.auto ? key : `${key}-${id}`, p = pay.paid[at];
      const lines = [...(p?.lines ?? []), line];
      pay.paid[at] = { person: pid, date, at: Date.parse(date + 'T12:00:00Z'), amount: worth(lines), how: 'מזומן', by: 'קופה', auto: true, lines };
      changed = true;
    }
  }
  return changed;
}
/** The rows of an employee's page: by the day of work, the last first (owner, 2026-12-31); one with no day goes by the day it was paid. */
export const byDay = (rows) => [...rows].sort((a, b) => (b.date ?? b.paidOn).localeCompare(a.date ?? a.paidOn) || !b.date - !a.date || (b.from ?? '').localeCompare(a.from ?? ''));
/** Where a person stands today: unpaid hours, what is owed (null: no rate), the last payment, and whether it is time to pay. */
export function standing(pay, pid, today) {
  const lines = unpaid(pay, pid), list = payments(pay, pid), carry = carried(pay, pid), value = worth(lines);
  const every = pay.people[pid]?.every ?? 0;
  return { lines, hours: hoursIn(lines), carry, owed: value == null ? null : round(value + carry), last: list.at(-1) ?? null,
    late: !!every && lines.length > 0 && daysBetween(lines[0].date, today) >= every };
}
/** The first and last day of the lines. */
export const span = (lines) => (lines.length ? { from: lines.map((l) => l.date).sort()[0], to: lines.map((l) => l.end ?? l.date).sort().at(-1) } : null);

/** Hours already written down (paid or not) that [w] falls on: the same days, and the same time when both have one. */
export function clashes(pay, w, id = null) {
  const range = (x) => { const a = minutes(x.from), b = minutes(x.to); return a == null || b == null || x.end ? null : [a, b > a ? b : b + 1440]; };
  const all = new Map(Object.values(pay.paid).filter((p) => p.person === w.person).flatMap((p) => p.lines.map((l) => [l.id, l])));
  for (const [k, x] of Object.entries(pay.work)) if (x.person === w.person && !x.off && !all.has(k)) all.set(k, x);
  all.delete(id);
  return [...all.values()].filter((x) => {
    if (x.date > (w.end ?? w.date) || (x.end ?? x.date) < w.date) return false;
    const [a, b] = [range(w), range(x)];
    return !a || !b || (a[0] < b[1] && b[0] < a[1]);
  });
}

/** The first week to ask the employees' app for: from the day they are followed, then the last five weeks again (a
 *  shift is sometimes corrected late); never over a year back, which its server refuses. */
export function firstWeek(person, today) {
  const start = sundayOf(person.since ?? today), again = person.synced ? plusDays(person.synced, -35) : start;
  return [start, again, plusDays(sundayOf(today), -51 * 7)].sort().at(-1);
}
/**
 * Brings the shifts of the employees' app into the unpaid hours. [weeks]: its weeks ({week, days: [{date, slots:
 * {morning: {staff: [{key, from, to}]}}}]}), each key already replaced by its hash. Only days that are over, from
 * the day a person is followed. What the owner changed or removed, and what was paid, stays as it is; a shift that
 * was changed or taken off the schedule since is changed or taken off here. True when something changed.
 */
export function takeShifts(pay, weeks, today) {
  let changed = false;
  const paid = new Set(Object.values(pay.paid).flatMap((p) => p.lines.map((l) => l.id)));
  for (const [pid, person] of Object.entries(pay.people)) {
    if (!person.staff || person.gone) continue;
    const first = firstWeek(person, today), mine = weeks.filter((w) => w.week >= first), seen = new Set();
    for (const day of mine.flatMap((w) => w.days)) {
      if (day.date >= today || day.date < (person.since ?? '')) continue;
      for (const [slot, s] of Object.entries(day.slots)) for (const x of s.staff) {
        const hours = x.key === person.staff ? hoursOf(x.from, x.to) : null;
        if (hours == null) continue;
        const id = `s-${pid}-${day.date}-${slot}`, was = pay.work[id];
        seen.add(id);
        if (paid.has(id) || was?.edited || was?.off || (was && was.from === x.from && was.to === x.to)) continue;
        pay.work[id] = { person: pid, date: day.date, from: x.from, to: x.to, hours, src: 'shift', ...keptOf(was) };
        changed = true;
      }
    }
    const got = new Set(mine.flatMap((w) => w.days.map((d) => d.date)));
    for (const [id, w] of Object.entries(pay.work)) {
      if (w.person === pid && w.src === 'shift' && !w.edited && !w.off && !w.tips && !w.base && !paid.has(id) && got.has(w.date) && !seen.has(id)) { delete pay.work[id]; changed = true; }
    }
    const last = mine.map((w) => w.week).sort().at(-1);
    if (last && last !== person.synced) { person.synced = last; changed = true; }
  }
  return changed;
}
