// The restaurant's weekly shift schedule ("סידור משמרות"), from the Puff&Go shop's (its shifts.js), changed for
// a restaurant (owner, 2026-12-18): a morning and an evening shift every day of the week (open all week), several
// people in a shift, each in a role for that shift (kitchen, service, deliveries; the same person may be a cook in
// one shift and a waiter in another, never two roles in one shift) and with their own hours. A shift has a place for
// a cook and a place for a waiter, shown even when empty, and more people when needed (owner, 2026-12-29); the rest is
// as the shop's: the hours of the one who is replaced stay, and the change of hands is one hour for both shifts. A
// double shift puts one person in the morning and the evening of a day. Everyone (the employees and the owner) builds and changes it;
// each change is written down (who, what, when). The week can be copied from the one before.
//
// One record a week, by its Sunday ("2026-12-13", Israel's date): {week, cells: {"<day>-<slot>": {staff: [{key,
// name, role, from, to, note}]}}, log: [{text, by, byKey, at}], by, byKey, at}. A shift with no one is not kept.
// Pure rules over a small store (Firestore in index.js, memory in the tests).

import { israel, text, isDate, keyOf, meant, shownAs } from './common.js';

export const SLOTS = ['morning', 'evening'];
export const SLOT_TEXT = { morning: 'בוקר', evening: 'ערב' };
export const DAY_TEXT = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
/** The roles of a shift, in the order they are shown. */
export const ROLES = ['kitchen', 'service', 'delivery'];
export const ROLE_TEXT = { kitchen: 'טבח', service: 'מלצר', delivery: 'שליח' };
/** The places every shift has, empty or not (owner, 2026-12-29). */
export const MAIN = ['kitchen', 'service'];
/** The hours a person starts with when put in a shift, by role (owner, 2026-12-29); each is changed on the person. */
export const USUAL = {
  morning: { kitchen: { from: '10:30', to: '17:00' }, service: { from: '11:00', to: '17:00' }, delivery: { from: '11:00', to: '17:00' } },
  evening: { kitchen: { from: '17:00', to: '23:30' }, service: { from: '17:00', to: '23:00' }, delivery: { from: '17:00', to: '23:00' } },
};
/** No shift starts before 10:30, or ends after 01:00 at night (owner, 2026-12-29). */
export const OPEN = { from: '10:30', to: '01:00' };
/** An hour before this is the night after the evening (a shift that ends at 00:30). */
const NIGHT = '06:00';

const DAY = 864e5;
export const addDays = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * DAY).toISOString().slice(0, 10);
/** The Sunday of [date]'s week. */
export const weekOf = (date) => addDays(date, -new Date(date + 'T12:00:00Z').getUTCDay());
const ddmm = (date) => `${+date.slice(8, 10)}.${+date.slice(5, 7)}`;
/** "13.12–19.12". */
export const weekText = (week) => `${ddmm(week)}–${ddmm(addDays(week, 6))}`;
const cellKey = (day, slot) => `${day}-${slot}`;
/** "HH:MM" or '' (none). */
function timeOf(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Error('bad time');
  return t;
}
/** Minutes from the shift day's start, so 00:30 after an evening comes after 23:00. */
const late = (t) => (t < NIGHT ? '1' : '0') + t;
/** An hour given ([v]) in place of [was]: within [OPEN], unless it is the one already there (from before 2026-12-29). Only an end may be after midnight. */
function hourOf(v, was, end) {
  const t = timeOf(v);
  if (t && t !== was && (end ? late(t) < late(OPEN.from) || late(t) > late(OPEN.to) : t < OPEN.from)) throw new Error('bad time');
  return t;
}
/** The end after the start, when both are there; an end after midnight is the night after. */
const checkHours = (x) => { if (x.from && x.to && late(x.to) <= late(x.from)) throw new Error('bad hours'); };
export const hoursText = (from, to) => (from && to ? `${from}–${to}` : from ? `מ-${from}` : to ? `עד ${to}` : '');

