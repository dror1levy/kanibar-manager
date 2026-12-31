// The delivery apps' combos, which the POS reports as one line under one name (2026-12-31): deno test tests/
const { bunsSold, dishKey, meatSold, splitCombos } = await import('../meat.js');

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const NAME = 'פריט מערכת)Combo שניצלונים(';
const line = (qty, name = NAME) => ({ name, cats: [], combo: false, qty, cancelled: 0 });
const sum = (items, split) => {
  const sold = meatSold({ items, ...(split ? { comboSplit: { [dishKey(NAME)]: split } } : {}) });
  const t = sold.totals, b = bunsSold(sold).totals;
  return { beef: +t.beefKg.toFixed(2), chicken: +t.chickenKg.toFixed(2), large: b.large, mini: b.mini, left: sold.merged.map((m) => m.left) };
};

Deno.test('a merged line is not counted by its name', () => same(sum([line(40)]), { beef: 0, chicken: 0, large: 0, mini: 0, left: [40] }));
Deno.test('it is counted by its split', () =>
  same(sum([line(10)], { schnitzel: 3, single: 2, pair: 2, triple: 1, minis: 1 }), { beef: 2.52, chicken: 3, large: 9, mini: 6, left: [1] }));
Deno.test('too many are told', () => same(splitCombos(line(2), { pair: 3 }).left, -1));
Deno.test('a line of one is what its name says', () => {
  same(sum([line(1)]), { beef: 0, chicken: 1, large: 0, mini: 0, left: [] });
  same(sum([line(1, 'פריט מערכת)Combo זוגי(')]), { beef: 0.44, chicken: 0, large: 2, mini: 0, left: [] });
});
Deno.test("the restaurant's own combos are counted as before", () => {
  const items = [{ ...line(16, 'Combo שניצלונים'), cats: ['אוכל'], combo: true }, { ...line(13, 'Combo זוגי'), cats: ['אוכל'], combo: true }, { ...line(26, 'המבורגר קומבו'), cats: ['אוכל'] }];
  same(sum(items), { beef: 5.72, chicken: 16, large: 26, mini: 0, left: [] });
});
