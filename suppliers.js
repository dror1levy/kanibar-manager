// The suppliers and products tabs.

import { GOODS } from './const.js';
import { h } from './dom.js';
import { dragSort, hiddenSups, supLogo, supplierList } from './products.js';
import { data, render, ui } from './state.js';
import { save } from './store.js';
import { supplierPage } from './supplierpage.js';

export function suppliers(all) {
  const { list, ctx } = supplierList(all);
  // The suppliers of goods (and any whose products were read) get a button; the rest are in a list beside them.
  const hid = hiddenSups();
  const main = list.filter((s) => (s.lined || GOODS.includes(s.category)) && !hid.has(s.key)).sort((a, b) => b.spent - a.spent);
  // The order picked by dragging comes first; suppliers it does not know yet stay after them, by spending.
  const ord = data.supplierOrder ?? [], at = (s) => { const i = ord.indexOf(s.key); return i < 0 ? Infinity : i; };
  main.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  const moveSup = (from, to) => {
    if (!from || !to || from === to) return;
    const keys = main.map((s) => s.key).filter((k) => k !== from);
    keys.splice(keys.indexOf(to), 0, from);
    data.supplierOrder = keys; save(); render();
  };
  const dragProps = (s) => dragSort('.subtab.sup', s.key, moveSup);
  const rest = list.filter((s) => !main.includes(s)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const cur = list.find((s) => s.key === ui.supplier) ?? main[0] ?? null;
  const pick = (key) => { ui.supplier = key; ui.supProduct = null; ui.supMeasure = null; ui.supPick = null; ui.supSel = null; render(); scrollTo(0, 0); };
  const hide = (key, on) => { const x = hiddenSups(); if (on) x.add(key); else x.delete(key); try { localStorage.setItem('kanibar-hidden-suppliers', JSON.stringify([...x])); } catch { /* private mode */ } render(); };
  const setLogo = (s) => {
    const v = prompt(`כתובת (URL) של תמונת הלוגו של ${s.name}. ריק מוחק:`, data.supplierLogos?.[s.key] ?? '');
    if (v == null) return;
    data.supplierLogos ??= {}; if (v.trim()) data.supplierLogos[s.key] = v.trim(); else delete data.supplierLogos[s.key];
    save(); render();
  };
  const nav = h('div', { class: 'subtabs' },
    main.map((s) => h('span', { class: 'subtab sup' + (cur === s ? ' on' : ''), ...dragProps(s) },
      h('button', { class: 'subtab-name', onclick: () => pick(s.key) }, supLogo(s), s.name),
      ui.supEdit ? h('button', { class: 'subtab-x', title: 'כתובת תמונת לוגו (ריק = מחיקה)', onclick: () => setLogo(s) }, '🖼') : null,
      ui.supEdit ? h('button', { class: 'subtab-x', title: 'הסתר מהכפתורים', onclick: () => { if (confirm(`להסתיר את ${s.name} מהכפתורים?

הספק והחשבוניות שלו לא נמחקים; הוא עובר ל"ספק אחר..." ואפשר להחזיר.`)) hide(s.key, true); } }, '×') : null)),
    rest.includes(cur) ? supLogo(cur) : null,
    rest.length ? h('select', { class: 'subtab-more' + (rest.includes(cur) ? ' on' : ''), onchange: (e) => e.target.value && pick(e.target.value) },
      h('option', { value: '' }, 'ספק אחר...'), rest.map((s) => h('option', { value: s.key, selected: cur === s }, s.name))) : null,
    ui.supEdit && rest.includes(cur) ? h('button', { class: 'link', onclick: () => setLogo(cur) }, `🖼 לוגו ל-${cur.name}`) : null,
    cur && hid.has(cur.key) ? h('button', { class: 'link', onclick: () => hide(cur.key, false) }, `החזר את ${cur.name} לכפתורים`) : null,
    h('button', { class: 'link', onclick: () => { ui.supEdit = !ui.supEdit; render(); } }, ui.supEdit ? 'סיום' : '✎ עריכה'));
  if (!cur) return h('div', {}, nav, h('div', { class: 'card center muted' }, 'אין עדיין ספקים.'));
  return h('div', {}, nav, supplierPage(cur, ctx));
}

/** Every supplier together: a product bought from two suppliers under the same name (and unit) is one product here,
 *  with its price at each of them side by side. */
export function productsTab(all) {
  const { lined, ctx } = supplierList(all);
  if (!lined.length) return h('div', { class: 'card center muted' }, 'עוד לא נקרא פירוט מוצרים מאף ספק. אפשר לקרוא אותו בלשונית "ספקים".');
  const together = { key: '*', all: true, name: 'כל המוצרים', category: `מ-${lined.length} ספקים: ${lined.map((s) => s.name).join(', ')}`,
    invs: lined.flatMap((s) => s.invs).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')) };
  return supplierPage(together, ctx);
}
