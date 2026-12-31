// The people tab's messages and tasks: what the WhatsApp chats with everyone who works with the restaurant (employees, suppliers, the partner) ask for,
// by whose move it is, orders as lists to tick (orders.js), and a page for each person with the owner's own notes. The summaries are made on the phone; see peoplesync.js.

import { fmtDate, h, uid } from './dom.js';
import { inAndroidApp, WA_NOW, WA_SCREEN } from './importer.js';
import { freshOrder, orderBoard } from './orderpage.js';
import { counted, named, orderOf, together, without } from './orders.js';
import { byDue, chatFile, dropSummary, freshSummaries, loadGroups, loadSummaries, notesOf, running, sendPeople, sideOf, waiting, waPhone, watchRun } from './peoplesync.js';
import { data, note, render, ui } from './state.js';
import { save } from './store.js';
import { supplierOptions } from './widgets.js';

const KINDS = { employee: 'עובד/ת', supplier: 'ספק', partner: 'שותף', other: 'אחר' };
const when = (ms) => new Date(ms).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
/** Without the year when it is this one. */
const short = (iso) => (iso.slice(0, 4) === today().slice(0, 4) ? iso.slice(5).split('-').reverse().map(Number).join('.') : fmtDate(iso));
const today = () => new Date().toLocaleDateString('sv');
const summaryOf = (id) => ui.people?.by[id]?.summary;
const keep = () => { save(); sendPeople().catch((e) => note('רשימת האנשים לא נשמרה לטלפון: ' + e.message)); render(); };
const go = (id) => { ui.person = id; ui.personForm = null; ui.personOrder = null; render(); scrollTo(0, 0); };
/** Changes a person as they are now: a merge from Drive may have replaced them since the page was drawn. */
const change = (id, how) => { const now = data.people?.[id]; if (now) how(now); keep(); };

export function peopleTab() {
  freshSummaries();
  if (ui.personForm) return form();
  const p = data.people?.[ui.person];
  if (p && ui.personOrder) {
    const i = summaryOf(ui.person)?.items?.find((x) => x.id === ui.personOrder);
    if (i && orderOf(i)) return orderPage(ui.person, p, i);
  }
  if (!p && ui.personOrder === ALL) return shortagesPage();
  return p ? personPage(ui.person, p) : overview();
}

/** By whose move it is (owner, 2026-12-26): what waits for him, what he waits for, and what is only good to know. */
const SIDES = { me: 'עליי', them: 'מחכה להם', news: 'עדכונים' };
const NONE = { me: 'אין דברים שמחכים לך.', them: 'אין דברים שמחכים לאחרים.', news: 'אין עדכונים מהשבועיים האחרונים.' };
const NEWS_DAYS = 14;

/** How many things wait for the owner, as "עליי" counts them: all the orders together are one. */
export function waitingForMe() {
  const n = Object.entries(data.people ?? {}).reduce((k, [id, p]) => k + notesOf(p, summaryOf(id)).me.filter((i) => !orderOf(i)).length, 0);
  return n + (shortages().o.count ? 1 : 0);
}
function overview() {
  const all = Object.entries(data.people ?? {}).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'));
  const of = all.map(([id, p]) => ({ id, p, n: notesOf(p, summaryOf(id)) }));
  const since = new Date(Date.now() - NEWS_DAYS * 864e5).toLocaleDateString('sv');
  const items = (side) => of.flatMap(({ id, p, n }) => n[side].map((i) => ({ id, p, i }))).filter((x) => side !== 'news' || !x.i.date || x.i.date >= since)
    .sort((a, b) => (side === 'news' ? (b.i.date ?? '').localeCompare(a.i.date ?? '') : byDue(a.i, b.i)));
  // The orders that wait for him are one list.
  const all1 = shortages(), sideItems = (k) => (k === 'me' ? items(k).filter((x) => !orderOf(x.i)) : items(k)), one = all1.o.count ? 1 : 0;
  const side = SIDES[ui.personSide] ? ui.personSide : 'me', shown = sideItems(side), loaded = Object.keys(ui.people?.by ?? {}).length > 0 || (!!ui.people?.at && !ui.people.error);
  return h('div', { class: 'people' },
    h('div', { class: 'people-bar' },
      all.length ? (inAndroidApp() ? readNow() : refresh()) : null,
      h('button', { class: all.length ? 'pp-add' : 'primary', onclick: () => { ui.personForm = { kind: 'employee', name: '', phones: [], groups: [], groupNames: {}, supplier: '' }; openForm(); } }, '＋ הוספת אדם')),
    all.length ? runLine() : null,
    ui.people?.error ? h('div', { class: 'msg error' }, h('span', { class: 'msg-text' }, 'הסיכומים לא נטענו: ' + ui.people.error)) : null,
    !all.length ? h('div', { class: 'card center' }, h('p', {}, 'כאן יהיה כל מה שצריך לטפל בו מהוואטסאפ עם האנשים של המסעדה.'), h('p', { class: 'muted' }, 'מוסיפים אדם עם מספר הטלפון שלו, ובכל בוקר הטלפון קורא את ההודעות החדשות.')) : [
      h('div', { class: 'pp-sides' }, Object.entries(SIDES).map(([k, label]) => h('button', { class: k === side ? 'on' : '', 'aria-pressed': String(k === side), onclick: () => { ui.personSide = k; render(); } }, label, ' ', loaded ? h('span', {}, sideItems(k).length + (k === 'me' ? one : 0)) : null))),
      loaded ? null : h('p', { class: 'muted' }, ui.people?.loading ? 'טוען...' : ['הפריטים עוד לא נטענו. ', h('button', { class: 'link', onclick: () => { loadSummaries().then(render); render(); } }, 'לטעינה')]),
      side === 'me' && one ? shortagesCard(all1) : null,
      shown.length ? notes(shown, true) : side === 'me' && one ? null : loaded ? h('p', { class: 'muted pp-none' }, NONE[side]) : null,
      h('h2', { class: 'pp-title' }, 'עובדים, ספקים ואחרים'),
      h('div', { class: 'pp-list' }, of.map(({ id, p, n }) => h('button', { class: 'person', onclick: () => go(id) }, face(id, p), h('b', {}, p.name),
        n.me.length ? h('span', { class: 'tab-badge', title: 'דברים שמחכים לך' }, n.me.length) : null)))]);
}
/** The first letter of the name on a colour of its own. */
const COLOURS = ['#ffd9c7', '#cfe3ff', '#d3efcf', '#f3dcf5', '#fbe7a1', '#d5e9ea'];
const face = (id, p, big = false) => h('span', { class: 'pp-face' + (big ? ' big' : ''), 'aria-hidden': 'true', style: `background:${COLOURS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLOURS.length]}` }, [...p.name.trim()][0] ?? '');