/** The week asked about ([v] any date in it, or nothing: this week), within a year of today. */
function weekAsked(v, today) {
  const now = weekOf(today);
  if (v == null || v === '') return now;
  if (!isDate(v)) throw new Error('bad week');
  const w = weekOf(v);
  if (Math.abs(Date.parse(w) - Date.parse(now)) > 53 * 7 * DAY) throw new Error('bad week');
  return w;
}
const staffOf = (c) => (Array.isArray(c?.staff) ? c.staff : []);
const filled = (cells) => Object.values(cells ?? {}).some((c) => staffOf(c).length);
const tidy = (rec) => { for (const [k, c] of Object.entries(rec.cells ?? {})) if (!staffOf(c).length) delete rec.cells[k]; };
const roleOrder = (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || (a.from || '').localeCompare(b.from || '') || a.name.localeCompare(b.name, 'he');

/** The only one in [role] in a shift, or null: with two, there is no telling who hands over to whom. */
const onlyOne = (cells, day, slot, role) => {
  const list = staffOf(cells[cellKey(day, slot)]).filter((x) => x.role === role);
  return list.length === 1 ? list[0] : null;
};
const otherSlot = (slot) => (slot === 'morning' ? 'evening' : 'morning');
/** The hours [role] starts with in a shift: the usual ones, meeting the other shift's where someone is in it (as the shop's). */
function usual(cells, day, slot, role) {
  const u = USUAL[slot][role], other = onlyOne(cells, day, otherSlot(slot), role);
  if (slot === 'morning') return { from: u.from, to: other?.from && late(other.from) > late(u.from) ? other.from : u.to };
  return { from: other?.to && late(other.to) < late(u.to) ? other.to : u.from, to: u.to };
}
/** The morning's end and the evening's start are one hour for a role with one person in each: [x] changed, so does the other. */
function meet(cells, day, slot, x) {
  const other = onlyOne(cells, day, otherSlot(slot), x.role);
  if (!other || !onlyOne(cells, day, slot, x.role)) return;
  const [mine, theirs] = slot === 'morning' ? ['to', 'from'] : ['from', 'to'];
  if (!x[mine] || other[theirs] === x[mine]) return;
  other[theirs] = x[mine];
  checkHours(other);
}

/** The week as everyone sees it. */
function view(rec, week, people, me, today, idOf) {
  const mine = keyOf(me), id = shownAs(me, idOf);
  const cells = rec?.cells ?? {};
  const days = DAY_TEXT.map((name, i) => {
    const date = addDays(week, i);
    return {
      date, name, today: date === today,
      slots: Object.fromEntries(SLOTS.map((slot) => [slot, {
        staff: staffOf(cells[cellKey(i, slot)]).map((p) => ({ key: id(p.key), name: p.name, role: p.role, roleText: ROLE_TEXT[p.role] ?? '',
          from: p.from ?? '', to: p.to ?? '', note: p.note ?? '', mine: p.key === mine })).sort(roleOrder),
        // By role. (from, to beside them: a waiter's, for a page still open from before 2026-12-29.)
        usual: { ...usual(cells, i, slot, 'service'), ...Object.fromEntries(ROLES.map((role) => [role, usual(cells, i, slot, role)])) },
      }])),
    };
  });
  const who = (x) => ({ name: x.by, at: x.at, mine: x.byKey === mine });
  return {
    week, title: weekText(week), prev: addDays(week, -7), next: addDays(week, 7), now: weekOf(today), today,
    days, open: OPEN, empty: !filled(cells), roles: ROLES.map((r) => ({ key: r, text: ROLE_TEXT[r], main: MAIN.includes(r) })),
    changed: rec?.at ? who(rec) : null,
    log: [...(rec?.log ?? [])].reverse().slice(0, 30).map((x) => ({ text: x.text, ...who(x) })),
    people: people.map((p) => ({ key: id(p.key), name: p.name, me: p.key === mine })),
    me: { name: me.name, owner: !!me.owner, key: id(mine) },
  };
}

/**
 * The ops, over [store]: {get(week) → record|null, update(week, change(record)) (in one transaction; the record is
 * saved after change; a new one when there is none), people() → [{key, name}] (who may be put in a shift)}. [idOf](key): the id a person is shown by.
 */
export function shiftOps(store, clock = () => israel(), idOf = (k) => k) {
  // Not the owner (owner, 2026-12-29), who is on the list for the tasks; one put in before stays until taken out.
  const people = async () => (await store.people()).filter((p) => p?.key && p?.name && p.key !== 'owner');
  const fresh = async (me, week) => {
    const today = clock().date;
    const [rec, ps] = await Promise.all([store.get(week), people()]);
    return { shifts: view(rec, week, ps, me, today, idOf), news: await news(me, today) };
  };
  /** The last change someone else made to this week or the next one: {at, week} or null (the red dot). */
  const news = async (me, today) => {
    const now = weekOf(today);
    const weeks = [now, addDays(now, 7)];
    const recs = await Promise.all(weeks.map((w) => store.get(w)));
    const theirs = recs.flatMap((r, i) => (r?.log ?? []).filter((x) => x.byKey !== keyOf(me)).map((x) => ({ at: x.at ?? 0, week: weeks[i] })));
    return theirs.sort((a, b) => b.at - a.at)[0] ?? null;
  };
  /** Makes a change ([change](rec) → what it did, in words) and writes it down. */
  const changed = async (me, week, change) => {
    await store.update(week, (rec) => {
      rec.week = week;
      rec.cells ??= {};
      const line = change(rec);
      tidy(rec);
      const at = Date.now();
      Object.assign(rec, { by: me.name, byKey: keyOf(me), at });
      rec.log = [...(rec.log ?? []), { text: line, by: me.name, byKey: keyOf(me), at }].slice(-100);
    });
  };
  const dayOf = (v) => {
    const day = Number(v);
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error('bad shift');
    return day;
  };
  const roleOf = (v) => { if (!ROLES.includes(v)) throw new Error('bad role'); return v; };
  const findPerson = (ps, key, here) => {
    const p = meant(here, key, idOf) ?? meant(ps, key, idOf);
    if (!p) throw new Error('unknown person');
    return p;
  };

  return {
    /** A week ({week}: any date in it; nothing: this week). */
    async shifts(me, b = {}) {
      return fresh(me, weekAsked(b.week, clock().date));
    },

    /**
     * Puts a person in a shift, or changes their place in it ({week, day, slot, person, role, from, to, note,
     * instead}). A new one starts with the usual hours unless given; one already there keeps what is not given (''
     * clears). [instead]: the key of the one whose place they take, with its role, hours and note unless given; that
     * one no longer there, nothing is saved. One role a person a shift.
     */
    async shiftPut(me, b) {
      const week = weekAsked(b.week, clock().date);
      const day = dayOf(b.day);
      if (!SLOTS.includes(b.slot)) throw new Error('bad shift');
      const asked = text(b.person ?? '', 100), instead = text(b.instead ?? '', 100);
      if (!asked) throw new Error('unknown person');
      const ps = await people();
      const where = `${SLOT_TEXT[b.slot]} ${DAY_TEXT[day]}`;
      await changed(me, week, (rec) => {
        const k = cellKey(day, b.slot);
        const list = staffOf(rec.cells[k]);
        const p = findPerson(ps, asked, list), key = p.key;
        const was = list.find((x) => x.key === key);
        const out = instead ? list.find((x) => x === meant(list, instead, idOf) && x.key !== key) ?? null : null;
        if (instead && !out && !(instead === key || instead === idOf(key))) throw new Error('shift changed');
        const base = out ?? was;
        const role = b.role == null && base ? base.role : roleOf(b.role);
        const start = base ?? { ...usual(rec.cells, day, b.slot, role), note: '' };
        const x = {
          key, name: p.name, role,
          from: b.from == null ? start.from ?? '' : hourOf(b.from, start.from),
          to: b.to == null ? start.to ?? '' : hourOf(b.to, start.to, true),
          note: b.note == null ? start.note ?? '' : text(b.note, 80),
        };
        checkHours(x);
        const hours = hoursText(x.from, x.to);
        const line = [];
        if (out) line.push(`החלפה: ${p.name} במקום ${out.name} (${ROLE_TEXT[role]}${hours ? `, ${hours}` : ''})`);
        else if (!was) line.push(`שיבוץ: ${p.name} (${ROLE_TEXT[role]}${hours ? `, ${hours}` : ''})`);
        else {
          if (was.role !== role) line.push(`תפקיד: ${ROLE_TEXT[role]}`);
          if (hoursText(was.from, was.to) !== hours) line.push(hours ? `שעות: ${hours}` : 'השעות נמחקו');
        }
        if (x.note !== (base?.note ?? '')) line.push(x.note ? `הערה: ${x.note}` : 'ההערה נמחקה');
        if (!line.length) throw new Error('no change');
        rec.cells[k] = { staff: [...list.filter((y) => y !== was && y !== out), x] };
        meet(rec.cells, day, b.slot, x);
        return `${where}: ${was && !out ? `${p.name}: ` : ''}${line.join('; ')}`;
      }).catch((e) => { if (e.message !== 'no change') throw e; });
      return fresh(me, week);
    },

    /** Takes a person out of a shift ({week, day, slot, person}). */
    async shiftOff(me, b) {
      const week = weekAsked(b.week, clock().date);
      const day = dayOf(b.day);
      if (!SLOTS.includes(b.slot)) throw new Error('bad shift');
      const asked = text(b.person ?? '', 100);
      await changed(me, week, (rec) => {
        const k = cellKey(day, b.slot);
        const list = staffOf(rec.cells[k]);
        const was = meant(list, asked, idOf);
        if (!was) throw new Error('no change');
        rec.cells[k] = { staff: list.filter((x) => x.key !== was.key) };
        return `${SLOT_TEXT[b.slot]} ${DAY_TEXT[day]}: הסרה: ${was.name}`;
      }).catch((e) => { if (e.message !== 'no change') throw e; });
      return fresh(me, week);
    },

    /**
     * A double shift ({week, day, person, role, over}): the person in the morning and the evening of that day, in that
     * role. [over]: the keys of those whose places in that role they take (the page asks first): a place taken keeps
     * its hours and note. Where they already are, their hours there are kept; elsewhere the usual ones, so the two meet
     * at the change of hands. Taken out of both: {off: true}.
     */
    async shiftDouble(me, b) {
      const week = weekAsked(b.week, clock().date);
      const day = dayOf(b.day);
      const asked = text(b.person ?? '', 100);
      if (!asked) throw new Error('unknown person');
      const over = Array.isArray(b.over) ? b.over : [];
      const ps = await people();
      await changed(me, week, (rec) => {
        let name = '', key = '';
        const role = b.off ? null : roleOf(b.role);
        const replaced = [], empty = [];
        for (const slot of SLOTS) {
          const k = cellKey(day, slot);
          const list = staffOf(rec.cells[k]);
          const was = meant(list, asked, idOf);
          if (b.off) { if (was) { name = was.name; rec.cells[k] = { staff: list.filter((x) => x !== was) }; } continue; }
          ({ key, name } = findPerson(ps, asked, list));
          const out = was?.role === role ? null : list.find((x) => x.role === role && x.key !== key && (over.includes(x.key) || over.includes(idOf(x.key))));
          if (out) replaced.push(`${out.name} ב${SLOT_TEXT[slot]}`);
          const base = out ?? was;
          if (base) rec.cells[k] = { staff: [...list.filter((x) => x !== was && x !== out), { ...base, key, name, role }] };
          else empty.push(slot);
        }
        // The empty ones last: their hours start from the other shift's.
        for (const slot of empty) {
          const k = cellKey(day, slot);
          rec.cells[k] = { staff: [...staffOf(rec.cells[k]), { key, name, role, ...usual(rec.cells, day, slot, role), note: '' }] };
        }
        if (!name) throw new Error('no change');
        return b.off ? `משמרת כפולה ${DAY_TEXT[day]}: הסרה: ${name}`
          : `משמרת כפולה ${DAY_TEXT[day]}: שיבוץ: ${name} (${ROLE_TEXT[role]})${replaced.length ? ` במקום ${replaced.join(' ו')}` : ''}`;
      }).catch((e) => { if (e.message !== 'no change') throw e; });
      return fresh(me, week);
    },

    /** Last week's schedule copied into this one ({week}), in place of what it has; one no longer here is left out. */
    async shiftCopy(me, b) {
      const week = weekAsked(b.week, clock().date);
      const [from, ps] = await Promise.all([store.get(addDays(week, -7)), people()]);
      if (!filled(from?.cells)) throw new Error('nothing to copy');
      const here = new Set(ps.map((p) => p.key));
      await changed(me, week, (rec) => {
        rec.cells = Object.fromEntries(Object.entries(structuredClone(from.cells))
          .map(([k, c]) => [k, { staff: staffOf(c).filter((p) => here.has(p.key)) }]));
        return `הסידור הועתק משבוע ${weekText(addDays(week, -7))}`;
      });
      return fresh(me, week);
    },
  };
}

/** A store in memory: for the tests and for trying the page locally. */
export function memoryShifts(saved = {}, people = []) {
  return {
    async get(week) { return saved[week] ? structuredClone(saved[week]) : null; },
    async update(week, change) {
      const rec = structuredClone(saved[week] ?? { week });
      const out = change(rec);
      saved[week] = { ...rec, week };
      return out;
    },
    async people() { return structuredClone(people); },
  };
}

export const SHIFT_OPS = ['shifts', 'shiftPut', 'shiftOff', 'shiftDouble', 'shiftCopy'];
