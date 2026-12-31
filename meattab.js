// The meat tab: what the sales report (דוח פריטים from the POS) says was sold, in kilos, against what the invoices say
// was bought, and the same for the buns. The rules of the report itself are in meat.js.

import { purchaseLines } from './credits.js';
import { fmtDate, fmtQty, h, money } from './dom.js';
import { bunGuess, BUNS, bunsPerPack, bunsSold, DELIVERY_COMBOS, dishKey, KINDS, MEAT_V, meatSold, readReport, unreadNotes, xlsxRows } from './meat.js';
import { openFile } from './panel.js';
import { supplierList } from './products.js';
import { data, note, render, ui } from './state.js';
import { save } from './store.js';
import { unzip } from './whatsapp.js';

/** What a bought product is, for the meat tab. The owner's choice (data.meatProducts, by product id) or a guess by its name. */
const MEAT_BUY = { burger: 'בקר להמבורגרים', beef: 'בקר אחר', lamb: 'טלה', chicken: 'חזה עוף', none: 'לא נספר' };
function meatGuess(name) {
  const n = String(name ?? '');
  if (/כנפ|פרגי|שוק|כבד|לבבות|טבעוני|צמחי/.test(n)) return 'none';
  if (/טלה|כבש/.test(n)) return 'lamb';
  if (/חזה|שניצל/.test(n) && !/בקר|הודו/.test(n)) return 'chicken';
  // Whole words only: "פלפל שחור טחון" is not minced beef, and "מזון בקרטון" is not beef.
  const word = (re) => new RegExp(`(^|[^\\u05d0-\\u05ea])(${re})($|[^\\u05d0-\\u05ea])`).test(n);
  if ((word('בשר טחון|בקר טחון|טחון בקר|המבורגר|בורגר|קציצות?') || (word('טחון') && word('בשר|בקר'))) && !/עוף|הודו|פלפל/.test(n)) return 'burger';
  if (word("בקר|אנטריקוט|אסאדו|צלע|פיקניה|שייטל|סינטה|צ'?וריסוס|קבב")) return 'beef';
  return null;
}
/** The bakery whose buns are compared with the dishes sold (אלפראן, as the suppliers' names read it). */
const BAKERY = /אל?פראן|אולפראן/;
/** The meat bought from..to: every product line by its product, with its kind and kilos (a product sold by the unit
 *  counts only once the owner says how many kilos one unit is). */
function meatBought(all, from, to) {
  const { lined } = supplierList(all);
  const { allLines } = purchaseLines({ key: '*', all: true, invs: lined.flatMap((s) => s.invs) });
  const prods = new Map();
  for (const l of allLines) {
    if (!l.date || l.date < from || l.date > to || l.qty == null) continue;
    (prods.get(l.id) ?? prods.set(l.id, { id: l.id, name: l.name, unit: l.unit, lines: [] }).get(l.id)).lines.push(l);
  }
  return [...prods.values()].map((p) => {
    // The bakery's products are buns, not meat: counted in the buns table, never guessed as meat.
    const bakery = p.lines.some((l) => BAKERY.test(l.inv.supplierName ?? ''));
    const set = data.meatProducts?.[p.id], guess = bakery ? null : meatGuess(p.name);
    const kind = set?.kind ?? guess ?? null;
    const perKg = p.unit === 'ק"ג' ? 1 : set?.kgPer ?? null;
    const qty = p.lines.reduce((t, l) => t + l.qty, 0), total = p.lines.reduce((t, l) => t + (l.total ?? 0), 0);
    return { ...p, bakery, kind, set: !!set, guess, qty, total, kg: perKg == null ? null : qty * perKg, sups: [...new Set(p.lines.map((l) => l.inv.supplierName))] };
  }).sort((a, b) => b.total - a.total);
}

