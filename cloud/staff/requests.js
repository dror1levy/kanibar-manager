// Requests and suggestions (owner, 2026-12-18), from the Puff&Go shop's inbox (its requests.js), changed for the
// restaurant: two kinds, both written only by employees:
//   - a request ("בקשה"): work tools and other things that are not stock (a whiteboard, a new knife, aprons);
//   - an improvement suggestion ("הצעה לשיפור"): how the restaurant could work better.
// Everyone sees all of it, adds a note, and gives "+1" ("גם אני צריך", "גם אני בעד"). The owner, or an employee the
// owner made a manager, decides: a request is approved, then bought / arrived, or turned down; a suggestion put into
// practice or turned down. Nothing is deleted. Each keeps a log of who did what and when.
//
// One record each: {id, type: "tool"|"improve", what, note, status, asks: [{by, byKey, at, note}] (the first is who
// wrote it), log: [{kind, text, by, byKey, at}], by, byKey, at, changedAt}. Pure rules over a small store.

import { text, newId, keyOf, stamp, isBoss, person } from './common.js';

export const TYPES = ['tool', 'improve'];
export const TOOL_STATUS = ['new', 'approved', 'arrived', 'no'];
export const TOOL_TEXT = { new: 'חדשה', approved: 'אושרה', arrived: 'הגיע', no: 'לא אושרה' };
export const IMPROVE_STATUS = ['open', 'done', 'no'];
export const IMPROVE_TEXT = { open: 'פתוחה', done: 'יושמה', no: 'לא מתאים' };
const DONE = new Set(['arrived', 'done', 'no']);
const STATUS = { tool: TOOL_STATUS, improve: IMPROVE_STATUS };
const TEXT = { tool: TOOL_TEXT, improve: IMPROVE_TEXT };
const NEW_TEXT = { tool: 'בקשה חדשה', improve: 'הצעה חדשה לשיפור' };
const plusText = (type, n, note) => `+1, ${type === 'tool' ? 'גם אני צריך' : 'גם אני בעד'} (${n})${note ? `: ${note}` : ''}`;
/** Words compared loosely: the same thing written again is the same one. */
const same = (a) => a.toLowerCase().replace(/["'״׳.,!?\-]/g, ' ').replace(/\s+/g, ' ').trim();
const statusText = (r, s = r.status) => TEXT[r.type][s];

function summary(r, me) {
  const mine = keyOf(me);
  const last = (r.log ?? []).at(-1);
  const asks = r.asks ?? [];
  return {
    id: r.id, type: r.type, what: r.what, note: r.note ?? '', status: r.status, statusText: statusText(r), done: DONE.has(r.status),
    created: person(r, mine), changedAt: r.changedAt ?? r.at,
    last: last ? { kind: last.kind, text: last.text, ...person(last, mine) } : null,
    count: asks.length, lastAsk: asks.at(-1)?.at ?? r.at, plussed: asks.some((x) => x.byKey === mine),
  };
}

/** One with all its log and "+1"s, newest first. */
export function view(r, me) {
  const mine = keyOf(me);
  return {
    ...summary(r, me),
    log: [...(r.log ?? [])].reverse().map((x) => ({ kind: x.kind, text: x.text, ...person(x, mine) })),
    asks: [...(r.asks ?? [])].reverse().map((x) => ({ note: x.note ?? '', ...person(x, mine) })),
    canDecide: isBoss(me),
  };
}

/** Open first, the most asked for first, then the last asked for; the done ones after, newest first. */
const sort = (a, b) => a.done - b.done || (a.done ? b.changedAt - a.changedAt : b.count - a.count || b.lastAsk - a.lastAsk);

/**
 * The ops, over [store]: {all() → records, get(id) → record|null, update(id, change(record)) (in one transaction; a
 * new one when there is none)}. [notify](title, body) tells the owner, when there is a way to.
 */
export function requestOps(store, notify = async () => {}) {
  const known = async (id) => {
    const r = await store.get(text(id, 40));
    if (!r || !TYPES.includes(r.type)) throw new Error('unknown request');
    return r;
  };
  const fresh = async (me, id) => ({ request: view(await store.get(id), me) });
  const log = (r, me, kind, line) => {
    const s = stamp(me);
    r.log = [...(r.log ?? []), { kind, text: line, ...s }].slice(-200);
    r.changedAt = s.at;
  };

  return {
    /** Both lists, and the last change someone else made (the red dot). */
    async requests(me) {
      const all = (await store.all()).filter((r) => TYPES.includes(r.type));
      const of = (type) => all.filter((r) => r.type === type).map((r) => summary(r, me)).sort(sort);
      const theirs = all.flatMap((r) => (r.log ?? []).filter((x) => x.byKey !== keyOf(me)).map((x) => x.at ?? 0));
      return { tools: of('tool'), improves: of('improve'), news: theirs.length ? { at: Math.max(...theirs) } : null,
        me: { name: me.name, owner: !!me.owner, boss: isBoss(me) } };
    },

    async request(me, b) {
      return fresh(me, (await known(b.id)).id);
    },

    /**
     * A new one ({type, what, note}: an employee only), or its words changed ({id, what, note}: who wrote it, or the
     * owner / a manager). One still open with the same words gets another "+1" instead ({merged: true}).
     */
    async requestSave(me, b) {
      const ex = b.id ? await known(b.id) : null;
      if (!ex && me.owner) throw new Error('employees only');
      if (ex && ex.byKey !== keyOf(me) && !isBoss(me)) throw new Error('not yours');
      const type = ex?.type ?? (TYPES.includes(b.type) ? b.type : null);
      if (!type) throw new Error('bad type');
      const what = text(b.what, 160);
      if (!what) throw new Error('no what');
      const note = text(b.note, 300);
      if (!ex) {
        const twin = (await store.all()).find((r) => r.type === type && !DONE.has(r.status) && same(r.what ?? '') === same(what));
        if (twin) {
          await store.update(twin.id, (r) => {
            if ((r.asks ?? []).some((x) => x.byKey === keyOf(me))) return;
            r.asks = [...(r.asks ?? []), { ...stamp(me), note }].slice(-500);
            log(r, me, 'plus', plusText(type, r.asks.length, note));
          });
          return { ...(await fresh(me, twin.id)), merged: true };
        }
      }
      const id = ex?.id ?? newId(type === 'tool' ? 'q' : 'e');
      await store.update(id, (r) => {
        if (!ex) {
          Object.assign(r, { id, type, status: type === 'tool' ? 'new' : 'open', ...stamp(me), what, note, asks: [{ ...stamp(me), note: '' }] });
          log(r, me, 'new', `${type === 'tool' ? 'בקשה חדשה' : 'הצעה חדשה'}: ${what}`);
          return;
        }
        const words = [];
        if (r.what !== what) words.push('מה');
        if ((r.note ?? '') !== note) words.push('הערה');
        if (!words.length) return;
        Object.assign(r, { what, note });
        log(r, me, 'edit', `עודכנו הפרטים: ${words.join(', ')}`);
      });
      if (!ex) await notify(NEW_TEXT[type], `${me.name}: ${what}`);
      return fresh(me, id);
    },

    /** Where it stands ({id, status, note}): the owner or a manager; any step, forward or back. */
    async requestStatus(me, b) {
      if (!isBoss(me)) throw new Error('boss only');
      const r0 = await known(b.id);
      if (!STATUS[r0.type].includes(b.status)) throw new Error('bad status');
      const note = text(b.note, 300);
      await store.update(r0.id, (r) => {
        if (r.status === b.status && !note) return;
        const line = r.status === b.status ? note : `${statusText(r, b.status)}${note ? `: ${note}` : ''}`;
        r.status = b.status;
        log(r, me, 'status', line);
      });
      return fresh(me, r0.id);
    },

    /** A note ({id, note}): anyone. */
    async requestNote(me, b) {
      const note = text(b.note, 300);
      if (!note) throw new Error('no note');
      const r0 = await known(b.id);
      await store.update(r0.id, (r) => log(r, me, 'note', note));
      return fresh(me, r0.id);
    },

    /** "+1" ({id, note}): once a person, while it is open. */
    async requestPlus(me, b) {
      const r0 = await known(b.id);
      if (DONE.has(r0.status)) throw new Error('closed');
      const note = text(b.note, 160);
      await store.update(r0.id, (r) => {
        if ((r.asks ?? []).some((x) => x.byKey === keyOf(me))) return;
        r.asks = [...(r.asks ?? []), { ...stamp(me), note }].slice(-500);
        log(r, me, 'plus', plusText(r.type, r.asks.length, note));
      });
      return fresh(me, r0.id);
    },
  };
}

export const REQUEST_OPS = ['requests', 'request', 'requestSave', 'requestStatus', 'requestNote', 'requestPlus'];
