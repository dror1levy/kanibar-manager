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

const { linesIncludeVat, categoryOf, supplierKey } = await import('../invoices.js');
const { fromExtraction } = await import('../read.js');
const lines = (...totals) => totals.map((total) => ({ desc: 'מוצר', qty: 1, price: total, total, kind: 'product' }));
Deno.test('lines that add up to the total include VAT, whatever the reading said (2026-12-28)', () => {
  const d = { total: 118, vat: 18, beforeVat: 100 };
  same(linesIncludeVat({ ...d, itemsVat: false, items: lines(100, 14, -14, 18) }), true);
  same(linesIncludeVat({ ...d, itemsVat: true, items: lines(60, 40) }), false);
  same(linesIncludeVat({ ...d, itemsVat: false, items: lines(60, 40) }), false);
  same(linesIncludeVat({ ...d, itemsVat: false, items: lines(114) }), true); // one small line missed
  same(linesIncludeVat({ ...d, itemsVat: true, items: lines(80) }), true);
  same(linesIncludeVat({ ...d, beforeVat: null, total: -118, vat: -18, itemsVat: false, items: lines(-118) }), true);
  same(linesIncludeVat({ total: 1000, vat: 5, beforeVat: 995, itemsVat: false, items: lines(1000) }), false); // cannot be told
  same(linesIncludeVat({ total: 118, vat: null, itemsVat: false, items: lines(118) }), false);
});
const RECEIPT_BY_PLATFORM = { is_invoice: true, doc_type: 'tax_invoice_receipt', supplier_name: 'וולט לדוגמה', supplier_tax_id: '510000009', total: 118 };
Deno.test("a shop's receipt issued by a platform belongs to the shop (2026-12-28)", () => {
  data.invoices = [];
  const x = fromExtraction({ ...RECEIPT_BY_PLATFORM, bought_from_name: 'חנות לדוגמה', bought_from_tax_id: '510000001', description: 'רכישה דרך Wolt' });
  same([x.supplier, x.taxId, x.issuer], ['חנות לדוגמה', '510000001', { name: 'וולט לדוגמה', taxId: '510000009' }]);
  const inv = { ...x, from: 'Wolt <info@wolt.com>' };
  same([supplierKey(inv), supplierKey({ ...inv, taxId: null }), categoryOf(inv)], ['id:510000001', 'n:חנות לדוגמה', 'אחר']);
});
Deno.test("the platform's own invoice stays the platform's", () => {
  for (const more of [{}, { bought_from_name: null, bought_from_tax_id: null }, { bought_from_name: 'וולט לדוגמה', bought_from_tax_id: '510000009' }]) {
    const x = fromExtraction({ ...RECEIPT_BY_PLATFORM, ...more });
    same([x.supplier, x.taxId, x.issuer], ['וולט לדוגמה', '510000009', null]);
  }
});
Deno.test('the shop read as the customer too is not the customer', () => {
  const x = fromExtraction({ ...RECEIPT_BY_PLATFORM, bought_from_name: 'חנות לדוגמה', bought_from_tax_id: '510000001', buyer_name: 'חנות לדוגמה', buyer_tax_id: '510000001' });
  same([x.buyerName, x.buyerTaxId], [null, null]);
});
