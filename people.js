// The people tab: a card for everyone who works with the restaurant (employees, suppliers, the partner), with what is
// open and settled in their WhatsApp chat, with the messages it was taken from, and the owner's own notes. The summaries are made on the phone; see peoplesync.js.

import { fmtDate, h, uid } from './dom.js';
import { inAndroidApp, WA_NOW, WA_SCREEN } from './importer.js';
import { chatFile, dropSummary, freshSummaries, loadGroups, loadSummaries, notesOf, running, sendPeople, waiting, waPhone, watchRun } from './peoplesync.js';
import { data, note, render, ui } from './state.js';
import { save } from './store.js';
import { supplierOptions } from './widgets.js';

const KINDS = { employee: 'עובד/ת', supplier: 'ספק', partner: 'שותף', other: 'אחר' };
const GROUPS = { employee: 'עובדים', supplier: 'ספקים', partner: 'שותפים', other: 'אחרים' };
const when = (ms) => new Date(ms).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const today = () => new Date().toLocaleDateString('sv');
const summaryOf = (id) => ui.people?.by[id]?.summary;
const keep = () => { save(); sendPeople().catch((e) => note('רשימת האנשים לא נשמרה לטלפון: ' + e.message)); render(); };
const go = (id) => { ui.person = id; ui.personForm = null; render(); scrollTo(0, 0); };

export function peopleTab() {
  freshSummaries();
  if (ui.personForm) return form();
  const p = data.people?.[ui.person];
  return p ? personPage(ui.person, p) : overview();
}

function overview() {
  const all = Object.entries(data.people ?? {}).sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'));
  const kinds = Object.keys(KINDS).filter((k) => all.some(([, p]) => p.kind === k));
  const shown = all.filter(([, p]) => !kinds.includes(ui.personKind) || p.kind === ui.personKind);
  const open = shown.flatMap(([id, p]) => notesOf(p, summaryOf(id)).open.map((i) => ({ id, p, i }))).sort((a, b) => (a.i.due || '9').localeCompare(b.i.due || '9') || (b.i.date ?? '').localeCompare(a.i.date ?? ''));
  return h('div', { class: 'people' },
    h('div', { class: 'people-bar' },
      kinds.length > 1 ? h('div', { class: 'sub-tabs' }, [[null, 'כולם'], ...kinds.map((k) => [k, GROUPS[k]])].map(([k, label]) =>
        h('button', { class: (kinds.includes(ui.personKind) ? ui.personKind : null) === k ? 'on' : '', onclick: () => { ui.personKind = k; render(); } }, label))) : null,
      h('button', { class: 'primary', onclick: () => { ui.personForm = { kind: 'employee', name: '', phones: [], groups: [], groupNames: {}, supplier: '' }; openForm(); } }, '＋ הוספת אדם'),
      all.length ? (inAndroidApp() ? readNow() : refresh()) : null),
    all.length ? runLine() : null,
    ui.people?.error ? h('div', { class: 'msg error' }, h('span', { class: 'msg-text' }, 'הסיכומים לא נטענו: ' + ui.people.error)) : null,
    !all.length ? h('div', { class: 'card center' }, h('p', {}, 'כאן תהיה כרטיסייה לכל מי שקשור למסעדה, עם סיכום של מה שחשוב בוואטסאפ.'), h('p', { class: 'muted' }, 'מוסיפים אדם עם מספר הטלפון שלו, ובכל בוקר הטלפון מסכם את ההודעות החדשות.')) : null,
    open.length ? h('div', { class: 'card' }, h('h2', {}, `פתוח עכשיו (${open.length})`), h('ul', { class: 'pnotes' }, open.map((x) => noteRow(x.id, x.p, x.i, true)))) : null,
    h('div', { class: 'people-grid' }, shown.map(([id, p]) => {
      const s = summaryOf(id), n = notesOf(p, s).open.length;
      return h('button', { class: 'card person', onclick: () => go(id) },
        h('span', { class: 'person-top' }, h('b', {}, p.name), h('span', { class: 'chip' }, KINDS[p.kind] ?? KINDS.other), n ? h('span', { class: 'tab-badge', title: 'דברים פתוחים' }, n) : null),
        h('span', { class: 'muted' }, !s ? (hasChat(p) ? 'הצ\'אט עוד לא נקרא' : 'בלי וואטסאפ: הערות בלבד') : n ? null : 'אין דברים פתוחים'),
        s?.last ? h('span', { class: 'muted small' }, 'הודעה אחרונה שנקראה: ' + when(s.last)) : null);
    })));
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
    r.backup ? say(`נכון לגיבוי וואטסאפ מ-${when(r.backup)}. `, app ? PRESS[r.press] : 'קריאה חדשה מפעילים מהאפליקציה בטלפון.',
      app && ['off', 'stopped', 'failed'].includes(r.press) ? [' ', h('a', { class: 'link', href: WA_SCREEN }, 'למסך הוואטסאפ')] : null) : null);
}

