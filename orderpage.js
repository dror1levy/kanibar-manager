// An order from a chat on a page of its own (people.js opens it): its products by supplier or category, a tick for each, moving them
// by dragging or by a press, and sending each supplier what is theirs. The suppliers and categories are the owner's own, in `data.orderPlaces`.

import { h, norm, uid } from './dom.js';
import { orderText, placeOf, quantity, stepped } from './orders.js';
import { waPhone } from './peoplesync.js';
import { data, render, ui } from './state.js';
import { save } from './store.js';

const places = () => Object.entries(data.orderPlaces ?? {}).map(([id, x]) => ({ id, ...x })).sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
/** What is open over the order, one thing at a time; back closes it (history.js). */
const over = (what = {}) => { ui.orderMove = null; ui.placeForm = null; ui.orderSend = null; ui.orderDrop = null; ui.orderName = null; Object.assign(ui, what); };
const keep = () => { save(); render(); };
/** Keeps a field being typed in above the bar at the bottom, also once the keyboard has come up and made the page shorter. */
const clear = (el) => {
  const look = () => {
    const bar = document.querySelector('.po-foot')?.getBoundingClientRect(), at = el.getBoundingClientRect();
    if (document.activeElement === el && bar && at.bottom + 24 > bar.top) scrollBy(0, at.bottom + 24 - bar.top);
  };
  const v = window.visualViewport;
  v?.addEventListener('resize', look); el.addEventListener('blur', () => v?.removeEventListener('resize', look), { once: true });
  for (const ms of [0, 350, 700]) setTimeout(look, ms);
};
/** Leaves nothing of the last order open. */
export const freshOrder = () => { over(); ui.orderLeft = false; ui.orderPick = null; ui.orderSaid = null; };

