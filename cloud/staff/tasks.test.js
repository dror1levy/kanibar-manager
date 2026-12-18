// deno test --no-check cloud/staff/tasks.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryTasks, taskOps } from './tasks.js';
import { israel } from './common.js';

const dana = { owner: false, name: 'דנה', key: 'k-dana-0000000000000' };
const avi = { owner: false, name: 'אבי', key: 'k-avi-00000000000000' };
const boss = { owner: false, name: 'משה', key: 'k-boss-0000000000000', role: 'manager' };
const owner = { owner: true, name: 'בעלים', key: null };
const people = [{ key: dana.key, name: 'דנה' }, { key: avi.key, name: 'אבי' }, { key: 'owner', name: 'בעלים' }];

const setup = (saved = {}) => taskOps(memoryTasks(saved, people));
const today = israel().date;

test('a task is written, marked done with who did it, and undone', async () => {
  const ops = setup();
  const { open } = await ops.taskSave(dana, { what: '  לסדר את מדף המשקאות ', note: 'גם המקרר' });
  assert.equal(open.length, 1);
  const t = open[0];
  assert.deepEqual([t.what, t.note, t.forText, t.due, t.done, t.created.name, t.created.mine, t.canEdit], ['לסדר את מדף המשקאות', 'גם המקרר', 'לכולם', null, null, 'דנה', true, true]);
  const after = await ops.taskDone(avi, { id: t.id });
  assert.equal(after.open.length, 0);
  assert.deepEqual([after.done[0].done.name, after.done[0].done.mine, after.done[0].canEdit], ['אבי', true, false]);
  const back = await ops.taskDone(dana, { id: t.id, done: false });
  assert.deepEqual([back.open.length, back.done.length], [1, 0]);
});

test('a task for a person or a shift; the person is checked', async () => {
  const ops = setup();
  const { open } = await ops.taskSave(dana, { what: 'להתקשר לספק', for: { kind: 'person', key: avi.key, name: 'מישהו אחר' } });
  assert.deepEqual([open[0].forText, open[0].for.name], ['אבי', 'אבי']);
  assert.equal((await ops.tasks(avi)).open[0].forMe, true);
  assert.equal((await ops.tasks(dana)).open[0].forMe, false);
  const s = await ops.taskSave(dana, { what: 'להוציא זבל', for: { kind: 'shift', slot: 'evening' } });
  assert.ok(s.open.some((x) => x.forText === 'משמרת ערב'));
  await assert.rejects(ops.taskSave(dana, { what: 'x', for: { kind: 'person', key: 'nobody' } }), /unknown person/);
  await assert.rejects(ops.taskSave(dana, { what: 'x', for: { kind: 'shift', slot: 'night' } }), /bad shift/);
  await assert.rejects(ops.taskSave(dana, { what: '   ' }), /no what/);
  await assert.rejects(ops.taskSave(dana, { what: 'x', due: '17/12' }), /bad date/);
});

test('late ones first, then by the day due, those with none last', async () => {
  const ops = setup();
  await ops.taskSave(dana, { what: 'בלי תאריך' });
  await ops.taskSave(dana, { what: 'בעוד שבוע', due: '2999-01-01' });
  await ops.taskSave(dana, { what: 'באיחור', due: '2020-01-01' });
  const { open } = await ops.taskSave(dana, { what: 'היום', due: today });
  assert.deepEqual(open.map((x) => x.what), ['באיחור', 'היום', 'בעוד שבוע', 'בלי תאריך']);
  assert.deepEqual(open.map((x) => [x.late, x.today]), [[true, false], [false, true], [false, false], [false, false]]);
});

test('only who wrote it, or the owner, edits or removes it; anyone marks it done', async () => {
  const ops = setup();
  const t = (await ops.taskSave(dana, { what: 'לנקות' })).open[0];
  await assert.rejects(ops.taskSave(avi, { id: t.id, what: 'לנקות היטב' }), /not yours/);
  await assert.rejects(ops.taskRemove(avi, { id: t.id }), /not yours/);
  assert.equal((await ops.tasks(avi)).open[0].canEdit, false);
  assert.equal((await ops.tasks(boss)).open[0].canEdit, true);
  const e = await ops.taskSave(boss, { id: t.id, what: 'לנקות היטב', due: today });
  assert.deepEqual([e.open[0].what, e.open[0].due, e.open[0].created.name], ['לנקות היטב', today, 'דנה']);
  const r = await ops.taskRemove(owner, { id: t.id });
  assert.deepEqual([r.open.length, r.done.length], [0, 0]);
  await assert.rejects(ops.taskDone(dana, { id: t.id }), /unknown task/);
});

test('done on an earlier day is not listed', async () => {
  const saved = { t1: { id: 't1', what: 'ישן', for: { kind: 'all' }, due: null, by: 'דנה', byKey: dana.key, at: 1, done: { by: 'אבי', byKey: avi.key, at: Date.now() - 3 * 864e5 }, removed: null } };
  const { open, done, people: ps } = await setup(saved).tasks(dana);
  assert.deepEqual([open.length, done.length], [0, 0]);
  assert.deepEqual(ps.map((p) => [p.name, p.me]), [['דנה', true], ['אבי', false], ['בעלים', false]]);
});
