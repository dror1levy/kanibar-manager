// A list of products in a note of the people tab (an order, what is missing): its groups and lines, and the words sent to a supplier.
// The phone's summary brings it ready in `list`; for a note from before that it is worked out here from the message's own lines.

const UNIT = '(?:ק["״\'׳]?ג|קילו|קג|גרם|ליטר|ל\'|יח\'?|יחידות|יחידה|ארגזים|ארגז|קרטונים|קרטון|שקים|שק|שקיות|שקית|דליים|דלי|פחים|פח|חבילות|חבילה|בקבוקים|בקבוק|תבניות|תבנית|מגשים|מגש|קופסאות|קופסה|צנצנות|גלילים|גליל)';
const NUMBER = '\\d+(?:[.,/]\\d+)?';
const AFTER = new RegExp(`^(.+?)\\s+((?:x\\s*)?${NUMBER}\\s*${UNIT}?|${UNIT})$`);
const BEFORE = new RegExp(`^(${NUMBER}\\s*${UNIT}|${NUMBER})\\s+(.+)$`);
const AMOUNT = new RegExp(`^(?:x\\s*)?${NUMBER}\\s*${UNIT}?$`);
const HELLO = /^(היי|הי|שלום|בוקר טוב|ערב טוב|צהריים טובים|אהלן|תודה|תודה רבה|בבקשה)(\s+[א-ת]+)?[\s!.,:)]*$/;
const ORDER = /^(להזמין|להביא|לקנות|לרכוש|צריך|חסר|חסרים|הזמנה|הזמנת|רשימת|מוצרים)(?=[\s:]|$)/;
const NAMES = /^(חסר|חסרים|הזמנה|הזמנת|רשימת|רשימה|מוצרים)(?=\s|$)/;
const bare = (l) => l.replace(/^[-–•●▪*·✓☐]+\s+/, '').replace(/^\d+[.)]\s+/, '').trim();

function product(line, group) {
  const [, first, note = ''] = /^(.*?)(?:\s+[-–]+\s*|\s*[-–]+\s+)(.+)$/.exec(line) ?? [null, line];
  const amount = AMOUNT.test(note) ? note : '';
  const m = amount ? null : AFTER.exec(first), b = amount || m ? null : BEFORE.exec(first);
  return { group, name: m?.[1] ?? b?.[2] ?? first, amount: amount || (m?.[2] ?? b?.[1] ?? ''), note: amount ? '' : note };
}

/** A message written one product to a line, some of the lines headings: {title, list}, or null when it is not such a list. */
export function readLines(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim());
  const full = lines.filter((l) => l && !HELLO.test(l));
  if (full.length < 4 || full.filter((l) => l.length > 60).length > full.length / 4) return null;
  const marked = (l) => /:$/.test(l) || /^([*_]).+\1:?$/.test(l);
  const byMark = lines.some(marked);
  const heads = (l, i) => (byMark ? marked(l) : l.length <= 30 && !/\d/.test(l) && !/\s[-–]|[-–]\s/.test(l) && !lines[i - 1] && !!lines[i + 1] && lines.slice(i + 1).includes(''));
  // Groups by blank lines alone: the last one has no blank line after it, so it is known by those before it.
  const blocks = !byMark && lines.some((l, i) => l && heads(l, i));
  let title = '', group = '';
  const list = [];
  lines.forEach((l, i) => {
    if (!l || HELLO.test(l)) return;
    const word = l.length <= 30 && !/\d/.test(l) && !/\s[-–]|[-–]\s/.test(l);
    const name = l.replace(/^[*_]+|[*_:\s]+$/g, '');
    if (!list.length && !title && !group) {
      // The first line names the whole list when it says so, or when a heading or an empty line comes right after it.
      const next = lines.findIndex((x, n) => n > i && x);
      if (next > 0 && !/\d/.test(l) && (NAMES.test(name) || next > i + 1 || heads(lines[next], next))) { title = name; return; }
    }
    const first = title && !list.length && !group;
    if (heads(l, i) || (blocks && word && !!lines[i + 1] && (first || !lines[i - 1]))) group = name;
    else list.push(product(bare(l), group));
  });
  return list.length >= 4 ? { title, list } : null;
}

/** A note that holds the products in one sentence: "להזמין קמח, אורז 3, ...". */
export function readSentence(text) {
  const t = String(text ?? '').trim();
  if (!ORDER.test(t)) return null;
  const cut = t.indexOf(':'), title = cut > 0 && cut < 60 ? t.slice(0, cut) : '';
  const rest = title ? t.slice(cut + 1) : t.replace(/^(להזמין|להביא|לקנות|לרכוש|צריך|חסרים|חסר|הזמנת|הזמנה)\s+/, '');
  const parts = rest.split(/,\s+|\n/).map((x) => x.trim().replace(/\.$/, '')).filter(Boolean);
  if (parts.length < 3 || parts.some((x) => x.length > 45)) return null;
  return { title, list: parts.map((x) => product(x, '')) };
}

const memo = new WeakMap();
/** The products of a note, or null: {title, count, groups: [{name, rows: [{key, name, amount, note}]}]}. `key` marks a line that was ticked. */
export function orderOf(i) {
  if (!memo.has(i)) memo.set(i, work(i));
  return memo.get(i);
}
function work(i) {
  let title = '', list = i.list;
  if (!(list?.length >= 2)) {
    if (i.type !== 'open') return null;
    const read = (i.from ?? []).map((m) => readLines(m.text)).filter(Boolean);
    const got = read.length ? { title: read[0].title, list: read.flatMap((r) => r.list) } : readSentence(i.text);
    if (!got) return null;
    ({ title, list } = got);
  }
  const groups = new Map(), seen = new Map();
  for (const x of list) {
    const n = (seen.get(x.name) ?? 0) + 1, g = x.group || '';
    seen.set(x.name, n);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ key: n > 1 ? `${x.name}#${n}` : x.name, name: x.name, amount: x.amount ?? '', note: x.note ?? '' });
  }
  return { title: title || (i.list || i.text.length <= 50 ? i.text : 'רשימת מוצרים'), count: list.length, groups: [...groups].map(([name, rows]) => ({ name, rows })) };
}

/** The lines of an order as text for a message, those that `take` lets through. */
export function orderText(order, take = () => true) {
  return order.groups.map((g) => ({ name: g.name, rows: g.rows.filter((r) => take(r, g)) })).filter((g) => g.rows.length)
    .map((g) => [g.name ? `*${g.name}*` : null, ...g.rows.map((r) => r.name + (r.amount ? ` ${r.amount}` : '') + (r.note ? ` (${r.note})` : ''))].filter(Boolean).join('\n')).join('\n\n');
}
