// Tasks, from the Puff&Go shop's employees' app as they are (its tasks.js; owner there, 2026-12-17): the "משימות" of the employees' home tab, next to what the page itself
// finds to handle. Anyone (the employees and the owner) writes a task and marks one done; a task is
// for everyone, for one person, or for a shift (morning / evening), and may have a day it is due by.
// Done keeps who and when, and can be undone (a mistake). Only who wrote a task, or the owner, edits
// or removes it. Nothing repeats: each task is once (owner, 2026-12-17).
//
// One record each: {id, what, note, for: {kind: "all"|"person"|"shift", key, name, slot}, due:
// "YYYY-MM-DD"|null, done: {by, byKey, at}|null, removed: {by, byKey, at}|null, by, byKey, at, changedAt}.
// Pure rules over a small store (Firestore in index.js, memory in a local test).

import { israel, meant, shownAs } from './common.js';

export const SLOTS = ['morning', 'evening'];
const SLOT_TEXT = { morning: 'בוקר', evening: 'ערב' };
/** Done tasks are listed this long after; the list shows those of today. */
const KEEP_DONE = 2 * 864e5;

const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const keyOf = (me) => me.key ?? 'owner';
const stamp = (me) => ({ by: me.name, byKey: keyOf(me), at: Date.now() });
const isOwner = (me) => !!me.owner || me.role === 'manager';
const person = (x, mine) => ({ name: x.by, at: x.at, mine: x.byKey === mine });

/** Who a task is for, in words. */
export function forText(f) {
  if (f?.kind === 'person') return f.name;
  if (f?.kind === 'shift') return `משמרת ${SLOT_TEXT[f.slot]}`;
  return 'לכולם';
}

/** A task as the page shows it, on [today] (Israel's date). */
export function view(r, me, today, idOf = (k) => k) {
  const mine = keyOf(me);
  const f = r.for ?? { kind: 'all' };
  return {
    id: r.id, what: r.what, note: r.note ?? '',
    for: f.key ? { ...f, key: shownAs(me, idOf)(f.key) } : f, forText: forText(f), forMe: f.kind === 'person' && f.key === mine,
    due: r.due ?? null, late: !r.done && !!r.due && r.due < today, today: !r.done && r.due === today,
    done: r.done ? person(r.done, mine) : null,
    created: person(r, mine),
    canEdit: r.byKey === mine || isOwner(me),
  };
}

/** Open: the late first, then by the day due (none last), then the oldest. Done: the last done first. */
const openSort = (a, b) => b.late - a.late || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.created.at - b.created.at;

/**
 * The ops, over [store]: {all() → records, get(id) → record|null, update(id, change(record)) (in one
 * transaction; a new one when there is none), people() → [{key, name}] (who a task may be for)}. [idOf](key): the id a person is shown by.
 */
export function taskOps(store, clock = () => israel(), idOf = (k) => k) {
  const known = async (id) => {
    const r = await store.get(text(id, 40));
    if (!r || r.removed) throw new Error('unknown task');
    return r;
  };
  const list = async (me) => {
    const today = clock().date, now = Date.now();
    const all = (await store.all()).filter((r) => r.what && !r.removed);
    const open = all.filter((r) => !r.done).map((r) => view(r, me, today, idOf)).sort(openSort);
    // Done today (by Israel's date), the last first.
    const done = all.filter((r) => r.done && now - r.done.at < KEEP_DONE && israel(r.done.at).date === today)
      .map((r) => view(r, me, today, idOf)).sort((a, b) => b.done.at - a.done.at);
    return { open, done, today };
  };
  const forOf = async (f) => {
    if (!f || f.kind === 'all' || !f.kind) return { kind: 'all' };
    if (f.kind === 'shift') {
      if (!SLOTS.includes(f.slot)) throw new Error('bad shift');
      return { kind: 'shift', slot: f.slot };
    }
    if (f.kind === 'person') {
      const p = meant(await store.people(), f.key, idOf);
      if (!p) throw new Error('unknown person');
      return { kind: 'person', key: p.key, name: p.name };
    }
    throw new Error('bad for');
  };
  const mayEdit = (me, r) => { if (r.byKey !== keyOf(me) && !isOwner(me)) throw new Error('not yours'); };

  return {
    /** The open tasks and those done today ({open, done, today}), and who a task may be for. */
    async tasks(me) {
      const [l, people] = await Promise.all([list(me), store.people()]);
      return { ...l, people: people.map((p) => ({ key: shownAs(me, idOf)(p.key), name: p.name, me: p.key === keyOf(me) })) };
    },

    /** A new task ({what, note, for, due}), or one changed ({id, ...}: who wrote it, or the owner). */
    async taskSave(me, b) {
      const ex = b.id ? await known(b.id) : null;
      if (ex) mayEdit(me, ex);
      const what = text(b.what, 160);
      if (!what) throw new Error('no what');
      const note = text(b.note, 300);
      const due = b.due == null || b.due === '' ? null : isDate(b.due) ? b.due : undefined;
      if (due === undefined) throw new Error('bad date');
      const f = await forOf(b.for);
      const id = ex?.id ?? newId();
      await store.update(id, (r) => {
        if (!ex) Object.assign(r, { id, done: null, removed: null, ...stamp(me) });
        Object.assign(r, { what, note, for: f, due, changedAt: Date.now() });
      });
      return list(me);
    },

    /** Done, or not done after all ({id, done}). */
    async taskDone(me, b) {
      const r0 = await known(b.id);
      await store.update(r0.id, (r) => {
        r.done = b.done === false ? null : r.done ?? stamp(me);
        r.changedAt = Date.now();
      });
      return list(me);
    },

    /** Taken off the list ({id}: who wrote it, or the owner). It is kept, marked removed. */
    async taskRemove(me, b) {
      const r0 = await known(b.id);
      mayEdit(me, r0);
      await store.update(r0.id, (r) => { r.removed = stamp(me); r.changedAt = Date.now(); });
      return list(me);
    },
  };
}

/** A store in memory: for the tests and for trying the page locally. */
export function memoryTasks(saved = {}, people = [], keep = () => {}) {
  return {
    async all() { return Object.values(saved).map((r) => structuredClone(r)); },
    async get(id) { return saved[id] ? structuredClone(saved[id]) : null; },
    async update(id, change) {
      const rec = structuredClone(saved[id] ?? { id });
      const out = change(rec);
      saved[id] = { ...rec, id };
      keep();
      return out;
    },
    async people() { return structuredClone(people); },
  };
}

export const TASK_OPS = ['tasks', 'taskSave', 'taskDone', 'taskRemove'];
