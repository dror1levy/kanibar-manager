// Who a supplier is, by the owner's hand: giving one a name, splitting a document off it, and joining back.

import { norm } from './dom.js';
import { supplierKey } from './invoices.js';
import { data, note, render } from './state.js';
import { live, save } from './store.js';

// The documents no supplier name was read from, and that carry no sender name either: they all share one key, the
// one supplierKey falls back to, and they are not a supplier at all. A short name on that key would name every
// document that is not identified, now and in the future, so none is taken for it; the name is set inside each
// document, and from there it joins the supplier it belongs to.
export const UNIDENTIFIED = 'n:' + norm('?');
export const NAME_IN_INVOICE = 'לא נקרא שם ספק מהמסמכים האלה, והם לא ספק אחד — אולי כל אחד מספק אחר. פתח כל אחד מהם וקבע בו את שם הספק, והוא יצטרף לספק שלו. שם קצר כאן היה חל על כל מסמך שלא יזוהה בעתיד.';
/**
 * A supplier that is really one of its invoices renamed off another supplier: until this was fixed, a new name typed
 * over the name of an invoice wrote that name into the invoice and deleted the tax id read from it, so the invoice
 * left its supplier and became a supplier of its own, with the rest of the documents left behind under the old name.
 * Returns the supplier it left — the one whose legal name holds the new name inside it as a whole word, and only when
 * exactly one does. Nothing is joined back without the owner saying so.
 */
/**
 * A name typed over a supplier's name on one of its invoices: it is the owner's short name for the supplier, so it is
 * kept for the key, shown everywhere in the app, and the supplier leaves the lists that wait for a short name. Where
 * the key holds more than one document the other way out is offered: this invoice alone moves to a supplier of that
 * name, and the tax id read goes with it, so it no longer joins the supplier that number belongs to.
 */
export function splitOff(s, all) {
  // The fingerprint the old edit box left: a name and a tax id edited in the same moment, and no tax id left.
  if (!s.docs.length || !s.docs.every((i) => !i.taxId && i.edited?.supplier && i.edited.taxId === i.edited.supplier)) return null;
  const name = norm(s.docs[0].supplier);
  if (!name || s.docs.some((i) => norm(i.supplier) !== name)) return null;
  const whole = new RegExp(`(^| )${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
  const hosts = new Map();
  for (const x of all) {
    if (x.key === s.key || hosts.has(x.key)) continue;
    const legal = norm(x.legalName);
    if (legal !== name && whole.test(legal)) hosts.set(x.key, { key: x.key, legal: x.legalName, name: s.docs[0].supplier, docs: s.docs });
  }
  if (hosts.size !== 1) return null;
  const host = [...hosts.values()][0];
  host.taxId = all.find((x) => x.key === host.key && x.taxId)?.taxId ?? null;
  host.n = all.filter((x) => x.key === host.key).length;
  return host;
}
/** The documents go back to the supplier they left, and the name they were given becomes its short name. */
export function rejoinSplit(sp) {
  if (!confirm(`לחבר את ${sp.docs.length === 1 ? 'החשבונית' : `${sp.docs.length} החשבוניות`} בחזרה ל"${sp.legal}" (${sp.n} מסמכים), ולקרוא לספק "${sp.name}" בכל האפליקציה?`)) return;
  const stamp = Date.now();
  for (const i of sp.docs) {
    const stored = data.invoices.find((x) => x.id === i.id);
    if (stored) Object.assign(stored, { supplier: sp.legal, taxId: sp.taxId, edited: { ...stored.edited, supplier: stamp, taxId: stamp } });
  }
  data.supplierAlias ??= {};
  data.supplierAlias[sp.key] = sp.name;
  (data.supplierSeen ??= {})[sp.key] = true;
  save();
  note(`חובר בחזרה, ו"${sp.legal}" יוצג מעכשיו כ"${sp.name}".`, 'ok');
}
export function nameSupplier(cur, val) {
  const stored = data.invoices.find((x) => x.id === cur.id);
  const n = live().filter((x) => supplierKey(x) === cur.key).length;
  // Nothing was read from this one: the name is its own, not a name for the key every unidentified document shares.
  if (cur.key === UNIDENTIFIED) {
    const stamp = Date.now();
    Object.assign(stored, { supplier: val, edited: { ...stored.edited, supplier: stamp } });
    save();
    return note(`שם הספק של החשבונית הזאת הוא עכשיו "${val}".`, 'ok');
  }
  if (n > 1 && !confirm(`לקרוא לספק "${cur.legalName}" בשם "${val}"?\nהשם יוצג בכל האפליקציה, בכל ${n} המסמכים שלו.\n\nביטול — רק החשבונית הזאת תעבור לספק אחר בשם הזה.`)) {
    const stamp = Date.now();
    Object.assign(stored, { supplier: val, taxId: null, edited: { ...stored.edited, supplier: stamp, taxId: stamp } });
    save();
    return render();
  }
  data.supplierAlias ??= {};
  data.supplierAlias[cur.key] = val;
  (data.supplierSeen ??= {})[cur.key] = true;
  save();
  note(`${cur.legalName} יוצג מעכשיו כ"${val}" בכל האפליקציה.`, 'ok');
}
