// Files that arrive by themselves or many at once: shared to the installed app, a WhatsApp chat export, and what the
// Android app left in Drive. They wait in a queue and are read one by one.

import { renew, withToken } from './auth.js';
import { APP, DRIVE } from './const.js';
import { money, norm, sha256, sleep, uid } from './dom.js';
import { mimeType } from './gmail.js';
import { guessCategory, supplierKey } from './invoices.js';
import { fromExtraction, readFile } from './read.js';
import { readingVersion } from './reader.js';
import { outsideNote } from './reports.js';
import { data, note, render, SESSION, tokenFresh, ui } from './state.js';
import { drive, driveList, json, save, uploadFile } from './store.js';
import { chatIndex, chatName, isCandidate, isText, isZip, nameDate, shareOut, unzip } from './whatsapp.js';

// Puts a file (picked, or shared from another app) into the open add dialog and reads it.
export async function useFile(file) {
  const d = ui.dialog;
  if (!d?.form) return;
  const f = d.form;
  d.file = { name: file.name, type: file.type || mimeType(file.name), bytes: new Uint8Array(await file.arrayBuffer()) };
  d.reading = true; d.readError = null; render();
  try {
    const x = fromExtraction(await readFile(d.file.name, d.file.type, d.file.bytes));
    Object.assign(f, { supplier: x.supplier ?? f.supplier, taxId: x.taxId ?? f.taxId, number: x.number ?? f.number, date: x.date ?? f.date,
      total: x.total ?? f.total, vat: x.vat ?? f.vat, docType: x.docType ?? f.docType });
    d.extraction = x;
    if (!f.category) f.category = guessCategory({ supplier: f.supplier });
  } catch (err) { d.readError = err.message; }
  d.reading = false; render();
}

export const newInvoice = () => ({ id: null, source: 'manual', date: '', supplier: '', number: '', total: null, category: '' });

// Files shared to the installed app (Android share sheet): sw.js keeps them in a cache and opens ?share=1. One invoice
// opens "add invoice" with it; several files, or a WhatsApp chat exported with its media (.zip), are imported one by
// one. The files waiting are kept in the cache, so an import that stops goes on the next time the app opens.
/** Files left in the import queue (the app was closed while importing), seen while the sign-in is old: the import
 *  goes on after the sign-in is renewed, which a tap does. */
export async function waitingImport() {
  if (!('caches' in window)) return;
  const r = await (await caches.open('kanibar-share')).match('wa-queue');
  const q = r ? JSON.parse(await r.text()) : [];
  const wa = q.some((x) => (x.src ?? 'whatsapp') === 'whatsapp');
  if (!q.length && OPENED.has('wa')) ui.message = { text: 'קבצים מווטסאפ הועלו ומחכים לקריאה.', kind: 'ok', go: readWaiting };
  if (q.length) ui.message = { text: `${q.length} קבצים${wa ? ' מווטסאפ' : ''} מחכים לייבוא.`, kind: 'ok', go: readWaiting };
}
/** The button of that message: renews the sign-in, and what waits is read after it (afterSignIn). */
function readWaiting() {
  ui.message = { text: 'מתחבר ובודק מה מחכה...', kind: 'ok' };
  if (tokenFresh() && !ui.stale) takeShared().then(() => takeInbox(true)).catch((e) => note(e.message));
  else { ui.askInbox = true; renew().catch((e) => note(e.message)); }
  render();
}
/** Files chosen here, not shared to the app: a WhatsApp chat export (on the computer), or several invoice files
 *  picked in "הוספת חשבוניות". Both are queued and read one by one, exactly like files shared to the phone's app. */
