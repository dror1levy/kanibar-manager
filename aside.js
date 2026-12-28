// The documents beside טופלו (to check, not counted, deleted): which they are, in what groups, and what the filters let through.

import { withToken } from './auth.js';
import { START, WHOLE_SUPPLIER } from './const.js';
import { fmtDate, h, norm } from './dom.js';
import { supplierKey, view } from './invoices.js';
import { sourceKind } from './labels.js';
import { reread } from './read.js';
import { inPeriod, pass, picked } from './reports.js';
import { data, note, render, ui } from './state.js';
import { live, save } from './store.js';

/** The filters of the invoices' lists, all but the report. */
export function passFilters(i) {
  const q = norm(ui.search);
  return pass('category', i.category) && pass('type', i.docType ?? 'tax_invoice') &&
    pass('location', i.location ?? 'none') && pass('source', sourceKind(i)) && !(ui.hiddenSuppliers ?? []).includes(i.key) &&
    (!q || norm(i.supplierName).includes(q) || norm(i.legalName).includes(q) || norm(i.number).includes(q) || norm(i.subject).includes(q));
}

// The reasons a document is in one of the sub-tabs beside טופלו: a filter in each tab. `test` tells which documents,
// `hint` explains the reason when it alone is picked, and `extra` is its tags (SPAN) and its buttons in the file panel.
export function asideGroups(part) {
  const link = (label, onclick, attrs = {}) => h('button', { class: 'link', ...attrs, onclick }, label);
  const patch = (i, p) => { Object.assign(data.invoices.find((x) => x.id === i.id), p); save(); render(); };
  const approveSupplier = (i) => {
    const list = live().filter((x) => supplierKey(x) === i.key);
    list.forEach((x) => { x.approved = true; }); save();
    note(`${list.length} החשבוניות של ${i.supplierName} סומנו "על שם העסק" ויצאו מ"ממתינות לאישורך".`, 'ok');
  };
  const reasons = { link: 'קישור שלא הצלחתי להוריד', nofile: 'אין קובץ ואין קישור', locked: 'קובץ מוגן בסיסמה', error: 'הקריאה נכשלה' };
  const linkish = (i) => ['link', 'nofile'].includes(i.status);
  // The panel has its own "שחזר" for a deleted one.
  if (part === 'deleted') return [{ id: 'deleted', title: 'נמחקו', hint: '', test: (i) => !!i.deleted,
    extra: (i) => h('span', { class: 'tag' }, 'נמחקה ' + fmtDate(new Date(i.deleted).toISOString().slice(0, 10))) }];
  if (part === 'skipped') return [
    { id: 'dup', title: 'כפילויות', hint: 'אותו ספק, אותו סוג מסמך ואותו מספר כמו מסמך אחר, קבלה שחוזרת על חשבונית מס/קבלה שכבר ברשימה, או שסימנת ידנית ככפילות. לא נספרות בסיכום.',
      test: (i) => i.dup && !i.excluded, extra: (i) => link('זו לא כפילות', () => patch(i, { keep: true, manualDup: false })) },
    { id: 'covered', title: 'קבלות על חשבוניות קיימות', hint: 'קבלה על תשלום של חשבונית מס שכבר ברשימה (אותו ספק ואותו סכום). כדי לא לספור את ההוצאה פעמיים, הקבלה לא נספרת.',
      test: (i) => !!i.covered && !i.excluded, extra: (i) => [h('span', { class: 'tag' }, 'על חשבונית ' + i.covered), link('לספור בכל זאת', () => patch(i, { keep: true }))] },
    { id: 'early', title: 'לפני תחילת הפעילות', hint: `מסמכים מתאריך שלפני ${fmtDate(START)}. לא נספרים. אם התאריך נקרא לא נכון, תקן אותו בעריכה.`,
      test: (i) => i.early && !i.excluded && i.status !== 'not', extra: () => null },
    { id: 'not', title: 'סוננו כ"לא חשבונית"', hint: 'קבצים שאינם חשבונית הוצאה: הצעת מחיר, תעודת משלוח, חשבונית שהעסק עצמו הוציא (הכנסה), או דוח סיכום של וולט. לא נספרים.',
      test: (i) => i.status === 'not' && !i.notExpense && !i.excluded && !i.deliveryNote, extra: (i) => [
        i.fileName ? link('קרא שוב', (e) => { e.target.textContent = 'קורא...'; withToken(() => reread(i)).then(() => note('נקרא שוב.', 'ok')).catch((err) => note(err.message)); }) : null,
        link('זו כן חשבונית', () => patch(i, { status: 'ok', keepAsInvoice: true }))] },
    { id: 'excluded', title: 'לא הוצאה של המסעדה', hint: 'מסמכים שסימנת כלא שייכים למסעדה (פרטי, לא קשור לעסק). לא נספרים. לידיעה, אין מה לעשות.',
      test: (i) => !!i.excluded, extra: (i) => link('כן של המסעדה', () => patch(i, { excluded: false })) },
    { id: 'sales', title: 'מסמכי מכירה של העסק (הכנסות)', hint: 'חשבוניות שהעסק הוציא לפלטפורמות, ודוחות סיכום של וולט. הם לא הוצאה ולכן לא נספרים בהוצאות, ומשמשים בלשונית "הכנסות מפלטפורמות". מופיעים כאן רק כדי שאפשר יהיה לתקן מסמך שסווג כך בטעות.',
      test: (i) => !!i.notExpense && !i.excluded, extra: (i) => [h('span', { class: 'tag' }, i.notExpense), link('זו בעצם הוצאה', () => patch(i, { keepAsInvoice: true }))] }];
  return [
    { id: 'recheck', title: 'הוחזרו לבדיקה', hint: 'חשבוניות שהחזרת לבדיקה. הן לא נספרות עד שתסמן שטופלו.',
      test: (i) => !!i.recheck && !i.excluded, extra: (i) => [h('span', { class: 'tag warn' }, i.recheckWhy || 'הוחזרה לבדיקה'), link('טופל, לספור', () => patch(i, { recheck: false, recheckWhy: null }))] },
    { id: 'noTax', title: '🚩 קבלות בלי חשבונית מס', hint: 'קבלות שנספרות בהוצאות, אבל אין כאן חשבונית מס עליהן: אי אפשר לקזז מהן מע"מ או להכיר בהן במס. בקש מהספק חשבונית מס ותוסיף אותה (הקבלה תצא לבד מהספירה). ארנונה לא מגיעה עם חשבונית מס, אז היא לא כאן.',
      test: (i) => !!i.noTaxInvoice, extra: (i) => link('תקין בלי חשבונית (ספק פטור)', () => patch(i, { receiptOk: true })) },
    { id: 'waiting', title: 'ממתינות לאישורך', hint: 'חשבוניות שחסר בהן פרט חובה: ספק, ח.פ של הספק, מספר, תאריך, סכום, או שם העסק כלקוח. לא נספרות עד שתשלים או תאשר.',
      test: (i) => i.waiting && !i.excluded && !i.dup && !i.early, extra: (i) => [
        link('אשר', () => patch(i, { approved: true }), { 'data-tip': 'החשבונית הזאת בלבד: היא של המסעדה ונכונה, גם אם חסר בה פרט. היא תיספר בדוח.' }),
        i.buyer === 'ok' ? null : link(WHOLE_SUPPLIER, () => approveSupplier(i), { 'data-tip': `כל החשבוניות שכבר יש כאן מהספק הזה (${i.supplierName}) מאושרות כשל המסעדה ונספרות בדוח, גם אם לא כתוב בהן שם העסק. חשבונית חדשה ממנו בעתיד תצטרך אישור משלה.` }),
        link('לא הוצאה של המסעדה', () => patch(i, { excluded: true }))] },
    { id: 'link', title: 'קישורים שלא ירדו ומיילים חשודים', hint: 'מיילים שמדברים על חשבונית, אבל הקישור לא הוריד קובץ או שאין בהם קובץ בכלל. פתח את הקישור או את המייל, הורד את החשבונית והוסף אותה ידנית (+ הוסף חשבונית), ואז כבה "הוצאה של המסעדה" במסמך הזה.',
      test: (i) => i.needsCheck && linkish(i), extra: (i) => [h('span', { class: 'tag warn' }, reasons[i.status]),
        i.link ? h('a', { class: 'link', href: i.link, target: '_blank', rel: 'noopener' }, 'פתח קישור') : null,
        link('טופל / לא רלוונטי', () => patch(i, { excluded: true }))] },
    { id: 'need', title: 'צריך השלמה', hint: 'חשבוניות שחסר בהן סכום או תאריך. פתח את הקובץ, ותקן בעריכה.',
      test: (i) => i.needsCheck && !linkish(i), extra: (i) => [h('span', { class: 'tag warn' }, reasons[i.status] ?? (i.total == null ? 'חסר סכום' : 'חסר תאריך')),
        i.status === 'error' && i.fileName ? link('קרא שוב', () => reread(i).then(render).catch((e) => note(e.message))) : null] }];
}
/** The documents of one of these sub-tabs, before any filter. */
export function asideDocs(all, part) {
  const groups = asideGroups(part);
  return (part === 'deleted' ? view(data.invoices.filter((i) => i.deleted)) : all).filter((i) => groups.some((g) => g.test(i)));
}
/** Those of them that pass the report, the reason and the other filters. */
export function asideRows(all, part) {
  const groups = asideGroups(part), why = picked('why-' + part);
  return asideDocs(all, part).filter((i) => inPeriod(i) && (!why.length || groups.some((g) => why.includes(g.id) && g.test(i))) && passFilters(i));
}
