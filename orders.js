// A list of products in a note of the people tab (an order, what is missing): its groups and lines, and the words sent to a supplier.
// The phone's summary brings it ready in `list`; for a note from before that it is worked out here from the message's own lines.

const UNIT = '(?:ק["״\'׳]?ג|קילו|קג|גרם|ליטר|ל\'|יח\'?|יחידות|יחידה|ארגזים|ארגז|קרטונים|קרטון|שקים|שק|שקיות|שקית|דליים|דלי|פחים|פח|חבילות|חבילה|בקבוקים|בקבוק|תבניות|תבנית|מגשים|מגש|קופסאות|קופסה|צנצנות|גלילים|גליל)';
const NUMBER = '\\d+(?:[.,/]\\d+)?';
const AFTER = new RegExp(`^(.+?)\\s+((?:x\\s*)?${NUMBER}\\s*${UNIT}?|${UNIT}(?:\\s+${NUMBER})?)$`);
const BEFORE = new RegExp(`^(${NUMBER}\\s*${UNIT}|${NUMBER})\\s+(.+)$`);
const AMOUNT = new RegExp(`^(?:x\\s*)?${NUMBER}\\s*${UNIT}?$`);
/** An amount at the head of a product's note, "2 ארגזים גדולים": it goes to the amount. */
const LEADS = new RegExp(`^(${NUMBER}(?:\\s*${UNIT})?)(?:[\\s,]+(.*))?$`);
const HELLO = /^(היי|הי|שלום|בוקר טוב|ערב טוב|צהריים טובים|אהלן|תודה|תודה רבה|בבקשה)(\s+[א-ת]+)?[\s!.,:)]*$/;
const ORDER = /^(להזמין|להביא|לקנות|לרכוש|צריך|חסר|חסרים|חוסרים|הזמנה|הזמנת|רשימת|מוצרים)(?=[\s:]|$)/;
const NAMES = /^(חסר|חסרים|חוסרים|הזמנה|הזמנת|רשימת|רשימה|מוצרים)(?=\s|$)/;
/** A heading that came as if it were a product. */
const titled = (x) => !x.amount && !x.note && /^(חסר|חסרים|חוסרים|הזמנה|רשימה|מוצרים|(מוצרים|רשימת) (חסרים|חוסרים))$/.test(seen(x.name).replace(/[*_:\s]+$/, '').trim());
const BULLET = /^[-–•●▪*·✓☐]\s+/;
/** Without the characters that cannot be seen: WhatsApp puts some before a word, and the same product must have one name. */
const seen = (text) => String(text ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, '');
const isWord = (l) => l.length <= 30 && !/\d/.test(l) && !/\s[-–]|[-–]\s/.test(l);
const bare = (l) => l.replace(/^[-–•●▪*·✓☐]+\s+/, '').replace(/^\d+[.)]\s+/, '').trim();

function product(line, group) {
  const [, first, note = ''] = /^(.*?)(?:\s+[-–]+\s*|\s*[-–]+\s+)(.+)$/.exec(line) ?? [null, line];
  const amount = AMOUNT.test(note) ? note : '';
  const m = amount ? null : AFTER.exec(first), b = amount || m ? null : BEFORE.exec(first);
  return { group, name: m?.[1] ?? b?.[2] ?? first, amount: amount || (m?.[2] ?? b?.[1] ?? ''), note: amount ? '' : note };
}

