// deno test --no-check cloud/staff/requests.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestOps } from './requests.js';
import { memoryStore } from './common.js';

const noa = { owner: false, name: 'נועה', key: 'k-noa-00000000000000' };
const avi = { owner: false, name: 'אבי', key: 'k-avi-00000000000000' };
const rona = { owner: false, name: 'רונה', key: 'k-rona-0000000000000', role: 'manager' };
const owner = { owner: true, name: 'בעלים', key: null };
const setup = () => {
  const told = [];
  return { told, ops: requestOps(memoryStore(), async (t, b) => { told.push([t, b]); }) };
};

test('an employee asks for a work tool; the owner approves it and it arrives', async () => {
  const { ops, told } = setup();
  const { request: r } = await ops.requestSave(noa, { type: 'tool', what: 'לוח מחיק למטבח', note: 'לרשום הזמנות' });
  assert.deepEqual([r.status, r.statusText, r.count, r.done, r.canDecide], ['new', 'חדשה', 1, false, false]);
  assert.deepEqual(told, [['בקשה חדשה', 'נועה: לוח מחיק למטבח']]);
  await assert.rejects(ops.requestStatus(avi, { id: r.id, status: 'approved' }), /boss only/);
  await ops.requestStatus(owner, { id: r.id, status: 'approved', note: 'אקנה השבוע' });
  const done = (await ops.requestStatus(rona, { id: r.id, status: 'arrived' })).request;
  assert.equal(done.done, true);
  assert.deepEqual(done.log.map((x) => [x.text, x.name]), [['הגיע', 'רונה'], ['אושרה: אקנה השבוע', 'בעלים'], ['בקשה חדשה: לוח מחיק למטבח', 'נועה']]);
  await assert.rejects(ops.requestStatus(owner, { id: r.id, status: 'done' }), /bad status/);
});

test('only employees write a new one; who wrote it, or a manager, edits it', async () => {
  const { ops } = setup();
  await assert.rejects(ops.requestSave(owner, { type: 'improve', what: 'x' }), /employees only/);
  await assert.rejects(ops.requestSave(noa, { type: 'order', what: 'x' }), /bad type/);
  await assert.rejects(ops.requestSave(noa, { type: 'tool', what: ' ' }), /no what/);
  const { request: r } = await ops.requestSave(noa, { type: 'improve', what: 'מדף לתבלינים ליד הגריל' });
  await assert.rejects(ops.requestSave(avi, { id: r.id, what: 'אחר' }), /not yours/);
  const e = (await ops.requestSave(rona, { id: r.id, what: 'מדף לתבלינים ליד הגריל', note: 'מעל הכיור' })).request;
  assert.equal(e.log[0].text, 'עודכנו הפרטים: הערה');
});

test('+1: the same words written again, or the button; once a person', async () => {
  const { ops } = setup();
  const { request: r } = await ops.requestSave(noa, { type: 'improve', what: 'מוזיקה בערב' });
  const m = await ops.requestSave(avi, { type: 'improve', what: 'מוזיקה  בערב!', note: 'גם לקוחות ביקשו' });
  assert.equal(m.merged, true);
  assert.equal(m.request.count, 2);
  assert.equal(m.request.log[0].text, '+1, גם אני בעד (2): גם לקוחות ביקשו');
  assert.equal((await ops.requestPlus(avi, { id: r.id })).request.count, 2);
  assert.equal((await ops.requestPlus(rona, { id: r.id })).request.count, 3);
  await ops.requestStatus(owner, { id: r.id, status: 'no' });
  await assert.rejects(ops.requestPlus(owner, { id: r.id }), /closed/);
  // Closed: the same words again are a new one.
  assert.equal((await ops.requestSave(avi, { type: 'improve', what: 'מוזיקה בערב' })).merged, undefined);
});

test('the lists: open first, the most asked first; the red dot is others\' changes', async () => {
  const { ops } = setup();
  const a = (await ops.requestSave(noa, { type: 'tool', what: 'סכין' })).request;
  const b = (await ops.requestSave(noa, { type: 'tool', what: 'סינרים' })).request;
  await ops.requestPlus(avi, { id: b.id });
  await ops.requestStatus(owner, { id: a.id, status: 'no' });
  await ops.requestNote(avi, { id: b.id, note: 'מידה L' });
  const l = await ops.requests(noa);
  assert.deepEqual(l.tools.map((x) => x.what), ['סינרים', 'סכין']);
  assert.deepEqual(l.improves, []);
  assert.ok(l.news.at);
  assert.equal(l.tools[0].plussed, true);
  assert.equal(l.me.boss, false);
  assert.equal((await ops.requests(rona)).me.boss, true);
});
