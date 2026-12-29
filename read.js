// Reading a document with Gemini, reading again, and getting a document's file (Drive, a link, the email).

import { renew, withToken } from './auth.js';
import { CONFIG } from './config.js';
import { DRIVE } from './const.js';
import { norm, sleep } from './dom.js';
import { client as gmailClient, mimeType } from './gmail.js';
import { ourIds } from './invoices.js';
import { cleanLines, PLAT_V } from './platlines.js';
import { readInvoice } from './reader.js';
import { data, note, render, tokenFresh, ui } from './state.js';
import { save, uploadFile } from './store.js';

export async function readFile(name, type, bytes) {
  try {
    return await readInvoice(ui.token, type, bytes);
  } catch (e) {
    if (e.auth) ui.stale = true;
    throw e;
  }
}
/** The shop a platform issued this receipt for (Wolt: "עבור רכישה ב"): the shop is the supplier, the platform only the
 *  issuer. Null on any other document, and when the "shop" is the business itself (its own sales) or the issuer. */
function boughtFrom(e) {
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const name = e.bought_from_name?.trim(), taxId = digits(e.bought_from_tax_id) || null;
  if (!name || norm(name) === norm(e.supplier_name) || (taxId && (taxId === digits(e.supplier_tax_id) || ourIds().includes(taxId)))) return null;
  const out = { supplier: name, taxId, issuer: { name: e.supplier_name ?? null, taxId: digits(e.supplier_tax_id) || null } };
  // The shop is sometimes read as the customer too: that is not who bought.
  if (norm(e.buyer_name) === norm(name)) out.buyerName = null;
  if (taxId && digits(e.buyer_tax_id) === taxId) out.buyerTaxId = null;
  return out;
}
export function fromExtraction(e) {
  if (!e) return {};
  return {
    // A platform's report prints the business's own number beside its name: that is not the platform's number.
    status: e.is_invoice === false ? 'not' : 'ok', docType: e.doc_type, supplier: e.supplier_name ?? null,
    taxId: e.supplier_tax_id && !(e.platform_orders_total > 0 && ourIds().some((id) => String(e.supplier_tax_id).includes(id))) ? e.supplier_tax_id : null,
    number: e.invoice_number ?? null, date: /^\d{4}-\d{2}-\d{2}$/.test(e.invoice_date ?? '') ? e.invoice_date : null,
    beforeVat: e.amount_before_vat, vat: e.vat_amount, total: e.total, currency: e.currency || 'ILS', description: e.description ?? null, notes: e.notes ?? null,
    periodStart: /^\d{4}-\d{2}-\d{2}$/.test(e.billing_period_start ?? '') ? e.billing_period_start : null,
    periodEnd: /^\d{4}-\d{2}-\d{2}$/.test(e.billing_period_end ?? '') ? e.billing_period_end : null,
    buyerName: e.buyer_name ?? null, buyerTaxId: e.buyer_tax_id ? String(e.buyer_tax_id).replace(/\D/g, '') : null,
    // A delivery platform's report or fee invoice that states the restaurant's orders for the period and the cash part.
    orderReport: e.platform_orders_total > 0 ? { total: e.platform_orders_total, cash: e.platform_cash_total ?? null } : null,
    // The exact net amount a platform's report or payment notice says it pays into the bank (negative: it is owed).
    payout: e.payout_amount != null ? { amount: e.payout_amount, date: /^\d{4}-\d{2}-\d{2}$/.test(e.payout_date ?? '') ? e.payout_date : null } : null,
    // The products bought, as read (the suppliers page names and merges them; the owner's names are kept apart).
    items: Array.isArray(e.lines) ? e.lines.map((l) => ({ desc: l.description ?? '', sku: l.sku ?? null, qty: l.quantity ?? null, unit: l.unit ?? null,
      price: l.unit_price ?? null, total: l.line_total ?? null, kind: l.kind ?? 'product' })) : null,
    itemsVat: e.line_prices_include_vat ?? null,
    refNumber: e.refers_to_invoice ? String(e.refers_to_invoice) : null,
    // A delivery platform's document as a few short labelled lines (the platforms tab's tables); platV says which shape.
    platLines: cleanLines(e.platform_lines) ?? [], platV: PLAT_V,
    issuer: null, ...boughtFrom(e),
  };
}

/** Invoice sites the page can download from itself (they allow it): InvoiceOne's viewer (תן ביס, BeeComm...). */
async function fetchInBrowser(link) {
  const doc = /invoice-one\.com\/viewernew\/pages\/(?:y_)?greeviewer_document\/([a-z0-9]+)/i.exec(link ?? '')?.[1];
  if (!doc) return null;
  const r = await fetch(`https://invoice-one.com/viewernew/api/GreeViewer/Document/GetPDF?DocumentID=${encodeURIComponent(doc)}`).catch(() => null);
  const e = r?.ok ? (await r.json().catch(() => null))?.Entity : null;
  return e?.ArrData ? { name: e.FileName || `invoice-${doc}.pdf`, mimeType: 'application/pdf', data: e.ArrData } : null;
}
export async function fetchLink(links) {
  for (const l of links) { const f = await fetchInBrowser(l); if (f) return f; }
  const r = await fetch(CONFIG.linkFetcher, { method: 'POST', headers: { Authorization: 'Bearer ' + ui.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ links }) });
  if (!r.ok) return null;
  const b = await r.json();
  return b?.data ? b : null;
}

