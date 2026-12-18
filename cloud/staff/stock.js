// Shortages (owner, 2026-12-18), in place of the Puff&Go shop's stock reports (index.js there): an employee finds a
// product by typing or by voice and reports it is running low or out; no barcodes. The products are the restaurant's,
// from the admin app (the product lines read from the invoices, by the owner's names, without "not a product"),
// sent here by the owner's sign-in ("catalogSync"): names and suppliers only, no prices or invoices. Something not on
// the list is reported in free words.
//
// The owner, or an employee the owner made a manager, marks a shortage ordered and then done; the one who reported
// it (or the owner) withdraws it while it is open. Two reports of the same product while it is open are one: the
// later one updates it and is written down as another reporter.
//
// Records: the catalog, {products: [{id, name, sup}], learned: {id: [words]}, at}; one record a shortage, {id, pid,
// name, sup, level: "low"|"out", note, status: "open"|"ordered"|"done"|"cancelled", by, byKey, at, also: [{by,
// byKey, at}], log: [{text, by, byKey, at}], changedAt}. Pure rules over small stores.

import { text, newId, keyOf, stamp, isBoss, person } from './common.js';

export const LEVELS = ['low', 'out'];
export const LEVEL_TEXT = { low: 'לקראת סיום', out: 'נגמר' };
export const STATUS = ['open', 'ordered', 'done'];
export const STATUS_TEXT = { open: 'פתוח', ordered: 'הוזמן', done: 'הגיע', cancelled: 'בוטל' };
/** Done or withdrawn ones are listed this long after. */
const KEEP = 3 * 864e5;
/** Words compared loosely: final letters, quotes and spaces don't matter. */
const FINAL = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
export const plain = (t) => String(t ?? '').toLowerCase().replace(/[ךםןףץ]/g, (c) => FINAL[c]).replace(/["'׳״`.,()\-]/g, '').replace(/\s+/g, ' ').trim();
/** A product's id: its name, loosely. The same name from two suppliers is one product. */
export const productId = (name) => 'p:' + plain(name).slice(0, 80);

function shortageOut(r, me) {
  const mine = keyOf(me);
  return {
    id: r.id, pid: r.pid ?? null, name: r.name, sup: r.sup ?? '', level: r.level, levelText: LEVEL_TEXT[r.level], note: r.note ?? '',
    status: r.status, statusText: STATUS_TEXT[r.status], created: person(r, mine), changedAt: r.changedAt ?? r.at,
    also: (r.also ?? []).map((x) => person(x, mine)),
    log: [...(r.log ?? [])].reverse().slice(0, 20).map((x) => ({ text: x.text, ...person(x, mine) })),
    canCancel: r.status === 'open' && (r.byKey === mine || isBoss(me)),
  };
}
const ORDER = { open: 0, ordered: 1, done: 2, cancelled: 3 };

/**
 * The ops, over [catalog] {get() → record|null, set(record)} and [store] {all(), get(id), update(id, change)}.
 * [notify](title, body) tells the owner, when there is a way to.
 */
export function stockOps(catalog, store, notify = async () => {}) {
  const products = async () => (await catalog.get())?.products ?? [];
  const list = async (me) => {
    const now = Date.now();
    const all = (await store.all()).filter((r) => r.status === 'open' || r.status === 'ordered' || now - (r.changedAt ?? r.at ?? 0) < KEEP);
    return all.map((r) => shortageOut(r, me)).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.changedAt - a.changedAt);
  };
  const known = async (id) => {
    const r = await store.get(text(id, 40));
    if (!r) throw new Error('unknown shortage');
    return r;
  };
  const log = (r, me, line) => {
    const s = stamp(me);
    r.log = [...(r.log ?? []), { text: line, ...s }].slice(-50);
    r.changedAt = s.at;
  };

  return {
    /** The products to find, and the shortages: open and ordered, and those done or withdrawn lately. */
    async stock(me) {
      const c = await catalog.get();
      const learned = c?.learned ?? {};
      return {
        products: (c?.products ?? []).map((p) => ({ ...p, learned: learned[p.id] ?? [] })),
        shortages: await list(me), at: c?.at ?? null,
        me: { name: me.name, owner: !!me.owner, boss: isBoss(me) },
      };
    },

    /** A product ({pid}) or free words ({text}) is running low or out ({level, note}). */
    async shortage(me, b) {
      const level = LEVELS.includes(b.level) ? b.level : 'low';
      const note = text(b.note, 200);
      let pid = text(b.pid, 100) || null, name = text(b.text, 80), sup = '';
      if (pid) {
        const p = (await products()).find((x) => x.id === pid);
        if (!p) throw new Error('unknown product');
        name = p.name; sup = p.sup ?? '';
      }
      if (!name) throw new Error('no product');
      const twin = (await store.all()).find((r) => (r.status === 'open' || r.status === 'ordered')
        && (pid ? r.pid === pid : !r.pid && plain(r.name) === plain(name)));
      if (twin) {
        await store.update(twin.id, (r) => {
          r.level = level;
          if (note) r.note = note;
          if (r.byKey !== keyOf(me) && !(r.also ?? []).some((x) => x.byKey === keyOf(me))) r.also = [...(r.also ?? []), stamp(me)].slice(-20);
          log(r, me, `דיווח שוב: ${LEVEL_TEXT[level]}${note ? `: ${note}` : ''}`);
        });
        return { shortage: shortageOut(await store.get(twin.id), me), shortages: await list(me), merged: true };
      }
      const id = newId('s');
      await store.update(id, (r) => {
        Object.assign(r, { id, pid, name, sup, level, note, status: 'open', also: [], ...stamp(me) });
        log(r, me, `${LEVEL_TEXT[level]}${note ? `: ${note}` : ''}`);
      });
      await notify(`${LEVEL_TEXT[level]}: ${name}`, `דווח על ידי ${me.name}`);
      return { shortage: shortageOut(await store.get(id), me), shortages: await list(me) };
    },

    /** Ordered, done, or open again ({id, status}): the owner or a manager. */
    async shortageStatus(me, b) {
      if (!isBoss(me)) throw new Error('boss only');
      if (!STATUS.includes(b.status)) throw new Error('bad status');
      const r0 = await known(b.id);
      await store.update(r0.id, (r) => {
        if (r.status === b.status) return;
        r.status = b.status;
        log(r, me, STATUS_TEXT[b.status]);
      });
      return { shortages: await list(me) };
    },

    /** Withdrawn ({id}): by who reported it, or the owner / a manager, while it is open (it was not running out). */
    async shortageCancel(me, b) {
      const r0 = await known(b.id);
      if (r0.byKey !== keyOf(me) && !isBoss(me)) throw new Error('not yours');
      if (r0.status !== 'open') throw new Error('already ordered');
      await store.update(r0.id, (r) => { r.status = 'cancelled'; log(r, me, 'בוטל'); });
      return { shortages: await list(me) };
    },

    /** What someone typed or said before finding this product ({pid, text}): it is found by it next time. */
    async productAlias(me, b) {
      const pid = text(b.pid, 100), words = text(b.text, 40);
      if (plain(words).length < 2) return {};
      const c = await catalog.get();
      const p = c?.products?.find((x) => x.id === pid);
      if (!p) throw new Error('unknown product');
      const learned = c.learned ?? {};
      const known = plain([p.name, ...(learned[pid] ?? [])].join(' '));
      if (known.includes(plain(words))) return {};
      learned[pid] = [...(learned[pid] ?? []), words].slice(-10);
      await catalog.set({ ...c, learned });
      return {};
    },

    // --- the owner only (the admin app's sign-in) -------------------------------------------------------------

    /**
     * The products from the admin app ({products: [{name, sup}]}, at most 3000): the list is replaced; what was
     * learned for a product that is still there is kept. Returns how many.
     */
    async catalogSync(me, b) {
      if (!me.owner) throw new Error('owner only');
      const byId = new Map();
      for (const x of (Array.isArray(b.products) ? b.products : []).slice(0, 3000)) {
        const name = text(x?.name, 80);
        if (plain(name).length < 2) continue;
        const id = productId(name);
        const sup = text(x?.sup, 60);
        const was = byId.get(id);
        if (!was) byId.set(id, { id, name, sup });
        else if (sup && !was.sup.split(', ').includes(sup)) was.sup = was.sup ? `${was.sup}, ${sup}` : sup;
      }
      const old = await catalog.get();
      const learned = Object.fromEntries(Object.entries(old?.learned ?? {}).filter(([k]) => byId.has(k)));
      const list = [...byId.values()].sort((a, b2) => a.name.localeCompare(b2.name, 'he'));
      await catalog.set({ products: list, learned, at: Date.now() });
      return { count: list.length };
    },
  };
}

/** A catalog in memory: for the tests and for trying the page locally. */
export function memoryCatalog(saved = { rec: null }) {
  return {
    async get() { return saved.rec ? structuredClone(saved.rec) : null; },
    async set(rec) { saved.rec = structuredClone(rec); },
  };
}

export const STOCK_OPS = ['stock', 'shortage', 'shortageStatus', 'shortageCancel', 'productAlias'];
