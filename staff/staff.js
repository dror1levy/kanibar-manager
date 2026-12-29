// Kanibar's employees' app (owner, 2026-12-18): home, shifts, shortages, requests and improvement suggestions.
// Adapted from the Puff&Go shop's employees' app (web/stock.html there): the same layout, cards, sheets, bar below,
// voice search, back button and install card; its register, debts, barcodes, store catalog and count are left out.
// The rules live on the server (cloud/staff/); here only what to show.
// Published on its own at https://dror1levy.github.io/kanibar-staff/ (a copy of this folder, see CLAUDE.md), apart
// from the admin app: inside /kanibar-manager/ Chrome takes it for part of the installed admin app and offers no
// install. Old links into /kanibar-manager/staff/ are sent on there, with their key.
if (location.hostname.endsWith('github.io') && location.pathname.startsWith('/kanibar-manager/')) {
  location.replace('https://dror1levy.github.io/kanibar-staff/' + location.hash);
}
import { CATEGORIES } from './products.js?v=1';
const API = 'https://me-west1-kanibar-invoices.cloudfunctions.net/staff'; // = CONFIG.staff in ../config.js
const app = document.getElementById('app');

// The personal key: from the link (#k=…), remembered for the home-screen icon, and taken out of the address bar.
const fromLink = new URLSearchParams(location.hash.slice(1)).get('k');
let key = fromLink;
try {
  if (fromLink) { localStorage.setItem('staff-key', fromLink); history.replaceState(null, '', location.pathname + location.search); }
  else key = localStorage.getItem('staff-key');
} catch {}

const s = {
  /** "home" | "shifts" | "stock" | "tools" | "ideas". Always opens at home. */
  tab: 'home',
  me: null,
  stock: null, stockError: null, query: '', heard: null,
  /** The category open in the stock tab, by name. */
  cat: null,
  shifts: null, shiftWeek: null, shiftNews: null,
  reqs: null, reqId: null, req: null, reqNews: null,
  tasks: null, tasksDoneOpen: false,
  /** The sheet open: {kind: 'product'|'free'|'shift'|'req'|'task', ...}. */
  sheet: null,
};

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

// --- the server ------------------------------------------------------------------------------------------------
// Local testing only: http://127.0.0.1:8771/staff/?dev[&as=noa|avi|rona] runs the server's rules in the page, kept
// in this browser's localStorage ("staff-dev"), with a few products.
const DEV = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('dev');
let devOps = null;
async function devCall(op, body) {
  const people = { noa: { owner: false, name: 'נועה', key: 'dev-noa-0000000000000' }, avi: { owner: false, name: 'אבי', key: 'dev-avi-0000000000000' },
    rona: { owner: false, name: 'רונה', key: 'dev-rona-000000000000', role: 'manager' } };
  const me = people[new URLSearchParams(location.search).get('as')] ?? people.noa;
  if (!devOps) {
    const [C, S, R, T, K] = await Promise.all(['common', 'shifts', 'requests', 'tasks', 'stock'].map((m) => import(`../cloud/staff/${m}.js`)));
    const saved = JSON.parse(localStorage.getItem('staff-dev') ?? 'null') ?? { weeks: {}, reqs: {}, tasks: {}, shortages: {}, catalog: { rec: null } };
    const keep = () => localStorage.setItem('staff-dev', JSON.stringify(saved));
    const kept = (store) => ({ ...store, async update(id, change) { const out = await store.update(id, change); keep(); return out; } });
    const ps = [...Object.values(people).map((p) => ({ key: p.key, name: p.name })), { key: 'owner', name: 'בעלים' }];
    const catalog = { get: K.memoryCatalog(saved.catalog).get, set(r) { saved.catalog.rec = r; keep(); return Promise.resolve(); } };
    const stock = K.stockOps(catalog, kept(C.memoryStore(saved.shortages)));
    if (!saved.catalog.rec) await stock.catalogSync({ owner: true, name: 'בעלים' }, { products: ['לחמניות מיני', 'לחמניות גדולות', "ג'בטה", 'טחון בקר', 'חזה עוף', 'טחינה', 'עגבניות', 'בצל', 'חסה', 'רוטב ברביקיו', 'שמן לטיגון', 'צ\'יפס קפוא', 'קוקה קולה פחית'].map((name) => ({ name, sup: 'ספק לדוגמה' })) });
    devOps = { ...S.shiftOps(kept(S.memoryShifts(saved.weeks, ps))), ...R.requestOps(kept(C.memoryStore(saved.reqs))),
      ...T.taskOps(kept(C.memoryStore(saved.tasks, { people: () => Promise.resolve(ps) }))), ...stock,
      me: (m) => Promise.resolve({ me: { name: m.name, owner: m.owner, role: m.role ?? null, boss: m.owner || m.role === 'manager' } }) };
  }
  if (!devOps[op]) throw new Error('not allowed');
  return structuredClone(await devOps[op](me, body));
}
if (DEV) key ||= 'dev';

async function call(op, body = {}) {
  if (DEV) {
    try { return await devCall(op, body); } catch (e) { throw new Error(ERRORS[e.message] ?? e.message); }
  }
  const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', 'x-key': key }, body: JSON.stringify({ op, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'הקישור לא תקף. בקש קישור חדש מהמנהל.' : ERRORS[j.error] ?? j.error ?? `שגיאה ${r.status}`);
  return j;
}
/** The server's errors, as the employees read them. */
const ERRORS = {
  'not allowed': 'אין הרשאה. רענן את הדף.', 'not yours': 'אפשר לשנות רק מה שרשמת בעצמך.', 'boss only': 'רק מנהל יכול לעשות את זה.',
  'employees only': 'רק עובדים כותבים בקשות והצעות.', 'no what': 'צריך לכתוב מה.', 'no note': 'צריך לכתוב משהו.', 'bad type': 'סוג לא תקין. רענן את הדף.',
  'unknown request': 'הבקשה לא נמצאה. רענן את הדף.', 'bad status': 'המצב לא תקין.', closed: 'הבקשה כבר סגורה.',
  'unknown task': 'המשימה כבר לא קיימת. רענן את הדף.', 'unknown person': 'העובד הזה כבר לא ברשימה. רענן את הדף.', 'bad date': 'התאריך לא תקין.',
  'bad week': 'השבוע לא תקין.', 'bad shift': 'המשמרת לא תקינה.', 'bad role': 'צריך לבחור תפקיד.', 'bad time': 'השעה לא תקינה: בין 10:30 ל-01:00 בלילה.',
  'shift changed': 'הסידור השתנה בינתיים. סגרו, בדקו מה כתוב עכשיו ונסו שוב.',
  'bad hours': 'שעת הסיום צריכה להיות אחרי שעת ההתחלה.', 'nothing to copy': 'בשבוע הקודם אין סידור להעתיק.',
  'no product': 'צריך לבחור מוצר או לכתוב שם.', 'unknown product': 'המוצר כבר לא ברשימה. רענן את הדף.', 'unknown shortage': 'הדיווח כבר לא קיים. רענן את הדף.',
  'already ordered': 'כבר הוזמן, אי אפשר לבטל.', 'server error': 'משהו השתבש בשרת. נסה שוב.',
};

async function loadStock(draw = true) {
  try { const r = await call('stock'); s.stock = r; s.me = r.me; s.stockError = null; } catch (e) { s.stockError = e.message; }
  if (draw) redraw();
}
async function loadShifts(draw = true) {
  try { const r = await call('shifts', { week: s.shiftWeek }); s.shifts = r.shifts; s.shiftNews = r.news; } catch (e) { s.shifts = { error: e.message }; }
  if (draw) redraw();
}
async function loadReqs(draw = true) {
  try { s.reqs = await call('requests'); s.reqNews = s.reqs.news; } catch (e) { s.reqs = { error: e.message }; }
  if (draw) redraw();
}
async function loadTasks(draw = true) {
  try { s.tasks = await call('tasks'); } catch (e) { s.tasks = { error: e.message }; }
  if (draw) redraw();
}
/** After data came in: the page as it is, but not under someone typing in a sheet. */
function redraw() {
  if (s.sheet && document.querySelector('.sheet')) { document.querySelector('nav.tabs')?.replaceWith(tabbar()); return; }
  render();
}
/** Runs an op from a button: the button waits, an error shows as a toast, [then] gets the answer. */
async function act(btn, op, body, then) {
  if (btn) btn.disabled = true;
  try { const r = await call(op, body); await then?.(r); return r; }
  catch (e) { toast(e.message); if (btn) btn.disabled = false; return null; }
}

