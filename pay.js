// The rules of the wages tab (שכר): which hours are still unpaid, what they come to, and what each payment covered.
// Pure: no page and no Drive, so tests/pay.test.js can run them.
//
// data.pay = {
//   people: {id: {name, every (days between payments, 0 = not regular), rates: {date: ₪ an hour from that date},
//                 daily? ({date of a rate: true}: that rate is for a day of work, not an hour),
//                 since (the first day followed), staff (hash of the employees' app key), synced (last week taken), gone,
//                 role? ('kitchen', 'service' or 'both'; set in the calendar tab, before the one in the settings)}},
//   work: {id: {person, date, end?, from?, to?, hours, role? (of these hours), src?: 'shift', edited?, off?,
//                check? ('half': a guess, half of two days' total; to be checked)}},
//   paid: {id: {person, date, at, amount, how, by (who paid), note, close, lines: [{id, date, end?, from?, to?, hours, rate, daily?, again?, check?}]}},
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
const rateDay = (person, date) => { const from = Object.keys(person?.rates ?? {}).sort(); return from.filter((d) => d <= date).at(-1) ?? from[0]; };
export const rateOn = (person, date) => person?.rates?.[rateDay(person, date)] ?? null;
/** Whether the rate on [date] is for a day of work and not for an hour (owner, 2026-12-31). */
export const dailyOn = (person, date) => !!person?.daily?.[rateDay(person, date)];
const byDate = (a, b) => a.date.localeCompare(b.date) || (a.from ?? '').localeCompare(b.from ?? '') || a.id.localeCompare(b.id);
/** The hours no payment covers, oldest first, each with its rate today. [except]: a payment being edited. */
export function unpaid(pay, pid, except = null) {
  const covered = new Set(Object.entries(pay.paid).filter(([id]) => id !== except).flatMap(([, p]) => p.lines.map((l) => l.id)));
  const own = new Set(except ? pay.paid[except]?.lines.map((l) => l.id) : []);
  // A second shift on a day that was already paid as a day adds nothing.
  const done = new Set(Object.entries(pay.paid).filter(([id, p]) => id !== except && p.person === pid).flatMap(([, p]) => p.lines.filter((l) => l.daily).map((l) => l.date)));
  return Object.entries(pay.work).filter(([id, w]) => w.person === pid && !w.off && !covered.has(id) && !own.has(id)).map(([id, w]) => {
    const daily = dailyOn(pay.people[pid], w.date);
    return { ...w, id, rate: rateOn(pay.people[pid], w.date), ...(daily ? { daily } : {}), ...(daily && done.has(w.date) ? { again: true } : {}) };
  }).sort(byDate);
}
/** The lines a payment may cover: its own as they were paid (when edited), and all that is unpaid. */
export const payable = (pay, pid, except = null) => [...(except ? pay.paid[except]?.lines ?? [] : []), ...unpaid(pay, pid, except)].sort(byDate);
export const hoursIn = (lines) => round(lines.reduce((n, l) => n + l.hours, 0));
export const daysIn = (l) => (l.end ? daysBetween(l.date, l.end) + 1 : 1);
/** What each of the lines comes to (null: no rate). By the day, two shifts of one day are paid once, on the first. */
export function sums(lines) {
  const seen = new Set();
  return lines.map((l) => {
    if (l.rate == null) return null;
    if (!l.daily) return round(l.hours * l.rate);
    if (l.again || seen.has(l.date)) return 0;
    seen.add(l.date);
    return round(daysIn(l) * l.rate);
  });
}
/** What the lines come to together, or null when one of them has no rate. */
export const worth = (lines) => (lines.some((l) => l.rate == null) ? null : round(sums(lines).reduce((n, x) => n + x, 0)));

/**
 * A person's payments, oldest first, each with `due` (what its hours came to), `before` and `after`: what was still
 * owed to them (minus: an advance they hold) before and after it. A payment marked `close`, or one whose hours had
 * no rate, leaves nothing to carry on.
 */
export function payments(pay, pid) {
  let carry = 0;
  return Object.entries(pay.paid).filter(([, p]) => p.person === pid).map(([id, p]) => ({ ...p, id }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at || a.id.localeCompare(b.id))
    .map((p) => {
      const due = worth(p.lines), before = carry;
      carry = p.close || due == null ? 0 : round(carry + due - p.amount);
      return { ...p, due, before, after: carry };
    });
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
    const of = { pay: p.id, person: p.person, paidOn: p.date, by: p.by ?? '', how: p.how, note: p.note ?? '' };
    if (!p.lines.length) return [{ ...of, kind: p.close ? 'none' : 'advance', sum: p.amount }];
    const about = p.due == null ? p.amount / hoursIn(p.lines) : null;
    const lines = [...p.lines].sort(byDate), each = sums(lines);
    const rows = lines.map((l, i) => ({ ...of, kind: 'work', date: l.date, end: l.end, from: l.from, to: l.to, hours: l.hours, check: l.check, daily: about == null && !!l.daily,
      rate: about == null ? l.rate : round(about), about: about != null, sum: about == null ? each[i] : round(l.hours * about) }));
    const gap = round(p.amount - rows.reduce((n, r) => n + r.sum, 0));
    // Agorot lost in dividing a sum by its hours belong to the last day, not to a row of their own.
    if (gap && about != null) rows.at(-1).sum = round(rows.at(-1).sum + gap);
    return gap && about == null ? [...rows, { ...of, kind: 'gap', sum: gap }] : rows;
  });
}
/** Where a person stands today: unpaid hours, what is owed (null: no rate), the last payment, and whether it is time to pay. */
export function standing(pay, pid, today) {
  const lines = unpaid(pay, pid), list = payments(pay, pid), carry = list.at(-1)?.after ?? 0, value = worth(lines);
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
        pay.work[id] = { person: pid, date: day.date, from: x.from, to: x.to, hours, src: 'shift' };
        changed = true;
      }
    }
    const got = new Set(mine.flatMap((w) => w.days.map((d) => d.date)));
    for (const [id, w] of Object.entries(pay.work)) {
      if (w.person === pid && w.src === 'shift' && !w.edited && !w.off && !paid.has(id) && got.has(w.date) && !seen.has(id)) { delete pay.work[id]; changed = true; }
    }
    const last = mine.map((w) => w.week).sort().at(-1);
    if (last && last !== person.synced) { person.synced = last; changed = true; }
  }
  return changed;
}
