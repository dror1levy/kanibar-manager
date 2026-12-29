// deno test --no-check cloud/staff/ids.test.js
// An employee's key opens the app as them: no answer to another employee may hold one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorOut, isId, publicId } from './ids.js';
import { memoryStore } from './common.js';
import { memoryShifts, shiftOps } from './shifts.js';
import { taskOps } from './tasks.js';
import { requestOps } from './requests.js';
import { memoryCatalog, stockOps } from './stock.js';

const noa = { owner: false, name: 'נועה', key: 'k-noa-00000000000000' };
const avi = { owner: false, name: 'אבי', key: 'k-avi-00000000000000' };
const rona = { owner: false, name: 'רונה', key: 'k-rona-0000000000000', role: 'manager' };
const owner = { owner: true, name: 'בעלים', key: null };
const PEOPLE = [noa, avi, rona, { key: 'owner', name: 'בעלים' }].map(({ key, name }) => ({ key, name }));
const KEYS = [noa.key, avi.key, rona.key];
const clean = (r) => { for (const k of KEYS) assert.ok(!JSON.stringify(r).includes(k), 'a key in an answer'); return r; };
const setup = (weeks = {}) => ({
  ...shiftOps(memoryShifts(weeks, PEOPLE), undefined, publicId),
  ...taskOps(memoryStore({}, { people: () => Promise.resolve(PEOPLE) }), undefined, publicId),
  ...requestOps(memoryStore()), ...stockOps(memoryCatalog(), memoryStore()),
});

test('no answer to an employee or a manager holds a key', async () => {
  const ops = setup();
  for (const me of [noa, rona]) {
    const { shifts } = clean(await ops.shifts(me));
    const him = shifts.people.find((p) => p.name === 'אבי').key;
    clean(await ops.shiftPut(me, { day: 1, slot: 'evening', person: him, role: 'kitchen' }));
    clean(await ops.shiftDouble(me, { day: 2, person: him, role: 'service' }));
    clean(await ops.shiftOff(me, { day: 1, slot: 'evening', person: him }));
    const t = clean(await ops.tasks(me));
    clean(await ops.taskSave(me, { what: 'לנקות', for: { kind: 'person', key: t.people.find((p) => p.name === 'אבי').key } }));
    const q = clean(await ops.requestSave(me, { type: 'tool', what: 'סכין' }));
    clean(await ops.requestPlus(avi, { id: q.request.id }));
    clean(await ops.requests(me));
    clean(await ops.shortage(me, { text: 'מלח' }));
    clean(await ops.stock(me));
  }
});

test('the id the page was given finds the same person, and what is kept is still the key', async () => {
  const weeks = {}, ops = setup(weeks);
  const id = publicId(avi.key);
  let r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: id, role: 'kitchen' });
  assert.equal(Object.values(weeks)[0].cells['1-evening'].staff[0].key, avi.key);
  assert.equal(r.shifts.days[1].slots.evening.staff[0].key, id);
  // Changed, not put in twice; and by the key itself, as a page opened before this change sends it.
  r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: id, role: 'service' });
  r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, note: 'מאחר' });
  assert.deepEqual(r.shifts.days[1].slots.evening.staff.map((p) => [p.name, p.role, p.note]), [['אבי', 'service', 'מאחר']]);
  assert.equal((await ops.shifts(avi)).shifts.days[1].slots.evening.staff[0].mine, true);
  r = await ops.shiftOff(noa, { day: 1, slot: 'evening', person: id });
  assert.equal(r.shifts.empty, true);
  r = await ops.shiftDouble(noa, { day: 2, person: id, role: 'service' });
  r = await ops.shiftDouble(noa, { day: 2, person: id, off: true });
  assert.equal(r.shifts.empty, true);
  await ops.taskSave(noa, { what: 'לסגור', for: { kind: 'person', key: id } });
  assert.equal((await ops.tasks(avi)).open[0].forMe, true);
  assert.equal((await ops.tasks(noa)).open[0].forMe, false);
});

test('taking someone\'s place, and a double shift over someone, by the ids of the page', async () => {
  for (const id of [publicId, (k) => k]) {
    const ops = setup();
    await ops.shiftPut(noa, { day: 1, slot: 'evening', person: id(avi.key), role: 'kitchen', from: '18:00' });
    let r = clean(await ops.shiftPut(noa, { day: 1, slot: 'evening', person: id(noa.key), instead: id(avi.key) }));
    assert.deepEqual(r.shifts.days[1].slots.evening.staff.map((p) => [p.name, p.role, p.from]), [['נועה', 'kitchen', '18:00']]);
    await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'evening', person: id(rona.key), instead: id(avi.key) }), /shift changed/);
    r = clean(await ops.shiftPut(noa, { day: 1, slot: 'evening', person: id(noa.key), instead: id(noa.key), note: 'כאן' }));
    assert.deepEqual(r.shifts.days[1].slots.evening.staff.map((p) => [p.name, p.note]), [['נועה', 'כאן']]);
    r = clean(await ops.shiftDouble(noa, { day: 1, person: id(avi.key), role: 'kitchen', over: [id(noa.key)] }));
    assert.deepEqual(['morning', 'evening'].map((x) => r.shifts.days[1].slots[x].staff.map((p) => p.name)), [['אבי'], ['אבי']]);
  }
});

test('the owner still gets the keys (the wages tab links hours by them)', async () => {
  const ops = setup();
  const r = await ops.shiftPut(owner, { day: 1, slot: 'morning', person: avi.key, role: 'kitchen' });
  assert.equal(r.shifts.days[1].slots.morning.staff[0].key, avi.key);
});

test('an id is not the key, is steady, and the owner stays "owner"', () => {
  assert.equal(publicId(avi.key), publicId(avi.key));
  assert.notEqual(publicId(avi.key), publicId(noa.key));
  assert.ok(!publicId(avi.key).includes(avi.key.slice(0, 8)));
  assert.equal(publicId('owner'), 'owner');
});

test('ids that are not ids, and errors that are not the rules\' own', () => {
  for (const bad of ['a/b', 'x/../employees/y', '', 'א', 5, null, {}, 'a'.repeat(41)]) assert.equal(isId(bad), false);
  assert.equal(isId('2026-12-13'), true);
  assert.equal(errorOut(new Error('not yours')), 'not yours');
  assert.equal(errorOut(Object.assign(new Error('5 NOT_FOUND: employees/k-avi'), { code: 5 })), 'server error');
  assert.equal(errorOut(new Error('No document to update: employees/k-avi')), 'server error');
  assert.equal(errorOut(new TypeError('x is undefined')), 'server error');
});