export async function importFiles(files, src = 'whatsapp') {
  if (!files.length || ui.busy) return;
  if (!('caches' in window)) return note('הדפדפן הזה לא תומך בייבוא של כמה קבצים יחד. הוסף אותם אחד-אחד.');
  const cache = await caches.open('kanibar-share');
  try { await queueShared(files, cache, src); } catch (e) { ui.busy = null; return note('לא הצלחתי לפתוח את הקובץ: ' + e.message); }
  await importQueue(cache);
}
export async function takeShared() {
  if (!ui.token || !('caches' in window)) return;
  const cache = await caches.open('kanibar-share');
  if (/[?&]share=1/.test(location.search)) {
    history.replaceState(history.state, '', location.pathname);
    const count = await cache.match('shared-count');
    const n = count ? +(await count.text()) : 0;
    const files = [];
    for (const k of n ? Array.from({ length: n }, (_, i) => `shared-file-${i}`) : ['shared-file']) {
      const r = await cache.match(k);
      if (!r) continue;
      files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'shared'), { type: r.headers.get('Content-Type') || '' }));
      await cache.delete(k);
    }
    await cache.delete('shared-count');
    if (!files.length) return note('הקובץ ששותף לא הגיע. נסה לשתף שוב.');
    if (files.length === 1 && !isZip(files[0]) && !isText(files[0])) {
      ui.dialog = { inv: newInvoice(), shared: true };
      render();
      return useFile(files[0]);
    }
    try { await queueShared(files, cache); } catch (e) { ui.busy = null; return note('לא הצלחתי לפתוח את מה ששותף: ' + e.message); }
  }
  await importQueue(cache);
}

// Files the Android app (android/) took out of WhatsApp's backup on the phone and left in Drive, role=wa-inbox: they
// join the import queue here. The app opens the site with ?app=1 (and &wa=1 when it just sent files).
const OPENED = new URLSearchParams(location.search);
if (OPENED.has('app')) {
  sessionStorage.setItem('kanibar-app', '1');
  history.replaceState(null, '', location.pathname);
}
export const inAndroidApp = () => sessionStorage.getItem('kanibar-app') === '1';
export const WA_SCREEN = 'intent://whatsapp#Intent;scheme=kanibar;package=app.kanibar;end';
/** Reads the chats for the people tab at once and comes straight back (WhatsAppActivity). An older app opens the screen. */
export const WA_NOW = WA_SCREEN.replace('whatsapp#', 'whatsapp?now=1#');

/** A file of the inbox once it was dealt with: an invoice's own file if one uses it, otherwise to Drive's bin (the
 *  original stays in WhatsApp on the phone). `reading`: the phone's reading of it, done with too. */
async function settleInbox(id, reading) {
  const used = data.invoices.some((i) => i.driveId === id);
  await drive(`${DRIVE}/${id}?fields=id`, json('PATCH', used ? { appProperties: { role: 'file', claim: null, claimAt: null, reading: null, phoneAt: null, tries: null } } : { trashed: true }));
  if (reading) await drive(`${DRIVE}/${reading}?fields=id`, json('PATCH', { trashed: true })).catch((e) => console.warn('wa-reading', e));
}
/** What the Android app read by itself (Reader.kt), or null when there is none that can be used: this site then reads
 *  the file. One made with another version of the prompt (reading.json) is not used. */
async function phoneReading(id) {
  if (!id) return null;
  try {
    const r = await drive(`${DRIVE}/${id}?alt=media`);
    return r?.v === await readingVersion() && r.data && typeof r.data === 'object' ? r.data : null;
  } catch (e) {
    if (/\b404\b/.test(e.message)) return null; // gone: read here
    throw e; // Drive did not answer: the next look
  }
}
/** The phone is reading some files in the background: looked at again every minute, while this page is shown. */
let inboxTimer = null;
function lookAgain() {
  clearTimeout(inboxTimer);
  inboxTimer = setTimeout(() => {
    if (document.hidden || ui.busy || !tokenFresh()) return lookAgain();
    takeInbox().catch((e) => { console.warn('wa-inbox', e); lookAgain(); });
  }, 60000);
}
/** Moves what waits in Drive to this device's import queue and reads it. Each file is claimed first, so the phone and
 *  the computer, both open, do not read it twice; a claim older than a day (a device that never finished) is void.
 *  `asked`: the WhatsApp button, which gets an answer when there is nothing too. */