// --- small things ----------------------------------------------------------------------------------------------
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const two = (n) => String(n).padStart(2, '0');
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const ddmm = (iso) => `${+iso.slice(8, 10)}.${+iso.slice(5, 7)}`;
function when(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דק'`;
  if (m < 24 * 60) return `לפני ${Math.round(m / 60)} שע'`;
  const d = new Date(ms);
  return `${d.getDate()}.${d.getMonth() + 1} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
function toast(text) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 2600);
}
function greeting() {
  const hr = new Date().getHours();
  return hr >= 5 && hr < 12 ? 'בוקר טוב' : hr >= 12 && hr < 17 ? 'צהריים טובים' : hr >= 17 && hr < 23 ? 'ערב טוב' : 'לילה טוב';
}
const seenAt = (k) => { try { return +localStorage.getItem(k) || 0; } catch { return 0; } };
const seeNow = (k) => { try { localStorage.setItem(k, String(Date.now())); } catch {} };
const shiftsNew = () => !!s.shiftNews && s.shiftNews.at > seenAt('shifts-seen');
const reqsNew = () => !!s.reqNews && s.reqNews.at > seenAt('reqs-seen');

const icon = (...d) => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'
  + d.map((p) => `<path d="${p}"/>`).join('') + '</svg>';
const ICONS = {
  home: icon('M5 12H3l9-9 9 9h-2', 'M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7', 'M9 21v-6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6'),
  stock: icon('M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 12l8-4.5M12 12v9M12 12 4 7.5'),
  tools: icon('M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 3h6v4H9z', 'M9 12h6M9 16h4'),
  ideas: icon('M9 16a5 5 0 1 1 6 0 3.5 3.5 0 0 0-1 3 2 2 0 0 1-4 0 3.5 3.5 0 0 0-1-3', 'M9.7 17h4.6M12 3V2M4 10H3M21 10h-1'),
  shifts: icon('M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M16 3v4M8 3v4M4 11h16'),
  mic: icon('M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z', 'M5 11a7 7 0 0 0 14 0M12 18v3'),
  check: icon('M5 12l5 5L20 7'),
  search: icon('M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14z', 'M20 20l-4-4'),
};
/** The burger of the header (the look the owner picked, 2026-12-18). */
const BURGER = '<svg viewBox="0 0 112 96" aria-hidden="true"><path d="M10 44a46 34 0 0 1 92 0z" fill="#e0a050"/><g fill="#fff" opacity=".75"><ellipse cx="38" cy="24" rx="3" ry="1.6"/><ellipse cx="56" cy="18" rx="3" ry="1.6"/><ellipse cx="72" cy="27" rx="3" ry="1.6"/><ellipse cx="48" cy="34" rx="3" ry="1.6"/></g>'
  + '<path d="M6 50q8-8 16 0t16 0 16 0 16 0 16 0 16 0 16 0v-4H6z" fill="#6b9a3a"/><path d="M14 52h84l-14 12z" fill="#f2b134"/><rect x="8" y="56" width="96" height="16" rx="8" fill="#5a2e1c"/>'
  + '<path d="M12 76h88v6a10 10 0 0 1-10 10H22a10 10 0 0 1-10-10z" fill="#e0a050"/></svg>';

// --- finding a product -----------------------------------------------------------------------------------------
const FINAL = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
const norm = (t) => String(t ?? '').toLowerCase().replace(/[֑-ׇ]/g, '').replace(/[ךםןףץ]/g, (c) => FINAL[c])
  .replace(/["'׳״`.,()\-_/+]/g, ' ').replace(/\s+/g, ' ').trim();
/** The products to order, by the owner's categories (products.js). One the server knows by the same name is reported by
 *  its id there (`pid`), with the words learned for it; any other is reported by its name. */
const plain = (t) => String(t ?? '').toLowerCase().replace(/[ךםןףץ]/g, (c) => FINAL[c]).replace(/["'׳״`.,()\-]/g, '').replace(/\s+/g, ' ').trim(); // = plain in cloud/staff/stock.js
const PRODUCTS = CATEGORIES.flatMap(([cat, list]) => list.map(([id, name]) => ({ id, name, cat })));
const onServer = (p) => s.stock?.products.find((x) => x.id === 'p:' + plain(p.name).slice(0, 80));
/** Whether a and b differ by at most one letter (added, removed or replaced). */
function lev1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
const hayCache = new Map();
function hay(p) {
  let v = hayCache.get(p);
  if (!v) {
    const all = norm([p.name, ...(onServer(p)?.learned ?? [])].join(' '));
    v = { all, words: [...new Set(all.split(' '))] };
    hayCache.set(p, v);
  }
  return v;
}
/** Products matching every word, in a name or words learned for it. A word of 4+ letters may have one typo, when nothing
 *  matches as written. After them, the products of a category whose name has the words. */
function search(query) {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length || !s.stock) return [];
  const out = [];
  for (const p of PRODUCTS) {
    const hv = hay(p);
    let score = 0, fuzzy = false;
    for (const w of words) {
      if (hv.all.includes(w)) score += hv.words.includes(w) ? 4 : hv.words.some((x) => x.startsWith(w)) ? 3 : 2;
      else if (w.length >= 4 && hv.words.some((x) => lev1(w, x) || (x.length > w.length && lev1(w, x.slice(0, w.length))))) { score += 1; fuzzy = true; }
      else { score = -1; break; }
    }
    if (score > 0) out.push({ p, score, fuzzy });
  }
  const exact = out.filter((x) => !x.fuzzy), found = exact.length ? exact : out;
  const ofCat = PRODUCTS.filter((p) => words.every((w) => w.length > 1 && norm(p.cat).includes(w)) && !found.some((x) => x.p === p)).map((p) => ({ p, score: 1, fuzzy: false }));
  return [...found.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'he')), ...ofCat].slice(0, 40);
}

// Voice search: the phone's speech recognition, in Hebrew. Of the few things it may have heard, the one that finds
// the best products is searched.
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = null;
function listen(btn) {
  if (listening) { listening.stop(); return; }
  const rec = new Speech();
  rec.lang = 'he-IL'; rec.interimResults = false; rec.maxAlternatives = 5;
  rec.onresult = (e) => {
    const heard = [...e.results[0]].map((a) => a.transcript.trim()).filter(Boolean);
    const best = heard.map((t) => ({ t, score: search(t).reduce((m, x) => Math.max(m, x.score), 0) })).sort((a, b) => b.score - a.score)[0];
    if (!best) return;
    s.query = best.t; s.heard = best.t;
    if (s.tab !== 'stock') { s.tab = 'stock'; scrollTo(0, 0); }
    render();
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') alert('צריך לאשר גישה למיקרופון בדפדפן.');
    else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('לא הצלחתי לשמוע, נסה שוב');
  };
  const done = () => { listening = null; btn.classList.remove('on'); clearTimeout(btn.timer); };
  rec.onend = done;
  listening = rec;
  btn.classList.add('on');
  // Safari sometimes never says it ended: stop listening after a while anyway.
  btn.timer = setTimeout(() => { try { rec.stop(); } catch {} done(); }, 12000);
  try { rec.start(); } catch { done(); }
}
function searchBox(id, onInput, lift = false) {
  return h('div', { class: 'search' + (lift ? ' lift' : '') }, h('div', { class: 'searchrow' },
    h('span', { 'aria-hidden': 'true', style: 'display:flex;color:var(--ink-2);padding-inline-start:6px', html: ICONS.search }),
    h('input', { id, type: 'search', placeholder: 'איזה מוצר חסר?', 'aria-label': 'חיפוש מוצר', value: s.tab === 'stock' ? s.query : '', autocomplete: 'off', enterkeyhint: 'search', oninput: onInput }),
    Speech ? h('button', { class: 'mic', 'aria-label': 'חיפוש קולי', html: ICONS.mic, onclick: (e) => listen(e.currentTarget) }) : null));
}