/** Orders first, each a card of its own, then the rest line by line. */
function notes(list, named = false) {
  const orders = list.filter((x) => orderOf(x.i)), rest = list.filter((x) => !orderOf(x.i));
  return [orders.map((x) => orderCard(x.id, x.p, x.i)), rest.length ? h('ul', { class: 'pnotes' }, rest.map((x) => noteRow(x.id, x.p, x.i, named))) : null];
}

const hasChat = (p) => !!(p.phones?.length || p.groups?.length);
const refresh = () => h('button', { class: 'link', disabled: !!ui.people?.loading || !ui.token, onclick: () => { loadSummaries().then(render); render(); } }, ui.people?.loading ? 'טוען סיכומים...' : '⟳ רענון סיכומים');
/** In the Android app: one press reads the chats on the phone and brings the summaries. Elsewhere only the phone can read them. */
const readNow = () => {
  const busy = running() || (waiting() && !late());
  return h('a', { class: 'primary read-now' + (busy ? ' off' : ''), href: busy ? null : WA_NOW, 'aria-disabled': busy ? 'true' : null, onclick: () => {
    if (busy) return;
    ui.waAsked = Date.now(); watchRun();
    setTimeout(render, 300); setTimeout(() => ui.tab === 'people' && !ui.personForm && render(), LATE + 1000);
  } }, busy ? 'קורא הודעות...' : 'קריאת הודעות עכשיו');
};
const LATE = 90000;
const late = () => waiting() && Date.now() - ui.waAsked > LATE;
/** Why the button read the last backup and not one made now (WaBackupService). */
const PRESS = {
  off: 'כדי שהכפתור יביא גם את ההודעות מהרגע, צריך לאשר פעם אחת בטלפון גיבוי בלחיצה.',
  stopped: 'הטלפון עצר את הגיבוי בלחיצה. מכבים ומפעילים אותו שוב בהגדרות הנגישות.',
  nowifi: 'בלי Wi-Fi הכפתור לא מפעיל גיבוי חדש, וקורא את האחרון.',
  busy: 'וואטסאפ עוד מעלה את הגיבוי ל-Google. גיבוי חדש יתאפשר כשיסיים.',
  failed: 'גיבוי חדש לא הצליח הפעם, ונקרא האחרון.',
};
/** What the phone is doing, or up to when the summaries are true. */
function runLine() {
  const r = ui.waRun, app = inAndroidApp();
  const say = (...x) => h('p', { class: 'muted small run-line', role: 'status' }, ...x);
  if (late()) return say('הטלפון עוד לא התחיל לקרוא. ', app ? h('a', { class: 'link', href: WA_SCREEN }, 'לבדיקה במסך הוואטסאפ') : null);
  if (waiting()) return say('הטלפון מתחיל לקרוא את ההודעות...');
  if (running() && r.state === 'backup') return say('וואטסאפ מכין גיבוי חדש, בערך דקה. אפשר להמשיך לעבוד.');
  if (running()) return say(r.of ? `הטלפון קורא ומסכם: ${r.done} מתוך ${r.of}. אפשר להמשיך לעבוד.` : 'הטלפון קורא את ההודעות. אפשר להמשיך לעבוד.');
  if (!r) return app ? null : say('קריאת הודעות חדשות מפעילים מהאפליקציה בטלפון.');
  if (r.state !== 'done') return say('הקריאה האחרונה נעצרה באמצע. הטלפון ינסה שוב לבד' + (app ? ', או בלחיצה על הכפתור.' : '.'));
  return h('div', { class: 'run-line' },
    r.error ? say(r.error) : ui.waAsked && !r.updated ? say('אין הודעות חדשות לסכם.') : null,
    r.backup ? say(`מעודכן עד ${when(r.backup)}. `, app ? PRESS[r.press] : 'קריאה חדשה מפעילים מהאפליקציה בטלפון.',
      app && ['off', 'stopped', 'failed'].includes(r.press) ? [' ', h('a', { class: 'link', href: WA_SCREEN }, 'למסך הוואטסאפ')] : null) : null);
}

