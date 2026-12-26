// The settings tab.

import { fold, h } from './dom.js';
import { senderName, supplierKey, view } from './invoices.js';
import { activeSupplierDoc, rejoinRow, supplierNames } from './names.js';
import { accountantEmail, validEmail } from './package.js';
import { productLines, supplierList } from './products.js';
import { staffCard, staffProducts } from './staffadmin.js';
import { data, note, render, ui } from './state.js';
import { live, save } from './store.js';
import { agreements } from './widgets.js';

/** Folded, under the documents to check: the suppliers still shown by their legal name, to give each a short one. */
export function unnamedSuppliers(all) {
  const sups = new Map();
  for (const i of all.filter(activeSupplierDoc)) if (!data.supplierAlias?.[i.key] && !sups.has(i.key)) sups.set(i.key, { key: i.key, legal: i.legalName, n: all.filter((x) => x.key === i.key).length, docs: all.filter((x) => x.key === i.key) });
  const setAlias = (key, v) => { data.supplierAlias ??= {}; if (v.trim()) data.supplierAlias[key] = v.trim(); else delete data.supplierAlias[key]; save(); render(); };
  return sups.size ? fold('unnamedSuppliers', `ספקים שמחכים לשם קצר (${sups.size})`,
    h('p', { class: 'muted' }, 'ספקים שמוצגים עדיין בשם הרשמי מהחשבונית. שם קצר יוצג במקומו בכל האפליקציה (הרשימה המלאה בהגדרות).'),
    [...sups.values()].sort((a, b) => b.n - a.n).map((x) => rejoinRow(x, all,
      h('input', { type: 'text', placeholder: 'שם קצר', onchange: (e) => setAlias(x.key, e.target.value) })))) : null;
}
/**
 * One list of the business's details (its names, or its numbers): each one a chip with ×, removed after a
 * confirmation, and one empty box to add another (Enter or the button).
 */
function chipList(label, field, placeholder, clean, inputmode) {
  const items = data.business?.[field] ?? [];
  const put = (list) => { data.business = { ...(data.business ?? {}), [field]: list }; save(); render(); };
  const add = (input) => { const v = clean(input.value); if (!v) return; if (!items.includes(v)) put([...items, v]); else input.value = ''; };
  const box = h('input', { type: 'text', placeholder, inputmode, onkeydown: (e) => { if (e.key === 'Enter') add(e.target); } });
  return h('div', { class: 'chip-field' },
    h('div', { class: 'chip-label' }, label),
    h('div', { class: 'chips' },
      field === 'names' ? h('span', { class: 'chip fixed', title: 'תמיד נבדק' }, 'קניבר') : null,
      items.map((v) => h('span', { class: 'chip' }, v,
        h('button', { class: 'x', title: 'הסר', onclick: () => { if (confirm(`להסיר את "${v}" מהרשימה?`)) put(items.filter((x) => x !== v)); } }, '×'))),
      h('span', { class: 'chip-add' }, box, h('button', { class: 'small', onclick: () => add(box) }, 'הוסף'))));
}
/** The settings: whose name the invoices must carry, the suppliers' short names, the agreements. */
/**
 * Suppliers with no default category, and the category the owner set by hand most often on their invoices.
 * Only categories set on the invoice itself count (guesses are not evidence); a tie gives no default.
 */
function learnedCategories() {
  const votes = new Map();
  for (const inv of live()) {
    if (!inv.category || inv.excluded || inv.status !== 'ok') continue;
    const key = supplierKey(inv);
    if (data.supplierCategory[key]) continue;
    const m = votes.get(key) ?? votes.set(key, { name: inv.supplier || senderName(inv) || '?', n: new Map() }).get(key);
    m.n.set(inv.category, (m.n.get(inv.category) ?? 0) + 1);
  }
  const out = [];
  for (const [key, { name, n }] of votes) {
    const top = [...n].sort((a, b) => b[1] - a[1]);
    if (top.length > 1 && top[0][1] === top[1][1]) continue;
    out.push({ key, name, category: top[0][0], count: top[0][1] });
  }
  return out;
}
function learnCategories() {
  const found = learnedCategories();
  if (!found.length) return note('אין ספקים בלי קטגוריה קבועה שיש להם חשבוניות עם קטגוריה שנקבעה ידנית.', 'ok');
  if (!confirm(`לקבוע קטגוריה קבועה ל-${found.length} ספקים, לפי מה שקבעת בחשבוניות שטופלו?\n\n${found.map((f) => `${f.name}: ${f.category} (${f.count})`).join('\n')}\n\nספק שכבר יש לו קטגוריה קבועה, וחשבונית שקבעת לה קטגוריה בנפרד, לא ישתנו.`)) return;
  for (const f of found) data.supplierCategory[f.key] = f.category;
  save(); note(`נקבעה קטגוריה קבועה ל-${found.length} ספקים.`, 'ok');
}
export function settings(all) {
  const b = data.business ?? {};
  const list = (s) => s.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean);
  return h('div', {},
    fold('business', 'על שם מי החשבוניות צריכות להיות',
      h('p', { class: 'muted' }, 'חשבונית נחשבת על שם העסק אם כתוב בה כלקוח "קניבר", אחד השמות כאן, או אחד המספרים כאן. הפרטים נשמרים רק אצלך ב-Drive, לא בקוד של האתר.'),
      chipList('שמות', 'names', 'שם או צורת כתיבה נוספת, למשל: קני בר', (v) => v.trim()),
      chipList('ח.פ / ע.מ', 'ids', 'מספר, ספרות בלבד', (v) => v.replace(/\D/g, ''), 'numeric')),
    fold('accountant', 'רואה החשבון',
      h('p', { class: 'muted' }, 'הכתובת שמופיעה כברירת מחדל בשיתוף התיקייה של "חבילה לרואה חשבון". נשמרת רק אצלך ב-Drive.'),
      h('input', { id: 'accountant-email', type: 'email', dir: 'ltr', value: accountantEmail(), placeholder: 'name@example.com',
        onchange: (e) => {
          const v = e.target.value.trim();
          if (v && !validEmail(v)) return note(`"${v}" אינה כתובת מייל תקינה, ולא נשמרה.`);
          data.business = { ...(data.business ?? {}), accountantEmail: v };
          ui.shareTo = null;
          save(); note(v ? 'כתובת רואה החשבון נשמרה.' : 'כתובת רואה החשבון נמחקה.', 'ok');
        } })),
    h('div', { class: 'toolbar' }, h('button', { onclick: learnCategories }, 'למד קטגוריות מחשבוניות שטופלו')),
    staffCard({ st: (ui.staff ??= {}), token: ui.token && !ui.stale ? ui.token : null, products: staffProductList(all), h, fold, render, note }),
    supplierNames(all),
    agreements());
}
/** The products for the employees' app's shortage reports (staffadmin.js): the suppliers' product lines, by the owner's names. */
export function staffProductList(all = view()) {
  return staffProducts(productLines(supplierList(all).lined.flatMap((s) => s.invs)).lines);
}
