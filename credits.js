// Which invoice a credit note belongs to, and what was bought after the credits.

import { addDays } from './dom.js';
import { productLines } from './products.js';

/**
 * The invoice a credit note credits: the one chosen by hand; else the one whose number is printed on it; else the
 * supplier's invoice up to 60 days before it with the most of its products, in at least the credited quantity (the
 * latest of them). Two as good on the same day: none, it is not guessed. how says which way it was found.
 */
export function linkCredit(c, all) {
  const digits = (x) => String(x ?? '').replace(/\D/g, '');
  const mine = (i) => i.key === c.key && i.id !== c.id && i.docType !== 'credit_note' && !i.excluded;
  if (c.creditFor === 'none') return { target: null, how: 'none' };
  if (c.creditFor) { const t = all.find((i) => i.id === c.creditFor); if (t) return { target: t, how: 'manual' }; }
  if (c.refNumber && digits(c.refNumber)) { const t = all.find((i) => mine(i) && digits(i.number) === digits(c.refNumber)); if (t) return { target: t, how: 'number' }; }
  if (!c.items?.length || !c.date) return { target: null, how: null };
  const cl = productLines([c]).lines;
  if (!cl.length) return { target: null, how: null };
  const lo = addDays(c.date, -60);
  const scored = all.filter((i) => mine(i) && i.items?.length && i.date && i.date <= c.date && i.date >= lo).map((i) => {
    const ls = productLines([i]).lines;
    return { i, n: cl.filter((x) => ls.some((l) => l.raw === x.raw && Math.abs(l.qty ?? 0) >= Math.abs(x.qty ?? 0))).length };
  }).filter((x) => x.n).sort((a, b) => b.n - a.n || b.i.date.localeCompare(a.i.date));
  if (!scored.length) return { target: null, how: null };
  if (scored[1] && scored[1].n === scored[0].n && scored[1].i.date === scored[0].i.date) return { target: null, how: 'ambiguous' };
  return { target: scored[0].i, how: 'match' };
}
export const CREDIT_HOW = { manual: 'נבחרה ידנית', number: 'לפי מספר החשבונית שכתוב בזיכוי', match: 'לפי אותו מוצר וכמות בחשבונית קודמת של הספק' };

/** The purchases of these invoices, line by line (supplier s: its key and invs; s.all for every supplier together): a
 *  cancelled invoice and its credit left out, delivery notes in place of the monthly invoice that sums them (with its
 *  prices), and partial credits set against the line they credit. Used by a supplier's page and by the meat tab. */
export function purchaseLines(s) {
  // A tax invoice that a credit note of the same total cancels, and that credit note, are left out of everything here.
  // Any other credit note is set against the invoice it credits (see below), not counted as a purchase of its own.
  const cancelled = new Set();
  for (const c of s.invs.filter((i) => i.docType === 'credit_note' && i.total != null)) {
    const t = s.invs.find((i) => i.key === c.key && i.docType !== 'credit_note' && !cancelled.has(i.id) && i.total != null && Math.abs(Math.abs(i.total) - Math.abs(c.total)) < 1 && (i.date ?? '') <= (c.date ?? '9'));
    if (t) { cancelled.add(t.id); cancelled.add(c.id); }
  }
  // All suppliers together: only the invoices with products (a platform's fee invoice is not a purchase of goods).
  const sInvs = s.invs.filter((i) => !cancelled.has(i.id) && (!s.all || i.items?.some((l) => (l.kind ?? 'product') === 'product')));
  // Delivery notes: one for each order, with its lines (the same note twice, by its number, once). A tax invoice that
  // sums a month of them (the notes dated in its period, or in its month up to its date) gives its products through
  // them: its own lines would count them twice.
  const seenNote = new Set();
  const notes = sInvs.filter((i) => i.docType === 'delivery_note' && i.date && !seenNote.has(i.key + '|' + (i.number ?? i.id)) && seenNote.add(i.key + '|' + (i.number ?? i.id)));
  const coveredBy = new Map();
  for (const t of sInvs.filter((i) => i.docType !== 'delivery_note' && i.docType !== 'credit_note' && i.date)) {
    const start = t.periodStart || t.date.slice(0, 8) + '01', end = t.periodEnd && t.periodEnd > t.date ? t.periodEnd : t.date;
    const ns = notes.filter((n) => n.key === t.key && n.date >= start && n.date <= end);
    if (ns.length) coveredBy.set(t.id, ns);
  }
  const lineInvs = sInvs.filter((i) => i.docType !== 'credit_note' && !coveredBy.has(i.id) && (i.docType !== 'delivery_note' || notes.includes(i)));
  const creditInvs = sInvs.filter((i) => i.docType === 'credit_note' && i.items?.length);
  const { lines: everyLine, read, names } = productLines([...lineInvs, ...creditInvs]);
  const allLines = everyLine.filter((l) => l.inv.docType !== 'credit_note'), creditLines = everyLine.filter((l) => l.inv.docType === 'credit_note');
  // A delivery note with no prices takes each product's price from the invoice that bills it, else the latest invoice.
  const billLines = productLines([...coveredBy.keys()].map((id) => sInvs.find((i) => i.id === id))).lines.filter((l) => l.price != null);
  for (const l of allLines) {
    if (l.price != null || l.inv.docType !== 'delivery_note' || l.qty == null) continue;
    const by = [...coveredBy].find(([, ns]) => ns.includes(l.inv))?.[0];
    const same = billLines.filter((b) => b.id === l.id);
    const b = same.find((x) => x.inv.id === by) ?? same.sort((x, y) => y.date.localeCompare(x.date))[0];
    if (b) Object.assign(l, { price: b.price, total: b.price * l.qty, estimated: true });
  }
  // A credit for part of an invoice: each credited product comes off that invoice's line (or off the delivery note
  // the monthly invoice sums), at the purchase's date: a missing or returned item lowers the quantity and the amount,
  // a price difference only the amount (so the price paid). Not found there: a minus of its own, at the invoice's date
  // (or the credit's, when it credits no known invoice), never a price.
  const creditOf = new Map();
  for (const c of creditInvs) {
    const link = linkCredit(c, s.invs);
    creditOf.set(c.id, link);
    const pool = link.target ? coveredBy.get(link.target.id) ?? [link.target] : [];
    for (const cl of creditLines.filter((l) => l.inv === c)) {
      const tl = allLines.filter((l) => pool.includes(l.inv) && l.raw === cl.raw && (l.qty ?? 0) > 0 && l.date <= c.date).sort((a, b) => b.date.localeCompare(a.date))[0];
      const priceDiff = /הפרש|תיקון מחיר|הנחה|discount/i.test(cl.desc) || (tl?.price && cl.price != null && cl.price < tl.price * 0.6);
      if (tl) {
        if (!priceDiff) tl.qty = Math.max(0, tl.qty + cl.qty);
        tl.total = (tl.total ?? 0) + (cl.total ?? 0);
        if (tl.qty > 0) tl.price = tl.total / tl.qty;
        (tl.credits ??= []).push({ inv: c, qty: priceDiff ? 0 : cl.qty, total: cl.total, priceDiff });
      } else {
        allLines.push({ ...cl, date: link.target?.date ?? cl.date, qty: priceDiff ? 0 : cl.qty, price: null, creditLine: true, linked: link.target });
      }
    }
  }
  return { cancelled, sInvs, notes, coveredBy, read, names, allLines };
}