/** One note: a tick when it asks for something, its words and when it is due. A press on the words opens the messages it was taken from. */
function noteRow(id, p, i, named = false) {
  const done = !!p.done?.[i.id], closed = done || !!i.closed, side = sideOf(p, i), open = (ui.pnOpen ??= new Set());
  const tick = () => change(id, (now) => { now.done = { ...now.done }; if (done) delete now.done[i.id]; else now.done[i.id] = Date.now(); });
  const late = i.due && !closed && i.due < today();
  const more = h('div', { class: 'pn-more', hidden: !open.has(i.id) }, open.has(i.id) ? details(id, p, i, side, closed) : null);
  const main = h('button', { class: 'pn-main', 'aria-expanded': String(open.has(i.id)), onclick: () => {
    const now = more.hidden;
    if (now) open.add(i.id); else open.delete(i.id);
    if (now && !more.firstChild) more.append(...details(id, p, i, side, closed));
    more.hidden = !now; main.setAttribute('aria-expanded', String(now));
  } }, h('span', { class: 'pn-text' }, i.text),
    h('span', { class: 'pn-meta' }, [named ? p.name : null, side === 'them' && i.who && !p.name.includes(i.who) ? 'מי: ' + i.who : null,
      i.due ? h('span', { class: late ? 'pn-late' : null }, (late ? 'באיחור, עד ' : 'עד ') + short(i.due)) : i.date ? short(i.date) : null,
      i.type === 'agreed' && !closed ? 'סוכם' : null, i.closed ? 'נסגר לפי הצ\'אט' : null, i.voice ? h('span', { class: 'pn-voice', title: 'נלקח מתמלול אוטומטי של הודעה קולית' }, 'מהקלטה קולית') : null].filter(Boolean).map((x) => h('span', {}, x))));
  return h('li', { class: done ? 'done' : null },
    h('div', { class: 'pn-row' },
      side !== 'news' && !i.closed ? h('button', { class: 'pn-tick' + (done ? ' on' : ''), title: done ? 'החזרה לפתוחים' : 'סימון כטופל', 'aria-label': (done ? 'החזרה לפתוחים: ' : 'סימון כטופל: ') + i.text, onclick: tick }, h('span', {}, done ? '✓' : '')) : h('span', { class: 'pn-dot' }, i.closed ? '✓' : ''),
      main, named ? h('button', { class: 'pn-who', title: 'לדף של ' + p.name, 'aria-label': 'לדף של ' + p.name, onclick: () => go(id) }, face(id, p)) : null),
    more);
}
/** Under an open note: the messages, and moving it when it was put on the wrong side. */
const details = (id, p, i, side, closed) => [
  i.from?.length ? h('div', { class: 'pn-from' }, i.from.map(message)) : i.quote ? h('div', { class: 'pn-quote' }, `"${i.quote}"`) : h('div', { class: 'muted small' }, 'ההודעה המקורית לא נשמרה.'),
  i.unsure ? h('div', { class: 'muted small' }, 'לא נמצא בצ\'אט ציטוט מדויק לזה, כדאי לבדוק.') : null,
  closed ? null : mover(id, i, side)].filter(Boolean);
const mover = (id, i, side) => h('div', { class: 'pn-move' }, h('span', { class: 'muted small' }, 'העברה אל:'), Object.entries(SIDES).filter(([k]) => k !== side).map(([k, label]) =>
  h('button', { onclick: () => { ui.pnOpen?.delete(i.id); change(id, (now) => { now.moved = { ...now.moved, [i.id]: k }; }); } }, label)));

/** An order as it stands: with the names and amounts the owner gave, without what he took off it. */
const orderNow = (p, i) => without(counted(named(orderOf(i), p.named?.[i.id]), p.amounts?.[i.id]), p.removed?.[i.id]);
const ticked = (p, i) => { const o = orderNow(p, i), t = p.ticks?.[i.id] ?? {}; return p.done?.[i.id] || i.closed ? o.count : o.groups.reduce((n, g) => n + g.rows.filter((r) => t[r.key]).length, 0); };
const sender = (p, i) => (i.from?.length ? `${i.from[0].who}, ${sentShort(i.from[0].at)}` : [p.name, i.date ? short(i.date) : null].filter(Boolean).join(', '));
const sentShort = (ms) => (new Date(ms).toLocaleDateString('sv') === today() ? 'היום ב-' + new Date(ms).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : when(ms));
const progress = (n, of) => h('span', { class: 'po-bar' }, h('span', { style: `width:${of ? Math.round((100 * n) / of) : 100}%` }));

