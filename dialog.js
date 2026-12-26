// The form that adds or edits an invoice.

import { withToken } from './auth.js';
import { CATEGORY_NAMES, LOCATIONS, TYPES, UNCOUNTED_TYPES } from './const.js';
import { h, sha256, uid } from './dom.js';
import { mimeType } from './gmail.js';
import { importFiles, useFile } from './importer.js';
import { categoryOf, locationOf, supplierKey } from './invoices.js';
import { closeViewer, openFile } from './panel.js';
import { reread } from './read.js';
import { outsideNote } from './reports.js';
import { data, note, render, ui } from './state.js';
import { save, setDeleted, uploadFile } from './store.js';
import { supplierField } from './widgets.js';

export function dialog() {
  const d = ui.dialog;
  const inv = d.inv;
  const f = d.form ??= { supplier: inv.supplier ?? '', taxId: inv.taxId ?? '', number: inv.number ?? '', date: inv.date ?? '', total: inv.total ?? '',
    vat: inv.vat ?? '', setupCost: inv.setupCost ?? '', orders: inv.orders ?? '', category: inv.category || (inv.id ? categoryOf(inv) : ''), docType: inv.docType ?? 'tax_invoice', excluded: !!inv.excluded, manualDup: !!inv.manualDup, all: false,
    location: inv.id ? locationOf(inv, categoryOf(inv)) ?? '' : '', locAll: false,
    buyerName: inv.buyerName ?? '', buyerTaxId: inv.buyerTaxId ?? '', periodStart: inv.periodStart ?? '', periodEnd: inv.periodEnd ?? '',
    notInvoice: inv.status === 'not', approved: !!inv.approved };
  const field = (key, label, type = 'text') => h('label', {}, label, h('input', { type, value: f[key], step: type === 'number' ? '0.01' : null, oninput: (e) => { f[key] = e.target.value; } }));
  const close = () => { ui.dialog = null; render(); };
  // One file fills this form; several are read and added one by one, like a batch shared to the app.
  const pick = (e) => {
    const picked = [...e.target.files];
    if (picked.length > 1) { close(); return importFiles(picked, 'files'); }
    if (picked[0]) useFile(picked[0]);
  };
  const submit = async () => {
    const num = (v) => (v === '' || v == null ? null : +v);
    if (!f.notInvoice && (!f.supplier.trim() || !f.date || num(f.total) == null)) { d.error = 'צריך לפחות ספק, תאריך וסכום'; return render(); }
    d.saving = true; render();
    try {
      const target = inv.id ? data.invoices.find((x) => x.id === inv.id) : { id: uid(), added: Date.now(), source: 'manual', shared: d.shared || undefined, status: 'ok', ...(d.extraction ?? {}) };
      if (d.file) {
        target.sha256 = await sha256(d.file.bytes);
        target.driveId = await uploadFile(`${f.date} ${f.supplier} ${f.number || ''}`.trim() + (/\.[^.]+$/.exec(d.file.name)?.[0] ?? ''), d.file.type, d.file.bytes, { role: 'file' });
        target.fileName = d.file.name;
      }
      const key0 = supplierKey(target);
      const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
      // What the owner changed here is remembered per field, to show later where each value came from.
      const FIELDS = ['supplier', 'taxId', 'number', 'date', 'total', 'vat', 'docType', 'buyerName', 'buyerTaxId', 'periodStart', 'periodEnd', 'status', 'setupCost', 'orders'];
      const before = Object.fromEntries(FIELDS.map((k) => [k, target[k] ?? null]));
      const cat0 = inv.id ? categoryOf(target) : null;
      Object.assign(target, { supplier: f.supplier.trim() || null, taxId: f.taxId.replace(/\D/g, '') || null, number: f.number || null, date: day(f.date),
        total: num(f.total) == null ? null : Math.abs(num(f.total)), vat: num(f.vat) == null ? null : Math.abs(num(f.vat)), setupCost: num(f.setupCost) ? Math.abs(num(f.setupCost)) : null, orders: num(f.orders) ? Math.round(Math.abs(num(f.orders))) : null, docType: f.docType,
        buyerName: f.buyerName.trim() || null, buyerTaxId: f.buyerTaxId.replace(/\D/g, '') || null, periodStart: day(f.periodStart), periodEnd: day(f.periodEnd),
        approved: f.approved, excluded: f.excluded, manualDup: f.manualDup, ...(f.manualDup ? {} : target.manualDup ? { keep: true } : {}), status: f.notInvoice || UNCOUNTED_TYPES.includes(f.docType) ? 'not' : 'ok', keepAsInvoice: !f.notInvoice && (target.keepAsInvoice || target.status === 'not'), error: null });
      if (inv.id) { const changed = FIELDS.filter((k) => String(before[k]) !== String(target[k] ?? null)); if (changed.length) target.edited = { ...target.edited, ...Object.fromEntries(changed.map((k) => [k, Date.now()])) }; }
      if (f.category) {
        if (f.all) { data.supplierCategory[supplierKey(target)] = f.category; if (key0 !== supplierKey(target)) data.supplierCategory[key0] = f.category; target.category = null; }
        else if (target.category || f.category !== cat0) target.category = f.category;
      }
      data.supplierLocation ??= {};
      if (f.locAll && f.location) { data.supplierLocation[supplierKey(target)] = f.location; target.location = null; }
      else target.location = f.location || null;
      if (!inv.id) data.invoices.push(target);
      save();
      ui.dialog = null;
      note(inv.id ? 'נשמר.' : ['החשבונית נוספה.', outsideNote(target.added)].filter(Boolean).join(' '), 'ok');
    } catch (err) { d.saving = false; d.error = err.message; render(); }
  };
  return h('div', { class: 'overlay', onclick: (e) => { if (e.target.classList.contains('overlay')) close(); } },
    h('div', { class: 'dialog' },
      h('h2', {}, inv.id ? 'עריכת חשבונית' : d.shared ? 'חשבונית שהתקבלה בשיתוף: בדוק ושמור' : 'הוספת חשבונית'),
      // An invoice whose file was lost (a failed save to Drive): attach it again, without reading it over what is typed.
      inv.id && !inv.driveId ? h('div', { class: 'drop' },
        h('p', {}, 'אין קובץ שמור למסמך הזה. אפשר לצרף אותו כאן (תמונה או PDF).'),
        h('input', { type: 'file', accept: 'application/pdf,image/*', onchange: async (e) => { const fl = e.target.files[0]; if (fl) { d.file = { name: fl.name, type: fl.type || mimeType(fl.name), bytes: new Uint8Array(await fl.arrayBuffer()) }; render(); } } }),
        d.file ? h('p', { class: 'muted small' }, 'קובץ: ' + d.file.name + ' — יישמר כשתלחץ שמור') : null) : null,
      !inv.id ? h('div', { class: 'drop' },
        d.file ? h('p', {}, '✓ הקובץ צורף: ' + d.file.name + (d.reading ? '' : d.readError ? '' : '. הפרטים מולאו ממנו, בדוק אותם ושמור.')) : h('p', {}, 'צלם או בחר קובץ (תמונה או PDF), ואמלא את הפרטים אוטומטית. אפשר לבחור כמה קבצים יחד — כל חשבונית תיקרא ותתווסף בנפרד. אפשר גם להקליד ידנית בלי קובץ.'),
        d.file ? h('details', {}, h('summary', { class: 'muted small' }, 'להחליף קובץ'), h('input', { type: 'file', accept: 'application/pdf,image/*', onchange: pick }))
          : h('input', { type: 'file', accept: 'application/pdf,image/*', multiple: true, onchange: pick }),
        d.reading ? h('p', { class: 'muted' }, 'קורא את החשבונית...') : null,
        d.readError ? h('p', { class: 'warn-text' }, 'הקריאה נכשלה (' + d.readError + '). מלא ידנית.') : null) : null,
      h('div', { class: 'form' },
        h('label', {}, 'סוג מסמך', h('select', { onchange: (e) => { f.docType = e.target.value; } },
          Object.entries(TYPES).map(([v, l]) => h('option', { value: v, selected: v === f.docType }, l)))),
        supplierField(f), field('taxId', 'ח.פ / ע.מ (לא חובה)'), field('number', 'מספר חשבונית'), field('date', 'תאריך', 'date'),
        field('total', 'סה"כ כולל מע"מ (₪)', 'number'), field('vat', 'מע"מ (לא חובה)', 'number'),
        inv.id ? field('setupCost', 'מתוך הסכום: עלות הקמה חד-פעמית, כולל מע"מ (לא חובה)', 'number') : null,
        inv.id && data.supplierTerms?.['id:' + inv.taxId]?.expect?.perOrder ? field('orders', 'מספר הזמנות בחיוב לפי הזמנה (למשל Wolt+, לא חובה)', 'number') : null,
        field('buyerName', 'על שם (הלקוח בחשבונית)'), field('buyerTaxId', 'ח.פ / ע.מ של הלקוח'),
        inv.id ? field('periodStart', 'תקופת חיוב: מתאריך (לא חובה)', 'date') : null, inv.id ? field('periodEnd', 'עד תאריך (לא חובה)', 'date') : null,
        h('label', {}, 'קטגוריה', h('select', { onchange: (e) => { f.category = e.target.value; } },
          h('option', { value: '' }, 'אוטומטי לפי הספק'), CATEGORY_NAMES.map((c) => h('option', { value: c, selected: c === f.category }, c)))),
        h('label', {}, 'מקום', h('select', { onchange: (e) => { f.location = e.target.value; } },
          h('option', { value: '' }, 'לא משויך / כללי'), LOCATIONS.map((l) => h('option', { value: l, selected: l === f.location }, l)))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.all, onchange: (e) => { f.all = e.target.checked; } }), 'הקטגוריה לכל החשבוניות של הספק'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.locAll, onchange: (e) => { f.locAll = e.target.checked; } }), 'המקום לכל החשבוניות של הספק (לא לחברת החשמל / מים, שמשרתות שני מקומות)'),
        inv.id ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.approved, onchange: (e) => { f.approved = e.target.checked; } }), 'החשבונית על שם העסק (אישור ידני, גם אם הקריאה לא מצאה שם לקוח)') : null,
        inv.id ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.notInvoice, onchange: (e) => { f.notInvoice = e.target.checked; } }), 'זו לא חשבונית הוצאה (הצעת מחיר, תעודת משלוח, דוח, הכנסה...)') : null,
        inv.id ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.excluded, onchange: (e) => { f.excluded = e.target.checked; } }), 'לא הוצאה של המסעדה (פרטי, לא קשור לעסק). לא נספרת.') : null,
        inv.id ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.manualDup, onchange: (e) => { f.manualDup = e.target.checked; } }), 'כפילות של מסמך אחר שכבר ברשימה. לא נספרת.') : null),
      inv.notes ? h('p', { class: 'muted small' }, 'הערת הקריאה: ' + inv.notes) : null,
      inv.id && (inv.fileName || inv.driveId || inv.link) ? h('div', { class: 'dialog-tools' },
        h('button', { class: 'link', 'data-file': '1', onclick: () => openFile(inv) }, 'הצג את הקובץ'),
        inv.fileName || inv.driveId ? h('button', { class: 'link', disabled: d.reading, onclick: async () => {
          d.reading = true; d.error = null; render();
          try { await withToken(() => reread(inv)); ui.dialog = { inv: data.invoices.find((x) => x.id === inv.id) }; note('נקרא שוב. בדוק את הפרטים ושמור.', 'ok'); }
          catch (err) { d.reading = false; d.error = 'הקריאה נכשלה: ' + err.message; render(); }
        } }, d.reading ? 'קורא...' : 'קרא שוב את הקובץ ומלא מחדש') : null) : null,
      d.error ? h('p', { class: 'warn-text' }, d.error) : null,
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'primary', disabled: d.saving || d.reading, onclick: submit }, d.saving ? 'שומר...' : 'שמירה'),
        h('button', { onclick: close }, 'ביטול'),
        inv.id && !inv.deleted ? h('button', { class: 'danger', onclick: () => {
          if (!confirm('למחוק את החשבונית?\nהיא תעבור ל"נמחקו" ברשימת החשבוניות, ומשם אפשר לשחזר אותה.')) return;
          setDeleted(inv.id, true); close(); if (ui.viewer?.inv?.id === inv.id) closeViewer(); note('החשבונית נמחקה ועברה ל"נמחקו".', 'ok');
        } }, 'מחק חשבונית') : null)));
}
