// The employees and their personal links. Two things are kept apart: the link's key, which opens the app, and the person, who
// is the same one after their link is replaced. Everything written about someone (shifts, tasks, requests, and the wages in
// the admin app) goes by the person, so a new link changes none of it.
//
// One record a link, under its key: {name, active, role, person (the key of their first link; absent when this is it),
// replaced (true: another link took its place, and this one never opens the app again)}. Pure rules over a small store.

import { text } from './common.js';

/** A manager decides on requests and closes shortages; a cook and a waiter (owner, 2026-12-29) are named as in a shift (shifts.js). */
const ROLES = ['manager', 'kitchen', 'service'];
const roleIn = (r) => (ROLES.includes(r) ? r : null);
const works = (e) => !!e && !e.replaced && e.active !== false;
const personOf = (e) => e.person ?? e.key;

/** Who opens the app with [key], or null: `key` in the answer is the person, as everything is written by. */
export async function signedIn(store, key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(key)) return null;
  const e = await store.get(key);
  return works(e) ? { owner: false, name: e.name, key: personOf({ ...e, key }), role: roleIn(e.role) } : null;
}
/** The active employees, by person. */
export const activePeople = async (store) => (await store.all()).filter(works).map((e) => ({ key: personOf(e), name: e.name }));

/**
 * The owner's ops, over [store]: {all() → records with their key, get(key) → record|null, add(key, record), set(key, fields),
 * replace(old, change(record) → {was, now}, key) (one transaction: [was] over the old, [now] under the new key)}. [newKey]() makes a key.
 */
export function employeeOps(store, newKey) {
  const list = async () => ({
    employees: (await store.all()).filter((e) => !e.replaced)
      .map((e) => ({ key: e.key, person: personOf(e), name: e.name, active: e.active !== false, role: roleIn(e.role), at: e.at ?? null }))
      .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name, 'he')),
  });
  /** Only a link that is in use: one that was replaced is never turned on again. */
  const known = async (v) => {
    const key = text(v, 100);
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(key)) throw new Error('bad employee');
    const e = await store.get(key);
    if (!e || e.replaced) throw new Error('unknown employee');
    return key;
  };
  return {
    async employees() { return list(); },
    /** A new employee's personal key: it is their link. */
    async hire(me, b) {
      const name = text(b.name, 40);
      if (!name) throw new Error('no name');
      const key = newKey();
      await store.add(key, { name, active: true, role: roleIn(b.role) });
      return { key, ...(await list()) };
    },
    /** Turns an employee's link off ({key}), or on again ({key, active: true}). */
    async revoke(me, b) {
      await store.set(await known(b.key), { active: b.active === true });
      return list();
    },
    /** An employee's role ({key, role: "manager" | "kitchen" | "service" | null}). */
    async role(me, b) {
      await store.set(await known(b.key), { role: roleIn(b.role) });
      return list();
    },
    /** A new link for the same person ({key}); the one they had stops working at once. */
    async relink(me, b) {
      const old = await known(b.key), key = newKey();
      await store.replace(old, (e) => {
        if (!e || e.replaced) throw new Error('unknown employee');
        return { was: { active: false, replaced: true }, now: { name: e.name, active: e.active !== false, role: roleIn(e.role), person: e.person ?? old } };
      }, key);
      return { key, ...(await list()) };
    },
  };
}

/** A store in memory, for the tests. */
export function memoryEmployees(saved = {}) {
  return {
    async all() { return Object.entries(saved).map(([key, e]) => ({ ...e, key })); },
    async get(key) { return saved[key] ? { ...saved[key] } : null; },
    async add(key, e) { saved[key] = { ...e }; },
    async set(key, fields) { Object.assign(saved[key], fields); },
    async replace(old, change, key) { const { was, now } = change(saved[old]); Object.assign(saved[old], was); saved[key] = { ...now }; },
  };
}