/** An order among the notes: what it is, and how much of it was ordered. */
function orderCard(id, p, i) {
  const o = orderNow(p, i), n = ticked(p, i);
  return h('button', { class: 'po-card' + (n === o.count ? ' done' : ''), onclick: () => { ui.person = id; ui.personOrder = i.id; freshOrder(); render(); scrollTo(0, 0); } },
    h('span', { class: 'po-top' }, h('b', {}, o.title), h('b', {}, `${n}/${o.count}`)),
    h('span', {}, `${sender(p, i)}. ` + (n === o.count ? 'הכול סומן' : `נשארו ${o.count - n} מוצרים`)), progress(n, o.count));
}

// What the owner does to an order, on the person as they are now. A tick keeps when it was made.
function markIn(now, i, keys, yes) {
  // From a list closed as a whole, every product counts as ticked.
  const all = orderNow(now, i).groups.flatMap((g) => g.rows), was = now.done?.[i.id] ? Object.fromEntries(all.map((r) => [r.key, now.ticks?.[i.id]?.[r.key] ?? 1])) : { ...now.ticks?.[i.id] };
  for (const k of keys) if (yes) was[k] = Date.now(); else delete was[k];
  now.ticks = { ...now.ticks, [i.id]: was };
  now.done = { ...now.done };
  if (all.every((r) => was[r.key])) now.done[i.id] ??= Date.now(); else delete now.done[i.id];
}
/** Taking a product off a list, or back. What is left may then be all ticked. */
function removeIn(now, i, key, yes) {
  const gone = { ...now.removed?.[i.id] };
  if (yes) gone[key] = 1; else delete gone[key];
  now.removed = { ...now.removed, [i.id]: gone };
  const rows = without(orderOf(i), gone).groups.flatMap((g) => g.rows), t = now.ticks?.[i.id] ?? {};
  now.done = { ...now.done };
  if (rows.every((x) => t[x.key])) now.done[i.id] ??= Date.now(); else if (!yes) delete now.done[i.id];
}
/** Another name for a product, in this order only; '' brings back the one in the message. */
function renameIn(now, i, r, name) {
  const names = { ...now.named?.[i.id] };
  if (name && name !== (r.was ?? r.name)) names[r.key] = name; else delete names[r.key];
  now.named = { ...now.named, [i.id]: names };
}
/** Another amount, '' for none. */
function amountIn(now, i, r, text) {
  const all = { ...now.amounts?.[i.id] };
  if (text !== r.asked) all[r.key] = text; else delete all[r.key];
  now.amounts = { ...now.amounts, [i.id]: all };
}