/** `on`: whether a product is ticked. `mark(rows, yes)`: ticks. `remove(row, yes)`: takes off the list, or back. `rename(row, name)`: another name, '' for the message's. `amount(row, text, quiet)`: how much of it. `head`, `tools`, `below`: what people.js puts around. */
export function orderBoard({ o, on, mark, remove, rename, amount, closed, head, tools, below, gone }) {
  if (ui.placeForm) return h('div', { class: 'people po' }, placeForm(o));
  const all = places(), at = (r, g) => placeOf(r.name, g.name, all, data.productPlace, norm(r.name)), pick = ui.orderPick;
  const rows = o.groups.flatMap((g) => g.rows.map((r) => ({ r, g, place: at(r, g) }))), left = rows.filter((x) => !on(x.r));
  const seen = (x) => !ui.orderLeft || !on(x.r);
  /** How much: from the message, or as the owner says. */
  const qty = (r) => {
    const { n, unit } = quantity(r.amount), its = unit || quantity(r.asked).unit;
    const full = (text) => { const q = quantity(text); return !q.n ? '' : q.unit || !/^[\d.,/]+$/.test(q.n) ? text.trim() : `${q.n} ${its}`.trim(); };
    const field = h('input', { id: 'qty-' + r.key, type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: 40, enterkeyhint: 'done', 'aria-label': 'כמות: ' + r.name, value: n, placeholder: '–',
      onfocus: (e) => { e.target.select(); clear(e.target); }, onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      // The press that ended the typing may be on a button: the page is drawn only after it.
      onchange: () => { if (field.value.trim() !== n) { amount(r, full(field.value), true); setTimeout(() => { if (!ui.dragging) render(); }, 350); } } });
    const step = (by, sign, what) => h('button', { id: `qty${by}-${r.key}`, 'aria-label': `${what}: ${r.name}`, disabled: by < 0 && !n, onmousedown: (e) => e.preventDefault(),
      onclick: () => { const to = stepped(quantity(field.value).n, by); field.value = to; amount(r, full(to)); } }, sign);
    return h('div', { class: 'po-qty' }, step(-1, '−', 'הפחתה'), field, step(1, '+', 'הוספה'), its ? h('small', {}, its) : null);
  };
  const nameForm = (r, place) => {
    const f = ui.orderName, close = () => { over(); render(); };
    const store = () => {
      const name = f.text.trim().replace(/\s+/g, ' '), to = name || (r.was ?? r.name);
      // It stays where it stood, unless the new name has a place of its own already.
      if (place && norm(to) !== norm(r.name) && data.productPlace?.[norm(to)] == null) put([{ name: to }], place);
      over(); if (f.amount.trim() !== r.amount) amount(r, f.amount.trim().replace(/\s+/g, ' '), true); rename(r, name);
    };
    const keys = (e) => { if (e.isComposing) return; if (e.key === 'Enter') store(); else if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    return h('div', { class: 'po-ask po-rename' },
      h('input', { id: 'po-name', type: 'text', 'aria-label': 'שם המוצר', value: f.text, placeholder: r.was ?? r.name, maxlength: 120, autocomplete: 'off', enterkeyhint: 'done', oninput: (e) => { f.text = e.target.value; },
        onkeydown: keys }),
      h('label', {}, 'כמות', h('input', { id: 'po-amount', type: 'text', value: f.amount, placeholder: 'למשל: 2 ארגזים', maxlength: 40, autocomplete: 'off', enterkeyhint: 'done', oninput: (e) => { f.amount = e.target.value; }, onkeydown: keys })),
      h('button', { class: 'primary', onclick: store }, 'שמירה'), h('button', { onclick: close }, 'ביטול'),
      r.was ? h('small', {}, `בהודעה: ${r.was}. שדה ריק מחזיר את השם הזה.`) : null);
  };
  const row = ({ r, place }) => {
    if (ui.orderName?.key === r.key) return nameForm(r, place);
    if (ui.orderDrop === r.key) return h('div', { class: 'po-ask', role: 'alertdialog', 'aria-label': 'הסרת מוצר' }, h('span', {}, `להסיר את "${r.name}" מהרשימה?`),
      h('button', { class: 'po-yes', onclick: () => { over(); ui.orderPick?.delete(r.key); remove(r, true); } }, 'הסרה'), h('button', { onclick: () => { over(); render(); } }, 'ביטול'));
    // Ticked is ordered: the amount is only shown.
    const still = !!pick || closed || on(r);
    const el = h('div', { class: 'po-row' + (on(r) ? ' on' : '') + (pick?.has(r.key) ? ' picked' : '') },
      h('button', { class: 'po-tick', role: 'checkbox', 'aria-checked': String(pick ? pick.has(r.key) : on(r)), disabled: closed && !pick, onclick: () => {
        if (Date.now() - dropped < 500) return;
        if (!pick) return mark([r], !on(r));
        if (pick.has(r.key)) pick.delete(r.key); else pick.add(r.key);
        render();
      } }, h('span', { class: 'po-check' + (pick ? ' round' : '') }, (pick ? pick.has(r.key) : on(r)) ? '✓' : ''),
        h('span', { class: 'po-name' }, h('span', {}, r.name), r.note ? h('small', {}, r.note) : null, r.by ? h('small', { class: 'po-by' }, r.by) : null, !still && r.asked && r.amount !== r.asked ? h('small', {}, `בהודעה: ${quantity(r.amount).unit === quantity(r.asked).unit ? quantity(r.asked).n : r.asked}`) : null), still && r.amount ? h('b', {}, h('bdi', {}, r.amount)) : null),
      still ? null : qty(r),
      pick || closed ? null : h('button', { class: 'po-edit', title: 'עריכת השם והכמות', 'aria-label': 'עריכת השם והכמות: ' + r.name, onclick: () => {
        if (Date.now() - dropped < 500) return;
        over({ orderName: { key: r.key, text: r.name, amount: r.amount } }); render();
        const el = document.getElementById('po-name'); el?.focus(); el?.select(); if (el) clear(el);
      } }, '✎'),
      h('button', { class: 'po-grip', title: 'גרירה, או לחיצה להעברה', 'aria-label': 'העברה: ' + r.name, onclick: () => { if (Date.now() - dropped < 500) return; over({ orderMove: [r.key] }); render(); } }, h('span', { 'aria-hidden': 'true' })));
    const swipe = h('div', { class: 'po-swipe' }, h('span', {}, 'הסרה'), h('span', {}, 'הסרה'), el);
    dragging(el, () => (pick?.has(r.key) ? rows.filter((x) => pick.has(x.r.key)) : [{ r }]).map((x) => x.r), closed ? null : () => { over({ orderDrop: r.key }); render(); });
    return swipe;
  };
  const count = (list) => h('span', {}, `${list.filter((x) => on(x.r)).length} מתוך ${list.length}`);
  const markAll = (list) => { const yes = !list.every((x) => on(x.r)); return closed ? null : h('button', { class: 'link', onclick: () => mark(list.map((x) => x.r), yes) }, yes ? 'סימון הכול' : 'ביטול הסימון'); };
  const section = (p) => {
    const mine = rows.filter((x) => x.place === p.id), open = mine.filter((x) => !on(x.r)).length, shown = mine.filter(seen);
    return h('section', { class: 'po-place', 'data-place': p.id },
      h('div', { class: 'po-group' }, h('div', {}, h('h3', {}, p.name, ' ', mine.length ? count(mine) : null), p.sells ? h('div', { class: 'muted small' }, p.sells) : null),
        open && !closed ? h('button', { class: 'po-go', onclick: () => { over({ orderSend: { place: p.id, off: [], sent: null } }); render(); } }, `שליחה (${open})`) : null),
      shown.length ? h('div', { class: 'po-rows' }, shown.map(row)) : h('div', { class: 'po-empty' }, mine.length ? 'הכול סומן' : 'לכאן גוררים מוצרים'),
      h('div', { class: 'po-under' }, mine.length ? markAll(mine) : null, h('button', { class: 'link', onclick: () => { over({ placeForm: { ...p } }); render(); } }, 'עריכה')));
  };
  const loose = rows.filter((x) => !x.place), looseShown = loose.filter(seen);
  const byHead = o.groups.map((g) => ({ g, list: loose.filter((x) => x.g === g) })).filter((x) => x.list.some(seen));
  return h('div', { class: 'people po' }, head,
    h('div', { class: 'po-tools' }, left.length && left.length < rows.length ? h('button', { class: ui.orderLeft ? 'on' : '', 'aria-pressed': String(!!ui.orderLeft), onclick: () => { ui.orderLeft = !ui.orderLeft; render(); } }, 'רק מה שנשאר') : null,
      h('button', { class: pick ? 'on' : '', 'aria-pressed': String(!!pick), onclick: () => { over(); ui.orderPick = pick ? null : new Set(); render(); } }, 'העברת כמה יחד'), tools),
    below,
    all.length ? h('section', { class: 'po-loose', 'data-place': '' }, looseShown.length ? h('h2', { class: 'pp-title' }, `עוד לא שויכו (${loose.length})`) : null, byHead.map((x) => heading(x))) : byHead.map((x) => heading(x)),
    all.map(section),
    o.off.length ? h('details', { class: 'po-off', open: !!ui.open?.orderOff, ontoggle: (e) => { (ui.open ??= {}).orderOff = e.target.open; } }, h('summary', {}, `הוסרו מהרשימה (${o.off.length})`),
      o.off.map((r) => h('div', {}, h('span', {}, r.name), r.by ? h('small', {}, r.by) : null, closed ? null : h('button', { class: 'link', onclick: () => remove(r, false) }, 'החזרה')))) : null,
    h('button', { class: 'po-new', 'data-place': '+', onclick: () => { over({ placeForm: { name: '', sells: '', phone: '' } }); render(); } }, '＋ ספק או קטגוריה'),
    foot());

  function heading({ g, list }) {
    return h('div', {}, h('div', { class: 'po-group' }, h('h3', {}, g.name || (o.groups.length > 1 ? 'שונות' : 'מוצרים'), ' ', count(list)),
      h('div', {}, all.length ? h('button', { class: 'link', onclick: () => { over({ orderMove: list.map((x) => x.r.key) }); render(); } }, 'העברת הקבוצה') : null, markAll(list))),
      h('div', { class: 'po-rows' }, list.filter(seen).map(row)));
  }
  function foot() {
    if (ui.orderMove) {
      const moving = rows.filter((x) => ui.orderMove.includes(x.r.key)).map((x) => x.r);
      return h('div', { class: 'po-foot' }, h('div', { class: 'po-line' }, h('b', {}, moving.length === 1 ? `לאן להעביר את "${moving[0].name}"?` : `לאן להעביר ${moving.length} מוצרים?`), h('button', { class: 'link', onclick: () => { over(); render(); } }, 'ביטול')),
        tiles((to) => drop(moving, to)));
    }
    if (pick) return h('div', { class: 'po-foot' }, h('div', { class: 'po-acts' },
      h('button', { class: 'primary', disabled: !pick.size, onclick: () => { over({ orderMove: [...pick] }); render(); } }, pick.size ? pick.size === 1 ? 'העברת מוצר אחד' : `העברת ${pick.size} מוצרים` : 'מסמנים מוצרים להעברה'), h('button', { onclick: () => { ui.orderPick = null; render(); } }, 'ביטול')));
    if (ui.orderSend) return h('div', { class: 'po-foot' }, sendPanel(o, rows, on, mark, all));
    if (!left.length) return gone;
    return h('div', { class: 'po-foot' }, ui.orderSaid ? h('div', { class: 'po-said', role: 'status' }, ui.orderSaid) : null, h('div', { class: 'po-acts' },
      h('button', { class: 'primary', onclick: () => { ui.orderSaid = null; over({ orderSend: { off: [], sent: null } }); render(); } }, `שליחת כל מה שנשאר (${left.length})`),
      h('button', { onclick: async () => {
        try { await navigator.clipboard.writeText(orderText(o, (r) => !on(r))); ui.orderSaid = `הועתקו ${left.length} המוצרים שנשארו.`; } catch { ui.orderSaid = 'ההעתקה לא הצליחה.'; }
        render();
      } }, 'העתקה')));
  }
}

/** Puts products under a supplier or a category, here and in every order to come; '' takes them out, '+' asks for a new one first. */
function drop(rows, to) {
  over(); ui.orderPick = null;
  if (to === '+') { ui.placeForm = { name: '', sells: '', phone: '', then: rows }; return render(); }
  put(rows, to);
  keep();
}
/** Kept by the name in the message too when the owner gave another: the next order comes with that one. */
const put = (rows, to) => { data.productPlace = { ...data.productPlace, ...Object.fromEntries(rows.flatMap((r) => [r.name, r.was]).filter(Boolean).map((n) => [norm(n), to])) }; };

/** The big squares to drop on, or to press. */
const tiles = (choose) => { const all = places(); return h('div', { class: 'po-tiles' + (all.length > 6 ? ' many' : '') },
  [...all.map((p) => [p.id, p.name, p.sells]), ['', 'בלי שיוך', ''], ['+', '＋ חדש', 'ספק או קטגוריה']].map(([id, name, what]) =>
    h('button', { 'data-place': id, class: id ? null : 'none', onclick: choose ? () => choose(id) : null }, h('b', {}, name), what ? h('span', {}, what) : null))); };

let dropped = 0;
/**
 * Dragging a line: at once from its handle, after a long press anywhere else on it, so that a finger can still scroll the page;
 * with a mouse, from anywhere. Sideways, not from the handle, the line slides and asks to be taken off (`away`). The squares come up at the bottom, and the places on the page take a drop too.
 */
function dragging(el, rowsOf, away) {
  let from = null, ghost = null, panel = null, target = null, timer = 0;
  const stop = () => { clearTimeout(timer); listen(false); el.style.transform = ''; el.classList.remove('sliding', 'far'); ghost?.remove(); panel?.remove(); target?.classList.remove('over'); document.body.classList.remove('po-dragging'); from = ghost = panel = target = null; ui.dragging = false; };
  const begin = () => {
    const rows = rowsOf();
    ui.dragging = true;
    ghost = h('div', { class: 'po-ghost' }, rows.length === 1 ? rows[0].name : `${rows.length} מוצרים`);
    panel = h('div', { class: 'po-panel' }, tiles());
    document.body.append(panel, ghost); document.body.classList.add('po-dragging');
    navigator.vibrate?.(15);
    try { ghost.setPointerCapture(from.id); } catch { /* the finger is already up */ }
    from.rows = rows; place(from.x, from.y);
  };
  /** Slid far enough to mean it. */
  const gone = (dx) => Math.abs(dx) > Math.min(120, el.offsetWidth * 0.3);
  const place = (x, y) => {
    ghost.style.transform = `translate(${x}px, ${y}px) translate(-50%, calc(-100% - 48px))`;
    const now = document.elementFromPoint(x, y)?.closest('[data-place]') ?? null;
    if (now !== target) { target?.classList.remove('over'); now?.classList.add('over'); target = now; }
  };
  const move = (e) => {
    if (!from || e.pointerId !== from.id) return;
    if (ghost) return place(e.clientX, e.clientY);
    const dx = e.clientX - from.x, dy = e.clientY - from.y, far = Math.hypot(dx, dy) > 6;
    if (far && away && !from.side && !from.grip && Math.abs(dx) > Math.abs(dy) * 1.5) {
      clearTimeout(timer); from.side = true; ui.dragging = true; el.classList.add('sliding');
      try { el.setPointerCapture(from.id); } catch { /* the finger is already up */ }
    }
    if (from.side) { el.style.transform = `translateX(${dx}px)`; el.classList.toggle('far', gone(dx)); return; }
    if (far && from.now) { from.x = e.clientX; from.y = e.clientY; begin(); } else if (far) stop();
  };
  const up = (e) => {
    if (!from || e.pointerId !== from.id) return;
    if (from.side) { const yes = gone(e.clientX - from.x); dropped = Date.now(); stop(); if (yes) away(); return; }
    if (!ghost) return stop();
    place(e.clientX, e.clientY);
    const to = target?.dataset.place, rows = from.rows;
    dropped = Date.now(); stop();
    if (to != null) drop(rows, to);
  };
  const cancel = (e) => { if (e.pointerId === from?.id) stop(); };
  // The page may be drawn anew under the finger, the line with it: the window goes on getting the moves.
  const listen = (yes) => { for (const [type, act] of [['pointermove', move], ['pointerup', up], ['pointercancel', cancel]]) window[yes ? 'addEventListener' : 'removeEventListener'](type, act); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button || from || e.target.closest('.po-qty')) return;
    listen(true);
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, grip: !!e.target.closest('.po-grip') };
    from.now = from.grip || e.pointerType === 'mouse';
    if (!from.now) timer = setTimeout(() => from && begin(), 380);
  });
  // Once a line is held, the finger moves it and not the page.
  el.addEventListener('touchmove', (e) => { if (ghost && e.cancelable) e.preventDefault(); }, { passive: false });
  el.addEventListener('contextmenu', (e) => { if (ghost || from) e.preventDefault(); });
}

