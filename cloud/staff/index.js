// The server of Kanibar's employees' app (staff/ on the site), from the Puff&Go shop's (cloud/stock/index.js there):
// shifts, tasks, requests and suggestions, and shortages. Data in Firestore, in the restaurant's own project.
//
// Every request is POST {op, ...} and says who is asking:
//   - the owner: the Google sign-in of the admin app ("Authorization: Bearer"), checked with Google: issued to the
//     admin app's OAuth client (env CLIENT_ID), for the Google account in env OWNER_EMAIL. Everything, and the
//     owner's own ops: the employees' links and the products list.
//   - an employee: their personal key (made by the owner, "hire"), as "x-key". The employees' ops. An employee
//     the owner made a manager ("role": "manager") also decides on requests and closes shortages.
// No money, prices or invoices are kept here: names of products and suppliers only.
import functions from '@google-cloud/functions-framework';
import { Firestore, FieldValue } from '@google-cloud/firestore';
import { randomBytes } from 'node:crypto';
import { text } from './common.js';
import { errorOut, isId, publicId } from './ids.js';
import { shiftOps, SHIFT_OPS } from './shifts.js';
import { requestOps, REQUEST_OPS } from './requests.js';
import { taskOps, TASK_OPS } from './tasks.js';
import { stockOps, STOCK_OPS } from './stock.js';

const db = new Firestore();
const CLIENT_ID = (process.env.CLIENT_ID ?? '').trim();
const OWNER_EMAIL = (process.env.OWNER_EMAIL ?? '').trim().toLowerCase();
const ORIGINS = (process.env.ORIGINS ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const OWNER_NAME = 'בעלים';
/** An employee's role: a manager decides on requests and closes shortages; a cook and a waiter (owner, 2026-12-29) are named as in a shift (shifts.js). */
const ROLES = ['manager', 'kitchen', 'service'];
const roleIn = (r) => (ROLES.includes(r) ? r : null);

// --- who is asking -------------------------------------------------------------------------------------------
const signIns = new Map(); // token -> {owner, until}
/** True when [auth] is the owner's sign-in in the admin app (kept up to ten minutes, never past the token's end). */
async function isOwnerSignIn(auth) {
  const token = /^Bearer ([\w.~+/=-]{20,4096})$/.exec(auth ?? '')?.[1];
  if (!token || !OWNER_EMAIL || !CLIENT_ID) return false;
  const known = signIns.get(token);
  if (known && known.until > Date.now()) return known.owner;
  let owner = false, seconds = 60;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const info = await r.json();
      seconds = Math.max(0, Math.min(+info.expires_in || 0, 600));
      if ((info.aud === CLIENT_ID || info.azp === CLIENT_ID) && seconds > 0) {
        // The admin app signs in with drive.file, which can read whose account it is.
        const a = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
          { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10000) });
        if (a.ok) owner = String((await a.json()).user?.emailAddress ?? '').trim().toLowerCase() === OWNER_EMAIL;
      }
    }
  } catch (e) {
    console.warn('sign-in check failed', e);
    return false; // not kept: Google may answer next time
  }
  if (signIns.size > 200) signIns.clear();
  signIns.set(token, { owner, until: Date.now() + seconds * 1000 });
  return owner;
}

/** {owner, name, key, role} or null. */
async function who(auth, key) {
  if (auth && await isOwnerSignIn(auth)) return { owner: true, name: OWNER_NAME, key: null, role: null };
  if (!key || key.length < 16 || key.length > 100 || !/^[A-Za-z0-9_-]+$/.test(key)) return null;
  const doc = await db.doc(`employees/${key}`).get();
  if (!doc.exists || doc.get('active') === false) return null;
  return { owner: false, name: doc.get('name'), key, role: roleIn(doc.get('role')) };
}