/** All the orders that wait for the owner, as one list (owner, 2026-12-27). What was ticked stays in it until the day is over. */
const ALL = 'all';
function shortages() {
  const dayStart = new Date().setHours(0, 0, 0, 0), list = [];
  for (const [id, p] of Object.entries(data.people ?? {})) for (const i of summaryOf(id)?.items ?? []) {
    if (i.closed || !orderOf(i) || sideOf(p, i) !== 'me') continue;
    const t = p.ticks?.[i.id] ?? {}, done = !!p.done?.[i.id];
    if (done && !Object.values(t).some((x) => x >= dayStart)) continue;
    const at = i.from?.length ? Math.max(...i.from.map((m) => m.at)) : Date.parse(i.date) || 0;
    const day = i.from?.length || i.date ? short(new Date(at).toLocaleDateString('sv')) : '';
    list.push({ ref: `${id}/${i.id}`, id, i, p, t, done, at, day, by: [p.name, day].filter(Boolean).join(' '), o: orderNow(p, i) });
  }
  list.sort((a, b) => b.at - a.at);
  const from = new Map(list.map((x) => [x.ref, x])), ticked = (part) => { const x = from.get(part.ref); return x.t[part.r.key]; };
  const o = together(list.map((x) => (x.done ? { ...x, o: { ...x.o, off: [] } } : x)), (ref, r) => { const x = from.get(ref), t = x.t[r.key]; return t ? t >= dayStart : !x.done; });
  o.title = 'מוצרים חסרים';
  const on = (r) => r.parts.every(ticked), n = o.groups.reduce((k, g) => k + g.rows.filter(on).length, 0);
  return { list, open: list.filter((x) => !x.done), from, o, on, n };
}
function shortagesCard({ open, o, n }) {
  const who = [...new Set(open.map((x) => x.p.name))];
  return h('button', { class: 'po-card' + (n === o.count ? ' done' : ''), onclick: () => { ui.person = null; ui.personOrder = ALL; freshOrder(); render(); scrollTo(0, 0); } },
    h('span', { class: 'po-top' }, h('b', {}, o.title), h('b', {}, `${n}/${o.count}`)),
    h('span', {}, who.length ? 'מתוך ההודעות של ' + who.join(', ') : 'הכול סומן'), progress(n, o.count));
}
function shortagesPage() {
  const { open, from, o, on, n } = shortages(), src = (ui.pnOpen ??= new Set());
  /** Does the same to every message a product came from, and saves once. */
  const each = (rows, how, quiet) => {
    const by = new Map();
    for (const r of rows) for (const part of r.parts) by.set(part.ref, [...(by.get(part.ref) ?? []), part.r]);
    for (const [ref, list] of by) { const { id, i } = from.get(ref), now = data.people?.[id]; if (now) how(now, i, list); }
    if (quiet) save(); else keep();
  };
  const shown = src.has(ALL), toggle = (k) => () => { if (src.has(k)) src.delete(k); else src.add(k); render(); };
  return orderBoard({ o, on, closed: false,
    mark: (rows, yes) => { ui.orderSaid = null; each(rows, (now, i, list) => markIn(now, i, list.map((r) => r.key), yes)); },
    remove: (r, yes) => each([r], (now, i, list) => list.forEach((x) => removeIn(now, i, x.key, yes))),
    rename: (r, name) => each([r], (now, i, list) => list.forEach((x) => renameIn(now, i, x, name))),
    amount: (r, text, quiet) => { r.amount = text; each([r], (now, i, list) => list.forEach((x) => amountIn(now, i, x, text)), quiet); },
    head: h('div', { class: 'po-head' },
      h('div', { class: 'po-line' }, h('button', { class: 'po-back', 'aria-label': 'חזרה', onclick: () => history.back() }, '→'),
        h('div', {}, h('h2', {}, o.title), h('div', {}, open.length === 1 ? 'מהודעה אחת' : `מ-${open.length} הודעות`)), h('b', { class: 'po-count' }, `${n}/${o.count}`)), progress(n, o.count)),
    tools: open.length ? h('button', { class: 'link', 'aria-expanded': String(shown), onclick: toggle(ALL) }, `ההודעות (${open.length})`) : null,
    below: shown ? h('div', { class: 'card po-from' }, open.map((x) => h('div', {},
      h('div', { class: 'po-line' }, h('button', { class: 'link', 'aria-expanded': String(src.has(x.ref)), onclick: toggle(x.ref) }, x.by), h('span', { class: 'muted small' }, x.o.count === 1 ? 'מוצר אחד' : `${x.o.count} מוצרים`),
        h('button', { onclick: () => { if (confirm(`להוריד מהרשימה את מה שנשאר מההודעה של ${x.by}?\n\nההודעה תעבור ל"טופל" בדף של ${x.p.name}.`)) change(x.id, (now) => { now.done = { ...now.done, [x.i.id]: Date.now() }; }); } }, 'סגירה')),
      x.o.doubt ? h('p', { class: 'po-doubt' }, 'החלוקה למוצרים ולקבוצות היא ניחוש. כדאי להשוות להודעה המקורית לפני ששולחים.') : null,
      src.has(x.ref) ? details(x.id, x.p, x.i, 'me', false) : null))) : null,
    gone: h('p', { class: 'po-said center', role: 'status' }, o.count ? 'הכול סומן. מה שסומן יישאר כאן עד סוף היום.' : 'אין מוצרים חסרים.') });
}

/** An order on a page of its own (orderpage.js): what surrounds the products, and ticking them. */
function orderPage(id, p, i) {
  const o = orderNow(p, i), done = !!p.done?.[i.id], closed = done || !!i.closed, t = p.ticks?.[i.id] ?? {};
  const n = ticked(p, i), left = o.count - n, src = (ui.pnOpen ??= new Set());
  // Open from the start when the division is a guess, to compare with.
  const shown = src.has(i.id) !== o.doubt;
  const mark = (rows, yes) => { if (i.closed) return; ui.orderSaid = null; change(id, (now) => markIn(now, i, rows.map((r) => r.key), yes)); };
  const remove = (r, yes) => change(id, (now) => removeIn(now, i, r.key, yes));
  const rename = (r, name) => change(id, (now) => renameIn(now, i, r, name));
  /** `quiet`: without drawing the page, while a finger may be on its way to a button. */
  const amount = (r, text, quiet) => {
    r.amount = text;
    if (!quiet) return change(id, (now) => amountIn(now, i, r, text));
    const now = data.people?.[id]; if (now) { amountIn(now, i, r, text); save(); }
  };
  return orderBoard({ o, mark, remove, rename, amount, on: (r) => closed || !!t[r.key], closed: !!i.closed,
    head: h('div', { class: 'po-head' },
      h('div', { class: 'po-line' }, h('button', { class: 'po-back', 'aria-label': 'חזרה', onclick: () => history.back() }, '→'),
        h('div', {}, h('h2', {}, o.title), h('div', {}, sender(p, i))), h('b', { class: 'po-count' }, `${n}/${o.count}`)), progress(n, o.count)),
    tools: [h('button', { class: 'link', 'aria-expanded': String(shown), onclick: () => { if (src.has(i.id)) src.delete(i.id); else src.add(i.id); render(); } }, 'ההודעה המקורית'),
      i.closed ? h('span', { class: 'muted small' }, 'נסגר לפי הצ\'אט') : left ? h('button', { class: 'link', onclick: () => change(id, (now) => { now.done = { ...now.done, [i.id]: Date.now() }; }) }, 'סגירת הרשימה') : null],
    below: [o.doubt ? h('p', { class: 'po-doubt' }, 'החלוקה למוצרים ולקבוצות היא ניחוש. כדאי להשוות להודעה המקורית לפני ששולחים.') : null,
      shown ? h('div', { class: 'card' }, details(id, p, i, sideOf(p, i), closed)) : null],
    gone: h('p', { class: 'po-said center', role: 'status' }, o.count ? 'הכול סומן. ' : 'לא נשארו מוצרים. ', 'הרשימה נמצאת עכשיו ב"טופל" בדף של ', p.name, '.') });
}