// --- the stock tab: shortages ----------------------------------------------------------------------------------
const openShortage = (p) => s.stock?.shortages.find((x) => plain(x.name) === plain(p.name) && (x.status === 'open' || x.status === 'ordered'));
/** A product to press, with its open report if there is one; [learn]: the words that found it, when they are not its name. */
function productRow(p, sub = null, learn = null) {
  const open = openShortage(p);
  return h('button', { class: 'item', onclick: () => { s.sheet = { kind: 'product', id: p.id, level: open?.level === 'out' ? 'out' : 'low', learn }; render(); } },
    h('div', { class: 't' }, h('span', { class: 'name' }, p.name), sub ? h('span', { class: 'meta' }, sub) : null),
    open ? h('span', { class: 'pill ' + (open.status === 'open' ? open.level : open.status) }, open.status === 'open' ? open.levelText : open.statusText) : null);
}
function shortageRow(x) {
  const boss = s.me?.boss;
  const acts = [];
  if (boss && x.status === 'open') acts.push(h('button', { class: 'small-btn go', onclick: (e) => act(e.currentTarget, 'shortageStatus', { id: x.id, status: 'ordered' }, (r) => { s.stock.shortages = r.shortages; render(); }) }, 'הוזמן'));
  if (boss && (x.status === 'open' || x.status === 'ordered')) acts.push(h('button', { class: 'small-btn', onclick: (e) => act(e.currentTarget, 'shortageStatus', { id: x.id, status: 'done' }, (r) => { s.stock.shortages = r.shortages; render(); }) }, 'הגיע'));
  if (boss && (x.status === 'done' || x.status === 'ordered')) acts.push(h('button', { class: 'small-btn', onclick: (e) => act(e.currentTarget, 'shortageStatus', { id: x.id, status: 'open' }, (r) => { s.stock.shortages = r.shortages; render(); }) }, 'פתח מחדש'));
  if (x.canCancel) acts.push(h('button', { class: 'small-btn', onclick: (e) => { if (confirm(`לבטל את הדיווח על ${x.name}?`)) act(e.currentTarget, 'shortageCancel', { id: x.id }, (r) => { s.stock.shortages = r.shortages; render(); }); } }, 'ביטול'));
  const by = [x.created.name, ...x.also.map((a) => a.name)].join(', ');
  return h('div', { class: 'item' },
    h('div', { class: 't' },
      h('span', { class: 'name' }, x.name),
      h('span', { class: 'meta' }, `${by} · ${when(x.created.at)}${x.sup ? ` · ${x.sup}` : ''}`),
      x.note ? h('span', { class: 'meta' }, `„${x.note}”`) : null,
      acts.length ? h('div', { class: 'acts' }, acts) : null),
    h('span', { class: 'pill ' + (x.status === 'open' ? x.level : x.status) }, x.status === 'open' ? x.levelText : x.statusText));
}
function renderStock() {
  if (!s.stock) return [s.stockError ? h('div', { class: 'error' }, s.stockError) : h('p', { class: 'muted' }, 'טוען…')];
  const box = searchBox('q', (e) => { s.query = e.target.value; s.heard = null; drawResults(); });
  const main = h('div', { id: 'stock-main', style: 'display:flex;flex-direction:column;gap:14px' });
  function drawResults() {
    hayCache.clear();
    const q = s.query.trim();
    if (!q && s.cat) {
      const list = PRODUCTS.filter((p) => p.cat === s.cat);
      main.replaceChildren(h('button', { class: 'back', onclick: () => { s.cat = null; render(); } }, '→ כל הקטגוריות'),
        h('div', { class: 'card' }, h('h2', {}, `${s.cat} (${list.length})`), h('div', { class: 'list' }, list.map((p) => productRow(p)))));
      return;
    }
    if (!q) {
      const live = s.stock.shortages.filter((x) => x.status === 'open' || x.status === 'ordered');
      const past = s.stock.shortages.filter((x) => !(x.status === 'open' || x.status === 'ordered'));
      main.replaceChildren(...[
        h('div', { class: 'card' }, h('h2', {}, 'מוצרים לפי קטגוריה'),
          h('div', { class: 'cats' }, CATEGORIES.map(([cat, list]) => h('button', { onclick: () => { s.cat = cat; render(); scrollTo(0, 0); } }, h('b', {}, cat), h('small', {}, list.length === 1 ? 'מוצר אחד' : `${list.length} מוצרים`))))),
        h('div', { class: 'card' }, h('h2', {}, live.length ? `חוסרים פתוחים (${live.length})` : 'אין חוסרים פתוחים'),
          live.length ? h('div', { class: 'list' }, live.map(shortageRow)) : h('p', { class: 'muted' }, 'משהו נגמר או לקראת סיום? בחרו אותו מהקטגוריות, או חפשו למעלה בכתיבה או במיקרופון.')),
        past.length ? h('div', { class: 'card' }, h('h2', {}, 'טופלו לאחרונה'), h('div', { class: 'list' }, past.map(shortageRow))) : null].filter(Boolean));
      return;
    }
    const found = search(q);
    main.replaceChildren(h('div', { class: 'card' },
      s.heard ? h('div', { class: 'heard' }, `שמעתי: „${s.heard}”`) : null,
      found.length ? h('div', { class: 'list' }, found.map(({ p, fuzzy }) => productRow(p, p.cat, fuzzy || s.heard ? q : null))) : h('p', { class: 'muted' }, 'לא נמצא ברשימה.'),
      h('button', { class: 'ghost', onclick: () => { s.sheet = { kind: 'free', text: q, level: 'low' }; render(); } }, `לא ברשימה? דווח על „${q}”`)));
  }
  drawResults();
  return [box, main];
}
function productSheet() {
  const sh = s.sheet;
  const p = sh.kind === 'product' ? PRODUCTS.find((x) => x.id === sh.id) : null;
  const known = p ? onServer(p) : null;
  const open = p ? openShortage(p) : null;
  const name = p?.name ?? sh.text;
  const note = h('textarea', { placeholder: 'למשל: נשארו 2 שקיות', value: sh.note ?? '', oninput: (e) => { sh.note = e.target.value; } });
  const free = sh.kind === 'free' ? h('input', { value: sh.text, oninput: (e) => { sh.text = e.target.value; } }) : null;
  const level = (l, t) => h('button', { class: `level ${l}` + (sh.level === l ? ' on' : ''), onclick: () => { sh.level = l; render(); } }, t);
  const send = async (btn) => {
    const body = { level: sh.level, note: sh.note ?? '' };
    if (known) body.pid = known.id; else body.text = p?.name ?? sh.text;
    await act(btn, 'shortage', body, (r) => {
      if (known && sh.learn && !norm(p.name).includes(norm(sh.learn))) call('productAlias', { pid: known.id, text: sh.learn }).catch(() => {});
      s.stock.shortages = r.shortages; s.sheet = null; s.query = ''; s.heard = null;
      toast(r.merged ? 'עודכן הדיווח הקיים' : 'הדיווח נשלח, תודה!');
      render();
    });
  };
  return [
    h('h3', {}, sh.kind === 'free' ? 'דיווח על מוצר שלא ברשימה' : name),
    p ? h('div', { class: 'sub' }, p.cat) : null,
    open ? h('div', { class: 'sub' }, `כבר דווח: ${open.status === 'open' ? open.levelText : open.statusText} (${open.created.name}, ${when(open.created.at)}). דיווח נוסף יעדכן אותו.`) : null,
    free ? h('label', { class: 'field' }, 'מה חסר', free) : null,
    h('div', { class: 'levels' }, level('low', 'לקראת סיום'), level('out', 'נגמר')),
    h('label', { class: 'field' }, 'הערה (לא חובה)', note),
    h('button', { class: 'primary', onclick: (e) => send(e.currentTarget) }, 'שליחת דיווח'),
  ];
}

// --- requests and suggestions ----------------------------------------------------------------------------------
const REQ = {
  tools: { type: 'tool', title: 'בקשות לציוד', one: 'בקשה', add: '+ בקשה חדשה', empty: 'אין בקשות. צריך כלי עבודה או משהו למסעדה? בקשו כאן.',
    ph: 'למשל: לוח מחיק למטבח', plus: 'גם אני צריך', steps: [['new', 'חדשה'], ['approved', 'אושרה'], ['arrived', 'הגיע'], ['no', 'לא אושרה']] },
  ideas: { type: 'improve', title: 'הצעות לשיפור', one: 'הצעה', add: '+ הצעה חדשה', empty: 'אין הצעות. יש רעיון איך לעבוד טוב יותר? כתבו כאן.',
    ph: 'למשל: מדף לתבלינים ליד הגריל', plus: 'גם אני בעד', steps: [['open', 'פתוחה'], ['done', 'יושמה'], ['no', 'לא מתאים']] },
};
async function openReq(id) {
  s.reqId = id; s.req = null; render();
  try { s.req = (await call('request', { id })).request; } catch (e) { toast(e.message); s.reqId = null; }
  render();
}
function reqRow(r) {
  return h('button', { class: 'item', onclick: () => openReq(r.id) },
    h('div', { class: 't' }, h('span', { class: 'name' }, r.what),
      h('span', { class: 'meta' }, `${r.created.name} · ${when(r.created.at)}${r.last && r.last.kind !== 'new' ? ` · ${r.last.text}` : ''}`)),
    r.count > 1 ? h('span', { class: 'pill plus' }, `+${r.count - 1}`) : null,
    h('span', { class: 'pill ' + r.status }, r.statusText));
}
function renderReqs(kind) {
  const k = REQ[kind];
  if (!s.reqs) return [h('p', { class: 'muted' }, 'טוען…')];
  if (s.reqs.error) return [h('div', { class: 'error' }, s.reqs.error)];
  if (s.reqId) return [renderReq(kind)];
  const list = kind === 'tools' ? s.reqs.tools : s.reqs.improves;
  const open = list.filter((r) => !r.done), done = list.filter((r) => r.done);
  return [
    h('div', { class: 'card' },
      h('div', { class: 'req-top' }, h('h2', {}, `פתוחות (${open.length})`),
        s.me?.owner ? null : h('button', { class: 'chip-btn dark', onclick: () => { s.sheet = { kind: 'req', type: k.type }; render(); } }, k.add)),
      open.length ? h('div', { class: 'list' }, open.map(reqRow)) : h('p', { class: 'muted' }, k.empty)),
    done.length ? h('div', { class: 'card' }, h('h2', {}, 'סגורות'), h('div', { class: 'list' }, done.map(reqRow))) : null,
  ];
}
function renderReq(kind) {
  const k = REQ[kind], r = s.req;
  const back = h('button', { class: 'back', onclick: () => { s.reqId = null; s.req = null; render(); } }, '→ חזרה לרשימה');
  if (!r) return h('div', { class: 'card' }, back, h('p', { class: 'muted' }, 'טוען…'));
  const note = h('input', { class: 'box', placeholder: 'הערה או עדכון…' });
  const fresh = (x) => { s.req = x.request; loadReqs(false); render(); };
  return h('div', { class: 'card detail' }, back,
    h('div', { class: 'what' }, r.what),
    r.note ? h('div', {}, r.note) : null,
    h('div', { class: 'acts' }, h('span', { class: 'pill ' + r.status }, r.statusText), r.count > 1 ? h('span', { class: 'pill plus' }, `${r.count} בעד`) : null),
    r.done || r.plussed ? null : h('button', { class: 'ghost', onclick: (e) => act(e.currentTarget, 'requestPlus', { id: r.id }, fresh) }, `+1, ${k.plus}`),
    r.canDecide ? h('div', {}, h('div', { class: 'meta', style: 'font-size:13px;color:var(--ink-2);margin-bottom:6px' }, 'מצב:'),
      h('div', { class: 'seg' }, k.steps.map(([st, t]) => h('button', { class: r.status === st ? 'on' : null,
        onclick: (e) => act(e.currentTarget, 'requestStatus', { id: r.id, status: st, note: note.value }, (x) => { note.value = ''; fresh(x); }) }, t)))) : null,
    h('div', { style: 'display:flex;gap:8px' }, note,
      h('button', { class: 'small-btn go', onclick: (e) => { if (note.value.trim()) act(e.currentTarget, 'requestNote', { id: r.id, note: note.value }, fresh); } }, 'הוסף')),
    r.created.mine || r.canDecide ? h('button', { class: 'link', style: 'align-self:flex-start', onclick: () => { s.sheet = { kind: 'req', id: r.id, type: r.type, what: r.what, note: r.note }; render(); } }, 'עריכה') : null,
    h('h2', {}, 'מה קרה'),
    h('div', { class: 'log' }, r.log.map((x) => h('div', {}, x.text, h('br'), h('small', {}, `${x.name} · ${when(x.at)}`)))));
}
function reqSheet() {
  const sh = s.sheet, k = sh.type === 'tool' ? REQ.tools : REQ.ideas;
  const what = h('input', { value: sh.what ?? '', placeholder: k.ph, oninput: (e) => { sh.what = e.target.value; } });
  const note = h('textarea', { value: sh.note ?? '', placeholder: sh.type === 'tool' ? 'למה צריך, כמה, איפה' : 'איך זה יעזור', oninput: (e) => { sh.note = e.target.value; } });
  setTimeout(() => what.focus(), 50);
  return [
    h('h3', {}, sh.id ? `עריכת ${k.one}` : sh.type === 'tool' ? 'בקשה לציוד או כלי עבודה' : 'הצעה לשיפור'),
    h('label', { class: 'field' }, sh.type === 'tool' ? 'מה צריך' : 'מה ההצעה', what),
    h('label', { class: 'field' }, 'פירוט (לא חובה)', note),
    h('button', { class: 'primary', onclick: (e) => act(e.currentTarget, 'requestSave', sh.id ? { id: sh.id, what: sh.what, note: sh.note } : { type: sh.type, what: sh.what, note: sh.note }, (r) => {
      s.sheet = null;
      toast(r.merged ? 'כבר ביקשו את זה: נוסף +1 שלך' : sh.id ? 'נשמר' : 'נשלח, תודה!');
      if (sh.id) s.req = r.request;
      loadReqs();
    }) }, sh.id ? 'שמירה' : 'שליחה'),
  ];
}