export async function takeInbox(asked = false) {
  if (!ui.token || ui.busy || !('caches' in window)) return;
  const files = await withToken(() => driveList(`appProperties has { key='app' and value='${APP}' } and appProperties has { key='role' and value='wa-inbox' } and trashed=false`, 'id,name,mimeType,description,appProperties'));
  if (ui.busy) return;
  const cache = await caches.open('kanibar-share');
  const old = await cache.match('wa-queue');
  const queue = old ? JSON.parse(await old.text()) : [];
  const known = new Set([...data.invoices.map((i) => i.sha256), ...Object.keys(data.seenFiles ?? {})].filter(Boolean));
  const { mine, phone } = shareOut(files, SESSION, Date.now());
  if (phone.length) lookAgain();
  let already = 0, taken = 0, failed = 0;
  if (mine.length) { ui.busy = { text: 'מוריד את הקבצים מווטסאפ...', done: 0, total: mine.length }; render(); }
  for (const f of mine) {
    const sha = f.appProperties.sha256;
    try {
      if (known.has(sha)) { already++; await settleInbox(f.id, f.appProperties.reading); }
      else if (!queue.some((q) => q.sha === sha)) {
        // The list may be minutes old by now, and the phone may have taken the file since.
        const now = await drive(`${DRIVE}/${f.id}?fields=id,trashed,appProperties`);
        if (now.trashed || now.appProperties?.role !== 'wa-inbox') continue;
        if (!shareOut([now], SESSION, Date.now()).mine.length) { lookAgain(); continue; }
        const reading = now.appProperties.reading ?? null, read = await phoneReading(reading);
        await drive(`${DRIVE}/${f.id}?fields=id`, json('PATCH', { appProperties: { claim: SESSION, claimAt: String(Date.now()) } }));
        if (!read) {
          const r = await fetch(`${DRIVE}/${f.id}?alt=media`, { headers: { Authorization: 'Bearer ' + ui.token } });
          if (!r.ok) throw new Error(`Drive ${r.status}`);
          await cache.put('wa/' + sha, new Response(await r.blob(), { headers: { 'Content-Type': f.mimeType } }));
        }
        let about = {};
        try { about = JSON.parse(f.description ?? '{}'); } catch { /* only who and when */ }
        const at = about.at ? new Date(about.at) : null, two = (n) => String(n).padStart(2, '0');
        queue.push({ sha, inbox: f.id, reading, read, name: f.name, chat: about.group ?? null, sender: about.sender ?? null, caption: null,
          date: at ? `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` : null, time: at ? `${two(at.getHours())}:${two(at.getMinutes())}` : null });
        await cache.put('wa-queue', new Response(JSON.stringify(queue)));
        taken++;
      }
    } catch (e) { failed++; console.warn('wa-inbox', f.name, e); }
    if (ui.busy) ui.busy.done++;
    render();
  }
  if (mine.length) { ui.busy = null; render(); }
  if (queue.length) {
    if (already) ui.waStats = { skipped: 0, already };
    if (taken) ui.waNotes = { 0: 'הטלפון העלה אותם ל-Drive מתוך הגיבוי של ווטסאפ', 1: 'אין זיפ: הקבצים הגיעו אחד-אחד', 2: queue.some((q) => q.read) ? `${queue.filter((q) => q.read).length} כבר נקראו בטלפון · ${queue.filter((q) => !q.read).length} לקריאה` : `${queue.length} לקריאה` };
    await importQueue(cache);
    if (failed) note(`${ui.message?.text ?? ''} ${failed} קבצים מווטסאפ לא ירדו מ-Drive, וינסו שוב בפתיחה הבאה.`.trim());
  } else if (failed) note(`${failed} קבצים מווטסאפ לא ירדו מ-Drive. ננסה שוב בפתיחה הבאה.`);
  else if (asked || OPENED.has('wa')) {
    OPENED.delete('wa'); // said once, not after every renewal
    const others = files.length - mine.length - phone.length;
    note(phone.length ? `הטלפון קורא עכשיו ${phone.length} קבצים מווטסאפ ברקע. אפשר לסגור את האפליקציה, והחשבוניות יתווספו כאן בפתיחה הבאה.` : others ? `${others} קבצים מווטסאפ נקראים עכשיו במכשיר אחר.` : already ? 'הקבצים מווטסאפ כבר באפליקציה.' : inAndroidApp() ? 'לא הועלו קבצים חדשים מווטסאפ. תמונות שמחכות לבחירה נמצאות במסך הווטסאפ.' : 'אין קבצים חדשים מווטסאפ. הטלפון מעלה אותם כל בוקר, או מכפתור הווטסאפ באפליקציה בטלפון.', 'ok');
  }
}

