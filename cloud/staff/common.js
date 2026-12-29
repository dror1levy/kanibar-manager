// Small helpers shared by the employees' app's rules (shifts.js, requests.js, tasks.js, stock.js).

export const TZ = 'Asia/Jerusalem';
/** Israel's date ("2026-12-18") and minutes since midnight, at [ms]. */
export function israel(ms = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms));
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: +g('hour') * 60 + +g('minute') };
}

/** A string, trimmed and cut to [max]; anything else ''. */
export const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
export const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Who someone is in the records: an employee's key, or "owner" for the owner's Google sign-in. */
export const keyOf = (me) => me.key ?? 'owner';
export const stamp = (me) => ({ by: me.name, byKey: keyOf(me), at: Date.now() });
/** The owner, or an employee the owner made a manager: they decide on requests and close shortages. */
export const isBoss = (me) => !!me.owner || me.role === 'manager';
/**
 * How a person is named to [me]: the owner's calls get the key itself (the admin app needs it), everyone else the id
 * [idOf] makes of it, because a key is a sign-in.
 */
export const shownAs = (me, idOf) => (me.owner ? (k) => k : idOf);
/** The one of [list] that [asked] means, by the id the page was given or by the key. */
export const meant = (list, asked, idOf) => list.find((x) => x.key === asked || idOf(x.key) === asked);
export const person = (x, mine) => ({ name: x.by, at: x.at, mine: x.byKey === mine });

/** A store of records by id, in memory: for the tests and for trying the page locally. */
export function memoryStore(saved = {}, extra = {}) {
  return {
    async all() { return Object.values(saved).map((r) => structuredClone(r)); },
    async get(id) { return saved[id] ? structuredClone(saved[id]) : null; },
    async update(id, change) {
      const rec = structuredClone(saved[id] ?? { id });
      const out = change(rec);
      saved[id] = { ...rec, id };
      return out;
    },
    ...extra,
  };
}