// --- shifts ----------------------------------------------------------------------------------------------------
// As the shop's (owner, 2026-12-29): a table of the week, a row a day, morning and evening side by side, a box for
// each place. Here a shift has a place for a cook and one for a waiter, and more people when needed.
const SLOTS = [['morning', 'בוקר'], ['evening', 'ערב']];
const slotName = (slot) => SLOTS.find(([x]) => x === slot)[1];
const roleName = (role) => s.shifts?.roles?.find((r) => r.key === role)?.text ?? '';
const ltrText = (t) => `\u2066${t}\u2069`;
const shiftHours = (from, to) => (from && to ? ltrText(`${from}–${to}`) : from ? `מ-${ltrText(from)}` : to ? `עד ${ltrText(to)}` : '');
/** An hour to compare by: 00:30 comes after 23:00, as the evening may end after midnight. */
const lateOf = (t) => (t < '06:00' ? '1' : '0') + t;
/**
 * A day's rows of places: {role, main, morning, evening, double}. First the places every shift has (a cook, a waiter),
 * empty or not, then those added. The same person in one role morning and evening is one box over both.
 */
function dayRows(d, roles) {
  const main = [], more = [];
  for (const { key: role, main: always } of roles) {
    const m = d.slots.morning.staff.filter((p) => p.role === role), e = d.slots.evening.staff.filter((p) => p.role === role);
    // (With a break between the two, each keeps its own box, so its hours show.)
    const both = m.filter((p) => e.some((x) => x.key === p.key && x.from === p.to));
    const rows = both.map((p) => ({ role, double: true, morning: p, evening: e.find((x) => x.key === p.key) }));
    const ms = m.filter((p) => !both.includes(p)), es = e.filter((p) => !both.some((x) => x.key === p.key));
    for (let i = 0; i < Math.max(ms.length, es.length); i++) rows.push({ role, morning: ms[i], evening: es[i] });
    if (always) main.push({ role, ...rows.shift(), main: true });
    more.push(...rows);
  }
  return [...main, ...more];
}
/** A morning starting later than usual, an evening ending earlier: only hours set on purpose differ from those. */
function shiftTags(d, slot, row) {
  const tags = [], u = (x) => d.slots[x].usual[row.role], m = row.morning, e = row.evening;
  if (m?.from && (row.double || slot === 'morning') && lateOf(m.from) > lateOf(u('morning').from)) tags.push('התחלה מאוחרת');
  if (e?.to && (row.double || slot === 'evening') && lateOf(e.to) < lateOf(u('evening').to)) tags.push('סיום מוקדם');
  return tags;
}
const NOTE_ICON = '<svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>';
function shiftCell(d, day, slot, row) {
  const p = row[slot];
  // Nothing to put here: an added place only the other shift has.
  if (!p && !row.main) return h('div', {});
  const hrs = p ? shiftHours(p.from, row.double ? row.evening.to : p.to) : '';
  const note = p ? [...new Set([p.note, row.double ? row.evening.note : ''])].filter(Boolean).join(' · ') : '';
  return h('button', { class: 'cell' + (d.today ? ' today' : '') + (row.double ? ' double' : '') + (p ? '' : ' empty'),
    'aria-label': `${roleName(row.role)}, ${row.double ? 'בוקר וערב' : slotName(slot)} ${d.name}${p ? `: ${p.name}` : ''}`,
    onclick: () => { s.sheet = { kind: 'shift', day, slot, role: row.role, main: !!row.main, double: !!row.double, person: p?.key ?? '' }; render(); } },
  h('span', { class: 'role ' + row.role }, roleName(row.role)),
  p ? h('span', { class: 'who' + (p.mine ? ' me' : '') }, p.name) : null,
  shiftTags(d, slot, row).map((t) => h('span', { class: 'tag' }, h('span', {}, t))),
  hrs || note ? h('span', { class: 'nt' }, hrs ? h('span', {}, hrs) : null, note ? h('span', { class: 'note-ic', title: note, 'aria-label': note, html: NOTE_ICON }) : null) : null);
}
async function shiftCall(op, body) {
  if (s.busy) return false;
  s.busy = true;
  try { const r = await call(op, { week: s.shifts.week, ...body }); s.shifts = r.shifts; s.shiftNews = r.news; return true; }
  catch (e) { toast(e.message); return false; }
  finally { s.busy = false; }
}
function renderShifts() {
  const w = s.shifts;
  if (!w) return [h('p', { class: 'muted' }, 'טוען…')];
  const go = (week) => { s.shiftWeek = week; s.shifts = null; render(); loadShifts(); };
  if (w.error) return [h('div', { class: 'error' }, w.error), h('button', { class: 'ghost', onclick: () => go(null) }, 'לשבוע הזה')];
  const away = Math.round((Date.parse(w.week) - Date.parse(w.now)) / (7 * 864e5));
  const rel = away === 0 ? 'השבוע' : away === 1 ? 'שבוע הבא' : away === -1 ? 'שבוע שעבר' : away > 0 ? 'שבוע עתידי' : 'שבוע קודם';
  const day = (d, i) => {
    const rows = dayRows(d, w.roles);
    return h('div', { class: 'grid' + (d.today ? ' is-today' : '') },
      h('div', { class: 'day' + (d.today ? ' today' : ''), style: `grid-row: span ${rows.length + 1}` }, d.name, h('span', {}, ddmm(d.date))),
      rows.map((row) => (row.double ? shiftCell(d, i, 'morning', row) : SLOTS.map(([slot]) => shiftCell(d, i, slot, row)))),
      SLOTS.map(([slot, name]) => h('button', { class: 'more', 'aria-label': `עוד עובד ב${name} ${d.name}`,
        onclick: () => { s.sheet = { kind: 'shift', day: i, slot, role: 'service', main: false, double: false, person: '' }; render(); } }, '+ עוד עובד')));
  };
  const mine = w.days.flatMap((d) => SLOTS.filter(([slot]) => d.slots[slot].staff.some((p) => p.mine)).map(([, name]) => `${d.name} ${name}`));
  return [
    h('div', { class: 'week-nav' },
      h('button', { 'aria-label': 'שבוע קודם', onclick: () => go(w.prev) }, '→'),
      h('div', { class: 't' }, h('b', {}, w.title), h('span', {}, rel)),
      h('button', { 'aria-label': 'שבוע הבא', onclick: () => go(w.next) }, '←')),
    away ? h('button', { class: 'link', style: 'align-self:center;padding:0', onclick: () => go(w.now) }, 'חזרה לשבוע הזה') : null,
    h('div', { class: 'card week' },
      h('div', { class: 'grid heads' }, h('div', {}), SLOTS.map(([, name]) => h('div', { class: 'hd' }, name))),
      w.days.map(day),
      h('div', { class: 'note-line' }, w.changed ? `עודכן לאחרונה ע"י ${w.changed.mine ? 'אותך' : w.changed.name}, ${when(w.changed.at)}` : 'הסידור של השבוע הזה עוד ריק. לחצו על משמרת כדי לשבץ.')),
    w.me.owner ? null : h('div', { class: 'note-line' }, mine.length ? `המשמרות שלך: ${mine.join(', ')}` : 'עוד לא שובצת השבוע.'),
    h('button', { class: 'ghost', onclick: async () => {
      if (!w.empty && !confirm(`להעתיק את הסידור מהשבוע הקודם? מה שכבר כתוב בשבוע ${w.title} יוחלף.`)) return;
      if (await shiftCall('shiftCopy', {})) { toast('הסידור הועתק מהשבוע הקודם'); render(); }
    } }, 'העתק מהשבוע הקודם'),
    w.log.length ? h('div', { class: 'card' }, h('h2', {}, 'שינויים אחרונים'),
      h('div', { class: 'log' }, w.log.slice(0, 12).map((x) => h('div', {}, h('b', {}, x.mine ? 'את/ה' : x.name), ` · ${when(x.at)}: ${x.text}`)))) : null,
  ];
}

