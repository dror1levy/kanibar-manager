// The product lines of the invoices and the suppliers they come from: units, names, the list of suppliers and their logos.

import { PLATFORM_SITES, VAT_RATE } from './const.js';
import { h, norm } from './dom.js';
import { domainOf, linesIncludeVat, SHARED_DOMAINS, signed } from './invoices.js';
import { data } from './state.js';

// A unit as printed → [the unit it is counted in, the factor to it]: grams are counted as kg, ml as liters.
const UNITS = [
  [/^(ק"?ג|קג|ק\.ג\.?|קילו|קילוגרם|kg|kgs|kilo)$/i, 'ק"ג', 1], [/^(ג'?|גר'?|גרם|gr|g)$/i, 'ק"ג', 0.001],
  [/^(יח'?|יח\.|יחידה|יחידות|units?|pcs?|ea|each)$/i, "יח'", 1], [/^(ל'?|ליטר|ליטרים|lt?|ltr|liter|litre)$/i, 'ליטר', 1], [/^(מ"?ל|ml)$/i, 'ליטר', 0.001],
  [/^(קרטון|קרטונים|קר'?|ctn)$/i, 'קרטון', 1], [/^(ארגז|ארגזים)$/, 'ארגז', 1], [/^(חבילה|חבילות|חב'?|אריזה|אריזות|pack|pk)$/i, 'חבילה', 1],
  [/^(שק|שקים)$/, 'שק', 1], [/^(מגש|מגשים)$/, 'מגש', 1],
];
function unitOf(u) {
  const s = String(u ?? '').trim().replace(/[״”“]/g, '"').replace(/[׳’`]/g, "'").replace(/''/g, '"').replace(/\s+/g, '');
  // No unit, or a number where the unit should be: counted by the unit.
  if (!s || /^[\d.,]+$/.test(s)) return ["יח'", 1];
  for (const [re, name, f] of UNITS) if (re.test(s)) return [name, f];
  return [s, 1];
}
/** A product as read, for one supplier: its name in lower case without punctuation. The owner's name for it and
 *  "not a product" are kept by this key (data.productAlias, data.productHidden), apart from what was read. */
export const productRaw = (supKey, desc) => supKey + '|' + norm(desc);

/** The product lines of these invoices: quantity in the product's unit and amounts before VAT, negative for a credit
 *  note or a returned item; each with its product's name (the owner's, else the description read most often). */
export function productLines(invs) {
  const out = [], names = new Map();
  for (const i of invs) {
    if (!i.items?.length || !i.date) continue;
    const credit = i.docType === 'credit_note' ? -1 : 1;
    // Shown with VAT, as paid: line prices written before VAT get it added when the invoice charges VAT (produce has
    // none, and stays as is). A delivery note says nothing of VAT; its supplier's invoice charges it.
    const charges = (i.vat ?? 0) !== 0 || (i.docType === 'delivery_note' && i.vat == null);
    const vat = linesIncludeVat(i) || !charges ? 1 : 1 / VAT_RATE;
    for (const l of i.items) {
      // A mark beside the name ("טחון בקר קפוא *") is not part of it.
      const desc = String(l.desc ?? '').replace(/[*#]+/g, ' ').replace(/\s+/g, ' ').trim();
      if ((l.kind ?? 'product') !== 'product' || !desc) continue;
      const raw = productRaw(i.key, desc);
      const c = names.get(raw) ?? names.set(raw, new Map()).get(raw);
      c.set(desc, (c.get(desc) ?? 0) + 1);
      if (data.productHidden?.[raw]) continue;
      const [unit, f] = unitOf(l.unit);
      const sign = credit < 0 ? -1 : (l.total ?? l.qty ?? 0) < 0 ? -1 : 1;
      const qty = l.qty != null ? Math.abs(l.qty) * f * sign : null;
      const amount = l.total != null ? Math.abs(l.total) : l.qty != null && l.price != null ? Math.abs(l.qty * l.price) : null;
      const total = amount == null ? null : (amount / vat) * sign;
      const price = qty && total != null ? total / qty : l.price != null ? Math.abs(l.price) / vat / f : null;
      out.push({ inv: i, raw, desc, unit, qty, total, price, date: i.date });
    }
  }
  const read = new Map([...names].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0]]));
  for (const l of out) { l.name = data.productAlias?.[l.raw] || read.get(l.raw); l.id = l.name + '|' + l.unit; }
  return { lines: out, read, names };
}

/** The counted suppliers with their invoices; the ones with products read; the names of products at every supplier. */
export function supplierList(all) {
  const sups = new Map();
  for (const i of all) if ((i.counted && i.status === 'ok') || (i.docType === 'delivery_note' && !i.excluded && !i.error)) (sups.get(i.key) ?? sups.set(i.key, { key: i.key, name: i.supplierName, category: i.category, invs: [] }).get(i.key)).invs.push(i);
  const list = [...sups.values()].map((s) => ({ ...s, spent: s.invs.reduce((t, i) => t + (signed(i) ?? 0), 0), lined: s.invs.some((i) => i.items?.length) }));
  const lined = list.filter((s) => s.lined);
  // The product names in use at every supplier: offered when naming a product, so one product gets one name everywhere.
  const { lines: everyLine } = productLines(lined.flatMap((s) => s.invs));
  return { list, lined, ctx: { known: [...new Set(everyLine.map((l) => l.name))], supName: new Map(list.map((s) => [s.key, s.name])) } };
}

/** The supplier's own web domain, taken from the senders of its documents (never a shared sender): its favicon is its logo. */
function supDomain(s) {
  const c = new Map();
  for (const i of s.invs) { const d = domainOf(i); if (d && !SHARED_DOMAINS.includes(d)) c.set(d, (c.get(d) ?? 0) + 1); }
  return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
export function supLogo(s, big) {
  // A logo set by hand (a picture's web address kept in the data, so it syncs) comes before the sender domain's favicon.
  const set = data.supplierLogos?.[s.key];
  if (set) return h('img', { class: 'sup-logo' + (big ? ' big' : ''), alt: '', loading: 'lazy', src: set, onerror: (e) => e.target.remove() });
  const d = supDomain(s);
  if (!d) return null;
  // Google's favicon service answers an unknown site with a 16px globe: that is not a logo, so it is dropped.
  return h('img', { class: 'sup-logo' + (big ? ' big' : ''), alt: '', loading: 'lazy', src: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64`,
    onload: (e) => { if (e.target.naturalWidth <= 16) e.target.remove(); }, onerror: (e) => e.target.remove() });
}
export function platformLogo(p, big) {
  if (data.supplierLogos?.[p.key]) return supLogo(p, big);
  const site = PLATFORM_SITES.find(([re]) => re.test(p.name || ''))?.[1];
  if (!site) return supLogo({ key: p.key, invs: p.fees || [] }, big);
  return h('img', { class: 'sup-logo' + (big ? ' big' : ''), alt: '', loading: 'lazy', src: `https://www.google.com/s2/favicons?domain=${site}&sz=64`,
    onload: (e) => { if (e.target.naturalWidth <= 16) e.target.remove(); }, onerror: (e) => e.target.remove() });
}

export function hiddenSups() { try { return new Set(JSON.parse(localStorage.getItem('kanibar-hidden-suppliers') || '[]')); } catch { return new Set(); } }

/** Props that let an element be dragged onto another of the same kind (`sel`) to reorder: the mouse by drag and drop,
 *  a finger by holding for a moment and sliding. `move(fromId, toId)` does the reordering. */
export function dragSort(sel, id, move) {
  return {
    draggable: 'true',
    'data-drag': id,
    ondragstart: (e) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; },
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('dnd-over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('dnd-over'),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('dnd-over'); move(e.dataTransfer.getData('text/plain'), id); },
    ontouchstart: (e) => {
      const el = e.currentTarget; let on = false, over = null;
      const t = setTimeout(() => { on = true; el.classList.add('dnd-lift'); navigator.vibrate?.(15); }, 350);
      const clear = () => document.querySelectorAll(sel + '.dnd-over').forEach((n) => n.classList.remove('dnd-over'));
      const mv = (ev) => {
        if (!on) { end(); return; }
        ev.preventDefault();
        const c = ev.touches[0], x = document.elementFromPoint(c.clientX, c.clientY)?.closest(sel);
        clear(); over = x && x !== el ? x : null; over?.classList.add('dnd-over');
      };
      const end = () => { clearTimeout(t); el.removeEventListener('touchmove', mv); el.removeEventListener('touchend', fin); el.removeEventListener('touchcancel', end); el.classList.remove('dnd-lift'); clear(); };
      const fin = (ev) => { const o = over, was = on; end(); if (was) { ev.preventDefault(); move(id, o?.dataset.drag); } };
      el.addEventListener('touchmove', mv, { passive: false }); el.addEventListener('touchend', fin); el.addEventListener('touchcancel', end);
    },
  };
}
