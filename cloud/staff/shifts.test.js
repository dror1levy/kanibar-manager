// deno test --no-check cloud/staff/shifts.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftOps, memoryShifts, weekOf, addDays } from './shifts.js';

const noa = { owner: false, name: 'נועה', key: 'k-noa-00000000000000' };
const avi = { owner: false, name: 'אבי', key: 'k-avi-00000000000000' };
const owner = { owner: true, name: 'בעלים', key: null };
const dan = { owner: false, name: 'דן', key: 'k-dan-00000000000000' };
const PEOPLE = [{ key: noa.key, name: 'נועה' }, { key: avi.key, name: 'אבי' }, { key: dan.key, name: 'דן' }, { key: 'owner', name: 'בעלים' }];
const TODAY = '2026-12-17'; // Thursday
const setup = (saved = {}, people = PEOPLE) => ({ saved, ops: shiftOps(memoryShifts(saved, people), () => ({ date: TODAY, minutes: 600 })) });
const slot = (r, day, s) => r.shifts.days[day].slots[s].staff;

test('a week: seven days open, the usual hours offered, today marked', async () => {
  const { ops } = setup();
  const r = await ops.shifts(noa);
  assert.equal(r.shifts.week, '2026-12-13');
  assert.equal(r.shifts.title, '13.12–19.12');
  assert.equal(r.shifts.days.length, 7);
  assert.equal(r.shifts.days[4].today, true);
  const hours = (s, role) => { const u = r.shifts.days[6].slots[s].usual[role]; return [u.from, u.to]; };
  assert.deepEqual([hours('morning', 'kitchen'), hours('morning', 'service')], [['10:30', '17:00'], ['11:00', '17:00']]);
  assert.deepEqual([hours('evening', 'kitchen'), hours('evening', 'service')], [['17:00', '23:30'], ['17:00', '23:00']]);
  assert.deepEqual(r.shifts.roles.filter((x) => x.main).map((x) => x.text), ['טבח', 'מלצר']);
  assert.equal(r.shifts.empty, true);
  assert.deepEqual(r.shifts.roles.map((x) => x.text), ['טבח', 'מלצר', 'שליח']);
  assert.equal(r.news, null);
});

test('several people in a shift, each in a role and with their own hours', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 1, slot: 'evening', person: noa.key, role: 'service' });
  const r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, role: 'kitchen', from: '17:30', to: '23:15' });
  assert.deepEqual(slot(r, 1, 'evening').map((p) => [p.name, p.roleText, p.from, p.to, p.mine]),
    [['אבי', 'טבח', '17:30', '23:15', false], ['נועה', 'מלצר', '17:00', '23:00', true]]);
  assert.deepEqual(r.shifts.log.map((x) => x.text), ['ערב שני: שיבוץ: אבי (טבח, 17:30–23:15)', 'ערב שני: שיבוץ: נועה (מלצר, 17:00–23:00)']);
});

test('a person changes role, hours or note in a shift; one role a shift', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 2, slot: 'morning', person: avi.key, role: 'kitchen' });
  let r = await ops.shiftPut(owner, { day: 2, slot: 'morning', person: avi.key, role: 'service', to: '15:00', note: 'מחליף את רון' });
  assert.deepEqual(slot(r, 2, 'morning').map((p) => [p.role, p.from, p.to, p.note]), [['service', '10:30', '15:00', 'מחליף את רון']]);
  assert.equal(r.shifts.log[0].text, 'בוקר שלישי: אבי: תפקיד: מלצר; שעות: 10:30–15:00; הערה: מחליף את רון');
  // Nothing new: nothing written.
  r = await ops.shiftPut(owner, { day: 2, slot: 'morning', person: avi.key });
  assert.equal(r.shifts.log.length, 2);
  // The same person a cook in another shift.
  r = await ops.shiftPut(noa, { day: 3, slot: 'morning', person: avi.key, role: 'kitchen' });
  assert.equal(slot(r, 3, 'morning')[0].role, 'kitchen');
});