// The clock (the shop's): the hours as on a phone, 1–12 outside, 13–23 and 00 inside; the minutes by quarters. Only the hours
// that can be chosen are on it (owner, 2026-12-29): the restaurant's, and for the end only those after the start.
const HOUR_MARKS = Array.from({ length: 24 }, (_, hr) => ({ value: hr, label: hr === 0 ? '00' : String(hr), at: hr % 12, inner: hr === 0 || hr > 12 }));
const MINUTE_MARKS = [0, 15, 30, 45].map((m) => ({ value: m, label: two(m), at: m / 5, inner: false }));
const svgEl = (tag, attrs = {}, text) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
};
/** A clock face of [marks]: tap a number or drag the hand, the nearest is taken; [onChange] follows the finger, [onDone] gets where it was let go. */
function clockDial(marks, selected, onChange, onDone) {
  const C = 130, minutes = marks.every((m) => MINUTE_MARKS.includes(m));
  const pos = (m) => { const a = (m.at * Math.PI) / 6, r = m.inner ? 68 : 104; return [C + r * Math.sin(a), C - r * Math.cos(a)]; };
  const svg = svgEl('svg', { viewBox: '0 0 260 260', class: 'dial' });
  const draw = (sel) => {
    const m = marks.find((x) => x.value === sel);
    svg.replaceChildren(svgEl('circle', { cx: C, cy: C, r: C, class: 'face' }));
    if (minutes) marks.forEach((x) => { const [px, py] = pos(x); svg.append(svgEl('circle', { cx: px, cy: py, r: 19, class: 'q' })); });
    if (m) {
      const [px, py] = pos(m);
      svg.append(svgEl('line', { x1: C, y1: C, x2: px, y2: py, class: 'hand' }), svgEl('circle', { cx: C, cy: C, r: 4, class: 'dot' }), svgEl('circle', { cx: px, cy: py, r: 20, class: 'dot' }));
    }
    marks.forEach((x) => {
      const [px, py] = pos(x);
      svg.append(svgEl('text', { x: px, y: py, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: (x.inner ? 'in' : 'st') + (x === m ? ' on' : '') }, x.label));
    });
  };
  draw(selected);
  let down = null, moved = false, cur = selected;
  const at = (e) => {
    const b = svg.getBoundingClientRect();
    const x = ((e.clientX - b.left) * 260) / b.width, y = ((e.clientY - b.top) * 260) / b.height;
    const far = (m) => { const [px, py] = pos(m); return Math.hypot(px - x, py - y); };
    return marks.reduce((best, m) => (far(m) < far(best) ? m : best)).value;
  };
  svg.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; moved = false; svg.setPointerCapture(e.pointerId); e.preventDefault(); });
  svg.addEventListener('pointermove', (e) => {
    if (!down || (!moved && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8)) return;
    moved = true;
    cur = at(e); draw(cur); onChange(cur);
  });
  svg.addEventListener('pointerup', (e) => {
    if (!down) return;
    down = null;
    const v = moved ? cur : at(e);
    draw(v); onDone(v);
  });
  svg.addEventListener('pointercancel', () => { down = null; });
  return svg;
}
/** Hours from–to on the clock: a tap opens it under them, the hour, then by itself the minutes. [open]: the restaurant's hours. */
function hourPicker(init, open) {
  const hours = { from: init.from ?? '', to: init.to ?? '' };
  let picking = null, pH = null, pM = 0, mode = 'h';
  const hoursEl = h('div', { class: 'hours' }), pickerEl = h('div', {});
  /** Whether [k] may be at [hr]:[m]: within the restaurant's hours, an end only after the start; only an end may be after midnight. */
  const fits = (k, hr, m) => {
    const t = `${two(hr)}:${two(m)}`;
    if (k === 'from') return t >= open.from;
    return lateOf(t) > lateOf(open.from) && lateOf(t) <= lateOf(open.to) && (!hours.from || lateOf(t) > lateOf(hours.from));
  };
  const minutesOf = (hr) => MINUTE_MARKS.filter((m) => fits(picking, hr, m.value));
  const openHour = (k) => {
    picking = picking === k ? null : k;
    const t = /^(\d\d):(\d\d)$/.exec(hours[k]);
    pH = t ? +t[1] : null; pM = t ? (Math.round(+t[2] / 15) % 4) * 15 : 0; mode = 'h';
    draw();
    if (picking) pickerEl.scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    hoursEl.replaceChildren(...[['from', 'מ-'], ['to', 'עד']].map(([k, label]) => h('button', {
      class: 'hour-btn' + (hours[k] ? ' set' : '') + (picking === k ? ' open' : ''), type: 'button', onclick: () => openHour(k),
    }, h('span', { class: 'l' }, label), h('span', { class: 'v' }, hours[k] ? ltrText(hours[k]) : 'לא חובה'))));
    if (!picking) { pickerEl.replaceChildren(); return; }
    const hh = h('button', { class: 'part' + (mode === 'h' ? ' on' : ''), type: 'button', onclick: () => { mode = 'h'; draw(); } }, pH == null ? '--' : two(pH));
    const mm = h('button', { class: 'part' + (mode === 'm' ? ' on' : ''), type: 'button', disabled: pH == null || !minutesOf(pH).length, onclick: () => { mode = 'm'; draw(); } }, two(pM));
    const dial = mode === 'h'
      ? clockDial(HOUR_MARKS.filter((x) => minutesOf(x.value).length), pH, (v) => { hh.textContent = two(v); }, (v) => { pH = v; if (!fits(picking, pH, pM)) pM = minutesOf(pH)[0].value; mode = 'm'; draw(); })
      : clockDial(minutesOf(pH), pM, (v) => { mm.textContent = two(v); }, (v) => { pM = v; draw(); });
    pickerEl.replaceChildren(h('div', { class: 'picker' },
      h('div', { class: 'row' }, h('span', { class: 't' }, picking === 'from' ? 'מאיזו שעה?' : 'עד איזו שעה?'),
        hours[picking] ? h('button', { class: 'link', type: 'button', onclick: () => { hours[picking] = ''; picking = null; draw(); } }, 'בלי שעה') : null),
      h('div', { class: 'readout', dir: 'ltr' }, hh, h('span', {}, ':'), mm),
      dial,
      h('div', { class: 'acts' },
        h('button', { class: 'primary', type: 'button', disabled: pH == null || !fits(picking, pH, pM), onclick: () => {
          hours[picking] = `${two(pH)}:${two(pM)}`;
          // A start at or after the end: the end is chosen again.
          const again = picking === 'from' && hours.to && lateOf(hours.to) <= lateOf(hours.from);
          picking = null;
          if (again) { hours.to = ''; openHour('to'); } else draw();
        } }, 'אישור'),
        h('button', { class: 'ghost', type: 'button', onclick: () => { picking = null; draw(); } }, 'ביטול'))));
  };
  draw();
  const ok = () => (hours.from && hours.to && lateOf(hours.to) <= lateOf(hours.from) ? (toast(ERRORS['bad hours']), false) : true);
  const set = (v) => { hours.from = v.from ?? ''; hours.to = v.to ?? ''; picking = null; draw(); };
  return { hours, els: [hoursEl, pickerEl], ok, set };
}

/**
 * The sheet of one place in a shift (as the shop's): the quick button puts me in or takes off whoever is chosen, or
 * one is chosen from the list, with the hours and a note. The buttons only choose; "שמור" does it. A double is one
 * box, with one start and one end. A place that was added has its role to choose too.
 */