async function addSalesReport(file) {
  try {
    const rep = readReport(await xlsxRows(await unzip(file)));
    if (!rep.from || !rep.to) throw new Error('לא נמצא טווח התאריכים בראש הדוח ("טווח תאריכים לדוח")');
    const id = `${rep.from}_${rep.to}_${rep.branch ?? ''}`;
    const old = data.salesReports?.[id], again = !!old;
    (data.salesReports ??= {})[id] = { ...rep, ...(old?.comboSplit ? { comboSplit: old.comboSplit } : {}), id, file: file.name, added: Date.now(), v: MEAT_V };
    ui.meatReport = id; save();
    note(`${again ? 'הדוח עודכן' : 'הדוח נוסף'}: ${fmtDate(rep.from)} – ${fmtDate(rep.to)}, ${rep.items.length} פריטים.`, 'ok');
  } catch (e) { note('לא הצלחתי לקרוא את הדוח: ' + e.message); }
}

/** Buns bought from the bakery against the dishes sold that need one, by kind. Each product counts as the kind the owner
 *  chose (data.bunProducts) or its name says; a pack counts its buns (from its name, or the owner's number). */
function bunsCard(prods, bs, rep, unread) {
  const items = prods.map((p) => {
    const set = data.bunProducts?.[p.id], kind = set?.kind ?? bunGuess(p.name);
    const per = set?.per ?? bunsPerPack(p.name) ?? (p.unit === "יח'" ? 1 : null);
    return { ...p, bunKind: kind, bunSet: !!set, per, buns: per == null ? null : p.qty * per };
  });
  const setBun = (p, kind, per) => { const cur = data.bunProducts?.[p.id]; (data.bunProducts ??= {})[p.id] = { kind, ...((per !== undefined ? per : cur?.per) != null ? { per: per !== undefined ? per : cur.per } : {}) }; save(); render(); };
  const boughtOf = (k) => items.filter((p) => p.bunKind === k && p.buns != null);
  const row = (k) => {
    const ps = boughtOf(k), n = ps.reduce((a, p) => a + p.buns, 0), sold = bs.totals[k], gap = n - sold;
    return h('tr', {}, h('td', {}, h('strong', {}, BUNS[k])), h('td', { class: 'num' }, fmtQty(sold)), h('td', { class: 'num' }, ps.length ? fmtQty(+n.toFixed(1)) : '—'),
      h('td', { class: 'num strong ' + (ps.length && gap < 0 ? 'warn-text' : '') }, ps.length ? (gap > 0 ? '+' : '') + fmtQty(+gap.toFixed(1)) : '—'),
      h('td', { class: 'num' }, ps.length && n > 0 ? Math.round((gap / n) * 100) + '%' : '—'));
  };
  const what = { mini: 'כל מה שנמכר בקציצות 90 גרם: מיני בורגר, בורגרון, ארוחת ילדים', large: 'קציצות 220 ו-330 גרם (טלה בכלל, בקומבו אחת לקציצה), המבורגר שניצל והמבורגר Veggie', ciabatta: 'כל הכריכים (חזה עוף, שניצל)' };
  return h('div', { class: 'card flush scroll' },
    h('div', { class: 'card-head' }, h('strong', {}, `לחמניות: נמכר מול נקנה (אלפראן), ${fmtDate(rep.from)} – ${fmtDate(rep.to)}`)),
    h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'נמכרו מנות עם לחמנייה'), h('th', {}, 'נקנו'), h('th', {}, 'הפרש'), h('th', {}, 'מהקנייה'))),
      h('tbody', {}, ['mini', 'large', 'ciabatta'].map((k) => row(k)))),
    h('p', { class: 'muted small pad' }, ['mini', 'large', 'ciabatta'].map((k) => `${BUNS[k]}: ${what[k]}. `).join(''), 'הפרש = נקנה פחות נמכר.'),
    unread.length ? h('p', { class: 'small pad warn-text' }, unread.length === 1 ? 'תעודת משלוח אחת נקלטה בלי מוצרים, ומה שכתוב בה חסר ב"נקנו". אפשר לפתוח אותה וללחוץ "קרא שוב": ' : `${unread.length} תעודות משלוח נקלטו בלי מוצרים, ומה שכתוב בהן חסר ב"נקנו". אפשר לפתוח כל אחת וללחוץ "קרא שוב": `,
      unread.flatMap((i, n) => [n ? ', ' : '', h('a', { class: 'link', href: '#', 'data-file': '1', onclick: (e) => { e.preventDefault(); openFile(i); } }, `${i.number ?? 'בלי מספר'} (${fmtDate(i.date)})`)])) : null,
    bs.apart.length ? h('p', { class: 'small pad warn-text' }, 'מנות שהכללים לא יודעים איזו לחמנייה הן צריכות, ולא נספרו: ', bs.apart.map((l) => `${l.name} (${fmtQty(l.qty)})`).join(', ')) : null,
    items.length ? h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'מוצר'), h('th', {}, 'נספר בתור'), h('th', {}, 'כמות'), h('th', {}, 'לחמניות ביחידה'), h('th', {}, 'לחמניות'))),
      h('tbody', {}, items.map((p) => h('tr', {},
        h('td', {}, p.name, h('div', { class: 'muted small' }, p.sups.join(', '))),
        h('td', {}, h('select', { onchange: (e) => setBun(p, e.target.value) }, h('option', { value: '' }, 'לא ידוע'), Object.entries(BUNS).map(([k, v]) => h('option', { value: k, selected: p.bunKind === k }, v))),
          !p.bunSet && p.bunKind ? h('div', { class: 'muted small' }, 'ניחוש לפי השם') : null),
        h('td', { class: 'num' }, fmtQty(+p.qty.toFixed(2)) + ' ' + p.unit),
        h('td', { class: 'num' }, h('input', { type: 'number', min: 1, step: 1, class: 'num-in', title: 'כמה לחמניות ביחידה אחת (חבילה)', placeholder: p.per == null ? 'לחמניות ליח\'' : String(p.per), value: data.bunProducts?.[p.id]?.per ?? '',
          onchange: (e) => setBun(p, p.bunKind, +e.target.value > 0 ? +e.target.value : null) })),
        h('td', { class: 'num' }, p.buns != null ? fmtQty(+p.buns.toFixed(1)) : '—'))))) : h('p', { class: 'muted pad' }, 'לא נמצאו בתאריכים האלה מוצרים של אלפראן בחשבוניות ובתעודות משלוח שנקרא בהן פירוט מוצרים.'));
}