/** The same document already here: same supplier, type, number, day and total. The total is part of it on purpose: the
 *  number alone is not trusted, and two purchases from one place on one day differ in number or in amount. */
function sameDoc(x, i) {
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  return i.status === 'ok' && x.status === 'ok' && !!digits(x.number) && digits(x.number) === digits(i.number)
    && x.total != null && i.total != null && Math.round(x.total * 100) === Math.round(i.total * 100)
    && !!x.date && x.date === i.date && (x.docType ?? '') === (i.docType ?? '')
    && (supplierKey(x) === supplierKey(i) || (!!x.supplier && norm(x.supplier) === norm(i.supplier)));
}
/** Puts the invoice files among the shared ones (inside a zip too) in the import queue, with what the chat says about
 *  each (who sent it, when, its caption). Files already here, or already found not to be invoices, are left out.
 *  `src` says where they came from: a WhatsApp share or export, or files picked in "הוספת חשבוניות" ('files'). */
async function queueShared(files, cache, src = 'whatsapp') {
  const wa = src === 'whatsapp';
  ui.busy = { text: wa ? 'פותח את מה ששותף...' : 'פותח את הקבצים...', done: 0, total: 0, steps: { at: 1, notes: { 0: files.map((f) => f.name).join(', ') } } };
  render();
  const entries = [];
  let zipName = null, txtName = null, chat = '';
  for (const f of files) {
    if (isZip(f)) { entries.push(...await unzip(f)); zipName ??= f.name; }
    else entries.push({ name: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
  }
  for (const e of entries.filter((e) => /\.txt$/i.test(e.name))) { chat += new TextDecoder().decode(await e.read()) + '\n'; txtName ??= e.name; }
  const name = chatName(txtName) || chatName(zipName);
  const index = chatIndex(chat);
  const known = new Set([...data.invoices.map((i) => i.sha256), ...Object.keys(data.seenFiles ?? {})].filter(Boolean));
  const old = await cache.match('wa-queue');
  const queue = old ? JSON.parse(await old.text()) : [];
  let skipped = 0, already = 0;
  const notes = { ...ui.busy.steps.notes, 1: `${entries.length} קבצים${name ? ` מהצ'אט ${name}` : ''}` };
  ui.busy = { text: wa ? 'בודק את הקבצים ששותפו...' : 'בודק את הקבצים...', done: 0, total: entries.length, steps: { at: 2, notes } };
  for (const e of entries) {
    ui.busy.done++;
    if (!isCandidate(e.name, e.size, wa)) { if (!/\.txt$/i.test(e.name)) skipped++; continue; }
    const bytes = await e.read();
    const sha = await sha256(bytes);
    if (known.has(sha) || queue.some((q) => q.sha === sha)) { already++; continue; }
    const m = index.get(e.name) ?? {};
    queue.push({ sha, name: e.name, ...(wa ? {} : { src }), chat: name, date: m.date ?? nameDate(e.name), time: m.time ?? null, sender: m.sender ?? null, caption: m.caption ?? null });
    await cache.put('wa/' + sha, new Response(bytes, { headers: { 'Content-Type': mimeType(e.name) } }));
    if (ui.busy.done % 10 === 0) render();
  }
  await cache.put('wa-queue', new Response(JSON.stringify(queue)));
  ui.waStats = { skipped, already };
  ui.waNotes = { ...notes, 2: [`${queue.length} לקריאה`, already ? `${already} כבר באפליקציה` : '', skipped ? `${skipped} אחרים (קול, וידאו, מדבקות)` : ''].filter(Boolean).join(' · ') };
  ui.busy = null;
}

/** Reads the queued files one at a time, slowly (Gemini's free tier), and adds the invoices; the rest are remembered
 *  as not invoices, so sharing the same chat again skips them. */
async function importQueue(cache) {
  const since = Date.now();
  const r = await cache.match('wa-queue');
  if (!r || ui.busy) return;
  const queue = JSON.parse(await r.text());
  const stats = { added: 0, not: 0, failed: 0, skipped: 0, already: 0, ...(ui.waStats ?? {}) };
  ui.waStats = null;
  const notes = ui.waNotes;
  ui.waNotes = null;
  if (!queue.length) {
    await cache.delete('wa-queue');
    return note(stats.already ? `כל ${stats.already} הקבצים כבר באפליקציה (או נבדקו ולא היו חשבוניות).` : 'לא נמצאו קבצי חשבוניות (PDF או תמונות).', 'ok');
  }
  const wa = queue.some((q) => (q.src ?? 'whatsapp') === 'whatsapp');
  const text = `${wa ? `מייבא מווטסאפ${queue[0].chat ? ` (${queue[0].chat})` : ''}` : 'מייבא את הקבצים'}: ${queue.every((q) => q.read) ? 'מוסיף את מה שהטלפון כבר קרא' : 'קורא כל קובץ, אחד בכל פעם'}`;
  ui.busy = { import: true, steps: { at: 3, notes: notes ?? { 0: 'הושלם כשהקובץ שותף, בפתיחה קודמת של האפליקציה', 1: 'הושלם בפתיחה קודמת', 2: 'הושלם בפתיחה קודמת: הקבצים שנמצאו מחכים כאן לקריאה' } }, text, done: 0, total: queue.length, hint: 'השאר את האפליקציה פתוחה: המסך נשאר דולק עד שהייבוא נגמר. אם היא תיסגר, הייבוא ייעצר וימשיך מאותו קובץ כשתפתח אותה שוב.' };
  ui.message = null;
  // A phone stops a page it does not show (the app closed, or the screen off): the screen stays on while importing.
  let lock = null;
  const keepAwake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {}); };
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
  // The progress goes into the data too, so the site open on another device shows that this one is importing.
  const mark = () => { data.importing = { by: SESSION, device: /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'בטלפון' : 'במחשב אחר', chat: queue[0]?.chat ?? null, done: ui.busy.done, total: ui.busy.total, at: Date.now() }; };
  mark(); save();
  render();
  let stop = null;
  while (queue.length) {
    const q = queue[0];
    let keepFile = false;
    // Already here (imported on another device, from the same chat) or found before not to be an invoice: skipped.
    const known = data.invoices.some((i) => i.sha256 === q.sha) || data.seenFiles?.[q.sha];
    if (known) stats.already++;
    const file = known || q.read ? null : await cache.match('wa/' + q.sha);
    if (file || (q.read && !known)) {
      const bytes = file && new Uint8Array(await file.arrayBuffer()), type = mimeType(q.name);
      let x = null;
      if (q.read) x = fromExtraction(q.read); // read by the phone in the background: no second call to Gemini
      for (let attempt = 0; !x; attempt++) {
        ui.busy.phase = 'קורא את החשבונית'; render();
        try { x = fromExtraction(await readFile(q.name, type, bytes)); break; } catch (e) {
          if (e.fatal) { stop = e; break; }
          if (/\b429\b|RESOURCE_EXHAUSTED/.test(e.message) && attempt < 2) { ui.busy.text = text + ' — גוגל ביקשה להאט, ממתין דקה...'; render(); await sleep(60000); ui.busy.text = text; continue; }
          x = { status: 'error', error: e.message };
          break;
        }
      }
      if (stop) break;
      ui.busy.last = x.status === 'not' ? 'לא חשבונית, דולג' : x.status === 'error' ? 'לא נקרא, מחכה ב"לבדיקה"' : [x.supplier, x.total != null ? money(x.total) : ''].filter(Boolean).join(' · ') || 'נוסף';
      if (x.status === 'not') { (data.seenFiles ??= {})[q.sha] = 'not'; stats.not++; }
      else if (data.invoices.some((i) => sameDoc(x, i))) { stats.dupe = (stats.dupe ?? 0) + 1; ui.busy.last = 'כבר קיימת באפליקציה, דולג'; }
      else {
        // Kept in Drive, to show it and to read it again later.
        ui.busy.phase = 'שומר את הקובץ ב-Drive'; render();
        // A failed save (a token that ran out mid-import, a Drive hiccup) is tried again; if it still fails the file stays in
        // the cache, the invoice is flagged, and the summary says so, so the file can be saved when the invoice is opened.
        let driveId = null;
        if (q.inbox) driveId = q.inbox; // came through Drive: that file is the one kept
        for (let t = 0; t < 3 && !driveId; t++) {
          driveId = await withToken(() => uploadFile(q.name, type, bytes, { role: 'file' })).catch(() => null);
          if (!driveId && t < 2) await sleep(4000 * (t + 1));
        }
        if (!driveId) { stats.nofile = (stats.nofile ?? 0) + 1; keepFile = true; }
        const received = q.date ? Date.parse(`${q.date}T${(q.time ?? '12:00').padStart(5, '0')}`) || Date.now() : Date.now();
        const waItem = (q.src ?? 'whatsapp') === 'whatsapp';
        data.invoices.push({ id: uid(), added: Date.now(), source: waItem ? 'whatsapp' : 'files', chat: q.chat, from: q.sender, received, fileName: q.name, sha256: q.sha, driveId,
          subject: waItem ? ['ווטסאפ', q.chat, q.sender, q.caption].filter(Boolean).join(' · ') : q.name, ...x, date: x.date ?? q.date ?? null });
        if (x.status === 'error') stats.failed++; else stats.added++;
      }
    }
    if (q.inbox) await withToken(() => settleInbox(q.inbox, q.reading)).catch((e) => console.warn('wa-inbox', e)); // left there, the next look settles it
    queue.shift();
    if (!keepFile) await cache.delete('wa/' + q.sha);
    await cache.put('wa-queue', new Response(JSON.stringify(queue)));
    ui.busy.done++;
    mark();
    save(ui.busy.done % 3 === 0);
    render();
    if (queue.length && !q.read) await sleep(3000);
  }
  document.removeEventListener('visibilitychange', keepAwake);
  lock?.release().catch(() => {});
  if (!queue.length) await cache.delete('wa-queue');
  if (ui.busy?.steps) { ui.busy.steps.at = 4; render(); }
  delete data.importing;
  save();
  ui.busy = null;
  const parts = [`נוספו ${stats.added} חשבוניות${wa ? ' מווטסאפ' : ''}`, stats.not ? `${stats.not} קבצים לא היו חשבוניות ודילגתי עליהם` : '', stats.already ? `${stats.already} כבר היו באפליקציה` : '', stats.dupe ? `${stats.dupe} חשבוניות לא נוספו כי אותו מסמך (אותו ספק, מספר, תאריך וסכום) כבר קיים` : '',
    stats.skipped ? `${stats.skipped} קבצים אחרים${wa ? ' (הודעות קוליות, סרטונים, מדבקות)' : ''} לא נבדקו` : '', stats.failed ? `${stats.failed} לא נקראו ומחכים ב"לבדיקה"` : '', stats.nofile ? `${stats.nofile} נוספו בלי שהקובץ נשמר ב-Drive (נשמר במכשיר הזה, ויישמר כשתפתח אותם)` : '', outsideNote(since).replace(/\.$/, '')].filter(Boolean);
  note(stop ? `הייבוא נעצר: ${stop.message} — ${queue.length} קבצים ממתינים, והייבוא ימשיך כשהאפליקציה תיפתח שוב.` : parts.join('. ') + '.', stop || stats.nofile ? 'error' : 'ok');
}
