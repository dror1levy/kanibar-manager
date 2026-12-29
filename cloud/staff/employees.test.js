// deno test --no-check cloud/staff/employees.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activePeople, employeeOps, memoryEmployees, signedIn } from './employees.js';
import { memoryStore } from './common.js';
import { memoryShifts, shiftOps } from './shifts.js';
import { taskOps } from './tasks.js';
import { publicId } from './ids.js';

const owner = { owner: true, name: 'בעלים', key: null };
const setup = (saved = {}) => {
  let n = 0;
  const store = memoryEmployees(saved);
  return { saved, store, ops: employeeOps(store, () => `key-${++n}-000000000000000`) };
};

test('a new link: the old one stops at once, and the person, name and role stay', async () => {
  const { store, ops } = setup();
  const { key: first } = await ops.hire(owner, { name: 'נועה', role: 'kitchen' });
  const before = await signedIn(store, first);
  const r = await ops.relink(owner, { key: first });
  assert.notEqual(r.key, first);
  assert.equal(await signedIn(store, first), null);
  assert.deepEqual(await signedIn(store, r.key), before);
  assert.deepEqual(r.employees.map((e) => [e.key, e.person, e.name, e.role, e.active]), [[r.key, first, 'נועה', 'kitchen', true]]);
  // And once more: still the same person, one in the list.
  const again = await ops.relink(owner, { key: r.key });
  assert.equal(await signedIn(store, r.key), null);
  assert.deepEqual(await signedIn(store, again.key), before);
  assert.deepEqual(await activePeople(store), [{ key: first, name: 'נועה' }]);
  assert.equal(again.employees.length, 1);
});

test('a replaced link cannot be turned on, changed or replaced again', async () => {
  const { store, ops } = setup();
  const { key: old } = await ops.hire(owner, { name: 'אבי' });
  await ops.relink(owner, { key: old });
  for (const [op, b] of [['revoke', { active: true }], ['role', { role: 'manager' }], ['relink', {}]]) await assert.rejects(ops[op](owner, { key: old, ...b }), /unknown employee/);
  assert.equal(await signedIn(store, old), null);
  for (const key of [undefined, 'x', 'a/b', 'nobody-00000000000000']) await assert.rejects(ops.relink(owner, { key }), /employee/);
});

test('turned off stays off with a new link; on again, only the new one works', async () => {
  const { store, ops } = setup();
  const { key: old } = await ops.hire(owner, { name: 'אבי' });
  await ops.revoke(owner, { key: old });
  const { key } = await ops.relink(owner, { key: old });
  assert.equal(await signedIn(store, key), null);
  await ops.revoke(owner, { key, active: true });
  assert.equal((await signedIn(store, key)).name, 'אבי');
  assert.equal(await signedIn(store, old), null);
});

test('shifts and tasks from before are still theirs, and the wages see the same person', async () => {
  const { store, ops } = setup();
  const { key: old } = await ops.hire(owner, { name: 'נועה' });
  const people = () => activePeople(store), weeks = {}, tasks = {};
  const work = { ...shiftOps({ ...memoryShifts(weeks), people }, undefined, publicId), ...taskOps(memoryStore(tasks, { people }), undefined, publicId) };
  const me = await signedIn(store, old);
  await work.shiftPut(me, { day: 1, slot: 'evening', person: publicId(old), role: 'kitchen' });
  await work.taskSave(me, { what: 'לסגור', for: { kind: 'person', key: publicId(old) } });
  const { key } = await ops.relink(owner, { key: old });
  const now = await signedIn(store, key);
  const cell = (r) => r.shifts.days[1].slots.evening.staff;
  assert.deepEqual(cell(await work.shifts(now)).map((p) => [p.name, p.mine]), [['נועה', true]]);
  const [t] = (await work.tasks(now)).open;
  assert.deepEqual([t.forMe, t.created.mine, t.canEdit], [true, true, true]);
  // The admin app's wages: the person in the list is the one in the shift, before and after.
  const [e] = (await ops.employees()).employees;
  assert.equal(e.person, cell(await work.shifts(owner))[0].key);
  // Changed, not put in twice.
  assert.equal(cell(await work.shiftPut(now, { day: 1, slot: 'evening', person: publicId(old), note: 'מאחר' })).length, 1);
  // Neither key is shown to an employee.
  for (const k of [old, key]) assert.ok(!JSON.stringify([await work.shifts(now), await work.tasks(now)]).includes(k));
});