test('what is refused', async () => {
  const { ops } = setup();
  await assert.rejects(ops.shiftPut(noa, { day: 7, slot: 'morning', person: noa.key, role: 'kitchen' }), /bad shift/);
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'night', person: noa.key, role: 'kitchen' }), /bad shift/);
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'morning', person: noa.key, role: 'chef' }), /bad role/);
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'morning', person: 'nobody', role: 'kitchen' }), /unknown person/);
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'morning', person: noa.key, role: 'kitchen', from: '25:00' }), /bad time/);
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'morning', person: noa.key, role: 'kitchen', from: '14:00', to: '12:00' }), /bad hours/);
  await assert.rejects(ops.shifts(noa, { week: '2028-01-01' }), /bad week/);
});

test('taken out of a shift; an empty shift is not kept', async () => {
  const { ops, saved } = setup();
  await ops.shiftPut(noa, { day: 0, slot: 'morning', person: noa.key, role: 'service' });
  const r = await ops.shiftOff(avi, { day: 0, slot: 'morning', person: noa.key });
  assert.deepEqual(slot(r, 0, 'morning'), []);
  assert.equal(r.shifts.log[0].text, 'בוקר ראשון: הסרה: נועה');
  assert.deepEqual(saved['2026-12-13'].cells, {});
  await ops.shiftOff(avi, { day: 0, slot: 'morning', person: noa.key });
  assert.equal(saved['2026-12-13'].log.length, 2);
});

test('a double shift: morning and evening of one day, and off both', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 5, slot: 'evening', person: noa.key, role: 'service', from: '18:00' });
  let r = await ops.shiftDouble(noa, { day: 5, person: noa.key, role: 'kitchen' });
  assert.deepEqual(slot(r, 5, 'morning').map((p) => [p.role, p.from, p.to]), [['kitchen', '10:30', '18:00']]);
  // Her own hours in the evening are kept; the role is the double shift's.
  assert.deepEqual(slot(r, 5, 'evening').map((p) => [p.role, p.from, p.to]), [['kitchen', '18:00', '23:00']]);
  assert.equal(r.shifts.log[0].text, 'משמרת כפולה שישי: שיבוץ: נועה (טבח)');
  r = await ops.shiftDouble(avi, { day: 5, person: noa.key, off: true });
  assert.equal(slot(r, 5, 'morning').length + slot(r, 5, 'evening').length, 0);
  assert.equal(r.shifts.log[0].text, 'משמרת כפולה שישי: הסרה: נועה');
});

test('last week copied, without one who left; the red dot is others\' changes', async () => {
  const { ops, saved } = setup();
  const last = addDays(weekOf(TODAY), -7);
  await ops.shiftPut(noa, { week: last, day: 1, slot: 'morning', person: noa.key, role: 'service' });
  await ops.shiftPut(noa, { week: last, day: 1, slot: 'evening', person: avi.key, role: 'kitchen' });
  await assert.rejects(ops.shiftCopy(noa, { week: addDays(TODAY, 14) }), /nothing to copy/);
  const { ops: later } = setup(saved, PEOPLE.filter((p) => p.key !== avi.key));
  const r = await later.shiftCopy(noa, {});
  assert.deepEqual(slot(r, 1, 'morning').map((p) => p.name), ['נועה']);
  assert.deepEqual(slot(r, 1, 'evening'), []);
  assert.equal(r.shifts.log[0].text, 'הסידור הועתק משבוע 6.12–12.12');
  assert.equal(r.news, null);
  assert.equal((await later.shifts(avi)).news.week, '2026-12-13');
});

test('someone put in the place of another keeps its role, hours and note', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 1, slot: 'morning', person: noa.key, role: 'kitchen', from: '11:30', note: 'הזמנה גדולה' });
  const r = await ops.shiftPut(noa, { day: 1, slot: 'morning', person: avi.key, instead: noa.key });
  assert.deepEqual(slot(r, 1, 'morning').map((p) => [p.name, p.role, p.from, p.to, p.note]), [['אבי', 'kitchen', '11:30', '17:00', 'הזמנה גדולה']]);
  assert.equal(r.shifts.log[0].text, 'בוקר שני: החלפה: אבי במקום נועה (טבח, 11:30–17:00)');
  // The one to replace is gone meanwhile: nothing saved.
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'morning', person: dan.key, instead: noa.key }), /shift changed/);
});

