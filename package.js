// The CSV export, and the package for the accountant.

import { withToken } from './auth.js';
import { APP, DRIVE, REPORT_TABS, typeName, UPLOAD } from './const.js';
import { fmtDate, h } from './dom.js';
import { signed, view } from './invoices.js';
import { labels, sourceName } from './labels.js';
import { invoiceFile } from './read.js';
import { canFile, filedAt, outsideReport, picked, reportName, reportOf, shownReport } from './reports.js';
import { data, note, render, tokenFresh, ui } from './state.js';
import { drive, driveList, folder, json, save } from './store.js';

/** The CSV text (with a BOM, so Excel reads the Hebrew): the export's columns, then any extra [name, fn] columns. */
function csvText(rows, extra = []) {
  const cols = ['תאריך', 'דיווח', 'ספק', 'ח.פ/ע.מ', 'מספר חשבונית', 'סוג', 'קטגוריה', 'מקום', 'לפני מע"מ', 'מע"מ', 'סה"כ', 'מקור', 'נושא המייל', 'הונפק על ידי', 'ח.פ המנפיק', ...extra.map((x) => x[0])];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((i) => [fmtDate(i.date), reportOf(i) ? reportName(reportOf(i)) : '', i.legalName, i.taxId, i.number, typeName(i.docType), i.category, i.location ?? '', i.beforeVat, i.vat, signed(i),
    sourceName(i), i.subject, i.issuer?.name, i.issuer?.taxId, ...extra.map((x) => x[1](i))].map(cell).join(','));
  return '﻿' + [cols.map(cell).join(','), ...lines].join('\r\n');
}
export function exportCsv(rows) {
  const aside = { check: 'לבדיקה', skipped: 'לא נספרו', deleted: 'נמחקו' }[ui.tab];
  const blob = new Blob([csvText(rows, aside ? [['סטטוס', (i) => labels(i).map(([t]) => t).join(', ')]] : [])], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `קניבר-חשבוניות-${aside ? aside + '-' : ''}${REPORT_TABS.includes(ui.tab) ? (shownReport() === 'all' ? 'כל הדיווחים' : 'דיווח ' + reportName(shownReport())) : picked('year').filter((y) => y !== '-').join('+') || 'הכל'}.csv` });
  a.click();
}

// The package for the accountant: for one report, a folder in Drive inside the app's folder, with a copy of every
// document counted in it and a CSV that lists every document of the report with its status. Copies and not
// shortcuts: a shortcut does not share its file, so the accountant could not open it without the main folder
// (which holds the state file), and a document found in Gmail has no Drive file to point at. The folder carries
// appProperties pkg/report and not `app`, so folder() never mistakes it for the main one; nothing in the app lists
// the folder's files, so the copies are never read as invoices. Running it again updates the same folder.

const hasFile = (i) => !!(i.driveId || i.fileName || i.link);
// The same "waiting for the owner" as the לבדיקה tab.
const inReview = (i) => !!(i.needsCheck || i.noTaxInvoice || (i.recheck && !i.excluded) || (i.waiting && !i.excluded && !i.dup && !i.early));
const skipReason = (i) => i.docType === 'delivery_note' ? 'תעודת משלוח' : labels(i)[0][0];
/** One report's documents: what goes to the accountant (counted, as in the report), what still waits for the owner,
 *  and how many are left out for each reason. */
function packageSummary(all, r) {
  const docs = all.filter((i) => reportOf(i) === r);
  const skipped = new Map();
  for (const i of docs) if (!i.counted && !inReview(i)) skipped.set(skipReason(i), (skipped.get(skipReason(i)) ?? 0) + 1);
  const included = docs.filter((i) => i.counted);
  return { docs, included, review: docs.filter(inReview), skipped, noFile: included.filter((i) => !hasFile(i)), outside: included.filter(outsideReport) };
}
const packageStatus = (i) => i.counted ? 'נכלל' + (hasFile(i) ? '' : ', אין קובץ') + (inReview(i) ? ' (לבדיקה: ' + labels(i)[0][0] + ')' : '')
  : inReview(i) ? 'לא נכלל, ממתין לבדיקה: ' + labels(i)[0][0] : 'לא נספר: ' + skipReason(i);