/** A message as it was written. */
const message = (m) => h('div', { class: 'pn-msg' + (m.who === 'אני' ? ' mine' : '') },
      h('div', { class: 'muted small' }, `${m.who} · ${sentAt(m.at)}` + (m.voice ? ' · 🎤 הקלטה' : m.image ? ' · תמונה' : m.video ? ' · וידאו' : '') + (m.group ? ' · בקבוצה' : '')),
      m.text ? h('div', { class: 'pn-words' }, m.text) : m.voice ? h('div', { class: 'muted' }, 'אין תמלול להקלטה הזאת.') : null,
      m.media ? media(m) : m.image || m.video ? h('div', { class: 'muted' }, 'הקובץ לא נשמר.') : null,
      m.seen ? h('div', { class: 'muted small pn-words' }, 'זוהה אוטומטית: ' + m.seen) : null);
const sentAt = (ms) => new Date(ms).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** Nothing is downloaded before a press. */
function media(m) {
  const at = h('div', {}), what = m.image ? 'התמונה' : m.video ? 'הסרטון' : 'ההקלטה';
  const show = (url, play) => {
    if (m.image) return at.replaceChildren(h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: m.seen || 'תמונה מהצ\'אט' })));
    const a = h(m.video ? 'video' : 'audio', { controls: true, playsinline: true, src: url });
    at.replaceChildren(a); if (play) a.play().catch(() => {});
  };
  if (brought.has(m.media)) show(brought.get(m.media));
  else at.append(h('button', { onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'טוען...';
    try { const url = await chatFile(m.media, m.mime); brought.set(m.media, url); show(url, true); } catch (err) { b.disabled = false; b.textContent = `${what} לא ${m.video ? 'נטען' : 'נטענה'}. לנסות שוב?`; b.title = err.message; }
  } }, m.image ? 'הצגת התמונה' : m.video ? '▶ הצגת הסרטון' : '▶ השמעת ההקלטה'));
  return at;
}
/** Files already brought from Drive: id -> address in memory. */
const brought = new Map();