/** One note: its words, who and when, the quote it was taken from, and a tick when it is done. */
function noteRow(id, p, i, named = false) {
  const done = !!p.done?.[i.id];
  // Always on data as it is now: a merge from Drive may have replaced it since this was drawn.
  const tick = () => { const now = data.people?.[id]; if (!now) return render(); now.done = { ...now.done }; if (done) delete now.done[i.id]; else now.done[i.id] = Date.now(); keep(); };
  const late = i.due && !done && !i.closed && i.due < today();
  return h('li', {},
    i.type === 'open' && !i.closed ? h('button', { class: 'pn-tick' + (done ? ' on' : ''), title: done ? 'החזר לפתוחים' : 'סמן כטופל', 'aria-label': (done ? 'החזר לפתוחים: ' : 'סמן כטופל: ') + i.text, onclick: tick }, done ? '✓' : '') : h('span', { class: 'pn-dot' }, i.closed ? '✓' : '•'),
    h('div', {},
      h('div', {}, named ? h('button', { class: 'link', onclick: () => go(id) }, p.name) : null, i.text),
      h('div', { class: 'muted small' }, [i.who ? 'מי: ' + i.who : null, i.due ? h('span', { class: late ? 'pn-late' : null }, 'עד ' + fmtDate(i.due)) : null, i.date ? 'נכתב ב-' + fmtDate(i.date) : null, i.voice ? h('span', { class: 'pn-voice', title: 'נלקח מתמלול אוטומטי של הודעה קולית' }, '🎤 מהקלטה קולית') : null, i.closed ? 'נסגר לפי הצ\'אט' : null, i.unsure ? h('span', { title: 'לא נמצא בצ\'אט ציטוט מדויק לזה' }, 'בלי ציטוט, כדאי לבדוק') : null].filter(Boolean).flatMap((x, n) => (n ? [' · ', x] : [x]))),
      i.from?.length ? sources(i) : i.quote ? h('div', { class: 'pn-quote' }, `"${i.quote}"`) : null));
}