const safeName = (s) => String(s).replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();
function packageFileName(i) {
  const ext = /\.[a-z0-9]{2,5}$/i.exec(i.fileName ?? '')?.[0] ?? '.pdf';
  return safeName([i.date ?? 'ללא תאריך', i.supplierName, typeName(i.docType), i.number].filter(Boolean).join(' ')) + ext;
}
const packageFolderName = (r) => `דיווח ${r} (${reportName(r)})`;
const packageIndexName = (r) => `רשימת מסמכים - דיווח ${reportName(r)}.csv`;
/** The index: every document of the report, by date, with its status and the name of its copy in the folder. */
function packageCsv(s) {
  const rows = [...s.docs].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  return csvText(rows, [['סטטוס', packageStatus], ['מחוץ לתקופה', (i) => outsideReport(i) ? 'כן' : ''],
    ['קובץ בתיקייה', (i) => i.counted && hasFile(i) ? packageFileName(i) : '']]);
}
/** What to change in the folder. existing: its copies, [{ id, name, inv }]. A copy of an invoice no longer counted
 *  goes, a second copy of the same invoice goes, a missing one is added, and one whose name changed is renamed. */
function packagePlan(included, existing) {
  const want = new Map(included.filter(hasFile).map((i) => [i.id, i]));
  const have = new Map(), remove = [];
  for (const f of existing) { if (!want.has(f.inv) || have.has(f.inv)) remove.push(f); else have.set(f.inv, f); }
  return { add: [...want.values()].filter((i) => !have.has(i.id)), remove,
    rename: [...have.values()].map((f) => ({ f, name: packageFileName(want.get(f.inv)) })).filter((x) => x.name !== x.f.name) };
}
const packageFolderQuery = (r) => `mimeType='application/vnd.google-apps.folder' and appProperties has { key='pkg' and value='${APP}' } and appProperties has { key='report' and value='${r}' } and trashed=false`;
/** Builds or updates the report's folder in Drive; returns what was done. progress(text) says where it is. */
async function buildPackage(r, progress) {
  const s = packageSummary(view(), r);
  const fid = (await driveList(packageFolderQuery(r), 'id'))[0]?.id ?? (await drive(`${DRIVE}?fields=id`, json('POST',
    { name: packageFolderName(r), mimeType: 'application/vnd.google-apps.folder', parents: [await folder()], appProperties: { pkg: APP, report: r } }))).id;
  const children = await driveList(`'${fid}' in parents and trashed=false`, 'id,name,appProperties');
  const existing = children.filter((f) => f.appProperties?.kind === 'doc').map((f) => ({ id: f.id, name: f.name, inv: f.appProperties.inv }));
  const plan = packagePlan(s.included, existing);
  const failed = [];
  for (const f of plan.remove) await drive(`${DRIVE}/${f.id}?fields=id`, json('PATCH', { trashed: true }));
  for (const { f, name } of plan.rename) await drive(`${DRIVE}/${f.id}?fields=id`, json('PATCH', { name }));
  let n = 0;
  for (const i of plan.add) {
    progress(`מעתיק מסמכים לתיקייה: ${++n} מתוך ${plan.add.length}`);
    const meta = { name: packageFileName(i), parents: [fid], appProperties: { pkg: APP, kind: 'doc', inv: i.id } };
    try {
      if (i.driveId) await drive(`${DRIVE}/${i.driveId}/copy?fields=id`, json('POST', meta));
      else {
        const file = await invoiceFile(i);
        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
        form.append('file', new Blob([file.bytes], { type: file.type }));
        await drive(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form });
      }
    } catch (e) {
      if (/פג תוקף/.test(e.message)) throw e;
      failed.push(i);
    }
  }
  progress('כותב את רשימת המסמכים');
  const csv = new Blob([packageCsv(s)], { type: 'text/csv' });
  const index = children.find((f) => f.appProperties?.kind === 'index');
  if (index) {
    await drive(`${DRIVE}/${index.id}?fields=id`, json('PATCH', { name: packageIndexName(r) }));
    await drive(`${UPLOAD}/${index.id}?uploadType=media&fields=id`, { method: 'PATCH', body: csv });
  } else {
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name: packageIndexName(r), parents: [fid], appProperties: { pkg: APP, kind: 'index' } })], { type: 'application/json' }));
    form.append('file', csv);
    await drive(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form });
  }
  return { fid, added: plan.add.length - failed.length, removed: plan.remove.length, renamed: plan.rename.length, failed, kept: existing.length - plan.remove.length };
}
export const validEmail = (s) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(s);
export const accountantEmail = () => data.business?.accountantEmail ?? '';
/** View-only access to one report's folder; Drive itself emails the address. drive.file covers it: the app made the folder. */
const shareFolder = (fid, email) => drive(`${DRIVE}/${fid}/permissions?sendNotificationEmail=true&fields=id`,
  json('POST', { type: 'user', role: 'reader', emailAddress: email }));