function shiftSheet() {
  const sh = s.sheet, w = s.shifts;
  if (!w?.days) return [];
  // The message of the last save would cover the clock.
  document.querySelector('.toast')?.remove();
  const d = w.days[sh.day], me = w.me.key;
  const at = (slot) => d.slots[slot].staff;
  const opposite = sh.slot === 'morning' ? 'evening' : 'morning';
  const c = at(sh.slot).find((p) => p.key === sh.person) ?? null;
  const e2 = sh.double ? at('evening').find((p) => p.key === sh.person) : null;
  const nameOf = (k) => [...w.people, ...(c ? [c] : [])].find((p) => p.key === k)?.name ?? '';
  const now = c?.key ?? '';
  let role = sh.role, dbl = sh.double;
  const done = (msg) => { s.sheet = null; toast(msg); render(); };
  /** Something was saved and then a call failed: the table shows what there is. */
  const stopped = () => { s.sheet = null; render(); };

  // Who can be chosen: not those already in this shift in another place (a role a person a shift).
  const taken = new Set((sh.double ? [...at('morning'), ...at('evening')] : at(sh.slot)).map((p) => p.key).filter((k) => k !== now));
  const list = [...w.people, ...(c && !w.people.some((p) => p.key === c.key) ? [c] : [])].filter((p) => !taken.has(p.key));
  const canMe = list.some((p) => p.key === me);
  const items = [...list.map((p) => [p.key, p.key === me ? `${p.name} (אני)` : p.name]), ['', 'אף אחד']].map(([key, label]) => {
    const box = h('input', { type: 'radio', name: 'who', value: key, checked: key === now, onchange: () => { drawMain(); sayPending(); } });
    return { key, box, el: h('label', { class: 'check' }, box, label) };
  });
  const chosen = () => items.find((x) => x.box.checked)?.key ?? '';
  const choose = (k) => { items.forEach((x) => { x.box.checked = x.key === k; }); drawMain(); sayPending(); };

  /** In a double, whose place in the other shift is taken: the cook's or the waiter's; an added place takes no one's. */
  const facing = () => (sh.main ? dayRows(d, w.roles).find((r) => r.main && r.role === role)?.[opposite] ?? null : null);
  /** What "שמור" will do, said before it is pressed. */
  const pendingEl = h('div', { class: 'note-line pending' });
  function sayPending() {
    const k = chosen(), mine = k === me, both = sh.double ? ', בוקר וערב' : '';
    pendingEl.textContent = !k ? (now ? `בלחיצה על שמור: הסרה ${now === me ? 'שלך' : `של ${nameOf(now)}`} מהמשמרת${both}.` : '')
      : dbl && !sh.double ? `בלחיצה על שמור: משמרת כפולה ${mine ? 'שלך' : `ל${nameOf(k)}`}, בוקר וערב.`
        : k === now ? '' : `בלחיצה על שמור: שיבוץ ${mine ? 'שלך' : `של ${nameOf(k)}`}${now ? ` במקום ${nameOf(now)}` : ' במשמרת'}${both}.`;
  }
  // The main button says what it does to whoever is chosen now: green to put in, red to take off.
  const mainBtn = h('button', { class: 'ghost', onclick: () => { const k = chosen(); choose(k ? (k === now ? '' : now) : me); } });
  function drawMain() {
    const k = chosen();
    mainBtn.className = 'ghost ' + (k ? 'take' : 'put');
    mainBtn.hidden = !k && !canMe;
    mainBtn.textContent = !k ? 'שבץ אותי במשמרת' : `הסר ${k === me ? 'אותי' : `את ${nameOf(k)}`} מהמשמרת`;
  }

  // The hours: those of the place, or the role's usual ones; of a double, the morning's start and the evening's end.
  const startHours = () => {
    const u = (slot) => d.slots[slot].usual[role];
    if (sh.double) return { from: c.from, to: e2.to };
    if (!dbl) return c ? { from: c.from, to: c.to } : u(sh.slot);
    const there = facing(), of = (slot) => (slot === sh.slot ? c : there) ?? u(slot);
    return { from: of('morning').from, to: of('evening').to };
  };
  const hf = hourPicker(startHours(), w.open);
  const roleSeg = h('div', { class: 'seg' });
  const drawRoles = () => roleSeg.replaceChildren(...w.roles.map((r) => h('button', { type: 'button', class: role === r.key ? 'on' : null, onclick: () => {
    role = r.key; drawRoles();
    if (!c) hf.set(startHours());
  } }, r.text)));
  drawRoles();
  const noteWas = [...new Set([c?.note, e2?.note])].filter(Boolean).join(' · ');
  const noteIn = h('input', { type: 'text', value: noteWas, maxlength: 80, placeholder: 'למשל: חצי יום', autocomplete: 'off' });
  const dblBtn = h('button', { class: 'ghost', onclick: () => {
    dbl = !dbl;
    dblBtn.textContent = dbl ? 'ביטול משמרת כפולה' : 'משמרת כפולה (בוקר וערב)';
    hf.set(startHours());
    if (dbl && !chosen() && canMe) choose(me);
    sayPending();
  } }, 'משמרת כפולה (בוקר וערב)');

  /** One person in both shifts, then what was changed in the hours and the note: on the morning's start, the evening's end. */
  const saveDouble = async (k) => {
    const { from, to } = hf.hours, note = noteIn.value.trim();
    if (!sh.double || k !== now || role !== sh.role) {
      const other = sh.double ? null : facing();
      const out = [...(now && now !== k ? [[now, sh.double ? 'בבוקר ובערב' : `ב${slotName(sh.slot)}`]] : []),
        ...(other && other.key !== k && !at(opposite).some((p) => p.key === k && p.role === role) ? [[other.key, `ב${slotName(opposite)}`, other.name]] : [])];
      // Already in the other shift in another role: moved, as one has one role a shift.
      const moved = sh.double ? null : at(opposite).find((p) => p.key === k && p.role !== role);
      if (moved && !confirm(`${nameOf(k)} כבר ב${slotName(opposite)} בתור ${moved.roleText}. להעביר גם שם לתפקיד ${roleName(role)}?`)) return;
      if (out.length && !confirm(`${out.map(([key, where, name]) => `${name ?? nameOf(key)} ${where}`).join(' ו')}: יוחלף במשמרת הכפולה. להמשיך?`)) return;
      if (!(await shiftCall('shiftDouble', { day: sh.day, person: k, role, over: out.map(([key]) => key) }))) return;
    }
    const got = (slot) => s.shifts.days[sh.day].slots[slot].staff.find((p) => p.key === k);
    const m = got('morning'), e = got('evening');
    // The note is kept on the morning; the box shows both together.
    const noted = note !== [...new Set([m?.note, e?.note])].filter(Boolean).join(' · ');
    if (m && (from !== m.from || noted) && !(await shiftCall('shiftPut', { day: sh.day, slot: 'morning', person: k, from, ...(noted ? { note } : {}) }))) return stopped();
    if (e && (to !== e.to || (noted && e.note)) && !(await shiftCall('shiftPut', { day: sh.day, slot: 'evening', person: k, to, ...(noted ? { note: '' } : {}) }))) return stopped();
    done(k === me && k !== now ? 'שובצת למשמרת כפולה' : 'המשמרת הכפולה נשמרה');
  };
  const save = async () => {
    const k = chosen(), { from, to } = hf.hours, note = noteIn.value.trim();
    if (!k) {
      if (!now) { if (dbl) { toast('צריך לבחור עובד'); return; } s.sheet = null; render(); return; }
      const off = sh.double ? await shiftCall('shiftDouble', { day: sh.day, person: now, off: true }) : await shiftCall('shiftOff', { day: sh.day, slot: sh.slot, person: now });
      if (off) done(now === me ? 'הוסרת מהמשמרת' : 'המשמרת נמחקה');
      return;
    }
    if (!hf.ok()) return;
    const was = startHours();
    if (k === now && dbl === sh.double && role === sh.role && from === was.from && to === was.to && note === noteWas) return done('לא היה שינוי');
    if (dbl) return saveDouble(k);
    const instead = now && k !== now;
    if (instead && !confirm(`${nameOf(now)} במשמרת הזו. להחליף?`)) return;
    if (await shiftCall('shiftPut', { day: sh.day, slot: sh.slot, person: k, role, from, to, note, ...(instead ? { instead: now } : {}) })) {
      done(k === me && k !== now ? (instead ? `שובצת במקום ${nameOf(now)}` : 'שובצת במשמרת') : 'הסידור נשמר');
    }
  };
  drawMain();
  const roleText = sh.main ? roleName(role) : c ? roleName(role) : 'עוד עובד';
  return [
    h('h3', {}, `${roleText}, ${sh.double ? 'משמרת כפולה' : `משמרת ${slotName(sh.slot)}`}, יום ${d.name}`),
    h('div', { class: 'sub' }, ddmm(d.date)),
    sh.main ? null : h('div', {}, h('div', { class: 'note-line', style: 'margin-bottom:6px' }, 'תפקיד:'), roleSeg),
    mainBtn,
    sh.double ? null : dblBtn,
    pendingEl,
    h('div', { class: 'note-line' }, sh.double ? 'או בחרו מי בשתי המשמרות:' : 'או בחרו מי במשמרת:'),
    h('div', { class: 'who-list' }, items.map((x) => x.el)),
    sh.double ? h('div', { class: 'note-line' }, 'שעת התחלה (בוקר) ושעת סיום (ערב):') : null,
    ...hf.els,
    h('label', { class: 'field' }, 'הערה (לא חובה)', noteIn),
    h('button', { class: 'primary', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; await save(); b.disabled = false; } }, 'שמור'),
    h('button', { class: 'ghost', onclick: () => { s.sheet = null; render(); } }, 'סגור'),
  ];
}