/** The WhatsApp messages a note was taken from, as they were written, with their time; a voice message can be played and a picture or a video seen. */
function sources(i) {
  const open = (ui.pnOpen ??= new Set());
  return h('details', { class: 'pn-from', open: open.has(i.id), ontoggle: (e) => { if (e.target.open) open.add(i.id); else open.delete(i.id); } },
    h('summary', {}, i.from.length === 1 ? 'ההודעה המקורית' : `ההודעות המקוריות (${i.from.length})`),
    i.from.map(message));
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
  const s = summaryOf(id), n = notesOf(p, s);
  const part = (title, items) => (items.length ? h('div', { class: 'card' }, h('h2', {}, title), h('ul', { class: 'pnotes' }, items.map((i) => noteRow(id, p, i)))) : null);
  return h('div', { class: 'people' },
    h('div', { class: 'people-bar' },
      h('button', { class: 'link', onclick: () => go(null) }, '→ כל האנשים'), hasChat(p) && inAndroidApp() ? readNow() : refresh()),
    hasChat(p) ? runLine() : null,
    h('div', { class: 'card' },
      h('div', { class: 'person-top' }, h('h2', {}, p.name), h('span', { class: 'chip' }, KINDS[p.kind] ?? KINDS.other),
        p.supplier ? h('button', { class: 'link', onclick: () => { ui.tab = 'suppliers'; ui.supplier = p.supplier; render(); scrollTo(0, 0); } }, 'לחשבוניות של הספק') : null,
        h('button', { class: 'link', onclick: () => { ui.personForm = { id, kind: p.kind, name: p.name, phones: [...(p.phones ?? [])], groups: [...(p.groups ?? [])], groupNames: { ...p.groupNames }, supplier: supplierName(p.supplier) }; openForm(); } }, '✎ עריכה')),
      s ? null : h('p', {}, hasChat(p) ? 'הצ\'אט עוד לא נקרא. הפריטים יופיעו אחרי שהטלפון יקרא את הגיבוי.' : 'לא הוגדרו מספר טלפון או קבוצה, ולכן אין פריטים מוואטסאפ.'),
      s && !s.items?.length ? h('p', {}, 'לא נמצאו בצ\'אט דברים פתוחים או סיכומים.') : null,
      s ? h('div', { class: 'muted small' }, `נקרא ב-${when(s.at)} · הודעה אחרונה שנקראה: ${when(s.last)}` + (s.voice ? ` · ${s.voice} הקלטות לא תומללו` : '')) : null),
    part('פתוח', n.open), part('סוכם', n.agreed), part('עדכונים', n.info),
    s?.passed?.length ? h('details', { class: 'card fold', open: !!ui.open?.personPassed, ontoggle: (e) => { (ui.open ??= {}).personPassed = e.target.open; } },
      h('summary', {}, h('h2', {}, `הודעות שלא נכנסו לפריטים (${s.passed.length})`)),
      h('p', { class: 'muted small' }, 'מה שנכתב בצ\'אט בשבוע האחרון ולא נכנס לפריט, כדי שאפשר יהיה לראות אם משהו הוחמץ.'), [...s.passed].reverse().map(message)) : null,
    h('div', { class: 'card' }, h('h2', {}, 'הערות שלי'),
      h('textarea', { id: 'person-notes', rows: 4, placeholder: 'רק לך. הסיכום האוטומטי לא נוגע בזה.', value: p.notes ?? '',
        oninput: (e) => { const now = data.people?.[id]; if (now) now.notes = e.target.value; }, onchange: () => save() })),
    n.closed.length ? h('details', { class: 'card fold', open: !!ui.open?.personDone, ontoggle: (e) => { (ui.open ??= {}).personDone = e.target.open; } }, h('summary', {}, h('h2', {}, `טופל (${n.closed.length})`)), h('ul', { class: 'pnotes' }, n.closed.map((i) => noteRow(id, p, i)))) : null);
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
    h('p', { class: 'muted small' }, 'ההודעות, כתובות וקוליות, נשלחות ל-Google Gemini בשירות החינמי: Google עשויה להשתמש בתוכן, ובודקים אנושיים עשויים לקרוא אותו. ב-Drive נשמרים רק הסיכום וציטוטים קצרים. מספרים ארוכים נמחקים מהטקסט לפני השליחה, אבל הקלטות נשלחות כמו שהן.'),
    h('div', { class: 'people-bar' }, h('button', { class: 'primary', onclick: store }, 'שמירה'), h('button', { onclick: () => { ui.personForm = null; render(); } }, 'ביטול'),
      f.id ? h('button', { class: 'danger', onclick: remove }, 'מחיקה') : null));
}