function personPage(id, p) {
  const s = summaryOf(id), n = notesOf(p, s), of = (list) => list.map((i) => ({ id, p, i }));
  const part = (title, items) => (items.length ? [h('h2', { class: 'pp-title' }, title), notes(of(items))] : null);
  return h('div', { class: 'people' },
    h('div', { class: 'people-bar' },
      h('button', { class: 'link', onclick: () => go(null) }, '→ כל האנשים'), hasChat(p) && inAndroidApp() ? readNow() : refresh()),
    hasChat(p) ? runLine() : null,
    h('div', { class: 'pp-top' }, face(id, p, true), h('div', {}, h('h2', {}, p.name), h('div', { class: 'muted' }, KINDS[p.kind] ?? KINDS.other)),
      h('div', { class: 'pp-links' }, p.supplier ? h('button', { class: 'link', onclick: () => { ui.tab = 'suppliers'; ui.supplier = p.supplier; render(); scrollTo(0, 0); } }, 'לחשבוניות של הספק') : null,
        h('button', { class: 'link', onclick: () => { ui.personForm = { id, kind: p.kind, name: p.name, phones: [...(p.phones ?? [])], groups: [...(p.groups ?? [])], groupNames: { ...p.groupNames }, supplier: supplierName(p.supplier) }; openForm(); } }, '✎ עריכה'))),
    s ? null : h('p', {}, hasChat(p) ? 'הצ\'אט עוד לא נקרא. הפריטים יופיעו אחרי שהטלפון יקרא את הגיבוי.' : 'לא הוגדרו מספר טלפון או קבוצה, ולכן אין פריטים מוואטסאפ.'),
    s && !s.items?.length ? h('p', {}, 'לא נמצאו בצ\'אט דברים פתוחים או סיכומים.') : null,
    part(SIDES.me, n.me), part(n.them.some((i) => i.who && !p.name.includes(i.who)) ? 'מחכה לאחרים' : 'מחכה ל' + p.name, n.them), part(SIDES.news, n.news),
    n.closed.length ? h('details', { class: 'card fold', open: !!ui.open?.personDone, ontoggle: (e) => { (ui.open ??= {}).personDone = e.target.open; } }, h('summary', {}, h('h2', {}, `טופל (${n.closed.length})`)), notes(of(n.closed))) : null,
    s?.passed?.length ? h('details', { class: 'card fold', open: !!ui.open?.personPassed, ontoggle: (e) => { (ui.open ??= {}).personPassed = e.target.open; } },
      h('summary', {}, h('h2', {}, `הודעות שלא נכנסו לפריטים (${s.passed.length})`)),
      h('p', { class: 'muted small' }, 'מה שנכתב בצ\'אט בשבוע האחרון ולא נכנס לפריט, כדי שאפשר יהיה לראות אם משהו הוחמץ.'), [...s.passed].reverse().map(message)) : null,
    h('div', { class: 'card' }, h('h2', {}, 'הערות שלי'),
      h('textarea', { id: 'person-notes', rows: 4, placeholder: 'רק לך. הסיכום האוטומטי לא נוגע בזה.', value: p.notes ?? '',
        oninput: (e) => { const now = data.people?.[id]; if (now) now.notes = e.target.value; }, onchange: () => save() })),
    s ? h('p', { class: 'muted small' }, `הודעה אחרונה שנקראה: ${when(s.last)}` + (s.voice ? `. ${s.voice} הקלטות לא תומללו` : '')) : null);
}
const supplierName = (key) => { if (!key) return ''; for (const x of supplierOptions().sups.values()) if (x.key === key) return x.shown; return ''; };

/** The form, with the phone's list of groups read anew. */
function openForm() {
  if (ui.token) loadGroups().then(() => { if (ui.personForm) render(); });
  render();
}
/** The phone's own contact picker (Chrome on Android, so in the app too): the page sees only the one picked. */
const canPick = () => 'contacts' in navigator && 'ContactsManager' in window;
async function pickContact(f) {
  try {
    const [c] = await navigator.contacts.select(['name', 'tel'], { multiple: false });
    if (!c) return;
    const found = [...new Set((c.tel ?? []).map(waPhone).filter(Boolean))];
    f.error = found.length ? null : 'לאיש הקשר הזה אין מספר טלפון תקין.';
    f.phones = [...new Set([...f.phones, ...found])];
    if (!f.name.trim()) f.name = c.name?.[0]?.trim() ?? '';
  } catch (e) { f.error = 'אנשי הקשר לא נפתחו: ' + e.message; }
  render();
}
const showPhone = (p) => (/^972\d{9}$/.test(p) ? `0${p.slice(3, 5)}-${p.slice(5)}` : '+' + p);