/** To whom, and what of it. WhatsApp opens with the words ready and the owner sends; then what was sent can be ticked at once. */
function sendPanel(o, rows, on, mark, all) {
  const s = ui.orderSend, close = () => { over(); render(); }, only = all.find((p) => p.id === s.place);
  if (s.sent) return h('div', { class: 'po-send' }, h('b', {}, s.sent.length === 1 ? 'לסמן את המוצר ששלחת?' : `לסמן את ${s.sent.length} המוצרים ששלחת?`),
    h('div', { class: 'po-acts' }, h('button', { class: 'primary', onclick: () => { over(); mark(s.sent, true); } }, 'סימון'), h('button', { onclick: close }, 'לא עכשיו')));
  // Without places the parts are the message's own headings.
  const part = (x) => (all.length ? x.place ?? '' : x.g.name), left = rows.filter((x) => !on(x.r) && (!only || x.place === only.id));
  const parts = [...new Set(left.map(part))], name = (k) => (all.length ? all.find((p) => p.id === k)?.name ?? 'עוד לא שויכו' : k || 'שונות');
  const list = left.filter((x) => !s.off.includes(part(x))), keys = new Set(list.map((x) => x.r.key));
  const words = 'היי, אשמח להזמין:\n\n' + orderText(o, (r) => keys.has(r.key)), text = encodeURIComponent(words);
  const to = (label, phone, main = false) => h('a', { class: 'po-to' + (main ? ' main' : '') + (list.length ? '' : ' off'), href: list.length ? `https://wa.me/${phone}?text=${text}` : null, target: '_blank', rel: 'noopener', onclick: () => { if (list.length) setTimeout(() => { s.sent = list.map((x) => x.r); render(); }, 400); } }, label);
  const known = [...all.filter((p) => p.phone && p !== only).map((p) => [p.name, p.phone]), ...Object.values(data.people ?? {}).filter((x) => x.kind === 'supplier' && x.phones?.length).map((x) => [x.name, x.phones[0]])]
    .filter(([, phone], n, a) => phone !== only?.phone && a.findIndex((y) => y[1] === phone) === n);
  return h('div', { class: 'po-send' },
    h('div', { class: 'po-line' }, h('b', {}, (list.length === 1 ? 'שליחת מוצר אחד' : `שליחת ${list.length} מוצרים`) + (only ? ` אל ${only.name}` : ' בוואטסאפ')), h('button', { class: 'link', onclick: close }, 'ביטול')),
    parts.length > 1 ? h('div', { class: 'po-pick' }, parts.map((k) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !s.off.includes(k), onchange: (e) => { s.off = e.target.checked ? s.off.filter((x) => x !== k) : [...s.off, k]; render(); } }), name(k)))) : null,
    list.length ? h('div', { class: 'po-words', tabindex: '0', 'aria-label': 'ההודעה שתישלח' }, words) : null,
    h('div', { class: 'po-whom' }, only?.phone ? to('פתיחת וואטסאפ של ' + only.name, only.phone, true) : to('בחירת איש קשר בוואטסאפ', '', true),
      only && !only.phone ? h('button', { onclick: () => { over({ placeForm: { ...only } }); render(); } }, 'שמירת מספר ל' + only.name) : null,
      only ? null : known.map(([n, phone]) => to(n, phone))));
}