/** Reads again an invoice whose reading failed. */
export async function reread(inv) {
  const bytes = await invoiceBytes(inv);
  const fresh = fromExtraction(await readFile(inv.fileName, mimeType(inv.fileName), bytes));
  // Fields read again come from the reading, not from an earlier edit.
  const stored = data.invoices.find((i) => i.id === inv.id);
  Object.assign(stored, fresh, { error: null, edited: Object.fromEntries(Object.entries(stored.edited ?? {}).filter(([k]) => !(k in fresh))) });
  save();
}

/** Reads again every invoice whose reading failed, a few at a time. */
export async function rereadAll(list) {
  if (!tokenFresh()) try { await renew(); } catch (e) { return note(e.message); }
  ui.busy = { text: 'קורא שוב חשבוניות שנכשלו', done: 0, total: list.length };
  render();
  const queue = [...list];
  let stop = null, failed = 0, why = "";
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length && !stop) {
      const inv = queue.shift();
      try { await reread(inv); } catch (e) { if (e.fatal) stop = e; else { failed++; why ||= e.message; } }
      ui.busy.done++; render();
    }
  }));
  ui.busy = null;
  note(stop ? stop.message : failed ? `נקראו ${list.length - failed}, נכשלו ${failed}. הסיבה: ${why.slice(0, 300)}` : 'כל החשבוניות נקראו.', stop || failed ? 'error' : 'ok');
}

/** Reads an invoice again for its products only: nothing else on it changes. */
export async function readItems(inv) {
  const file = await invoiceFile(inv);
  const { items, itemsVat, refNumber, platLines, platV } = fromExtraction(await readFile(inv.fileName, file.type, file.bytes));
  Object.assign(data.invoices.find((i) => i.id === inv.id), { items: items ?? [], itemsVat, platLines, platV }, inv.docType === 'credit_note' ? { refNumber, refRead: true } : {});
}
/** Reads the products of these invoices one at a time, slowly (Gemini's free tier allows a few readings a minute). */
export async function readItemsAll(list, what = 'פירוט המוצרים') {
  if (ui.busy) return;
  if (!tokenFresh()) try { await renew(); } catch (e) { return note(e.message); }
  const text = `קורא את ${what}, חשבונית אחת בכל פעם`;
  ui.busy = { text, done: 0, total: list.length };
  ui.message = null;
  render();
  let stop = null, failed = 0, why = '';
  for (const inv of list) {
    for (let attempt = 0; ; attempt++) {
      try { await withToken(() => readItems(inv)); break; } catch (e) {
        if (e.fatal) { stop = e; break; }
        // Over the free quota: wait a minute and try again, twice.
        if (/\b429\b|RESOURCE_EXHAUSTED/.test(e.message) && attempt < 2) { ui.busy.text = text + ' — גוגל ביקשה להאט, ממתין דקה...'; render(); await sleep(60000); ui.busy.text = text; continue; }
        failed++; why ||= e.message; break;
      }
    }
    if (stop) break;
    ui.busy.done++;
    save(ui.busy.done % 3 === 0);
    render();
    await sleep(3000);
  }
  save();
  ui.busy = null;
  note(stop ? stop.message : failed ? `נקראו ${list.length - failed}, נכשלו ${failed}. הסיבה: ${why.slice(0, 300)}` : `${what} נקרא.`, stop || failed ? 'error' : 'ok');
}

/** A reading, slowly enough for Gemini's free tier: over the quota, waits a minute and tries again, twice. */
export async function readWithRetry(name, type, bytes) {
  for (let attempt = 0; ; attempt++) {
    try { return await readFile(name, type, bytes); } catch (e) {
      if (e.fatal || !/\b429\b|RESOURCE_EXHAUSTED/.test(e.message) || attempt >= 2) throw e;
      const was = ui.busy?.text;
      if (ui.busy) { ui.busy.text = was + ' — גוגל ביקשה להאט, ממתין דקה...'; render(); }
      await sleep(60000);
      if (ui.busy) ui.busy.text = was;
    }
  }
}

/** A delivery note's reading. Its lines are all it is kept for, and a reading sometimes comes back without them (the same
 *  file read again has them): then it is read once more, and the reading with lines is kept. */
export async function readNote(name, type, bytes, read = readWithRetry, wait = sleep) {
  const first = await read(name, type, bytes);
  if (first?.lines?.length) return first;
  await wait(3000);
  const again = await read(name, type, bytes).catch((e) => { if (e.fatal) throw e; return null; });
  return again?.lines?.length ? again : first;
}

