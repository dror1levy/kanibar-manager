// The employees' app, from the admin app (owner, 2026-12-18): the employees' personal links (each one's key is their
// link to staff/), managers, and the products list the employees report shortages from. Calls the employees' app's
// server (cloud/staff/) with the owner's Google sign-in.
import { CONFIG } from './config.js';

// Its own site (see staff/staff.js); a local copy of the admin app links to the local copy of staff/.
const STAFF_URL = ['localhost', '127.0.0.1'].includes(location.hostname) ? new URL('staff/', location.href.replace(/[?#].*$/, '')).href
  : 'https://dror1levy.github.io/kanibar-staff/';
const SENT = 'kanibar-staff-catalog';

export async function call(token, op, body = {}) {
  const r = await fetch(CONFIG.staff, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ op, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'השרת של אפליקציית העובדים לא זיהה את ההתחברות. התחבר מחדש.' : j.error ?? `שגיאה ${r.status}`);
  return j;
}

/**
 * The products for the employees: every product line read from the invoices, by the owner's name (lines marked
 * "not a product" are already left out by [lines]), once a name, with its suppliers. [lines]: productLines' lines.
 */
export function staffProducts(lines) {
  const by = new Map();
  for (const l of lines) {
    const name = String(l.name ?? '').trim();
    if (!name) continue;
    const sup = l.inv?.supplierName ?? '';
    const p = by.get(name) ?? by.set(name, { name, sups: new Set() }).get(name);
    if (sup) p.sups.add(sup);
  }
  return [...by.values()].map((p) => ({ name: p.name, sup: [...p.sups].join(', ').slice(0, 60) })).sort((a, b) => a.name.localeCompare(b.name, 'he'));
}
const signature = (products) => JSON.stringify(products);

/** Sends the products when they changed since the last time (quietly; on a failure it tries again next time). */
export async function syncProducts(token, products, force = false) {
  const sig = signature(products);
  try { if (!force && localStorage.getItem(SENT) === sig) return null; } catch {}
  const r = await call(token, 'catalogSync', { products });
  try { localStorage.setItem(SENT, sig); } catch {}
  return r.count;
}

/**
 * The card in the settings: [st] is kept between renders (ui.staff), [token] the sign-in, [products] the list,
 * [h], [fold], [render], [note] the admin app's own.
 */
export function staffCard({ st, token, products, h, fold, render, note }) {
  const load = () => {
    st.loading = true;
    call(token, 'employees').then((r) => { st.list = r.employees; st.error = null; }, (e) => { st.error = e.message; })
      .finally(() => { st.loading = false; render(); });
  };
  if (!st.list && !st.loading && !st.error && token) load();
  const link = (k) => `${STAFF_URL}#k=${k}`;
  const copy = async (k, name) => {
    try { await navigator.clipboard.writeText(link(k)); note(`הקישור של ${name} הועתק. שלח לו אותו בוואטסאפ.`, 'ok'); }
    catch { prompt('העתק את הקישור:', link(k)); }
  };
  const whatsapp = (k, name) => `https://wa.me/?text=${encodeURIComponent(`היי ${name}, זה הקישור האישי שלך לאפליקציית העובדים של קניבר (לא להעביר לאחרים):\n${link(k)}`)}`;
  const run = (op, body, done) => call(token, op, body).then((r) => { if (r.employees) st.list = r.employees; done?.(r); render(); }, (e) => note(e.message));
  const name = h('input', { type: 'text', placeholder: 'שם העובד', id: 'staff-new-name' });
  const boss = h('input', { type: 'checkbox' });
  const hire = () => {
    const n = name.value.trim();
    if (!n) return note('צריך לכתוב שם.');
    run('hire', { name: n, role: boss.checked ? 'manager' : null }, (r) => { st.made = { key: r.key, name: n }; });
  };
  const rows = (st.list ?? []).map((e) => h('tr', { class: e.active ? null : 'muted' },
    h('td', {}, h('strong', {}, e.name), e.role === 'manager' ? h('span', { class: 'muted small' }, ' · מנהל') : null, e.active ? null : h('span', { class: 'small' }, ' · מושבת')),
    h('td', {}, e.active ? [
      h('button', { class: 'link small', onclick: () => copy(e.key, e.name) }, 'העתק קישור'),
      h('a', { class: 'link small', href: whatsapp(e.key, e.name), target: '_blank', rel: 'noopener' }, 'וואטסאפ'),
      h('button', { class: 'link small', onclick: () => run('role', { key: e.key, role: e.role === 'manager' ? null : 'manager' }) }, e.role === 'manager' ? 'בטל מנהל' : 'הפוך למנהל'),
      h('button', { class: 'link small danger', onclick: () => { if (confirm(`להשבית את הקישור של ${e.name}? הוא לא יוכל להיכנס יותר.`)) run('revoke', { key: e.key }); } }, 'השבת'),
    ] : h('button', { class: 'link small', onclick: () => run('revoke', { key: e.key, active: true }) }, 'הפעל מחדש'))));
  return fold('staff', 'אפליקציית העובדים',
    h('p', { class: 'muted' }, 'לכל עובד קישור אישי לאפליקציה: משמרות, דיווח על חוסרים, בקשות לציוד והצעות לשיפור. מנהל גם מאשר בקשות ומסמן חוסרים שהוזמנו. ',
      h('a', { class: 'link', href: STAFF_URL, target: '_blank', rel: 'noopener' }, 'האפליקציה')),
    !token ? h('p', { class: 'muted' }, 'צריך להתחבר כדי לנהל את העובדים.') : null,
    st.error ? h('p', { class: 'msg error' }, st.error) : null,
    st.loading && !st.list ? h('p', { class: 'muted' }, 'טוען…') : null,
    rows.length ? h('table', { class: 'staff' }, h('tbody', {}, rows)) : null,
    st.made ? h('p', { class: 'msg ok' }, `נוצר קישור ל${st.made.name}. `,
      h('button', { class: 'link', onclick: () => copy(st.made.key, st.made.name) }, 'העתק'),
      h('a', { class: 'link', href: whatsapp(st.made.key, st.made.name), target: '_blank', rel: 'noopener' }, 'שלח בוואטסאפ')) : null,
    token ? h('div', { class: 'staff-add' }, name, h('label', {}, boss, 'מנהל'), h('button', { class: 'primary', onclick: hire }, 'הוסף עובד')) : null,
    h('p', { class: 'muted small' }, `רשימת המוצרים לדיווח חוסרים: ${products.length} מוצרים מהחשבוניות, בשמות שנתת להם ובלי מה שסימנת "לא מוצר". היא נשלחת לבד כשמשהו משתנה. `,
      token ? h('button', { class: 'link small', onclick: () => syncProducts(token, products, true).then((n) => note(`נשלחו ${n} מוצרים לאפליקציית העובדים.`, 'ok'), (e) => note(e.message)) }, 'שלח עכשיו') : null));
}
