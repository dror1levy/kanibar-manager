// The rules of the calendar tab (יומן): who worked on each day of a month, by the hours of the wages tab (data.pay)
// and nothing else (owner, 2026-12-31: what was in practice, not the schedule of the employees' app). Pure: no page
// and no Drive, so tests/month.test.js can run them.

import { carried, keptOf, plusDays, rateFor, sundayOf, worth } from './pay.js';

/** The roles in the order they are shown in a day. 'other': nobody said what they do. */
export const ROLE_TEXT = { kitchen: 'טבח', service: 'מלצר', manager: 'מנהל', other: 'בלי תפקיד' };
const ROLES = Object.keys(ROLE_TEXT);

export const plusMonths = (month, n) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
/** The Sundays of the weeks [month] ("2026-03") falls on. */
export function weeksOf(month) {
  const last = plusDays(plusMonths(month, 1) + '-01', -1), out = [];
  for (let w = sundayOf(month + '-01'); w <= last; w = plusDays(w, 7)) out.push(w);
  return out;
}

/**
 * The month: {days: {date: [{id (of the hours in the wages), who, name, role, from, to, hours, check?}]}, loose: [{id, who, name, date, end, hours}] (the hours of
 * several days together, which no one day can show), people: {who: {name, role}}}. [roles]: {who: role} from the
 * settings' employees. The role written on the hours themselves comes first: the same person may be a cook one day and a
 * waiter the next (owner, 2026-12-31).
 */
export function monthView(pay, roles, month) {
  const people = {}, days = {}, loose = [];
  const first = month + '-01', last = plusDays(plusMonths(month, 1) + '-01', -1);
  // A payment keeps its own copy of the hours it covered, as they were paid.
  const all = new Map(Object.entries(pay.work).filter(([, w]) => !w.off));
  for (const p of Object.values(pay.paid)) for (const l of p.lines) all.set(l.id, { ...l, person: p.person });
  for (const [id, w] of all) {
    const p = pay.people[w.person];
    if (!p || w.date > last || (w.end || w.date) < first) continue;
    const name = p.name.trim(), own = pay.work[id]?.role ?? w.role, role = [own, ...(p.role === 'both' ? [] : [p.role, roles[w.person]])].find((r) => ROLE_TEXT[r]) ?? 'other';
    people[w.person] = { name, role };
    if (w.end && w.end !== w.date) loose.push({ id, who: w.person, name, date: w.date, end: w.end, hours: w.hours });
    else (days[w.date] ??= []).push({ id, who: w.person, name, role, from: w.from ?? '', to: w.to ?? '', hours: w.hours, ...(w.check ? { check: w.check } : {}) });
  }
  const by = (a, b) => a.name.localeCompare(b.name, 'he');
  for (const list of Object.values(days)) list.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.from.localeCompare(b.from) || by(a, b));
  loose.sort((a, b) => a.date.localeCompare(b.date) || by(a, b));
  return { days, loose, people };
}

/** What an employee may be: 'kitchen', 'service', 'both' (asked on every shift), or null when nobody said; a manager's
 *  shifts are asked for too. Set in the calendar, otherwise by the settings' employees ([usual]). */
export const roleOf = (person, usual) => [person?.role, usual].find((r) => ['kitchen', 'service', 'both'].includes(r)) ?? null;
/** Whether a line of the wages is a waiter's, who may be owed tips for it: by the shift's own role, otherwise by the
 *  person's. Who is both and said nothing of that shift may have been one. */
export function waited(pay, l, person, usual) {
  const own = pay.work[l.id]?.role ?? l.role;
  return ROLE_TEXT[own] && own !== 'other' ? own === 'service' : ['service', 'both'].includes(roleOf(person, usual));
}
const lineOf = (pay, id) => Object.values(pay.paid).flatMap((p) => p.lines).find((l) => l.id === id);
export const isPaid = (pay, id) => !!lineOf(pay, id);
/**
 * Writes a day's hours from the calendar into the wages: [w] {person, date, role, from?, to?, hours}, new or in place of [id].
 * Hours a payment covered are corrected in the payment's copy too, at the rate they were paid by; the sum that was paid
 * stays, so what is missing or left over goes on to the next payment. Returns by how much what is owed changed by that.
 */
export function putHours(pay, id, w) {
  const line = lineOf(pay, id), was = pay.work[id], owed = () => carried(pay, w.person), before = owed();
  if (was || !line) pay.work[id] = { ...w, ...(was?.src ? { src: was.src, edited: true } : {}), ...keptOf(was) };
  if (line) {
    for (const k of ['from', 'to', 'check', 'role']) delete line[k];
    Object.assign(line, { hours: w.hours, role: w.role }, w.from && w.to ? { from: w.from, to: w.to } : {});
    if (line.base?.day != null) line.rate = rateFor(line, line.rate);
    // What was only taken as paid from the till follows the hours.
    const p = Object.values(pay.paid).find((x) => x.lines.includes(line));
    if (p.auto) p.amount = worth(p.lines) ?? p.amount;
  }
  return Math.round((owed() - before) * 100) / 100;
}
/** Takes hours off. One that came from the schedule is kept as removed, or it would come again. False: they were paid. */
export function dropHours(pay, id) {
  if (isPaid(pay, id)) return false;
  if (pay.work[id]?.src) pay.work[id].off = true; else delete pay.work[id];
  return true;
}

/** The role of each employee of the wages, from the settings' list ([{id, name, role}], [id] the hash the wages keep):
 *  the one linked to them, or the only one of the very same name. */
export function rolesFrom(people, employees) {
  const out = {};
  for (const [id, p] of Object.entries(people)) {
    const same = employees.filter((e) => (p.staff ? e.id === p.staff : e.name.trim() === p.name.trim()));
    if (same.length === 1 && same[0].role) out[id] = same[0].role;
  }
  return out;
}

/** Each person's own colour, by number, kept for good: gives the least used to who has none. True when one was given. */
export function giveColors(colors, ids, count) {
  let given = false;
  for (const id of ids) {
    if (colors[id] != null) continue;
    const times = Array(count).fill(0);
    for (const c of Object.values(colors)) times[c]++;
    colors[id] = times.indexOf(Math.min(...times));
    given = true;
  }
  return given;
}
/** The name in a day's square: the first word, when no one else has the same one. */
export function shortNames(people) {
  const word = (n) => n.split(/\s+/)[0], all = Object.values(people).map((p) => word(p.name));
  return Object.fromEntries(Object.entries(people).map(([id, p]) => [id, all.filter((w) => w === word(p.name)).length > 1 ? p.name : word(p.name)]));
}