/** Who the report's folder is shared with, as Drive says (so a share made or removed in Drive shows too). Asked once
 *  per opening of the box, and only with a live sign-in: it never opens Google's window by itself. */
function folderShares(r) {
  if (ui.shared?.r === r) return ui.shared;
  if (!ui.token || ui.stale || !tokenFresh()) return null;
  const st = ui.shared = { r };
  (async () => {
    const fid = (await driveList(packageFolderQuery(r), 'id'))[0]?.id;
    const perms = fid ? (await drive(`${DRIVE}/${fid}/permissions?fields=permissions(type,role,emailAddress,domain)`)).permissions ?? [] : [];
    st.with = perms.filter((p) => p.role !== 'owner').map((p) => p.type === 'anyone' ? 'כל מי שיש לו את הקישור' : p.emailAddress ?? p.domain);
  })().catch(() => { st.failed = true; }).finally(() => { if (ui.shared === st) render(); });
  return st;
}
/** The box under the report picker: what the package of the shown report holds, and the buttons that make and share it. */
export function packageCard(all) {
  const r = shownReport(), s = packageSummary(all, r), st = ui.pkgState ?? {};
  const busy = st.r === r && st.busy;
  const run = () => {
    ui.pkgState = { r, busy: true, text: 'מתחיל' };
    render();
    withToken(() => buildPackage(r, (text) => { ui.pkgState.text = text; render(); }))
      .then((res) => { ui.pkgState = { r, done: res }; })
      .catch((e) => { ui.pkgState = { r }; note(e.message); })
      .finally(() => { ui.shared = null; render(); });
  };
  // The address typed in the box is for this send only; the one kept for next time is set in the settings.
  const share = () => {
    const to = (ui.shareTo ?? accountantEmail()).trim();
    if (!validEmail(to)) return note(to ? `"${to}" אינה כתובת מייל תקינה.` : 'כתוב את כתובת המייל של רואה החשבון.');
    const name = packageFolderName(r);
    if (!confirm(`לשתף את התיקייה "${name}" עם ${to}?\n\nהתיקייה תעודכן (או תיווצר) לפני השיתוף. הגישה היא לצפייה בלבד, ו-Drive ישלח לכתובת הזאת מייל על השיתוף.`)) return;
    ui.pkgState = { r, busy: true, text: 'מתחיל' };
    render();
    withToken(async () => {
      const done = await buildPackage(r, (text) => { ui.pkgState.text = text; render(); });
      ui.pkgState.done = done;
      if (done.failed.length && !confirm(`${done.failed.length} מסמכים לא הועתקו לתיקייה. לשתף את "${name}" עם ${to} בכל זאת?`)) {
        note('התיקייה לא שותפה.');
        return done;
      }
      ui.pkgState.text = 'משתף את התיקייה';
      render();
      try { await shareFolder(done.fid, to); } catch (e) {
        if (/פג תוקף/.test(e.message)) throw e;
        throw new Error(`השיתוף עם ${to} לא הצליח (${e.message}). התיקייה לא שותפה; בדוק את הכתובת ונסה שוב.`);
      }
      note(`התיקייה "${name}" שותפה לצפייה עם ${to}.`, 'ok');
      return done;
    })
      .then((done) => { ui.pkgState = { r, done }; })
      .catch((e) => { ui.pkgState = { r, done: ui.pkgState.done }; note(e.message); })
      .finally(() => { ui.shared = null; render(); });
  };
  const res = st.r === r ? st.done : null;
  const shares = busy ? null : folderShares(r);
  const li = (text, tone) => h('li', { class: tone ?? null }, text);
  return h('div', { class: 'card pkg' },
    h('div', { class: 'box-head' }, h('h2', {}, `חבילה לרואה החשבון · דיווח ${reportName(r)}`),
      h('button', { class: 'link', onclick: () => { ui.pkg = null; ui.shareTo = null; render(); } }, 'סגור')),
    h('ul', {},
      li(`${s.included.length} מסמכים נכללים (נספרים בדוח)` + (s.noFile.length ? `, ל-${s.noFile.length} מהם אין קובץ` : '')),
      s.outside.length ? li(`${s.outside.length} מהם מתוארכים מחוץ לתקופה (מסומנים ברשימה)`, 'warn-text') : null,
      s.review.length ? li(`${s.review.length} מסמכים עדיין מחכים לבדיקה שלך (לשונית לבדיקה)` + (s.review.some((i) => i.counted) ? '. מה שנספר מהם נכלל, השאר לא' : ''), 'warn-text') : null,
      s.skipped.size ? li('לא נספרו: ' + [...s.skipped].map(([why, n]) => `${why} ${n}`).join(' · '), 'muted') : null),
    h('p', { class: 'muted small' }, `נוצרת תיקייה "${packageFolderName(r)}" בתוך התיקייה של האפליקציה ב-Drive, עם עותק של כל מסמך שנכלל וקובץ CSV עם כל מסמכי הדיווח והסטטוס של כל אחד. הפעלה חוזרת מעדכנת את אותה תיקייה.`),
    busy ? h('p', {}, st.text + '...')
      : h('button', { class: 'primary', disabled: !ui.token || !s.docs.length, onclick: run }, res ? 'עדכן שוב' : 'צור / עדכן את התיקייה ב-Drive'),
    res ? h('p', { class: res.failed.length ? 'warn-text' : null },
      `התיקייה מעודכנת: ${res.added} נוספו, ${res.kept} כבר היו` + (res.removed ? `, ${res.removed} הוסרו (כבר לא נספרים)` : '') + (res.renamed ? `, ${res.renamed} שמות עודכנו` : '') + '. ',
      res.failed.length ? `לא הצלחתי להעתיק ${res.failed.length}: ${res.failed.map((i) => i.supplierName + ' ' + fmtDate(i.date)).join(', ')}. ` : '',
      h('a', { href: `https://drive.google.com/drive/folders/${res.fid}`, target: '_blank', rel: 'noopener' }, 'פתח ב-Drive')) : null,
    h('div', { class: 'pkg-share' },
      !shares ? null : shares.failed ? h('p', { class: 'muted small' }, 'לא הצלחתי לבדוק ב-Drive עם מי התיקייה משותפת.')
        : !shares.with ? h('p', { class: 'muted small' }, 'בודק עם מי התיקייה משותפת...')
        : shares.with.length ? h('p', { class: 'pkg-shared' }, '✓ התיקייה משותפת עם: ', h('bdi', {}, shares.with.join(', ')))
        : h('p', { class: 'muted small' }, 'התיקייה עדיין לא משותפת.'),
      h('label', { for: 'share-to' }, 'שיתוף עם רואה החשבון (צפייה בלבד):'),
      h('input', { id: 'share-to', type: 'email', dir: 'ltr', value: ui.shareTo ?? accountantEmail(), placeholder: 'name@example.com',
        oninput: (e) => { ui.shareTo = e.target.value; } }),
      h('button', { disabled: busy || !ui.token || !s.docs.length, onclick: share }, 'שתף את התיקייה'),
      accountantEmail() ? null : h('p', { class: 'muted small' }, 'את הכתובת הקבועה שומרים בלשונית ⚙ הגדרות.')));
}