/** Gmail search for the email an invoice came from, by what is stored about it (the id may be missing or of another kind). */
function mailQuery(inv) {
  const id = String(inv.emailId ?? '').replace(/^<|>$/g, '');
  if (id.includes('@')) return [`rfc822msgid:${id}`];
  const addr = /<([^>]+)>/.exec(inv.from ?? '')?.[1] ?? (/[^\s<>"]+@[^\s<>"]+/.exec(inv.from ?? '')?.[0] ?? '');
  const q = [];
  if (inv.fileName) q.push(`filename:"${inv.fileName.replace(/"/g, '')}"`);
  if (addr) q.push(`from:${addr}`);
  if (inv.received) q.push(`after:${Math.floor(inv.received / 1000) - 86400}`, `before:${Math.floor(inv.received / 1000) + 86400}`);
  if (!inv.fileName) return [];
  // Only the file name would match another supplier's file of the same name: it needs the sender or the date beside it.
  if (!addr && !inv.received) return [];
  return addr ? [q.join(' '), q.filter((x) => !/^(after|before):/.test(x)).join(' ')] : [q.join(' ')];
}
async function findInMail(inv, gmail) {
  for (const q of mailQuery(inv)) {
    for (const id of (await gmail.search(q, 10))) {
      const a = (await gmail.message(id)).attachments.find((x) => x.fileName === inv.fileName || x.fileName + '.pdf' === inv.fileName);
      if (a) return { id, bytes: await gmail.download(a) };
    }
  }
  return null;
}
/** The invoice's file: from its email, or from Drive when it was added by hand. */
async function invoiceBytes(inv) {
  return (await invoiceFile(inv)).bytes;
}
export async function invoiceFile(inv) {
  const named = inv.fileName ? mimeType(inv.fileName) : 'application/octet-stream';
  if (inv.driveId) {
    const r = await fetch(`${DRIVE}/${inv.driveId}?alt=media`, { headers: { Authorization: 'Bearer ' + ui.token } });
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    const type = named !== 'application/octet-stream' ? named : (r.headers.get('Content-Type') || named).split(';')[0];
    return { bytes: new Uint8Array(await r.arrayBuffer()), type };
  }
  if (inv.fileName) {
    const gmail = gmailClient(ui.token);
    // Only a real Gmail message id may go to Gmail; anything else (empty, a Message-ID header, a made-up key) is "Invalid id value".
    if (/^[0-9a-f]{10,}$/i.test(String(inv.emailId ?? ''))) {
      try {
        const a = (await gmail.message(inv.emailId)).attachments.find((x) => x.fileName === inv.fileName || x.fileName + '.pdf' === inv.fileName);
        if (a) return { bytes: await gmail.download(a), type: named };
      } catch (e) { if (!/Gmail 40[04]/.test(e.message)) throw e; }
    }
    // Not found by its id: look the email up by what is stored about it, and keep the file in Drive from now on.
    const found = await findInMail(inv, gmail);
    if (found) {
      const stored = data.invoices.find((x) => x.id === inv.id);
      if (stored) {
        stored.emailId = found.id;
        stored.driveId = await uploadFile(inv.fileName, named, found.bytes, { role: 'file' }).catch(() => null) ?? undefined;
        save();
      }
      return { bytes: found.bytes, type: named };
    }
  }
  // Came from a link in the email: download it again and keep it in Drive from now on.
  if (inv.link) {
    const file = await fetchLink([inv.link]).catch(() => null);
    if (!file) throw new Error('הקישור במייל לא הוריד קובץ');
    const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
    const stored = data.invoices.find((x) => x.id === inv.id);
    stored.driveId = await uploadFile(inv.fileName || file.name, file.mimeType, bytes, { role: 'file' });
    stored.fileName ||= file.name;
    save();
    return { bytes, type: file.mimeType || named };
  }
  // An import (WhatsApp, or files picked here) whose Drive save failed keeps the file in this device's cache: save it now.
  if (['whatsapp', 'files'].includes(inv.source) && inv.sha256 && 'caches' in window) {
    const hit = await (await caches.open('kanibar-share')).match('wa/' + inv.sha256);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      const stored = data.invoices.find((x) => x.id === inv.id);
      if (stored) { stored.driveId = await uploadFile(inv.fileName, named, bytes, { role: 'file' }); save(); await (await caches.open('kanibar-share')).delete('wa/' + inv.sha256); }
      return { bytes, type: named };
    }
  }
  // Nothing to fetch again: a retry would only repeat this.
  throw Object.assign(new Error(inv.source === 'whatsapp' ? 'המסמך הגיע בווטסאפ והקובץ לא נשמר באפליקציה (השמירה ל-Drive נכשלה בזמן הייבוא). אפשר לצרף אותו מחדש בעריכת החשבונית.' : inv.source === 'files' ? 'הקובץ של המסמך הזה לא נשמר ב-Drive (השמירה נכשלה בזמן הייבוא). אפשר לצרף אותו מחדש בעריכת החשבונית.' : 'הקובץ של המסמך הזה לא נשמר, ואי אפשר להביא אותו מהמייל. אפשר לצרף אותו מחדש בעריכת החשבונית.'), { final: true });
}
