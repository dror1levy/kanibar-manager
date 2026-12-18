// deno test --no-check cloud/staff/stock.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockOps, memoryCatalog, productId } from './stock.js';
import { memoryStore } from './common.js';

const noa = { owner: false, name: 'נועה', key: 'k-noa-00000000000000' };
const avi = { owner: false, name: 'אבי', key: 'k-avi-00000000000000' };
const rona = { owner: false, name: 'רונה', key: 'k-rona-0000000000000', role: 'manager' };
const owner = { owner: true, name: 'בעלים', key: null };
const setup = async () => {
  const told = [];
  const ops = stockOps(memoryCatalog(), memoryStore(), async (t, b) => { told.push([t, b]); });
  await ops.catalogSync(owner, { products: [{ name: 'לחמניות מיני', sup: 'אלפראן' }, { name: 'טחינה', sup: 'הר ברכה' }, { name: 'טחינה ', sup: 'יוניליוור' }, { name: 'x' }] });
  return { ops, told };
};
const MINI = productId('לחמניות מיני');

test('the products from the admin app: one by name, every supplier, only the owner sends them', async () => {
  const { ops } = await setup();
  const s = await ops.stock(noa);
  assert.deepEqual(s.products.map((p) => [p.name, p.sup]), [['טחינה', 'הר ברכה, יוניליוור'], ['לחמניות מיני', 'אלפראן']]);
  await assert.rejects(ops.catalogSync(rona, { products: [] }), /owner only/);
});

test('a shortage reported, again by another, ordered and done', async () => {
  const { ops, told } = await setup();
  const r = await ops.shortage(noa, { pid: MINI, level: 'low', note: 'נשארו 2 שקיות' });
  assert.deepEqual([r.shortage.name, r.shortage.sup, r.shortage.levelText, r.shortage.status, r.shortage.canCancel], ['לחמניות מיני', 'אלפראן', 'לקראת סיום', 'open', true]);
  assert.deepEqual(told, [['לקראת סיום: לחמניות מיני', 'דווח על ידי נועה']]);
  const again = await ops.shortage(avi, { pid: MINI, level: 'out' });
  assert.equal(again.merged, true);
  assert.deepEqual([again.shortage.level, again.shortage.note, again.shortage.also.map((x) => x.name)], ['out', 'נשארו 2 שקיות', ['אבי']]);
  assert.equal(again.shortages.length, 1);
  assert.equal(told.length, 1);
  await assert.rejects(ops.shortageStatus(avi, { id: r.shortage.id, status: 'ordered' }), /boss only/);
  await ops.shortageStatus(rona, { id: r.shortage.id, status: 'ordered' });
  await assert.rejects(ops.shortageCancel(noa, { id: r.shortage.id }), /already ordered/);
  const d = await ops.shortageStatus(owner, { id: r.shortage.id, status: 'done' });
  assert.deepEqual(d.shortages.map((x) => [x.statusText, x.log.map((l) => l.text)]), [['הגיע', ['הגיע', 'הוזמן', 'דיווח שוב: נגמר', 'לקראת סיום: נשארו 2 שקיות']]]);
  // Done: a new report is a new shortage.
  assert.equal((await ops.shortage(avi, { pid: MINI })).merged, undefined);
});

test('free words, for what is not on the list; withdrawn by who reported it', async () => {
  const { ops } = await setup();
  const r = await ops.shortage(noa, { text: 'שקיות זבל', level: 'out' });
  assert.equal(r.shortage.pid, null);
  assert.equal((await ops.shortage(avi, { text: 'שקיות  זבל' })).merged, true);
  await assert.rejects(ops.shortageCancel(avi, { id: r.shortage.id }), /not yours/);
  const c = await ops.shortageCancel(noa, { id: r.shortage.id });
  assert.equal(c.shortages[0].status, 'cancelled');
  await assert.rejects(ops.shortage(noa, {}), /no product/);
  await assert.rejects(ops.shortage(noa, { pid: 'p:nothing' }), /unknown product/);
});

test('words someone used are learned, and kept when the list is sent again', async () => {
  const { ops } = await setup();
  await ops.productAlias(noa, { pid: MINI, text: 'באנים קטנים' });
  await ops.productAlias(noa, { pid: MINI, text: 'מיני' }); // already in the name
  await ops.catalogSync(owner, { products: [{ name: 'לחמניות מיני', sup: 'אלפראן' }] });
  assert.deepEqual((await ops.stock(noa)).products[0].learned, ['באנים קטנים']);
});