/** Marks the shown report as filed, or takes the mark back: { label, title, filed, act }, or null where there is nothing to mark. */
export function filing(all) {
  const r = shownReport();
  if (r === 'all' || !canFile(r)) return null;
  const at = filedAt(r), name = reportName(r);
  // The report stays on the screen, though the one being prepared is now another.
  const done = (text) => { ui.rep = r; save(); note(text, 'ok'); };
  if (at) return { filed: true, label: `✓ הוגש ב-${fmtDate(new Date(at).toLocaleDateString('sv'))}`, title: 'ביטול הסימון שהדיווח הוגש', act: () => {
    if (!confirm(`לבטל את הסימון שדיווח ${name} הוגש?\n\nחשבוניות של התקופה הזאת שנוספו אחרי הסימון יחזרו לדיווח הזה, אם נוספו לפני שנסגר מעצמו (ב-16 בחודש שאחריו).`)) return;
    delete data.reports[r];
    done(`הסימון של דיווח ${name} בוטל.`);
  } };
  return { filed: false, label: 'הדיווח הוגש', title: 'סימון שהדיווח הוגש: מה שתוסיף אחר כך ייכנס לדיווח הבא', act: () => {
    const waiting = packageSummary(all, r).review.length;
    if (!confirm(`לסמן שדיווח ${name} הוגש?\n\nחשבונית מהתקופה הזאת שתוסיף מעכשיו תיכנס לדיווח הבא. מה שכבר בדיווח נשאר בו. אפשר לבטל את הסימון.`
      + (waiting ? `\n\nשים לב: ${waiting === 1 ? 'מסמך אחד בדיווח עוד מחכה' : waiting + ' מסמכים בדיווח עוד מחכים'} לבדיקה.` : ''))) return;
    (data.reports ??= {})[r] = { filed: Date.now() };
    done(`דיווח ${name} סומן כהוגש.`);
  } };
}