/** A new supplier or category, or one that is there. */
function placeForm() {
  const f = ui.placeForm, close = () => { over(); render(); };
  const field = (key, label, hint, attrs = {}) => h('label', {}, label, h('input', { id: 'pl-' + key, type: 'text', value: f[key] ?? '', autocomplete: 'off', oninput: (e) => { f[key] = e.target.value; }, ...attrs }), hint ? h('span', { class: 'muted small' }, hint) : null);
  const pickPhone = async () => {
    try { const [c] = await navigator.contacts.select(['name', 'tel'], { multiple: false }); if (!c) return; f.phone = (c.tel ?? []).map(waPhone).find(Boolean) ?? f.phone; if (!f.name.trim()) f.name = c.name?.[0]?.trim() ?? ''; } catch (e) { f.error = 'אנשי הקשר לא נפתחו: ' + e.message; }
    render();
  };
  const store = () => {
    const name = f.name.trim(), typed = String(f.phone ?? '').trim(), phone = !typed ? '' : /^\d{11,}$/.test(typed) ? typed : waPhone(typed);
    f.error = !name ? 'צריך שם.' : phone === null ? 'מספר הטלפון לא תקין.' : places().some((p) => p.id !== f.id && norm(p.name) === norm(name)) ? 'כבר יש ספק או קטגוריה בשם הזה.' : null;
    if (f.error) return render();
    const id = f.id ?? uid();
    data.orderPlaces = { ...data.orderPlaces, [id]: { name, sells: (f.sells ?? '').trim(), phone, n: f.n ?? Date.now() } };
    if (f.then) put(f.then, id);
    over(); keep();
  };
  const remove = () => {
    if (!confirm(`למחוק את ${f.name}?\n\nהמוצרים שלו יעברו ל"עוד לא שויכו", או למקום אחר שמתאים להם.`)) return;
    data.orderPlaces = { ...data.orderPlaces }; delete data.orderPlaces[f.id];
    data.productPlace = Object.fromEntries(Object.entries(data.productPlace ?? {}).filter(([, to]) => to !== f.id));
    over(); keep();
  };
  return h('div', { class: 'card person-form' }, h('h2', {}, f.id ? 'עריכה' : 'ספק או קטגוריה'),
    f.then?.length ? h('p', { class: 'muted' }, f.then.length === 1 ? `"${f.then[0].name}" יעבור לכאן אחרי השמירה.` : `${f.then.length} מוצרים יעברו לכאן אחרי השמירה.`) : null,
    f.error ? h('div', { class: 'msg error' }, f.error) : null,
    field('name', 'שם', 'שם של ספק, או סוג כמו ירקות.'),
    field('sells', 'אילו מוצרים (לא חובה)', 'למשל: רטבים, שמן, גבינות. מוצר שזה מתאים לו יופיע כאן מראש.'),
    field('phone', 'וואטסאפ לשליחה (לא חובה)', null, { inputmode: 'tel', dir: 'ltr' }),
    'contacts' in navigator && 'ContactsManager' in window ? h('button', { onclick: pickPhone }, 'בחירה מאנשי הקשר') : null,
    h('div', { class: 'people-bar' }, h('button', { class: 'primary', onclick: store }, 'שמירה'), h('button', { onclick: close }, 'ביטול'), f.id ? h('button', { class: 'danger', onclick: remove }, 'מחיקה') : null));
}
