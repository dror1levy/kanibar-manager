// The Gmail scan, and the delivery notes fetched for a supplier.

import { renew } from './auth.js';
import { MAX_BYTES, QUERY, REPORT_WORDS, SKIP_WORDS, TAX_WORDS } from './const.js';
import { fromName, has, sha256, sleep, uid } from './dom.js';
import { candidates, client as gmailClient, mimeType } from './gmail.js';
import { fetchLink, fromExtraction, readFile, readWithRetry } from './read.js';
import { outsideNote } from './reports.js';
import { data, note, render, tokenFresh, ui } from './state.js';
import { save, uploadFile } from './store.js';

export async function scan() {
  if (ui.busy) return;
  const since = Date.now();
  if (!tokenFresh()) try { await renew(); } catch (e) { return note(e.message); }
  const gmail = gmailClient(ui.token, (s) => { ui.busy.wait = s; render(); });
  ui.busy = { text: 'מחפש מיילים עם חשבוניות...', done: 0, total: 0 };
  ui.message = null;
  render();
  let stop = null;
  try {
    const ids = await gmail.search(QUERY, 20000);
    const todo = ids.filter((id) => !data.scanned[id]);
    const knownHashes = new Set(data.invoices.map((i) => i.sha256).filter(Boolean));
    ui.busy = { text: `נמצאו ${ids.length} מיילים, ${todo.length} חדשים לבדיקה`, done: 0, total: todo.length };
    render();
    const work = async (id) => {
      const m = await gmail.message(id);
      const base = { emailId: id, received: m.receivedAt, subject: m.subject, from: m.from, source: 'gmail' };
      const subjectHasTax = TAX_WORDS.some((w) => has(m.subject, w)) || REPORT_WORDS.some((w) => has(m.subject, w));
      const skip = (text) => SKIP_WORDS.some((w) => has(text, w)) && !TAX_WORDS.some((w) => has(text, w));
      const files = m.attachments.filter((a) => {
        // A payment notice can be a PDF whose name has no extension: the file type says it is one.
        if (!/\.[a-z0-9]{2,5}$/i.test(a.fileName) && a.mimeType === 'application/pdf') a.fileName = (a.fileName || 'document') + '.pdf';
        const pdf = /\.pdf$/i.test(a.fileName);
        const image = /\.(jpe?g|png|webp|heic)$/i.test(a.fileName) && subjectHasTax && a.size >= 20 * 1024;
        return (pdf || image) && a.size <= MAX_BYTES && !skip(a.fileName + ' ' + m.subject);
      });
      const found = [];
      for (const a of files) found.push({ fileName: a.fileName, type: mimeType(a.fileName), bytes: await gmail.download(a) });
      if (!found.length && subjectHasTax && !skip(m.subject)) {
        const links = candidates(m.body);
        if (links.length) {
          const file = await fetchLink(links.map((l) => l.url)).catch(() => null);
          if (file) found.push({ fileName: file.name, type: file.mimeType, bytes: Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)), link: file.link });
          else data.invoices.push({ ...base, id: uid(), added: Date.now(), status: 'link', link: links[0].url, supplier: fromName(m.from), date: new Date(m.receivedAt).toISOString().slice(0, 10) });
        } else {
          // Speaks of an invoice but has no file and no link that looks like one: worth a look.
          data.invoices.push({ ...base, id: uid(), added: Date.now(), status: 'nofile', supplier: fromName(m.from), date: new Date(m.receivedAt).toISOString().slice(0, 10) });
        }
      }
      for (const f of found) {
        const hash = await sha256(f.bytes);
        if (knownHashes.has(hash)) continue; // the same file in another email
        knownHashes.add(hash);
        const inv = { ...base, id: uid(), added: Date.now(), fileName: f.fileName, sha256: hash, link: f.link ?? null };
        // A file from a link is not in the email: keep it in Drive so it can be shown and read again.
        if (f.link) inv.driveId = await uploadFile(f.fileName, f.type, f.bytes, { role: 'file' }).catch(() => null);
        // A PDF with /Encrypt is usually only protected against editing and reads fine: try anyway.
        try {
          data.invoices.push({ ...inv, ...fromExtraction(await readFile(f.fileName, f.type, f.bytes)) });
        } catch (e) {
          if (e.fatal) throw e;
          data.invoices.push({ ...inv, status: 'error', error: e.message, supplier: fromName(m.from), date: new Date(m.receivedAt).toISOString().slice(0, 10) });
        }
      }
      data.scanned[id] = 1;
      ui.busy.done++;
      save(ui.busy.done % 10 === 0);
      render();
    };
    const queue = [...todo];
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (queue.length && !stop) {
        const id = queue.shift();
        try { await work(id); } catch (e) { stop = e; }
      }
    }));
    // The delivery notes of the suppliers whose notes were fetched once (their page): the new ones.
    if (!stop && data.noteSenders?.length) {
      ui.busy.text = 'מחפש תעודות משלוח חדשות...';
      render();
      const have = new Set(data.invoices.map((i) => i.emailId));
      await importNotes((await gmail.search(noteQuery(data.noteSenders) + ' after:2026/05/15', 2000)).filter((id) => !have.has(id)), gmail);
    }
    data.lastScan = Date.now();
  } catch (e) {
    stop = e;
  }
  save();
  ui.busy = null;
  if (stop) note('הסריקה נעצרה: ' + stop.message + ' — אפשר ללחוץ שוב "סרוק", היא תמשיך מאיפה שעצרה.');
  else note(['הסריקה הסתיימה.', outsideNote(since)].filter(Boolean).join(' '), 'ok');
}

