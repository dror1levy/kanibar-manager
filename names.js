// The settings' list of suppliers and their short names, and a supplier's documents that can be joined to another.

import { typeName } from './const.js';
import { fmtDate, h, money } from './dom.js';
import { NAME_IN_INVOICE, rejoinSplit, splitOff, UNIDENTIFIED } from './identity.js';
import { signed } from './invoices.js';
import { openFile } from './panel.js';
import { data, render, ui } from './state.js';
import { save } from './store.js';

// A supplier worth a short name: one with a document that counts, or waits for the owner (to approve, complete or
// check), or a delivery note. One whose only documents are not counted (a duplicate, not an expense, not an invoice)
// is not asked about.
export const activeSupplierDoc = (i) => !i.excluded && !i.dup && (i.counted || i.waiting || i.needsCheck || i.noTaxInvoice || i.recheck || (i.docType === 'delivery_note' && !i.error));
/**
 * A row of a supplier waiting for a short name: its name, its documents, and the boxes given. One that is an invoice
 * renamed off another supplier gets the button that joins it back, before them.
 */
export function rejoinRow(x, all, ...actions) {
  const sp = splitOff(x, all);
  const unknown = x.key === UNIDENTIFIED;
  return h('div', { class: 'item' },
    h('div', {}, x.legal, h('span', { class: 'muted small' }, ` · ${x.n} מסמכים`), docLink(x.docs),
      sp ? h('div', { class: 'muted small' }, `נראה שזו חשבונית שנפרדה מ"${sp.legal}" כששינית בה את השם.`) : null,
      unknown ? h('div', { class: 'muted small' }, NAME_IN_INVOICE) : null),
    h('div', { class: 'item-actions' },
      sp ? h('button', { class: 'link', title: 'החשבונית תחזור לספק שלה, והשם שנתת יהיה השם הקצר שלו', onclick: () => rejoinSplit(sp) }, `חבר בחזרה ל"${sp.legal}"`) : null,
      ...(unknown ? [] : actions)));
}
/** A link to a supplier's document (the latest one that counts or waits, else the latest), opening it in the panel. */
function docLink(docs) {
  const d = [...docs].sort((a, b) => activeSupplierDoc(b) - activeSupplierDoc(a) || (b.date ?? '').localeCompare(a.date ?? ''))[0];
  if (!d) return null;
  return h('button', { class: 'link small doc-link', 'data-file': '1', title: 'פתח את החשבונית', onclick: () => openFile(d) },
    `📄 ${typeName(d.docType)}${d.date ? ' · ' + fmtDate(d.date) : ''}${d.total != null ? ' · ' + money(signed(d)) : ''}`);
}
export function supplierNames(all) {
  const list = new Map();
  const active = new Set(all.filter(activeSupplierDoc).map((i) => i.key));
  for (const i of all) {
    if (!active.has(i.key) && !data.supplierAlias?.[i.key]) continue;
    if (!list.has(i.key)) list.set(i.key, { key: i.key, legal: i.legalName, n: 0, first: 0, docs: [] });
    const s = list.get(i.key);
    s.n++;
    s.docs.push(i);
    if (i.added) s.first = s.first ? Math.min(s.first, i.added) : i.added;
  }
  // The suppliers seen and put away: the ones with a short name when this list began; a new one stays out, marked
  // new, until put away by hand. A supplier with no short name stays out always.
  if (!data.supplierSeen) { data.supplierSeen = {}; for (const k of Object.keys(data.supplierAlias ?? {})) data.supplierSeen[k] = true; save(); }
  const isNew = (s) => !data.supplierSeen[s.key];
  const set = (key, v) => { data.supplierAlias ??= {}; if (v.trim()) data.supplierAlias[key] = v.trim(); else delete data.supplierAlias[key]; save(); render(); };
  const putAway = (keys) => { for (const k of keys) data.supplierSeen[k] = true; save(); render(); };
  const row = (s, top) => {
    const sp = top && !data.supplierAlias?.[s.key] ? splitOff(s, all) : null;
    const unknown = s.key === UNIDENTIFIED;
    return h('div', { class: 'item' + (top && isNew(s) ? ' new-sup' : '') },
      h('div', {}, top && isNew(s) ? h('span', { class: 'tag new' }, 'חדש') : null, s.legal, h('span', { class: 'muted small' }, ` · ${s.n} מסמכים`),
        top ? docLink(s.docs) : null,
        sp ? h('div', { class: 'muted small' }, `נראה שזו חשבונית שנפרדה מ"${sp.legal}" כששינית בה את השם.`) : null,
        unknown ? h('div', { class: 'muted small' }, NAME_IN_INVOICE) : null),
      h('div', { class: 'item-actions' },
        sp ? h('button', { class: 'link small', title: 'החשבונית תחזור לספק שלה, והשם שנתת יהיה השם הקצר שלו', onclick: () => rejoinSplit(sp) }, `חבר בחזרה ל"${sp.legal}"`) : null,
        unknown ? null : h('input', { type: 'text', value: data.supplierAlias?.[s.key] ?? '', placeholder: 'שם קצר', onchange: (e) => set(s.key, e.target.value) }),
        top && !unknown && data.supplierAlias?.[s.key] ? h('button', { class: 'link small', title: 'להעביר לרשימה הממוזערת', onclick: () => putAway([s.key]) }, 'מזער') : null));
  };
  const all_ = [...list.values()];
  const top = all_.filter((s) => isNew(s) || !data.supplierAlias?.[s.key])
    .sort((a, b) => isNew(b) - isNew(a) || (isNew(a) ? b.first - a.first : a.legal.localeCompare(b.legal, 'he')));
  const rest = all_.filter((s) => !top.includes(s)).sort((a, b) => a.legal.localeCompare(b.legal, 'he'));
  const ready = top.filter((s) => data.supplierAlias?.[s.key]).map((s) => s.key);
  const det = (key, open, cls, title, ...body) => h('details', { class: 'fold ' + cls, open: ui.open?.[key] ?? open, ontoggle: (e) => { (ui.open ??= {})[key] = e.target.open; } }, h('summary', {}, title), ...body);
  // One section, folded, with two folded inside it: the suppliers with a short name, and the new ones and the ones
  // with no short name yet.
  return det('names', false, 'card names-box', h('h2', {}, `שמות הספקים באפליקציה (${list.size})`),
    h('p', { class: 'muted' }, 'שם קצר שיוצג במקום השם הרשמי. השם הרשמי נשמר, ובייצוא לאקסל מופיע השם הרשמי.'),
    det('namesNamed', false, 'names-sub', h('h3', {}, `ספקים עם שם באפליקציה (${rest.length})`), rest.map((s) => row(s, false))),
    det('namesTop', false, 'names-sub', h('h3', {}, `ספקים חדשים ובלי שם קצר (${top.length})`),
      h('div', { class: 'names-tools' }, h('span', { class: 'muted small' }, 'ספק חדש נשאר כאן, מודגש, עד שתמזער אותו. ספק בלי שם קצר נשאר כאן תמיד.'),
        ready.length > 1 ? h('button', { class: 'link small', onclick: () => putAway(ready) }, `מזער את כל מי שקיבל שם (${ready.length})`) : null),
      top.length ? top.map((s) => row(s, true)) : h('p', { class: 'muted small' }, 'אין.')));
}