// --- tasks (as the shop's: anyone writes one, for everyone, one person or a shift, maybe by a day) -------------
function taskRow(t) {
  const sub = [t.forText, t.due ? (t.late ? `באיחור, עד ${ddmm(t.due)}` : t.today ? 'עד היום' : `עד ${ddmm(t.due)}`) : null,
    t.done ? `בוצע: ${t.done.name}, ${when(t.done.at)}` : null].filter(Boolean).join(' · ');
  return h('div', { class: 'task' + (t.done ? ' is-done' : '') + (t.late ? ' late' : '') + (t.forMe ? ' mine' : ''), onclick: () => { if (t.canEdit && !t.done) { s.sheet = { kind: 'task', id: t.id, what: t.what, note: t.note, for: t.for, due: t.due ?? '' }; render(); } } },
    h('button', { class: 'tick', 'aria-label': t.done ? 'לא בוצע' : 'בוצע', html: t.done ? ICONS.check : '',
      onclick: (e) => { e.stopPropagation(); act(e.currentTarget, 'taskDone', { id: t.id, done: !t.done }, (r) => { s.tasks = { ...s.tasks, ...r }; render(); }); } }),
    h('div', { class: 't' }, h('b', {}, t.what), h('span', {}, sub)));
}
function taskSheet() {
  const sh = s.sheet, people = s.tasks?.people ?? [];
  const f = sh.for ?? { kind: 'all' };
  const what = h('input', { value: sh.what ?? '', placeholder: 'למשל: לנקות את הגריל', oninput: (e) => { sh.what = e.target.value; } });
  const due = h('input', { type: 'date', value: sh.due ?? '', oninput: (e) => { sh.due = e.target.value; } });
  const pick = (x) => { sh.for = x; render(); };
  const same = (x) => f.kind === x.kind && (f.key ?? f.slot ?? '') === (x.key ?? x.slot ?? '');
  const done = (r) => { s.tasks = { ...s.tasks, ...r }; s.sheet = null; render(); };
  return [
    h('h3', {}, sh.id ? 'עריכת משימה' : 'משימה חדשה'),
    h('label', { class: 'field' }, 'מה צריך לעשות', what),
    h('div', {}, h('div', { class: 'sub', style: 'margin:0 0 6px' }, 'בשביל מי'),
      h('div', { class: 'seg' }, [{ kind: 'all', t: 'לכולם' }, { kind: 'shift', slot: 'morning', t: 'משמרת בוקר' }, { kind: 'shift', slot: 'evening', t: 'משמרת ערב' },
        ...people.map((p) => ({ kind: 'person', key: p.key, t: p.name }))].map((x) => h('button', { class: same(x) ? 'on' : null, onclick: () => pick({ kind: x.kind, key: x.key, slot: x.slot }) }, x.t)))),
    h('label', { class: 'field' }, 'עד מתי (לא חובה)', due),
    h('button', { class: 'primary', onclick: (e) => act(e.currentTarget, 'taskSave', { id: sh.id, what: sh.what, note: sh.note ?? '', for: sh.for ?? { kind: 'all' }, due: sh.due || null }, done) }, sh.id ? 'שמירה' : 'הוספה'),
    sh.id ? h('button', { class: 'ghost danger', onclick: (e) => { if (confirm('למחוק את המשימה?')) act(e.currentTarget, 'taskRemove', { id: sh.id }, done); } }, 'מחיקה') : null,
  ];
}

// --- home ------------------------------------------------------------------------------------------------------
function todayShifts() {
  const w = s.shifts;
  return w && !w.error && w.week === w.now ? w.days.find((d) => d.today) : null;
}
/** The places every shift has with no one in them, in words. */
const missing = (d, slot) => s.shifts.roles.filter((r) => r.main && !d.slots[slot].staff.some((p) => p.role === r.key)).map((r) => r.text);
function homeTodo() {
  const out = [];
  const d = todayShifts();
  if (d) for (const [slot, name] of SLOTS) {
    const none = missing(d, slot);
    if (none.length) out.push({ icon: 'shifts', warn: true, title: d.slots[slot].staff.length ? `אין ${none.join(' ואין ')} במשמרת ה${name} היום` : `אין אף אחד במשמרת ה${name} היום`, sub: 'לשבץ בסידור', go: () => goTab('shifts') });
  }
  const live = (s.stock?.shortages ?? []).filter((x) => x.status === 'open');
  if (s.me?.boss && live.length) out.push({ icon: 'stock', warn: true, title: `${live.length === 1 ? 'חוסר אחד פתוח' : `${live.length} חוסרים פתוחים`}`, sub: live.slice(0, 3).map((x) => x.name).join(', '), go: () => goTab('stock') });
  if (s.me?.boss) {
    const tools = (s.reqs?.tools ?? []).filter((r) => r.status === 'new');
    if (tools.length) out.push({ icon: 'tools', title: `${tools.length === 1 ? 'בקשה אחת מחכה' : `${tools.length} בקשות מחכות`} להחלטה`, sub: tools.slice(0, 3).map((r) => r.what).join(', '), go: () => goTab('tools') });
  }
  if (reqsNew()) out.push({ icon: 'ideas', title: 'יש חדש בבקשות ובהצעות', go: () => goTab((s.reqs?.tools ?? []).some((r) => r.changedAt > seenAt('reqs-seen')) ? 'tools' : 'ideas') });
  if (shiftsNew()) out.push({ icon: 'shifts', title: 'הסידור עודכן', sub: s.shifts?.changed ? `על ידי ${s.shifts.changed.name}` : null, go: () => goTab('shifts') });
  return out;
}
function renderHome() {
  const toStock = (text) => {
    s.query = text; s.heard = null; s.cat = null; s.tab = 'stock';
    render(); scrollTo(0, 0);
    const q = document.getElementById('q');
    if (q) { q.focus(); q.setSelectionRange(text.length, text.length); }
  };
  const quick = [
    ['stock', 'דיווח חוסר', () => toStock('')],
    ['tools', 'בקשה לציוד', () => { goTab('tools'); if (!s.me?.owner) { s.sheet = { kind: 'req', type: 'tool' }; render(); } }],
    ['ideas', 'הצעה לשיפור', () => { goTab('ideas'); if (!s.me?.owner) { s.sheet = { kind: 'req', type: 'improve' }; render(); } }],
  ];
  const todo = homeTodo();
  const tasks = s.tasks && !s.tasks.error ? s.tasks : { open: [], done: [] };
  const mine = (t) => (t.forMe ? 0 : 1);
  const open = [...tasks.open].sort((a, b) => mine(a) - mine(b));
  const d = todayShifts();
  return [
    searchBox('hq', (e) => toStock(e.target.value), true),
    installCard(),
    h('div', { class: 'quick' }, quick.map(([ic, label, go]) => h('button', { onclick: go }, h('span', { class: 'ic', html: ICONS[ic] }), label))),
    h('div', { class: 'card' },
      h('div', { class: 'home-head' }, h('h2', {}, 'משימות'), todo.length + open.length ? h('span', { class: 'n' }, String(todo.length + open.length)) : null,
        h('button', { class: 'chip-btn', onclick: () => { s.sheet = { kind: 'task', for: { kind: 'all' } }; render(); } }, '+ משימה')),
      todo.length || open.length ? h('div', { class: 'todo' },
        todo.map((x) => h('button', { class: 'go-row' + (x.warn ? ' warn' : ''), onclick: x.go },
          h('span', { class: 'ic', html: ICONS[x.icon] }), h('span', { class: 't' }, h('b', {}, x.title), x.sub ? h('span', {}, x.sub) : null), h('span', { class: 'arrow', 'aria-hidden': 'true' }, '‹'))),
        open.map(taskRow))
        : h('div', { class: 'all-done' }, h('i', {}, '✓'), s.tasks?.error ? `המשימות לא נטענו: ${s.tasks.error}` : 'הכל מטופל, אין משהו פתוח'),
      tasks.done.length ? h('button', { class: 'done-toggle', onclick: () => { s.tasksDoneOpen = !s.tasksDoneOpen; render(); } }, `${s.tasksDoneOpen ? '▾' : '◂'} בוצעו היום (${tasks.done.length})`) : null,
      tasks.done.length && s.tasksDoneOpen ? h('div', { class: 'todo' }, tasks.done.map(taskRow)) : null),
    h('div', { class: 'card' }, h('h2', {}, 'היום במסעדה'),
      !s.shifts ? h('p', { class: 'muted' }, 'טוען…')
        : !d ? h('button', { class: 'link', style: 'align-self:flex-start;padding:0', onclick: () => goTab('shifts') }, 'לסידור השבוע')
          : h('div', {}, SLOTS.map(([slot, name]) => h('div', { class: 'today-row' }, h('span', {}, name),
            d.slots[slot].staff.length ? h('span', { class: 'names' }, d.slots[slot].staff.map((p) => h('span', { class: 'who-chip' + (p.mine ? ' me' : '') }, p.name, h('small', {}, `${p.roleText} ${shiftHours(p.from, p.to)}`))),
              missing(d, slot).map((t) => h('span', { class: 'none' }, `חסר ${t}`)))
              : h('span', { class: 'none' }, 'אין אף אחד'))))),
  ];
}