export function meatTab(all) {
  const reps = Object.values(data.salesReports ?? {}).sort((a, b) => b.to.localeCompare(a.to) || b.added - a.added);
  const upload = h('label', { class: 'upload-btn' }, '⬆ העלאת דוח פריטים (Excel)',
    h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) addSalesReport(f); } }));
  const intro = h('p', { class: 'muted small' }, 'דוח הפריטים מהקופה (Excel) מתורגם לקילוגרמים של בקר, טלה וחזה עוף לפי המשקל של כל מנה, ומושווה למה שנקנה באותם תאריכים לפי החשבוניות ותעודות המשלוח. צריכה תיאורטית, בלי פחת.');
  if (!reps.length) return h('div', { class: 'card' }, h('h3', {}, 'בשר ועוף: נמכר מול נקנה'), intro, upload);
  const rep = reps.find((r) => r.id === ui.meatReport) ?? reps[0];
  const own = data.dishRules ?? {};
  const sold = meatSold(rep, own);
  const boughtAll = meatBought(all, rep.from, rep.to);
  const bought = boughtAll.filter((p) => !p.bakery);
  const t = sold.totals;

  // The reports kept, newest first; one is shown.
  const pickRow = h('div', { class: 'subtabs' },
    reps.map((r) => h('span', { class: 'subtab' + (r === rep ? ' on' : '') },
      h('button', { class: 'subtab-name', onclick: () => { ui.meatReport = r.id; render(); } }, `${fmtDate(r.from)} – ${fmtDate(r.to)}`, r.branch ? ` · ${r.branch}` : ''),
      r === rep ? h('button', { class: 'subtab-x', title: 'מחיקת הדוח', onclick: () => { if (confirm(`למחוק את דוח הפריטים ${fmtDate(r.from)} – ${fmtDate(r.to)}?`)) { delete data.salesReports[r.id]; ui.meatReport = null; save(); render(); } } }, '×') : null)),
    upload);

  // Sold against bought, by kind.
  const kgOf = (k) => bought.filter((p) => p.kind === k && p.kg != null);
  const sumKg = (ps) => ps.reduce((s, p) => s + p.kg, 0), sumNis = (ps) => ps.reduce((s, p) => s + p.total, 0);
  const row = (label, soldKg, ps, hint) => {
    const kg = sumKg(ps), nis = sumNis(ps), gap = kg - soldKg, perKg = kg > 0 ? nis / kg : null;
    return h('tr', {},
      h('td', {}, h('strong', {}, label), hint ? h('div', { class: 'muted small' }, hint) : null),
      h('td', { class: 'num' }, fmtQty(+soldKg.toFixed(1))),
      h('td', { class: 'num' }, ps.length ? fmtQty(+kg.toFixed(1)) : '—'),
      h('td', { class: 'num strong ' + (!ps.length ? '' : gap < 0 ? 'warn-text' : '') }, ps.length ? (gap > 0 ? '+' : '') + fmtQty(+gap.toFixed(1)) : '—'),
      h('td', { class: 'num' }, ps.length && kg > 0 ? Math.round((gap / kg) * 100) + '%' : '—'),
      h('td', { class: 'num' }, perKg != null ? money(Math.round(gap * perKg)) : '—'));
  };
  const beefAll = [...kgOf('burger'), ...kgOf('beef')];
  const noW = sold.noWeight.filter((l) => l.kind === 'beef').length;
  const compare = h('div', { class: 'card flush scroll' },
    h('div', { class: 'card-head' }, h('strong', {}, `נמכר מול נקנה, ${fmtDate(rep.from)} – ${fmtDate(rep.to)}`)),
    h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'נמכר (ק"ג)'), h('th', {}, 'נקנה (ק"ג)'), h('th', {}, 'הפרש (ק"ג)'), h('th', {}, 'מהקנייה'), h('th', {}, 'שווי ההפרש'))),
      h('tbody', {},
        row('בקר להמבורגרים', t.burgerKg, kgOf('burger'), 'קציצות, בלי טלה'),
        row('בקר אחר', t.beefKg - t.burgerKg, kgOf('beef'), noW ? `${noW} מנות בקר בלי משקל לא נספרו` : null),
        row('סך הכל בקר', t.beefKg, beefAll),
        t.lambKg || kgOf('lamb').length ? row('טלה', t.lambKg, kgOf('lamb')) : null,
        row('חזה עוף', t.chickenKg, kgOf('chicken')))),
    h('p', { class: 'muted small pad' }, 'הפרש = נקנה פחות נמכר. חיובי: נקנה יותר ממה שנמכר (פחת, מלאי שנשאר, מנות גדולות מהמשקל שנקבע). שלילי: נמכר יותר ממה שנקנה (חשבונית חסרה, מלאי מלפני התקופה, או מוצר שלא סווג למטה). שווי ההפרש לפי המחיר הממוצע לק"ג שנקנה, כולל מע"מ.'));

  const tile = (label, value, hint) => h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), hint ? h('div', { class: 'muted small' }, hint) : null);
  const tiles = h('div', { class: 'tiles' },
    tile('קציצות 90 גרם', fmtQty(t.p90)), tile('קציצות 220 גרם', fmtQty(t.p220), t.lambKg ? 'כולל טלה' : null), tile('קציצות 330 גרם', fmtQty(t.p330)),
    t.pOther ? tile('קציצות במשקל אחר', fmtQty(t.pOther)) : null,
    tile('בשר המבורגרים', fmtQty(+t.burgerKg.toFixed(1)) + ' ק"ג', t.lambKg ? `טלה בנפרד: ${fmtQty(+t.lambKg.toFixed(2))} ק"ג` : null),
    tile('סך בקר', fmtQty(+t.beefKg.toFixed(1)) + ' ק"ג'), tile('סך חזה עוף', fmtQty(+t.chickenKg.toFixed(1)) + ' ק"ג'));

  // Dishes the rules do not know, and meat dishes with no weight: each is told what it holds, and kept for next time.
  const define = (l) => {
    const st = (ui.meatDef ??= {})[l.name] ??= { kind: l.kind ?? '', g: '' };
    return h('tr', {},
      h('td', {}, l.name, h('div', { class: 'muted small' }, l.cats.join(' · '))), h('td', { class: 'num' }, fmtQty(l.qty)),
      h('td', {}, h('select', { onchange: (e) => { st.kind = e.target.value; render(); } }, h('option', { value: '' }, 'מה יש במנה?'),
        Object.entries(KINDS).map(([k, v]) => h('option', { value: k, selected: st.kind === k }, v)))),
      h('td', {}, st.kind && st.kind !== 'none' ? h('input', { type: 'number', min: 1, step: 1, class: 'num-in', placeholder: 'גרם למנה', value: st.g, oninput: (e) => { st.g = e.target.value; } }) : null),
      h('td', {}, h('button', { class: 'mini', disabled: !st.kind, onclick: () => {
        if (st.kind !== 'none' && !(+st.g > 0)) { note('צריך לכתוב כמה גרם בשר יש במנה אחת.'); return; }
        (data.dishRules ??= {})[dishKey(l.name)] = st.kind === 'none' ? { kind: 'none' } : { kind: st.kind, g: +st.g };
        delete ui.meatDef[l.name]; save(); render(); } }, 'שמור')));
  };
  const todo = [...sold.unknown, ...sold.noWeight];
  const missing = todo.length ? h('div', { class: 'card flush scroll warn-card' },
    h('div', { class: 'card-head' }, h('strong', {}, `${todo.length} מנות שלא נכנסו לחישוב`)),
    h('p', { class: 'muted small pad' }, sold.unknown.length ? 'מנות שלא מוגדרות בכללים: צריך לדעת אם יש בהן בקר, טלה או חזה עוף, וכמה גרם במנה. ' : '',
      sold.noWeight.length ? 'מנות בקר בלי משקל ידוע: צריך את משקל הבשר במנה אחת. ' : '', 'מה שתגדיר כאן נשמר וישמש גם בדוחות הבאים.'),
    h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'מנה'), h('th', {}, 'נמכרו'), h('th', {}, 'סוג'), h('th', {}, 'גרם למנה'), h('th', {}, ''))),
      h('tbody', {}, todo.map(define)))) : null;

  // The combos of the delivery apps, which the POS reports as one line under one name: the owner says what they were.
  const setSplit = (m, k, n) => {
    const key = dishKey(m.name), r = data.salesReports[rep.id], cur = { ...r.comboSplit?.[key] };
    if (n > 0) cur[k] = n; else delete cur[k];
    r.comboSplit = { ...r.comboSplit, [key]: cur }; save(); render();
  };
  const deliveryCombos = sold.merged.map((m) => h('div', { class: 'card flush scroll' + (m.left ? ' warn-card' : '') },
    h('div', { class: 'card-head' }, h('strong', {}, `${fmtQty(m.qty)} קומבואים מאפליקציות משלוחים`)),
    h('p', { class: 'muted small pad' }, `הקופה מאחדת את כולם לשורה אחת, "${m.name}", גם כשהם מסוגים שונים. כתוב כמה היו מכל סוג, והם ייכנסו לחישוב. אפשר לראות את הסוגים בביקום, בדוח פריטים עם "פצל לימים" או "פצל לשעות".`),
    h('table', { class: 'grid' }, h('tbody', {}, Object.entries(DELIVERY_COMBOS).map(([k, c]) => h('tr', {},
      h('td', {}, c.label, h('div', { class: 'muted small' }, c.hint)),
      h('td', { class: 'num' }, h('input', { type: 'number', min: 0, step: 1, class: 'num-in', 'aria-label': c.label, placeholder: '0', value: rep.comboSplit?.[dishKey(m.name)]?.[k] ?? '',
        onchange: (e) => setSplit(m, k, Math.max(0, Math.round(+e.target.value || 0))) })))))),
    h('p', { class: 'small pad ' + (m.left ? 'warn-text' : 'muted') }, m.left > 0 ? `${fmtQty(m.left)} קומבואים עוד בלי סוג, ולא נספרו בבשר, בעוף ובלחמניות.` : m.left < 0 ? `נכתבו ${fmtQty(-m.left)} יותר ממה שנמכר לפי הדוח.` : 'כל הקומבואים נספרו לפי הסוג שלהם.')));

  // How each dish was counted.
  const ruleText = (l) => l.burger ? `${l.n} × ${l.g} גרם` : l.perDish ? `${fmtQty(l.perDish)} גרם` : '—';
  const counted = sold.lines.filter((l) => !l.unknown && l.kind && l.kind !== 'none' && l.perDish != null);
  const byKind = ['beef', 'lamb', 'chicken'].map((k) => [k, counted.filter((l) => l.kind === k)]).filter(([, ls]) => ls.length);
  const unset = (l) => h('button', { class: 'link small', title: 'חזרה לכלל הקבוע', onclick: () => { delete data.dishRules[dishKey(l.name)]; save(); render(); } }, 'בטל');
  const detail = h('details', { class: 'card flush', open: !!ui.open?.meatDetail, ontoggle: (e) => { (ui.open ??= {}).meatDetail = e.target.open; } },
    h('summary', { class: 'card-head' }, h('strong', {}, 'פירוט החישוב לפי מנה')),
    h('div', { class: 'scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'מנה'), h('th', {}, 'קטגוריה'), h('th', {}, 'נמכרו'), h('th', {}, 'בשר למנה'), h('th', {}, 'ק"ג'))),
      h('tbody', {}, byKind.flatMap(([k, ls]) => [
        h('tr', { class: 'group' }, h('td', { colspan: 4 }, h('strong', {}, KINDS[k])), h('td', { class: 'num strong' }, fmtQty(+ls.reduce((s, l) => s + l.kg, 0).toFixed(2)))),
        ...ls.map((l) => h('tr', {}, h('td', {}, l.name, l.source === 'owner' ? h('span', { class: 'muted small' }, ' · הוגדר על ידך ', unset(l)) : null),
          h('td', { class: 'muted small' }, l.cats.join(' · ')), h('td', { class: 'num' }, fmtQty(l.qty)), h('td', { class: 'num' }, ruleText(l)), h('td', { class: 'num' }, fmtQty(+l.kg.toFixed(2)))))]),
        sold.lines.filter((l) => l.skip).map((l) => h('tr', { class: 'muted' }, h('td', {}, l.name), h('td', { class: 'small' }, l.cats.join(' · ')), h('td', { class: 'num' }, fmtQty(l.qty)), h('td', { colspan: 2 }, l.skip))),
        sold.lines.filter((l) => l.source === 'owner' && l.kind === 'none').map((l) => h('tr', { class: 'muted' }, h('td', {}, l.name, ' ', unset(l)), h('td', {}, ''), h('td', { class: 'num' }, fmtQty(l.qty)), h('td', { colspan: 2 }, 'ללא בשר (הוגדר על ידך)')))))),
    sold.comboCheck ? h('p', { class: 'small pad ' + (sold.comboCheck.parts === sold.comboCheck.inCombos ? 'muted' : 'warn-text') },
      `בדיקה: ${sold.comboCheck.parts} המבורגרים רשומים כפריטים בתוך קומבו, ובקומבו של המסעדה יש ${sold.comboCheck.inCombos} קציצות.`,
      sold.comboCheck.parts === sold.comboCheck.inCombos ? ' מתאים: הם לא נספרו פעמיים.' : ' לא מתאים: כדאי לבדוק את הקומבואים בדוח.') : null);

  // The products bought, and what each counts as. A guess is marked, and fixed with the list.
  const shown = bought.filter((p) => p.kind && (p.kind !== 'none' || p.set));
  const others = bought.filter((p) => !shown.includes(p));
  const setKind = (p, kind, kgPer) => { (data.meatProducts ??= {})[p.id] = { kind, ...(kgPer != null ? { kgPer } : data.meatProducts[p.id]?.kgPer != null ? { kgPer: data.meatProducts[p.id].kgPer } : {}) }; save(); render(); };
  const buys = h('div', { class: 'card flush scroll' },
    h('div', { class: 'card-head' }, h('strong', {}, 'מה נקנה באותם תאריכים')),
    shown.length ? h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'מוצר'), h('th', {}, 'נספר בתור'), h('th', {}, 'כמות'), h('th', {}, 'ק"ג'), h('th', {}, 'סכום'), h('th', {}, 'לק"ג'))),
      h('tbody', {}, shown.map((p) => h('tr', {},
        h('td', {}, p.name, h('div', { class: 'muted small' }, p.sups.join(', '))),
        h('td', {}, h('select', { onchange: (e) => setKind(p, e.target.value) }, Object.entries(MEAT_BUY).map(([k, v]) => h('option', { value: k, selected: p.kind === k }, v))),
          !p.set ? h('div', { class: 'muted small' }, 'ניחוש לפי השם') : null),
        h('td', { class: 'num' }, fmtQty(+p.qty.toFixed(2)) + ' ' + p.unit),
        h('td', { class: 'num' }, p.unit === 'ק"ג' ? fmtQty(+p.qty.toFixed(1)) : h('span', {}, p.kg != null ? fmtQty(+p.kg.toFixed(1)) + ' ' : '',
          h('input', { type: 'number', min: 0, step: 0.01, class: 'num-in', title: 'כמה ק"ג ביחידה אחת', placeholder: 'ק"ג ליח\'', value: data.meatProducts?.[p.id]?.kgPer ?? '',
            onchange: (e) => setKind(p, p.kind, +e.target.value > 0 ? +e.target.value : null) }))),
        h('td', { class: 'num' }, money(Math.round(p.total))),
        h('td', { class: 'num' }, p.kg ? money(Math.round(p.total / p.kg)) : '—'))))) : h('p', { class: 'muted pad' }, 'לא נמצאו בתאריכים האלה מוצרים של בקר, טלה או חזה עוף בחשבוניות שנקרא בהן פירוט מוצרים.'),
    others.length ? h('div', { class: 'pad' }, h('select', { onchange: (e) => { const p = others.find((x) => x.id === e.target.value); if (p) setKind(p, 'beef'); } },
      h('option', { value: '' }, 'מוצר נוסף שהוא בשר...'), others.map((p) => h('option', { value: p.id }, `${p.name} (${p.unit})`)))) : null,
    h('p', { class: 'muted small pad' }, 'רק מוצרים מחשבוניות ותעודות משלוח שנקרא בהן פירוט מוצרים, לפי תאריך המסמך. מוצר שנקנה ביחידות נספר אחרי שכותבים כמה ק"ג ביחידה.'));

  return h('div', {}, pickRow,
    h('p', { class: 'muted small' }, `דוח ${rep.file ?? ''}${rep.made ? `, הופק ${rep.made}` : ''}. ${rep.items.length} פריטים.`),
    compare, bunsCard(boughtAll.filter((p) => p.bakery), bunsSold(sold), rep, unreadNotes(all, (n) => BAKERY.test(n), rep.from, rep.to)), tiles, ...deliveryCombos, missing, buys, detail);
}