// Delivery notes (תעודות משלוח): a supplier that bills once a month sends one with each order. They are not expenses
// (the monthly tax invoice is), but their lines show each order; the suppliers page uses them in place of the monthly
// invoice's lines. A supplier's notes are fetched once from its page, and every scan after that brings the new ones.
const noteQuery = (names) => `{"תעודת משלוח" "תעודות משלוח" "delivery note"} {${names.map((n) => `from:"${n.replace(/"/g, '')}"`).join(' ')}} -in:sent -in:drafts`;

/** Reads these emails' delivery notes (attached, or a link in the email) and adds them, one at a time. */
async function importNotes(ids, gmail) {
  const known = new Set(data.invoices.map((i) => i.sha256).filter(Boolean));
  const stats = { added: 0, failed: 0, nofile: 0 };
  ui.busy.total += ids.length;
  for (const id of ids) {
    const m = await gmail.message(id);
    const base = { emailId: id, received: m.receivedAt, subject: m.subject, from: m.from, source: 'gmail', deliveryNote: true };
    const found = [];
    for (const a of m.attachments.filter((a) => /\.(pdf|jpe?g|png)$/i.test(a.fileName) && a.size <= MAX_BYTES)) found.push({ fileName: a.fileName, type: mimeType(a.fileName), bytes: await gmail.download(a) });
    if (!found.length) {
      const links = candidates(m.body);
      const file = links.length ? await fetchLink(links.map((l) => l.url)).catch(() => null) : null;
      if (file) found.push({ fileName: file.name, type: file.mimeType, bytes: Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)), link: file.link });
    }
    if (!found.length) stats.nofile++;
    for (const f of found) {
      const hash = await sha256(f.bytes);
      if (known.has(hash)) continue;
      known.add(hash);
      const inv = { ...base, id: uid(), added: Date.now(), fileName: f.fileName, sha256: hash, link: f.link ?? null };
      if (f.link) inv.driveId = await uploadFile(f.fileName, f.type, f.bytes, { role: 'file' }).catch(() => null);
      const day = new Date(m.receivedAt).toISOString().slice(0, 10);
      try {
        const x = fromExtraction(await readWithRetry(f.fileName, f.type, f.bytes));
        // A delivery note, whatever the reading called it: not an expense, kept for its lines.
        data.invoices.push({ ...inv, ...x, docType: 'delivery_note', status: 'not', date: x.date ?? day });
        stats.added++;
      } catch (e) {
        if (e.fatal) throw e;
        data.invoices.push({ ...inv, docType: 'delivery_note', status: 'not', error: e.message, supplier: fromName(m.from), date: day });
        stats.failed++;
      }
      await sleep(3000);
    }
    data.scanned[id] = 1;
    ui.busy.done++;
    save(ui.busy.done % 3 === 0);
    render();
  }
  return stats;
}

/** Fetches a supplier's delivery notes from the mail: the emails from the senders of its invoices that say "תעודת משלוח". */
export async function fetchNotes(s) {
  if (ui.busy) return;
  if (!tokenFresh()) try { await renew(); } catch (e) { return note(e.message); }
  const names = [...new Set(s.invs.filter((i) => i.source === 'gmail' && i.from).map((i) => fromName(i.from)).filter(Boolean))];
  if (!names.length) return note('לספק הזה אין חשבוניות מהמייל, אז אין לפי מה לחפש תעודות משלוח.');
  data.noteSenders = [...new Set([...(data.noteSenders ?? []), ...names])];
  save();
  const gmail = gmailClient(ui.token, (sec) => { if (ui.busy) { ui.busy.wait = sec; render(); } });
  ui.busy = { text: `מחפש ומוריד את תעודות המשלוח של ${s.name}, אחת בכל פעם`, done: 0, total: 0 };
  ui.message = null;
  render();
  try {
    const have = new Set(data.invoices.map((i) => i.emailId));
    const todo = (await gmail.search(noteQuery(names), 500)).filter((id) => !have.has(id));
    const st = await importNotes(todo, gmail);
    save();
    ui.busy = null;
    note(todo.length ? `נוספו ${st.added} תעודות משלוח` + (st.failed ? `, ${st.failed} לא נקראו` : '') + (st.nofile ? `, ב-${st.nofile} מיילים לא נמצא קובץ` : '') + '. מעכשיו כל סריקה תביא גם את החדשות.' : 'לא נמצאו תעודות משלוח חדשות במייל.', st.failed || st.nofile ? 'error' : 'ok');
  } catch (e) { save(); ui.busy = null; note('ההורדה נעצרה: ' + e.message + ' — אפשר ללחוץ שוב, היא תמשיך מאיפה שעצרה.'); }
}