// --- the frame: header, bar below, tabs, back button -----------------------------------------------------------
const TAB_TITLES = { home: 'בית', shifts: 'סידור משמרות', stock: 'חוסרים במלאי', tools: 'בקשות לציוד', ideas: 'הצעות לשיפור' };
function goTab(t) {
  s.tab = t; s.sheet = null; s.reqId = null; s.req = null;
  if (t === 'home') { loadStock(false); loadShifts(false); loadReqs(false); loadTasks(false); }
  if (t === 'stock') { s.query = ''; s.cat = null; s.heard = null; loadStock(); }
  if (t === 'tools' || t === 'ideas') { seeNow('reqs-seen'); loadReqs(); }
  if (t === 'shifts') { if (shiftsNew() && s.shiftNews.week !== s.shifts?.week) { s.shiftWeek = s.shiftNews.week; s.shifts = null; } seeNow('shifts-seen'); loadShifts(); }
  render();
  scrollTo(0, 0);
}
function tabbar() {
  const tab = (t, label) => h('button', { class: s.tab === t ? 'on' : null, 'aria-label': label, onclick: () => goTab(t) },
    h('span', { class: 'ic', html: ICONS[t] }, t === 'shifts' && s.tab !== 'shifts' && shiftsNew() ? h('i', { class: 'new-dot' }) : null,
      (t === 'tools' || t === 'ideas') && s.tab !== t && reqsNew() ? h('i', { class: 'new-dot' }) : null), label);
  return h('nav', { class: 'tabs' }, tab('shifts', 'משמרות'), tab('stock', 'מלאי'), h('span', { class: 'gap' }), tab('tools', 'בקשות'), tab('ideas', 'הצעות'),
    h('button', { class: 'home' + (s.tab === 'home' ? ' on' : ''), 'aria-label': 'בית', onclick: () => goTab('home') }, h('span', { class: 'ic', html: ICONS.home })));
}
function header() {
  const me = s.me;
  const now = isoToday();
  const top = h('div', { class: 'me-row' },
    h('div', { class: 'av', 'aria-hidden': 'true' }, (me?.name || '?').trim().charAt(0)),
    h('div', { class: 'who' }, h('small', {}, 'שלום'), h('b', {}, me?.name ?? '…')),
    h('span', { class: 'date' }, `יום ${DAYS[new Date().getDay()]} · ${ddmm(now)}`));
  if (s.tab !== 'home') return h('header', {}, top, h('h1', {}, TAB_TITLES[s.tab]));
  return h('header', { class: 'home' }, top,
    h('div', { class: 'hello-row' }, h('div', {}, h('h1', {}, greeting()), h('div', { class: 'sub' }, me?.boss ? 'קניבר · מנהל' : 'קניבר')),
      h('span', { class: 'burger', html: BURGER })));
}

// The back button: each level (a tab, an open request, a sheet) is its own history entry, so the phone's back
// button walks back one level at a time (as in the shop's app).
function depth() { return (s.tab === 'home' ? 0 : 1) + (s.reqId ? 1 : 0) + (s.tab === 'stock' && s.query.trim() ? 1 : 0) + (s.tab === 'stock' && s.cat ? 1 : 0) + (s.sheet ? 1 : 0); }
function backStep() {
  if (s.sheet) { s.sheet = null; return; }
  if (s.reqId) { s.reqId = null; s.req = null; return; }
  if (s.tab === 'stock' && s.query.trim()) { s.query = ''; s.heard = null; return; }
  if (s.tab === 'stock' && s.cat) { s.cat = null; return; }
  if (s.tab !== 'home') goTab('home');
}
let leaving = false;
function syncHistory() {
  if (leaving) return;
  const now = history.state?.d ?? 0, want = depth();
  for (let i = now + 1; i <= want; i++) history.pushState({ d: i }, '');
  if (want < now) { leaving = true; history.go(want - now); }
}
addEventListener('popstate', () => {
  if (leaving) { leaving = false; syncHistory(); return; }
  if (['q', 'hq'].includes(document.activeElement?.id)) { document.activeElement.blur(); syncHistory(); return; }
  const to = history.state?.d ?? 0;
  for (let n = 0; depth() > to && n < 8; n++) backStep();
  render();
});

// The app installs on the phone's home screen (Android from the manifest; the iPhone by Share → Add to Home Screen,
// where the manifest is left out so the icon keeps the personal link).
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const INSTALLED = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
if (!IOS) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'manifest.webmanifest' }));
if ('serviceWorker' in navigator && !DEV) navigator.serviceWorker.register('sw.js').catch(() => {});
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (s.tab === 'home') render(); });
addEventListener('appinstalled', () => { installPrompt = null; s.iosHelp = false; if (s.tab === 'home') render(); });
function installCard() {
  try { if (INSTALLED || localStorage.getItem('staff-install-hidden')) return null; } catch { return null; }
  if (!installPrompt && !IOS) return null;
  const hide = () => { try { localStorage.setItem('staff-install-hidden', '1'); } catch {} render(); };
  const install = async () => {
    if (installPrompt) { const p = installPrompt; installPrompt = null; await p.prompt(); render(); return; }
    history.replaceState(history.state, '', location.pathname + location.search + '#k=' + encodeURIComponent(key));
    s.iosHelp = true; render();
  };
  return h('div', { class: 'banner' }, h('img', { src: 'icon-192.png?v=1', alt: '' }),
    h('div', { class: 't' }, s.iosHelp
      ? [h('b', {}, 'כמעט שם:'), ' לחצו למטה על כפתור השיתוף ואז על ', h('b', {}, '״הוסף למסך הבית״'), '.']
      : [h('b', {}, 'התקינו את האפליקציה'), h('br'), 'נפתחת מהמסך הראשי של הטלפון.']),
    h('div', { class: 'acts' }, s.iosHelp ? null : h('button', { class: 'go', onclick: install }, 'התקנה'), h('button', { onclick: hide }, s.iosHelp ? 'סגור' : 'לא עכשיו')));
}

/** No key here: the personal link pasted in signs in. */
function noKey() {
  const input = h('input', { type: 'url', placeholder: 'הדביקו כאן את הקישור האישי', autocomplete: 'off', dir: 'ltr' });
  const err = h('p', { class: 'muted', hidden: true }, 'בקישור הזה אין קוד אישי. העתיקו את כל הקישור שקיבלתם.');
  const go = () => {
    const m = /[#&?]k=([^&#\s]+)/.exec(input.value.trim());
    if (!m) { err.hidden = false; return; }
    try { localStorage.setItem('staff-key', decodeURIComponent(m[1])); } catch {}
    location.reload();
  };
  return [h('header', { class: 'home' }, h('div', { class: 'hello-row' }, h('h1', {}, 'קניבר · עובדים'), h('span', { class: 'burger', html: BURGER }))),
    h('div', { class: 'card' }, h('h2', {}, 'כניסה'),
      h('p', { class: 'muted', style: 'text-align:start' }, 'נכנסים מהקישור האישי שקיבלתם מהמנהל. אפשר ללחוץ עליו, או להעתיק ולהדביק כאן:'),
      input, err, h('button', { class: 'primary', onclick: go }, 'כניסה'))];
}

function render() {
  const focus = ['q'].includes(document.activeElement?.id) ? document.activeElement.selectionStart : null;
  app.replaceChildren();
  document.querySelectorAll('.scrim, .sheet, nav.tabs').forEach((e) => e.remove());
  if (!key) { app.append(...noKey()); return; }
  if (!TAB_TITLES[s.tab]) s.tab = 'home';
  document.body.append(tabbar());
  const body = s.tab === 'home' ? renderHome() : s.tab === 'stock' ? renderStock() : s.tab === 'shifts' ? renderShifts() : renderReqs(s.tab);
  app.append(header(), ...body.filter((x) => x != null));
  if (s.sheet) {
    const kids = s.sheet.kind === 'shift' ? shiftSheet() : s.sheet.kind === 'req' ? reqSheet() : s.sheet.kind === 'task' ? taskSheet() : productSheet();
    document.body.append(h('div', { class: 'scrim', onclick: () => { s.sheet = null; render(); } }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, kids.filter((x) => x != null)));
  }
  if (focus != null) { const q = document.getElementById('q'); if (q) { q.focus(); q.setSelectionRange(focus, focus); } }
  syncHistory();
}

render();
if (key) {
  call('me').then((r) => { s.me = r.me; render(); }, (e) => { s.stockError = e.message; render(); });
  Promise.all([loadStock(false), loadShifts(false), loadReqs(false), loadTasks(false)]).then(() => render());
  // Others' changes, while the page is open.
  const idle = () => document.visibilityState === 'visible' && !s.sheet && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  const refresh = () => { loadStock(false); loadShifts(false); loadReqs(false); loadTasks(false).then(() => { if (idle()) render(); }); };
  setInterval(() => { if (idle()) refresh(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (idle()) refresh(); });
}
