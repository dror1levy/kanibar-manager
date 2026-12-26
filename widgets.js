// The shared controls: the date range, a field edited in place, the supplier box, chips, a supplier's terms.

import { MONTHS_FULL } from './const.js';
import { fmtDate, fold, h } from './dom.js';
import { view } from './invoices.js';
import { emailUrl } from './labels.js';
import { data, render, ui } from './state.js';

/**
 * One box for a date range: the first click picks the start, the second the end (either order). The days between
 * are marked, following the pointer before the second click, with how many days the range holds.
 */
export function rangePicker(from, to, onPick) {
  const st = (ui.rp ??= {});
  const todayIso = new Date().toISOString().slice(0, 10);
  const count = (a, b) => Math.round(Math.abs(Date.parse(b) - Date.parse(a)) / 864e5) + 1;
  const daysText = (a, b) => { const n = count(a, b); return n === 1 ? 'יום אחד' : `${n} ימים`; };
  const label = from && to ? `${fmtDate(from)} – ${fmtDate(to)} · ${daysText(from, to)}` : from ? `מ־${fmtDate(from)}` : 'בחר תאריכים';
  const pill = h('button', { class: 'rp-pill' + (st.open ? ' on' : ''), onclick: () => { st.open = !st.open; st.a = null; render(); } }, '📅 ', label);
  if (!st.open) return h('div', { class: 'rp' }, pill);
  st.month ??= (to || from || todayIso).slice(0, 7);
  const shift = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const first = shift(st.month, -1); // two months: the one before and the chosen one
  let foot;
  const paint = (a, b) => {
    const [x, y] = a <= b ? [a, b] : [b, a];
    box.querySelectorAll('[data-d]').forEach((c) => {
      const d = c.dataset.d;
      c.classList.toggle('in', !!x && d >= x && d <= y);
      c.classList.toggle('edge-s', d === x);
      c.classList.toggle('edge-e', d === y);
    });
    foot.textContent = x ? `${fmtDate(x)} – ${fmtDate(y)} · ${daysText(x, y)}` + (st.a ? ' · בחר תאריך סיום' : '') : 'בחר תאריך התחלה';
  };
  const pick = (d) => {
    if (!st.a) { st.a = d; paint(d, d); return; }
    const [x, y] = st.a <= d ? [st.a, d] : [d, st.a];
    st.a = null; st.open = false;
    onPick(x, y);
  };
  const month = (ym) => {
    const [Y, M] = ym.split('-').map(Number);
    const lead = new Date(Date.UTC(Y, M - 1, 1)).getUTCDay(); // Sunday first
    const n = new Date(Date.UTC(Y, M, 0)).getUTCDate();
    return h('div', { class: 'rp-month' },
      h('div', { class: 'rp-title' }, `${MONTHS_FULL[M - 1]} ${Y}`),
      h('div', { class: 'rp-grid' },
        ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'].map((w) => h('span', { class: 'rp-wd' }, w)),
        Array.from({ length: lead }, () => h('span', {})),
        Array.from({ length: n }, (_, i) => {
          const d = `${ym}-${String(i + 1).padStart(2, '0')}`;
          return h('button', { class: 'rp-day' + (d === todayIso ? ' today' : ''), 'data-d': d, onclick: (e) => { e.stopPropagation(); pick(d); },
            onmouseenter: () => { if (st.a) paint(st.a, d); } }, String(i + 1));
        })));
  };
  const nav = (n) => h('button', { class: 'rp-nav', onclick: () => { st.month = shift(st.month, n); render(); } }, n < 0 ? '›' : '‹');
  foot = h('span', { class: 'rp-count' });
  const box = h('div', { class: 'rp-pop' },
    h('div', { class: 'rp-head' }, nav(-1), h('span', {}), nav(1)),
    h('div', { class: 'rp-months' }, month(first), month(st.month)),
    h('div', { class: 'rp-foot' }, foot,
      h('button', { class: 'link small', onclick: () => { st.a = null; st.open = false; onPick(null, null); } }, 'נקה')));
  if (st.a) paint(st.a, st.a); else if (from) paint(from, to || todayIso); else paint(null, null);
  return h('div', { class: 'rp' }, pill, box);
}
/** A short name for each supplier, shown everywhere in the app; the legal name stays in the data and the CSV. */
/**
 * A supplier's agreement, as kept in Drive (data.supplierTerms[key]): what was signed, when, and its main terms.
 * Shown in the file panel of its invoices, beside its platform income, and all together in the settings.
 */
