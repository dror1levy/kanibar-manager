// Making elements, formatting numbers, dates and names, icons, and the small shared bits of layout.

import { MONTH_SHORT } from './const.js';
import { safeHref } from './safe.js';
import { ui } from './state.js';

export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'href') { const to = safeHref(v); if (to != null) el.setAttribute(k, to); }
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
};
export const money = (n) => (n == null ? '—' : '₪' + n.toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 }));
export const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
export const norm = (s) => String(s ?? '').toLowerCase().replace(/["'״׳.,()\-–]/g, ' ').replace(/\b(בע\s*מ|ltd|inc)\b/g, '').replace(/\s+/g, ' ').trim();
export const has = (s, w) => String(s ?? '').toLowerCase().includes(w.toLowerCase());
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const fromName = (from) => (/^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1] ?? from ?? '').trim();

function base64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Line icons, one place. Fixed strings (no user input), so innerHTML is safe; size and colour come from CSS (.ic).
const ICONS = {
  whatsapp: '<svg viewBox="0 0 24 24"><path fill="#25D366" d="M12 1.5a10.5 10.5 0 1 1-5.2 19.6L1.5 22.5l1.45-5.1A10.5 10.5 0 0 1 12 1.5z"/><path fill="#fff" transform="translate(5.6 5.6) scale(.53)" d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/></svg>',
};
export const icon = (name) => { const el = document.createElement('span'); el.className = 'ic'; el.setAttribute('aria-hidden', 'true'); el.innerHTML = ICONS[name]; return el; };

// The boxes that scroll on their own (the invoice panel's details, a dialog, a wide table), for keeping the place.
export const SCROLLERS = '.viewer-info, .dialog, .scroll, .multi-list';
export const caretOf = (el) => { try { return { start: el.selectionStart, end: el.selectionEnd }; } catch { return {}; } };

/** A product-name field. Enter saves it and moves to the next one, so the list can be run through; the render the
 *  save causes keeps the place, because the field has an id of its own (see render). */
export function nameInput(id, attrs) {
  return h('input', { ...attrs, id, type: 'text', class: ((attrs.class ?? '') + ' name-input').trim(),
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const fields = [...document.querySelectorAll('input.name-input')];
      const nextId = fields[fields.indexOf(e.target) + 1]?.id;
      e.target.dispatchEvent(new Event('change'));   // saves, and usually renders the page anew
      const next = nextId ? document.getElementById(nextId) : null;
      if (next) { next.focus(); next.select(); }
    } });
}
// A negative number keeps its minus on the left in the right-to-left page (the mark before it).
export const fmtQty = (n) => (n == null ? '—' : (n < 0 ? '‎' : '') + n.toLocaleString('he-IL', { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1 }));
export const perUnit = (unit) => (unit === "יח'" ? 'ליחידה' : 'ל' + unit);
const monthLabel = (m) => `${MONTH_SHORT[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) { if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v); }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
};
/** A part of the check page that opens and closes; all closed at first, and each stays as you left it. */
export const fold = (key, title, ...body) => h('details', { class: 'card fold' + (['business', 'accountant', 'staff', 'names', 'terms'].includes(key) ? ' settings' : ''), open: !!ui.open?.[key], ontoggle: (e) => { (ui.open ??= {})[key] = e.target.open; } },
  h('summary', {}, h('h2', {}, title)), ...body);