// --- stores --------------------------------------------------------------------------------------------------
/** Records by id in one collection, each change in a transaction. */
const collection = (name) => ({
  async all() { return (await db.collection(name).get()).docs.map((d) => d.data()); },
  async get(id) { if (!isId(id)) return null; const d = await db.doc(`${name}/${id}`).get(); return d.exists ? d.data() : null; },
  async update(id, change) {
    const ref = db.doc(`${name}/${id}`);
    return db.runTransaction(async (t) => {
      const d = await t.get(ref);
      const rec = d.exists ? d.data() : { id };
      const out = change(rec);
      t.set(ref, { ...rec, id });
      return out;
    });
  },
});
/** Who may be put in a shift or given a task: the active employees and the owner. */
async function people() {
  const staff = (await db.collection('employees').get()).docs.filter((d) => d.get('active') !== false).map((d) => ({ key: d.id, name: d.get('name') }));
  return [...staff, { key: 'owner', name: OWNER_NAME }];
}
const weeks = collection('shifts');
const CATALOG = db.doc('stock/catalog');

const ops = {
  ...shiftOps({ get: weeks.get, update: (week, change) => weeks.update(week, change), people }, undefined, publicId),
  ...requestOps(collection('requests')),
  ...taskOps({ ...collection('tasks'), people }, undefined, publicId),
  ...stockOps({ async get() { const d = await CATALOG.get(); return d.exists ? d.data() : null; }, async set(rec) { await CATALOG.set(rec); } },
    collection('shortages')),

  /** Who the page is for. */
  async me(me) {
    return { me: { name: me.name, owner: me.owner, role: me.role, boss: me.owner || me.role === 'manager' } };
  },

  // --- the owner only ---------------------------------------------------------------------------------------
  async employees() {
    const all = await db.collection('employees').get();
    return { employees: all.docs.map((d) => ({ key: d.id, name: d.get('name'), active: d.get('active') !== false, role: roleIn(d.get('role')), at: d.get('at')?.toMillis?.() ?? null }))
      .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name, 'he')) };
  },
  /** A new employee's personal key: it is their link. */
  async hire(me, b) {
    const name = text(b.name, 40);
    if (!name) throw new Error('no name');
    const key = randomBytes(18).toString('base64url');
    await db.doc(`employees/${key}`).set({ name, active: true, role: roleIn(b.role), at: FieldValue.serverTimestamp() });
    return { key, ...(await ops.employees()) };
  },
  /** Turns an employee's link off ({key}), or on again ({key, active: true}). */
  async revoke(me, b) {
    const key = text(b.key, 40).replace(/[^A-Za-z0-9_-]/g, '');
    if (!key) throw new Error('bad employee');
    await db.doc(`employees/${key}`).update({ active: b.active === true });
    return ops.employees();
  },
  /** An employee's role ({key, role: "manager" | "kitchen" | "service" | null}). */
  async role(me, b) {
    const key = text(b.key, 40).replace(/[^A-Za-z0-9_-]/g, '');
    if (!key) throw new Error('bad employee');
    await db.doc(`employees/${key}`).update({ role: roleIn(b.role) });
    return ops.employees();
  },
};

const EMPLOYEE_OPS = new Set(['me', ...SHIFT_OPS, ...REQUEST_OPS, ...TASK_OPS, ...STOCK_OPS]);

functions.http('staff', async (req, res) => {
  const origin = req.get('origin');
  if (origin && ORIGINS.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'content-type, x-key, authorization');
    res.set('Access-Control-Max-Age', '3600');
    return res.status(204).send('');
  }
  if (req.method !== 'POST') return res.status(405).send('');
  try {
    const me = await who(req.get('authorization'), req.get('x-key'));
    if (!me) return res.status(401).json({ error: 'unknown key' });
    const body = req.body ?? {};
    const op = Object.hasOwn(ops, body.op) ? ops[body.op] : null;
    if (!op || (!me.owner && !EMPLOYEE_OPS.has(body.op))) return res.status(403).json({ error: 'not allowed' });
    res.json(await op(me, body));
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: errorOut(e) });
  }
});