/** A message written one product to a line, some of the lines headings: {title, list, guess}, or null when it is not such a list. */
export function readLines(text) {
  const lines = seen(text).split('\n').map((l) => l.trim());
  const full = lines.filter((l) => l && !HELLO.test(l));
  if (full.length < 4 || full.filter((l) => l.length > 60).length > full.length / 4) return null;
  const marked = (l) => /:$/.test(l) || /^([*_]).+\1:?$/.test(l);
  // Products with a mark before each: what has none is a heading, whatever the empty lines.
  const byBullet = lines.filter((l) => BULLET.test(l)).length >= Math.max(3, full.length / 2);
  const byMark = !byBullet && lines.some(marked);
  // Headings with an empty line on both sides; when most lines stand like that, it is only how the list was spaced.
  const alone = (i) => !!lines[i] && !lines[i - 1] && !lines[i + 1], apart = lines.filter((l, i) => alone(i) && !HELLO.test(l)).length;
  const byGap = !byBullet && !byMark && apart >= 2 && apart < full.length / 2;
  const heads = (l, i) => (byBullet ? !BULLET.test(l) && l.length <= 40 : byGap ? alone(i) && isWord(l) && i < lines.length - 1 : byMark ? marked(l) : isWord(l) && !lines[i - 1] && !!lines[i + 1] && lines.slice(i + 1).includes(''));
  // Groups by blank lines alone: the last one has no blank line after it, so it is known by those before it.
  const blocks = !byBullet && !byMark && !byGap && lines.some((l, i) => l && !HELLO.test(l) && heads(l, i));
  let title = '', group = '', headed = false, dropped = false;
  const list = [];
  lines.forEach((l, i) => {
    if (!l || HELLO.test(l)) return;
    const name = l.replace(/^[*_]+|[*_:\s]+$/g, '');
    if (!list.length && !title && !group) {
      // The first line names the whole list when it says so, or when a heading or an empty line comes right after it.
      const next = lines.findIndex((x, n) => n > i && x);
      if (next > 0 && !/\d/.test(l) && !BULLET.test(l) && (NAMES.test(name) || (next > i + 1 && !byBullet && !byGap && apart < full.length / 2) || heads(lines[next], next))) { title = name; dropped = !NAMES.test(name); return; }
    }
    const first = title && !list.length && !group;
    // Right after a heading of its own comes a product, also one that stands alone.
    if ((heads(l, i) && !(byGap && headed)) || (blocks && isWord(l) && !!lines[i + 1] && (first || !lines[i - 1]))) { group = name; headed = true; }
    else { list.push(product(bare(l), group)); headed = false; }
  });
  if (list.length < 4) return null;
  // A guess: divided by empty lines alone, a first line taken for a title by its place, or not as many products as lines with a mark.
  const guess = byBullet ? list.length !== lines.filter((l) => BULLET.test(l) && !HELLO.test(l)).length : !byMark && (!!group || dropped);
  return { title, list, guess };
}

/** A note that holds the products in one sentence: "להזמין קמח, אורז 3, ...". */
export function readSentence(text) {
  const t = seen(text).trim();
  if (!ORDER.test(t)) return null;
  const cut = t.indexOf(':'), title = cut > 0 && cut < 60 ? t.slice(0, cut) : '';
  const rest = title ? t.slice(cut + 1) : t.replace(/^(להזמין|להביא|לקנות|לרכוש|צריך|חוסרים|חסרים|חסר|הזמנת|הזמנה)\s+/, '');
  const parts = rest.split(/,\s+|\n/).map((x) => x.trim().replace(/\.$/, '')).filter(Boolean);
  if (parts.length < 3 || parts.some((x) => x.length > 45)) return null;
  return { title, list: parts.map((x) => product(x, '')) };
}

/**
 * Several orders as one list. `list`: [{ref, by, o}], the newest first; `take(ref, r)`: whether a line still belongs. The same product asked for
 * in two of them, by the same words, is one line, with all its `parts` [{ref, r}] and who asked (`by`). Its amount is the one the owner
 * set, or else the newest that was asked. In the same shape as orderOf.
 */
export function together(list, take = () => true) {
  const groups = new Map(), found = new Map();
  for (const { ref, by, o } of list) for (const g of o.groups) for (const r of g.rows.filter((x) => take(ref, x))) {
    const words = [r.name, r.was].filter(Boolean).map(forms);
    const hit = words.map((w) => found.get(w)).find((x) => x && !x.parts.some((p) => p.ref === ref));
    const row = hit ?? { key: '', parts: [] };
    if (!hit) { if (!groups.has(g.name)) groups.set(g.name, []); groups.get(g.name).push(row); }
    row.parts.push({ ref, r, by });
    for (const w of words) if (!found.has(w)) found.set(w, row);
  }
  const rows = (all) => all.map((row) => {
    const { parts } = row, first = parts[0].r, set = parts.find((p) => p.r.amount !== p.r.asked)?.r, said = parts.filter((p) => p.r.asked), a = set ?? said[0]?.r ?? first;
    const name = parts.find((p) => p.r.was)?.r ?? first;
    return Object.assign(row, { key: `${parts[0].ref}/${first.key}`, name: name.name, was: name.was, amount: a.amount, asked: said[0]?.r.asked ?? '', note: [...new Set(parts.map((p) => p.r.note).filter(Boolean))].join(', '),
      by: parts.map((p) => p.by + (said.length > 1 && p.r.asked ? ` (${p.r.asked})` : '')).join(', ') });
  });
  const out = [...groups].map(([name, all]) => ({ name, rows: rows(all) }));
  return { doubt: list.some((x) => x.o.doubt), count: out.reduce((n, g) => n + g.rows.length, 0), groups: out,
    off: list.flatMap(({ ref, by, o }) => (o.off ?? []).map((r) => ({ ...r, key: `${ref}/${r.key}`, by, parts: [{ ref, r }] }))) };
}