function form() {
  const f = ui.personForm, { sups, list } = supplierOptions(), wa = ui.waGroups;
  const field = (key, label, hint, attrs = {}) => h('label', {}, label, h('input', { id: 'pf-' + key, type: 'text', value: f[key] ?? '', autocomplete: 'off', oninput: (e) => { f[key] = e.target.value; }, ...attrs }), hint ? h('span', { class: 'muted small' }, hint) : null);
  const chosen = (key, name) => (f[key].length ? h('div', { class: 'pf-chosen' }, f[key].map((x) => h('span', { class: 'chip' }, h('bdi', {}, name(x)),
    h('button', { class: 'x', 'aria-label': 'הסרה: ' + name(x), onclick: () => { f[key] = f[key].filter((y) => y !== x); render(); } }, '×')))) : null);
  const groupName = (g) => wa?.groups?.find((x) => x.jid === g)?.name ?? f.groupNames[g] ?? g;
  const listed = (wa?.groups ?? []).filter((g) => g.name.toLowerCase().includes((f.find ?? '').trim().toLowerCase()));
  const choose = (g, on) => { f.groups = on ? [...f.groups, g.jid] : f.groups.filter((x) => x !== g.jid); f.groupNames[g.jid] = g.name; render(); };
  const store = () => {
    const name = f.name.trim(), typed = (f.typedPhones ?? '').split(/[,\n;]/).map((x) => x.trim()).filter(Boolean), phones = typed.map(waPhone);
    f.error = !name ? 'צריך שם.' : phones.includes(null) ? `המספר "${typed[phones.indexOf(null)]}" לא תקין.` : f.kind === 'supplier' && f.supplier.trim() && !sups.get(f.supplier.trim()) ? 'הספק לא נמצא ברשימה. אפשר להשאיר ריק.' : null;
    if (f.error) return render();
    const id = f.id ?? uid(), groups = [...new Set([...f.groups, ...((f.typedGroup ?? '').trim() ? [f.typedGroup.trim()] : [])])];
    const p = { ...data.people?.[id], name, kind: f.kind, phones: [...new Set([...f.phones, ...phones])], groups,
      groupNames: Object.fromEntries(groups.filter((g) => g.endsWith('@g.us')).map((g) => [g, groupName(g)])) };
    const key = f.kind === 'supplier' ? sups.get(f.supplier.trim())?.key : null;
    if (key) p.supplier = key; else delete p.supplier;
    data.people = { ...data.people, [id]: p };
    ui.personForm = null; ui.person = id;
    keep();
  };
  const remove = async () => {
    if (!confirm(`למחוק את הכרטיסייה של ${f.name}?\n\nהסיכום וההערות יימחקו. הצ'אט בוואטסאפ לא משתנה.`)) return;
    try {
      if (!ui.token) throw new Error('צריך להתחבר עם Google');
      await dropSummary(f.id);
      delete data.people[f.id];
      ui.personForm = null; ui.person = null;
      keep();
    } catch (e) { note('הכרטיסייה לא נמחקה: ' + e.message); }
  };
  return h('div', { class: 'card person-form' },
    h('h2', {}, f.id ? 'עריכת כרטיסייה' : 'כרטיסייה חדשה'),
    f.error ? h('div', { class: 'msg error' }, f.error) : null,
    h('label', {}, 'סוג', h('select', { id: 'pf-kind', onchange: (e) => { f.kind = e.target.value; render(); } }, Object.entries(KINDS).map(([k, v]) => h('option', { value: k, selected: f.kind === k }, v)))),
    field('name', 'שם'),
    h('div', { class: 'pf-part' }, h('div', {}, 'וואטסאפ של האדם'), chosen('phones', showPhone),
      canPick() ? h('button', { onclick: () => pickContact(f) }, f.phones.length ? 'בחירת איש קשר נוסף' : 'בחירה מאנשי הקשר') : null,
      h('details', { open: !canPick() || !!f.typedPhones, class: 'pf-type' }, h('summary', { class: 'small' }, 'הקלדת מספר'),
        field('typedPhones', null, canPick() ? null : 'בטלפון אפשר לבחור מאנשי הקשר. במחשב מקלידים את המספר.', { inputmode: 'tel', dir: 'ltr', 'aria-label': 'מספר טלפון' }))),
    h('div', { class: 'pf-part' }, h('div', {}, 'קבוצות וואטסאפ (לא חובה)'), chosen('groups', groupName),
      wa?.groups?.length ? h('details', { class: 'pf-groups', open: !!f.groupsOpen, ontoggle: (e) => { f.groupsOpen = e.target.open; } }, h('summary', {}, 'בחירת קבוצות'),
        h('input', { id: 'pf-find', type: 'search', placeholder: 'חיפוש קבוצה', value: f.find ?? '', oninput: (e) => { f.find = e.target.value; f.groupsOpen = true; render(); } }),
        h('div', { class: 'pf-list scroll' }, listed.map((g) => h('label', { class: 'check' }, h('input', { id: 'pf-g-' + g.jid, type: 'checkbox', checked: f.groups.includes(g.jid), onchange: (e) => choose(g, e.target.checked) }), h('bdi', {}, g.name))),
          listed.length ? null : h('div', { class: 'muted small' }, 'אין קבוצה כזאת'))) : null,
      wa?.groups?.length ? h('span', { class: 'muted small' }, 'נקראות ההודעות של כל מי שבקבוצה. הרשימה עודכנה ' + when(wa.at) + '.')
        : wa?.loading ? h('span', { class: 'muted small' }, 'טוען את רשימת הקבוצות...')
        : [h('span', { class: 'muted small' }, wa?.error ? 'רשימת הקבוצות לא נטענה: ' + wa.error : 'רשימת הקבוצות עוד לא הגיעה מהטלפון. במסך הוואטסאפ באפליקציה מפעילים את "סיכומי צ\'אטים" ולוחצים "הרץ עכשיו". בינתיים אפשר להקליד את שם הקבוצה בדיוק כמו בוואטסאפ.'),
          field('typedGroup', null, null, { 'aria-label': 'שם קבוצה' })]),
    f.kind === 'supplier' ? [field('supplier', 'הספק בחשבוניות', null, { list: 'supplier-names' }), list] : null,
    h('p', { class: 'muted small' }, 'ההודעות, כתובות וקוליות, נשלחות ל-Google Gemini בשירות החינמי: Google עשויה להשתמש בתוכן, ובודקים אנושיים עשויים לקרוא אותו. ב-Drive נשמרים הפריטים עם ההודעות שמהן נלקחו. מספרים ארוכים נמחקים מהטקסט לפני השליחה, אבל הקלטות נשלחות כמו שהן.'),
    h('div', { class: 'people-bar' }, h('button', { class: 'primary', onclick: store }, 'שמירה'), h('button', { onclick: () => { ui.personForm = null; render(); } }, 'ביטול'),
      f.id ? h('button', { class: 'danger', onclick: remove }, 'מחיקה') : null));
}
