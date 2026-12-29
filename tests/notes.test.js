// Delivery notes whose reading came back without products (2026-12-29), with invented documents: deno test tests/
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { readNote } = await import('../read.js');
const { unreadNotes } = await import('../meat.js');

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const EMPTY = { invoice_number: '100', lines: [] }, FULL = { invoice_number: '100', lines: [{ description: 'לחמנייה', quantity: 96 }] };
/** Reads with these answers in turn (an Error is thrown) → [the reading kept, how many were made]. */
const reading = async (...answers) => {
  let n = 0;
  const got = await readNote('a.pdf', 'application/pdf', null, () => { const a = answers[n++]; return a instanceof Error ? Promise.reject(a) : Promise.resolve(a); }, () => Promise.resolve());
  return [got, n];
};

Deno.test('a note without lines is read once more, and only then', async () => {
  same(await reading(FULL), [FULL, 1]);
  same(await reading(EMPTY, FULL), [FULL, 2]);
  same(await reading(EMPTY, EMPTY, FULL), [EMPTY, 2]);
});
Deno.test('a second reading that fails keeps the first; a fatal one stops', async () => {
  same(await reading(EMPTY, new Error('x')), [EMPTY, 2]);
  let stopped = false;
  try { await reading(EMPTY, Object.assign(new Error('key'), { fatal: true })); } catch { stopped = true; }
  same(stopped, true);
});
Deno.test('the notes with no products in the range are found, of that supplier alone', () => {
  const note = (number, date, items, more) => ({ number, date, items, docType: 'delivery_note', supplierName: 'מאפייה לדוגמה', ...more });
  const all = [note('1', '2026-12-10', []), note('2', '2026-12-04', null), note('3', '2026-12-05', [{}]), note('4', '2026-11-30', []),
    note('5', '2026-12-06', [], { supplierName: 'אחר' }), note('6', '2026-12-07', [], { excluded: true }), note('7', '2026-12-08', [], { docType: 'tax_invoice' }),
    note('8', '2026-12-09', []), note('8', '2026-12-09', [{}])];
  same(unreadNotes(all, (n) => /מאפייה/.test(n), '2026-12-01', '2026-12-29').map((i) => i.number), ['2', '1']);
});