/** Where the phone cuts a long message (People.kept). */
const CUT = 1500;
const memo = new WeakMap();
/** The products of a note, or null: {title, doubt, count, groups: [{name, rows: [{key, name, amount, note}]}]}. `key` marks a line that was ticked. */
export function orderOf(i) {
  if (!memo.has(i)) memo.set(i, work(i));
  return memo.get(i);
}
function work(i) {
  if (i.type !== 'open' && !i.list) return null;
  const from = i.from ?? [], read = from.map((m) => readLines(m.text)).filter(Boolean);
  const lines = read.length ? { title: read[0].title, list: read.flatMap((r) => r.list).filter((x) => !titled(x)), guess: read.some((r) => r.guess) || from.some((m) => m.text?.length >= CUT) } : null;
  // Gemini's list is checked against the message: when the number of products differs, the message's own lines win if they are clear.
  const given = i.list?.filter((x) => !titled(x));
  const own = given?.length >= 2 ? { title: '', list: given, guess: !!lines && lines.list.length !== given.length } : null;
  const got = own && !(own.guess && !lines.guess) ? own : lines ?? readSentence(i.text);
  if (!got) return null;
  const { title } = got;
  // An amount that came in another message is only in the note's own words.
  const told = got === lines ? readSentence(i.text)?.list ?? [] : [];
  const list = got.list.map((x) => ({ ...x, name: seen(x.name).trim(), group: seen(x.group).trim() })).map((x) => {
    const amount = x.amount || told.find((y) => y.name === x.name)?.amount || '';
    const [, lead, rest] = x.amount ? [] : LEADS.exec(x.note ?? '') ?? [];
    if (lead) return { ...x, amount: lead, note: rest ?? '' };
    return { ...x, amount: !x.amount && x.note?.includes(amount) ? '' : amount };
  });
  const groups = new Map(), times = new Map();
  for (const x of list) {
    const n = (times.get(x.name) ?? 0) + 1, g = x.group || '';
    times.set(x.name, n);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ key: n > 1 ? `${x.name}#${n}` : x.name, name: x.name, amount: x.amount ?? '', note: x.note ?? '' });
  }
  return { doubt: !!got.guess, title: title || (i.list || i.text.length <= 50 ? i.text : 'רשימת מוצרים'), count: list.length, groups: [...groups].map(([name, rows]) => ({ name, rows })) };
}

/** An order with the names the owner gave its products (`names`: key -> name). `was`: how the message has it. The keys stay, and with them the ticks. */
export function named(order, names) {
  if (!names || !Object.keys(names).length) return order;
  return { ...order, groups: order.groups.map((g) => ({ ...g, rows: g.rows.map((r) => (names[r.key] ? { ...r, name: names[r.key], was: r.name } : r)) })) };
}

/** An order with the amounts the owner set (`amounts`: key -> amount, '' for none). `asked`: what the message says. The rows are always copies. */
export function counted(order, amounts) {
  return { ...order, groups: order.groups.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, asked: r.amount, amount: amounts?.[r.key] ?? r.amount })) })) };
}