export function termsCard(key, name) {
  const t = data.supplierTerms?.[key];
  if (!t) return null;
  return h('div', { class: 'terms' },
    h('div', { class: 'terms-head' }, h('strong', {}, t.title || 'הסכם'), name ? ' · ' + name : null,
      t.signed ? h('span', { class: 'muted small' }, ' · נחתם ' + fmtDate(t.signed)) : null,
      t.emailId ? h('a', { class: 'link small', href: emailUrl({ emailId: t.emailId }), target: '_blank' }, 'ההסכם במייל') : null),
    h('dl', {}, (t.terms ?? []).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    t.notes?.length ? h('ul', { class: 'terms-notes' }, t.notes.map((n) => h('li', {}, n))) : null);
}
export function agreements() {
  const list = Object.keys(data.supplierTerms ?? {});
  return fold('terms', `הסכמים עם ספקים (${list.length})`,
    h('p', { class: 'muted' }, 'התנאים העיקריים מההסכמים החתומים שנמצאו במייל. העמלות לפני מע"מ, אלא אם כתוב אחרת.'),
    list.length ? list.map((k) => termsCard(k, data.supplierAlias?.[k])) : h('p', { class: 'muted' }, 'אין.'));
}

/**
 * The supplier box of the edit form, completing from the suppliers there are (shown by their short name too). One
 * picked fills its tax id when the form has none, so the invoice joins that supplier.
 */
export function supplierOptions() {
  const sups = new Map();
  const taxOf = new Map(); // a supplier's tax id, from any of its invoices that has one
  for (const i of view()) if (i.taxId && !taxOf.has(i.key)) taxOf.set(i.key, i.taxId);
  const byKey = new Map();
  for (const i of view()) if (i.legalName && i.legalName !== 'ספק לא זוהה' && !i.saleTo && !byKey.has(i.key))
    byKey.set(i.key, { key: i.key, name: i.legalName, shown: i.supplierName, alias: data.supplierAlias?.[i.key], taxId: i.taxId ?? taxOf.get(i.key) });
  // The list offers the name the app shows, the short one where there is one; the legal name finds the supplier too,
  // so a name typed or kept from before still joins it. The short names go in first, so none is shadowed.
  for (const s of byKey.values()) if (!sups.has(s.shown)) sups.set(s.shown, s);
  for (const s of byKey.values()) if (!sups.has(s.name)) sups.set(s.name, s);
  const list = h('datalist', { id: 'supplier-names' }, [...byKey.values()].sort((a, b) => a.shown.localeCompare(b.shown, 'he'))
    .map((x) => h('option', { value: x.shown }, x.shown !== x.name ? x.name : null)));
  return { sups, list };
}
export function supplierField(f) {
  const { sups, list } = supplierOptions();
  const pick = (v) => {
    // Picked by its short name: the invoice keeps the supplier's legal name, and the short one is shown over it.
    const s = sups.get(v.trim());
    f.supplier = s ? s.name : v;
    if (s?.taxId && !f.taxId) f.taxId = s.taxId;
    render();
  };
  return h('label', {}, 'ספק', h('input', { type: 'text', value: f.supplier, list: 'supplier-names', autocomplete: 'off', oninput: (e) => { f.supplier = e.target.value; }, onchange: (e) => pick(e.target.value) }), list);
}
/**
 * A value of the open invoice edited in place: the pencil opens a box, the small ✓ keeps it (Enter too), × or Esc
 * leaves it as it was.
 */
export function inlineEdit(id, shown, value, save, opts = {}) {
  const v = ui.viewer;
  if (v.editing !== id) return h('span', { class: 'inline-edit' }, shown,
    h('button', { class: 'edit-name', title: opts.title ?? 'עריכה מהירה', onclick: (e) => { e.stopPropagation(); v.editing = id; render(); const el = document.getElementById('ie-' + id); el?.focus(); el?.select(); } }, '✎'));
  const box = h('input', { type: 'text', id: 'ie-' + id, value: value ?? '', list: opts.list, autocomplete: 'off', placeholder: opts.placeholder,
    onkeydown: (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') cancel(); } });
  const ok = () => { v.editing = null; save(box.value.trim()); };
  const cancel = () => { v.editing = null; render(); };
  return h('span', { class: 'inline-edit editing', onclick: (e) => e.stopPropagation() }, box,
    h('button', { class: 'ie-ok', title: 'שמור', onclick: ok }, '✓'), h('button', { class: 'ie-cancel', title: 'ביטול', onclick: cancel }, '×'), opts.extra ?? null);
}
