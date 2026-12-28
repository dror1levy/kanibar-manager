// What an invoice is: whose it is, its supplier's key, its category and place, the checks, and view(), the list every tab draws.

import { CATEGORIES, LANDLORDS, OTHER, START } from './const.js';
import { fmtDate, fromName, has, norm } from './dom.js';
import { data } from './state.js';
import { live, savedAt } from './store.js';

// The business an invoice must be addressed to: its name, the owner's name, or the tax id.
// The owner enters them on the page; they are kept only in the owner's data in Drive, never in this
// (public) code.
const ourNames = () => ['קניבר', 'kanibar', ...(data.business?.names ?? [])];
export const ourIds = () => data.business?.ids ?? [];
/** 'ok' when addressed to us, 'other' when to someone else, 'unknown' when the reading found no customer. */
// A name as printed, without what a receipt splits or spells loosely: spaces, alef, quotes, dots and dashes.
const squash = (x) => String(x ?? '').toLowerCase().replace(/[\sא"'״׳.\-–]/g, '');
function buyerStatus(inv) {
  const named = (x) => ourNames().some((n) => squash(n) && squash(x).includes(squash(n)));
  if (ourIds().some((id) => inv.buyerTaxId?.includes(id)) || named(inv.buyerName) || named(inv.notes)) return 'ok';
  if (inv.buyerTaxId == null && inv.buyerName == null) return 'unknown';
  return 'other';
}
// The sender of an email names its supplier; the sender of a WhatsApp message is whoever forwarded the photo (kept
// in inv.from, shown in its panel), never the supplier.
// A shop's receipt that a platform issued and mailed (inv.issuer) says the platform's name there, not the shop's.
export const senderName = (inv) => (inv.source === 'whatsapp' || inv.issuer ? '' : fromName(inv.from));
const landlordOf = (inv) => LANDLORDS.find(([name]) => has(` ${inv.supplier ?? ''} ${senderName(inv)} `, name));

// Senders that send for many businesses (invoicing services, free mail): their domain says nothing about the supplier.
export const SHARED_DOMAINS = ['gmail.com', 'walla.co.il', 'walla.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'ezcount.co.il', 'invoice-one.com',
  'powerdoc.co.il', 'metronic.co.il', 'invoice-maven.co.il', 'greeninvoice.co.il', 'morning.co', 'icount.co.il', 'rivhit.co.il', 'cardcom.co.il', 'tranzila.com', 'sumit.co.il'];
export const domainOf = (inv) => inv.issuer ? '' : (/@([^>\s]+)/.exec(inv.from ?? '')?.[1] ?? '').toLowerCase().replace(/^(mail|notifications?|noreply|info|dpd)\./, '');
/** A tax id worth grouping by. An Israeli company or person number has at most 9 digits: a longer run of digits is
 *  something else the reading took for it (a phone number, 05x-xxxxxxx). */
const realId = (t) => (t && !/^\d{10,}$/.test(String(t).replace(/[\s-]/g, '')) ? t : null);
/** A supplier's name without the company suffix, to match the same supplier written with or without it. */
const baseName = (s) => norm(s).replace(/(^|\s)(בע\s?מ|בעמ|ltd|inc)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
/** Sender domain → the one tax id its documents carry (not ours, not a shared sender), and the same by the supplier's
 *  name; rebuilt whenever the data is saved or replaced. */
let keyCache = { list: null, n: 0, at: -1, domains: new Map(), names: new Map() };
function keyMaps() {
  if (keyCache.list === data.invoices && keyCache.n === data.invoices.length && keyCache.at === savedAt) return keyCache;
  const byDomain = new Map(), byName = new Map();
  const add = (m, k, id) => { if (k) (m.get(k) ?? m.set(k, new Set()).get(k)).add(id); };
  for (const i of live()) {
    const id = realId(i.taxId);
    if (!id || ourIds().some((x) => String(id).includes(x))) continue;
    const d = domainOf(i);
    if (d && !SHARED_DOMAINS.includes(d)) add(byDomain, d, id);
    add(byName, baseName(i.supplier), id);
  }
  const one = (m) => new Map([...m].filter(([, ids]) => ids.size === 1).map(([k, ids]) => [k, [...ids][0]]));
  keyCache = { list: data.invoices, n: data.invoices.length, at: savedAt, domains: one(byDomain), names: one(byName) };
  return keyCache;
}
/** The supplier key an invoice is grouped by: its tax id, else the tax id its sender's other documents carry, else the
 *  one carried by the documents of the same name, else its normalized name. */
export const supplierKey = (inv) => {
  const own = realId(inv.taxId);
  if (own) return 'id:' + own;
  const m = keyMaps();
  const id = m.domains.get(domainOf(inv)) ?? m.names.get(baseName(inv.supplier));
  return id ? 'id:' + id : 'n:' + norm(inv.supplier || senderName(inv) || '?');
};
/** A name the reading got right: only Hebrew, Latin, digits and punctuation (no stray letters of other scripts). */
const cleanName = (s) => /^[֐-׿a-zA-Z0-9\s"'״׳.,()\-–&+/]+$/.test(s ?? '');

// A keyword counts only at the start of a word, after at most one Hebrew prefix letter (ו, ה, ב...):
// "מים" is in "המים" but not in "תשלומים".
const wordRe = new Map();
const hasWord = (text, w) => {
  if (!wordRe.has(w)) wordRe.set(w, new RegExp(`(^|[^\\p{L}\\p{N}])[והבלמשכ]?${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu'));
  return wordRe.get(w).test(text);
};
export function guessCategory(inv) {
  // Bought through a platform: its name, in the sender and the description, says nothing about what was bought.
  const text = inv.issuer ? ` ${inv.supplier ?? ''} ` : ` ${inv.supplier ?? ''} ${inv.from ?? ''} ${inv.description ?? ''} `;
  // A landlord's name decides only when nothing else in the name does ("משה ירקות" is produce).
  return CATEGORIES.find(([, words]) => words.some((w) => hasWord(text, w)))?.[0] ?? (landlordOf(inv) ? 'שכירות' : OTHER);
}
export const categoryOf = (inv) => inv.category || data.supplierCategory[supplierKey(inv)] || guessCategory(inv);
/** The invoice's place: set on it, set for its supplier, or a landlord's place for rent; else null. */
export const locationOf = (inv, category) => inv.location || data.supplierLocation?.[supplierKey(inv)] || (category === 'שכירות' ? landlordOf(inv)?.[1] : null) || null;

/**
 * The details an invoice must carry to count by itself (must), and one worth knowing (the VAT of a tax invoice):
 * { id, name, ok, must, why }. The owner can approve an invoice whatever they say.
 */
function invoiceChecks(inv, buyer) {
  const tax = /tax_invoice|credit_note/.test(inv.docType ?? 'tax_invoice');
  const bad = inv.taxId && !realId(inv.taxId);
  return [
    { id: 'supplier', name: 'ספק', ok: !!inv.supplier?.trim(), must: true },
    { id: 'taxId', name: 'ח.פ של הספק', ok: !!realId(inv.taxId), must: true, why: bad ? `נקרא "${inv.taxId}": יותר מ-9 ספרות, כנראה מספר טלפון` : 'לא נקרא מספר עוסק של הספק' },
    { id: 'number', name: 'מספר מסמך', ok: !!String(inv.number ?? '').trim(), must: true },
    { id: 'date', name: 'תאריך', ok: !!inv.date, must: true },
    { id: 'total', name: 'סכום', ok: inv.total != null, must: true },
    { id: 'buyer', name: 'על שם העסק', ok: buyer === 'ok', must: true, why: buyer === 'unknown' ? 'לא כתוב שם לקוח' : 'שם הלקוח לא נמצא בפרטי העסק שבהגדרות' },
    { id: 'vat', name: 'מע"מ', ok: !tax || inv.vat != null, must: false, why: 'לא נקרא סכום מע"מ (לא חובה, אבל בלעדיו אי אפשר לקזז)' },
  ];
}

/** Invoices with their derived fields; duplicates (same supplier and number) are marked. */
export function view(list = live()) {
  const seen = new Map();
  const same = new Map();
  // Each supplier's name: the one read most often among the clean ones, preferring documents that carry the tax id.
  const counts = new Map();
  for (const inv of list) {
    if (!inv.supplier) continue;
    const c = counts.get(supplierKey(inv)) ?? new Map();
    // A name the owner typed in himself is the supplier's name, whatever the reading made of the others.
    c.set(inv.supplier, (c.get(inv.supplier) ?? 0) + (inv.edited?.supplier ? 1000 : 0) + (cleanName(inv.supplier) ? 100 : 0) + (inv.taxId ? 10 : 0) + 1);
    counts.set(supplierKey(inv), c);
  }
  const names = new Map([...counts].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0]]));
  // A receipt for a payment of a tax invoice that is already here is not a second expense: it is
  // "covered" when the same supplier has a tax invoice of the same total within 120 days before it.
  const taxInvoices = list.filter((i) => i.docType === 'tax_invoice' && i.total != null && i.date && !i.excluded && i.status === 'ok');
  const coveredBy = (r) => taxInvoices.find((t) => supplierKey(t) === supplierKey(r) && Math.abs(t.total - r.total) < 1 &&
    Date.parse(r.date) - Date.parse(t.date) >= -7 * 864e5 && Date.parse(r.date) - Date.parse(t.date) <= 120 * 864e5);
  // A receipt that repeats a "חשבונית מס/קבלה" already here is a second photo of it, read as another type: same supplier
  // and total, and the same number or day. The receipt is the duplicate whichever came first, since the other carries the VAT.
  const invoiceReceipts = list.filter((i) => i.docType === 'tax_invoice_receipt' && i.total != null && !i.excluded && !i.manualDup && i.status === 'ok');
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const repeats = (r) => invoiceReceipts.find((t) => supplierKey(t) === supplierKey(r) && Math.round(t.total * 100) === Math.round(r.total * 100) &&
    ((!!digits(r.number) && digits(t.number) === digits(r.number)) || (!!r.date && t.date === r.date)));
  return [...list].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.added - b.added).map((inv) => {
    // Not an expense: a sales invoice the business issued itself (to Wolt, HAAT...), or a delivery platform's
    // payout summary (Wolt's netting / sales report), which only adds up invoices that are already here.
    // The report is told by its file name first: its issuer is often read as the business itself.
    const ours = ourIds().some((id) => inv.taxId?.includes(id)) || ourNames().some((n) => norm(inv.supplier) === norm(n));
    const report = /^(netting|sales)_report/i.test(inv.fileName ?? '');
    const notExpense = inv.keepAsInvoice || inv.status !== 'ok' ? null
      : report ? 'דוח סיכום תשלומים של וולט' : ours ? 'מסמך מכירה של העסק (הכנסה)' : null;
    const key = supplierKey(inv);
    // Only expense invoices are compared for duplicates: a sales invoice and Wolt's sales report carry the same
    // number, and neither is an expense, so neither is a duplicate (nor makes another one a duplicate).
    const compared = inv.status === 'ok' && !notExpense;
    const dupKey = compared && inv.number ? key + '|' + (inv.docType ?? '') + '|' + String(inv.number).replace(/\D/g, '') : null;
    // Also a duplicate: the same supplier name, day and total as another document (two emails about one payment,
    // where the reading got the tax id differently each time).
    const sameKey = compared && inv.supplier && inv.date && inv.total != null ? `${norm(inv.supplier)}|${inv.docType ?? ''}|${inv.date}|${Math.round(inv.total * 100)}` : null;
    const repeated = compared && inv.docType === 'receipt' && inv.total != null ? repeats(inv) : null;
    const dup = !!inv.manualDup || (!inv.keep && (!!repeated || (dupKey && seen.has(dupKey)) || (sameKey && same.has(sameKey))));
    // The document it repeats: the first one with the same number, or the same name, day and total, or the invoice a receipt repeats.
    const dupOf = dup ? (dupKey && seen.get(dupKey)) || (sameKey && same.get(sameKey)) || repeated?.id || null : null;
    if (dupKey && !seen.has(dupKey)) seen.set(dupKey, inv.id);
    if (sameKey && !same.has(sameKey)) same.set(sameKey, inv.id);
    const covered = inv.docType === 'receipt' && !inv.keep && inv.total != null && inv.date ? coveredBy(inv) : null;
    const early = !!inv.date && inv.date < START;
    // Addressed to the business? Added by hand or approved by the owner counts as yes.
    const buyer = inv.source === 'manual' || inv.approved ? 'ok' : buyerStatus(inv);
    // The details it must carry to count by itself; one that lacks any waits for the owner, who can approve it anyway.
    // One added by hand was filled in by the owner.
    const checks = invoiceChecks(inv, inv.source === 'manual' ? 'ok' : buyerStatus(inv));
    const missing = inv.status === 'ok' && !notExpense && inv.source !== 'manual' && !inv.approved ? checks.filter((c) => c.must && !c.ok) : [];
    const waiting = missing.length > 0;
    // Needs completing: an invoice still counted that lacks something; not one marked as not an invoice.
    const needsCheck = !inv.excluded && !dup && !covered && !early && !waiting && !notExpense && inv.status !== 'not' && (inv.status !== 'ok' || inv.total == null || !inv.date);
    const category = categoryOf(inv);
    // The name shown is the owner's short name for the supplier (kept in Drive); the CSV keeps the legal one.
    const legalName = names.get(key) ?? (inv.supplier || senderName(inv) || 'ספק לא זוהה');
    const counted = !inv.excluded && !dup && !covered && !early && !waiting && !notExpense && inv.status !== 'not' && !inv.recheck;
    // A red flag: a receipt that is counted as an expense, with no tax invoice for it here, so no VAT or tax to claim.
    // Municipal tax (ארנונה) never comes with a tax invoice; the owner can mark any other one as fine too.
    const noTaxInvoice = counted && inv.docType === 'receipt' && !inv.receiptOk && category !== 'ארנונה';
    // On the business's own sales invoice (a platform issues it in the business's name) the one to show is the customer.
    const customer = notExpense && ours && !report ? data.supplierAlias?.['id:' + inv.buyerTaxId] || inv.buyerName : null;
    const saleTo = customer ? 'מכירה ל-' + customer : null;
    const supplierName = saleTo ?? (notExpense && ours && report ? 'WOLT' : data.supplierAlias?.[key] || legalName);
    return { ...inv, key, legalName, supplierName, saleTo, category, location: locationOf(inv, category), dup, dupOf, needsCheck, early,
      covered: covered ? covered.number ?? fmtDate(covered.date) : null, buyer, checks, missing, waiting, notExpense, counted, noTaxInvoice };
  });
}
export const signed = (inv) => (inv.total == null ? null : inv.docType === 'credit_note' ? -Math.abs(inv.total) : inv.total);
/** Do the product lines' prices include VAT? The document's own sums say it: lines that add up to its total include
 *  it, lines that add up to the sum before VAT do not. Only where they fit neither does what the reading said count,
 *  and even then lines said to be before VAT that come nearer the total include it (a line is missed more often than added). */
export function linesIncludeVat(inv) {
  const said = !!inv.itemsVat, vat = Math.abs(inv.vat ?? 0), total = Math.abs(inv.total ?? 0);
  const sum = Math.abs((inv.items ?? []).reduce((t, l) => t + (l.total ?? (l.qty ?? 0) * (l.price ?? 0)), 0));
  if (!vat || !total || !sum) return said;
  const net = inv.beforeVat != null ? Math.abs(inv.beforeVat) : total - vat, near = Math.max(1, total * 0.005);
  if (total - net <= 2 * near) return said; // hardly any VAT in it: the two sums cannot be told apart
  const toTotal = Math.abs(sum - total), toNet = Math.abs(sum - net);
  return toTotal <= near ? true : toNet <= near ? false : said || toTotal < toNet;
}