const WORDS = { חצי: 0.5, רבע: 0.25, אחד: 1, אחת: 1, שני: 2, שתי: 2, שניים: 2, שתיים: 2, שלושה: 3, שלוש: 3, ארבעה: 4, ארבע: 4, חמישה: 5, חמש: 5 };
const HEAD = new RegExp(`^(?:x\\s*)?(${NUMBER})(?![\\d/]|\\s*[-–])\\s*(.*)$`), TAIL = new RegExp(`^(\\D+?)\\s+(${NUMBER})$`), ONE = new RegExp(`^${UNIT}$`);
/** An amount as a number and what it counts: "2 דליים" -> {n: '2', unit: 'דליים'}. "קרטון" is one. What is not a number ("3-4", "הרבה") stays whole in `n`. */
export function quantity(text) {
  const t = String(text ?? '').trim(), [first, ...rest] = t.split(/\s+/);
  const head = HEAD.exec(t), tail = head ? null : TAIL.exec(t);
  if (head) return { n: head[1], unit: head[2] };
  if (tail) return { n: tail[2], unit: tail[1] };
  if (WORDS[first]) return { n: String(WORDS[first]), unit: rest.join(' ') };
  return ONE.test(t) ? { n: '1', unit: t } : { n: t, unit: '' };
}
/** The next whole number up or down; '' under one. */
export function stepped(n, by) {
  const [a, b] = String(n).replace(',', '.').split('/').map(Number), now = (b ? a / b : a) || 0;
  const next = by > 0 ? Math.floor(now) + 1 : Math.ceil(now) - 1;
  return next > 0 ? String(next) : '';
}

/** The order without the products taken off it (`gone`: key -> 1), and those that were: {...order, count, groups, off}. */
export function without(order, gone) {
  if (!gone || !Object.keys(gone).length) return { ...order, off: [] };
  const groups = order.groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !gone[r.key]) })).filter((g) => g.rows.length);
  return { ...order, groups, count: groups.reduce((n, g) => n + g.rows.length, 0), off: order.groups.flatMap((g) => g.rows).filter((r) => gone[r.key]) };
}

/** The lines of an order as text for a message, those that `take` lets through; with headings when there is more than one. */
export function orderText(order, take = () => true) {
  const groups = order.groups.map((g) => ({ name: g.name, rows: g.rows.filter((r) => take(r, g)) })).filter((g) => g.rows.length);
  return groups.map((g) => [g.name && groups.length > 1 ? `*${g.name}*` : null, ...g.rows.map((r) => r.name + (r.amount ? ` ${r.amount}` : '') + (r.note ? ` (${r.note})` : ''))].filter(Boolean).join('\n')).join('\n\n');
}

/** A Hebrew word down to what its forms share: לחמניות, לחמנייה -> לחמנ. Enough for telling kinds of products, no more. */
const FINAL = { ם: 'מ', ן: 'נ', ץ: 'צ', ף: 'פ', ך: 'כ' };
const root = (w) => w.replace(/["'״׳]/g, '').replace(/(ייה|יות|ות|ים|יה|ה|(?<=.{4})ת)$/, '').replace(/[םןץףך]/g, (c) => FINAL[c]).replace(/(?<=.)ו/g, '');
const roots = (text) => String(text ?? '').split(/[\s,/.()\-–]+/).filter((w) => w && !/^(מוצר|מוצרי|מוצרים|סוגי|כל|של|עם|בלי|או|שונות)$/.test(w)).map((w) => root(w.replace(/^ו(?=.{4})/, ''))).filter((w) => w.length >= 2);
const alike = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
/** The same product, for one line of two: the same words in any form and order, and nothing left out, a number too. */
const forms = (text) => String(text).split(/[\s,/.()\-–]+/).filter(Boolean).map(root).sort().join(' ');
/** Where the owner put the same product written a little differently: עגבנייה and עגבניות, or the words in another order. Every word counts. */
const sameWords = (text) => [...new Set(roots(text))].sort().join(' ');
const keptAlike = (name, kept) => {
  const words = sameWords(name), to = words ? new Set(Object.keys(kept ?? {}).filter((k) => sameWords(k) === words).map((k) => kept[k])) : null;
  return to?.size === 1 ? [...to][0] : undefined;
};
/**
 * Under which supplier or category a product goes: where the owner put it, or else the one whose kinds of products its name says,
 * and then the one its heading in the message says. null when none. `key`: the product's name in `kept`; '' there is none, by his choice.
 */
export function placeOf(name, heading, places, kept, key) {
  const own = kept?.[key] ?? keptAlike(name, kept);
  if (own === '') return null;
  if (own && places.some((p) => p.id === own)) return own;
  for (const words of [roots(name), roots(heading)]) {
    const hit = places.find((p) => roots(p.sells || p.name).some((k) => words.some((w) => alike(k, w))));
    if (hit) return hit.id;
  }
  return null;
}
