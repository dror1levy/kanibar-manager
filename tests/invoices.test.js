// Which documents are duplicates, with invented suppliers and sums: deno test tests/
// The modules ask the browser for its width when they load, so they are loaded after a stand-in for it.
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { view } = await import('../invoices.js');
const { data } = await import('../state.js');

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const doc = (id, added, more) => ({ id, added, status: 'ok', source: 'whatsapp', supplier: 'חנות לדוגמה', taxId: '510000001', number: '001234', date: '2026-12-24', total: 120.5, approved: true, ...more });
/** id -> what it repeats, for those that are duplicates */
const dups = (...list) => { data.invoices = list; return Object.fromEntries(view(list).filter((i) => i.dup).map((i) => [i.id, i.dupOf])); };
const INVOICE = { docType: 'tax_invoice_receipt' }, RECEIPT = { docType: 'receipt' };

Deno.test('a second photo read as a receipt repeats the invoice/receipt, whichever came first (2026-12-28)', () => {
  same(dups(doc('a', 1, INVOICE), doc('b', 2, RECEIPT)), { b: 'a' });
  same(dups(doc('b', 1, RECEIPT), doc('a', 2, INVOICE)), { b: 'a' });
  same(dups(doc('a', 1, INVOICE), doc('b', 2, { ...RECEIPT, number: '99' })), { b: 'a' });
  same(dups(doc('a', 1, INVOICE), doc('b', 2, { ...RECEIPT, date: '2026-12-23' })), { b: 'a' });
});
Deno.test('another total, supplier, or both number and day is not a duplicate, nor one the owner kept', () => {
  for (const more of [{ total: 120 }, { supplier: 'אחר', taxId: '510000002' }, { number: '99', date: '2026-12-23' }, { keep: true }])
    same(dups(doc('a', 1, INVOICE), doc('b', 2, { ...RECEIPT, ...more })), {});
});
Deno.test('two of one type are still compared as before', () => same(dups(doc('a', 1, INVOICE), doc('b', 2, INVOICE)), { b: 'a' }));