test('the change of hands is one hour, within a role', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 1, slot: 'morning', person: noa.key, role: 'kitchen', to: '16:00' });
  await ops.shiftPut(noa, { day: 1, slot: 'evening', person: dan.key, role: 'service' });
  let r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, role: 'kitchen' });
  assert.deepEqual(slot(r, 1, 'evening').map((p) => [p.role, p.from]), [['kitchen', '16:00'], ['service', '17:00']]);
  r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, from: '18:00' });
  assert.equal(slot(r, 1, 'morning')[0].to, '18:00');
  // It would end before it starts: refused, both as they were.
  await assert.rejects(ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, from: '10:30' }), /bad hours/);
  r = await ops.shifts(noa);
  assert.deepEqual([slot(r, 1, 'morning')[0].to, slot(r, 1, 'evening')[0].from], ['18:00', '18:00']);
  // A second cook: no telling who hands over to whom, nothing moves.
  await ops.shiftPut(noa, { day: 1, slot: 'evening', person: noa.key, role: 'kitchen', from: '19:00' });
  r = await ops.shiftPut(noa, { day: 1, slot: 'evening', person: avi.key, from: '17:30' });
  assert.equal(slot(r, 1, 'morning')[0].to, '18:00');
});

test('a double shift in place of others, only in its role', async () => {
  const { ops } = setup();
  await ops.shiftPut(noa, { day: 2, slot: 'morning', person: avi.key, role: 'kitchen', from: '11:30' });
  await ops.shiftPut(noa, { day: 2, slot: 'morning', person: dan.key, role: 'service' });
  const r = await ops.shiftDouble(noa, { day: 2, person: noa.key, role: 'kitchen', over: [avi.key, dan.key] });
  assert.deepEqual(slot(r, 2, 'morning').map((p) => [p.name, p.role, p.from]), [['נועה', 'kitchen', '11:30'], ['דן', 'service', '11:00']]);
  assert.deepEqual(slot(r, 2, 'evening').map((p) => [p.name, p.from, p.to]), [['נועה', '17:00', '23:30']]);
  assert.equal(r.shifts.log[0].text, 'משמרת כפולה שלישי: שיבוץ: נועה (טבח) במקום אבי בבוקר');
});

test('the owner is not on the list; put in before, they can still be taken out', async () => {
  const { ops } = setup({ '2026-12-13': { week: '2026-12-13', cells: { '1-morning': { staff: [{ key: 'owner', name: 'בעלים', role: 'service', from: '11:00', to: '17:00', note: '' }] } } } });
  let r = await ops.shifts(noa);
  assert.deepEqual(r.shifts.people.map((p) => p.name), ['נועה', 'אבי', 'דן']);
  assert.equal(slot(r, 1, 'morning')[0].name, 'בעלים');
  await assert.rejects(ops.shiftPut(noa, { day: 2, slot: 'morning', person: 'owner', role: 'service' }), /unknown person/);
  r = await ops.shiftOff(noa, { day: 1, slot: 'morning', person: 'owner' });
  assert.deepEqual(slot(r, 1, 'morning'), []);
});

test('only the restaurant\'s hours, 10:30 to 01:00 at night; an older one stays until it is changed', async () => {
  const { ops } = setup({ '2026-12-13': { week: '2026-12-13', cells: { '1-morning': { staff: [{ key: avi.key, name: 'אבי', role: 'kitchen', from: '10:00', to: '16:00', note: '' }] } } } });
  assert.deepEqual((await ops.shifts(noa)).shifts.open, { from: '10:30', to: '01:00' });
  const put = (x) => ops.shiftPut(noa, { day: 1, slot: 'morning', person: avi.key, ...x });
  assert.equal(slot(await put({ from: '10:00', to: '16:00', note: 'x' }), 1, 'morning')[0].note, 'x');
  for (const x of [{ from: '10:15' }, { from: '00:15' }, { to: '01:15' }, { to: '10:15' }]) await assert.rejects(put(x), /bad time/);
  assert.deepEqual(slot(await put({ from: '10:30', to: '01:00' }), 1, 'morning').map((p) => [p.from, p.to]), [['10:30', '01:00']]);
});
