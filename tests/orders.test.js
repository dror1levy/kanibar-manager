// The ways people write a list of products, with invented products: deno test --allow-read tests/
// A way of writing that came out wrong on real data joins here, its shape kept and its words replaced.
import { counted, named, orderOf, orderText, placeOf, readLines, quantity, readSentence, stepped, together, without } from '../orders.js';

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
/** heading -> how many products are under it */
const sizes = (r) => { const out = {}; for (const x of r.list) out[x.group] = (out[x.group] ?? 0) + 1; return out; };
const HEADS = { שתייה: 6, רטבים: 5, מקרר: 9, לחמניות: 2, ניקיון: 7 };
const some = (n, mark = '') => Array.from({ length: n }, (_, k) => mark + ['אננס', 'מלח ים – גס', 'חרדל', 'סודה - גדולה', 'קולה 6'][k % 5]).join('\n');
const written = (title, gap, mark) => title + Object.entries(HEADS).map(([head, n]) => head + gap + some(n, mark)).join('\n\n');

Deno.test('a star before each product, headings with nothing, empty lines around them (29 products, 2026-12-26)', () => {
  for (const title of ['מוצרים חסרים למסעדה\n\n', 'רשימה למחר\n\n', '', 'היי\n\n']) {
    const r = readLines(written(title, '\n\n', '* '));
    same([r.list.length, sizes(r), r.guess], [29, HEADS, false]);
  }
  const r = readLines(written('מוצרים חסרים למסעדה\n\n', '\n\n', '* '));
  same([r.title, r.list[1]], ['מוצרים חסרים למסעדה', { group: 'שתייה', name: 'מלח ים', amount: '', note: 'גס' }]);
});
Deno.test('other marks before a product', () => { for (const mark of ['- ', '• ', '– ']) same(sizes(readLines(written('חסרים\n', '\n', mark))), HEADS); });
Deno.test('headings with a colon or in stars', () => {
  const r = readLines('חסרים\n\nירקות:\nעגבניות 2 ארגזים\nחסה\n\nרטבים:\nמיונז 2 דליים - הגדול\nחרדל\nתודה');
  same([sizes(r), r.guess, r.list[0].amount, r.list[2].note], [{ ירקות: 2, רטבים: 2 }, false, '2 ארגזים', 'הגדול']);
  same(sizes(readLines('*ירקות*\nעגבניות\nחסה\n*רטבים*\nמיונז\nחרדל')), { ירקות: 2, רטבים: 2 });
});
Deno.test('divided by empty lines alone: divided, and said to be a guess', () => {
  for (const gap of ['\n', '\n\n']) { const r = readLines(written('מוצרים חסרים\n\n', gap, '')); same([sizes(r), r.guess], [HEADS, true]); }
});
Deno.test('no headings: no product is taken for one, and none is lost', () => {
  same(readLines('חסרים\nעגבניות\nחסה\nמיונז\nחרדל').guess, false);
  const r = readLines('עגבניות\n\nחסה\n\nמיונז\n\nחרדל\n\nסבון');
  same([r.title, r.list.map((x) => x.name)], ['', ['עגבניות', 'חסה', 'מיונז', 'חרדל', 'סבון']]);
});
Deno.test('amounts', () => {
  const r = readSentence('להזמין מוצרלה קרטון 1, קמח שק, אורז 3, 2 ק"ג לימון, סודה x4');
  same(r.list.map((x) => [x.name, x.amount]), [['מוצרלה', 'קרטון 1'], ['קמח', 'שק'], ['אורז', '3'], ['לימון', '2 ק"ג'], ['סודה', 'x4']]);
});
Deno.test('what is not a list', () => {
  same(readLines('היי\nאני לא יכול להגיע ביום ראשון בגלל שיש לי משהו חשוב שקשור לבית\nאפשר מחר?'), null);
  same(readSentence('להחליף מקרר בסניף'), null);
  same(orderOf({ type: 'info', text: 'להזמין א, ב, ג', from: [] }), null);
});
Deno.test("Gemini's list is checked against the message", () => {
  const text = written('חסרים\n\n', '\n\n', '* '), list = (n) => Array.from({ length: n }, (_, k) => ({ group: 'א', name: 'מוצר ' + k, amount: '', note: '' }));
  const note = (n, words) => ({ type: 'open', text: 'חסרים', list: list(n), from: [{ text: words }] });
  same([orderOf(note(29, text)).groups.length, orderOf(note(29, text)).doubt], [1, false]);
  same([orderOf(note(31, text)).count, orderOf(note(31, text)).groups.length, orderOf(note(31, text)).doubt], [29, 5, false]);
  same([orderOf(note(5, written('חסרים\n\n', '\n', ''))).count, orderOf(note(5, written('חסרים\n\n', '\n', ''))).doubt], [5, true]);
  same(orderOf(note(5, 'הקלטה בלי שורות')).doubt, false);
});
Deno.test('a product written twice is ticked by itself, and the words to send', () => {
  const o = orderOf({ type: 'open', text: 'להזמין חסה, לימון 2, חסה', from: [] });
  same([o.groups[0].rows.map((r) => r.key), orderText(o, (r) => r.key !== 'חסה')], [['חסה', 'לימון', 'חסה#2'], 'לימון 2\nחסה']);
});
Deno.test('where a product goes: where it was put, then by its name, then by its heading', () => {
  const places = [{ id: 'a', name: 'המאפייה', sells: "לחמניות/ג'בטות" }, { id: 'b', name: 'הקצב', sells: 'מוצרי בשר' }, { id: 'c', name: 'המכולת', sells: 'רטבים/שמן/גבינות' }, { id: 'd', name: 'ירקות', sells: '' }];
  const at = (name, heading = '', kept = {}) => placeOf(name, heading, places, kept, name);
  same(['לחמנייה קטנה', "ג'בטה", 'בשר טחון', 'רוטב שום', 'שמן זית', 'גבינת גאודה', 'גבינה צהובה'].map((x) => at(x)), ['a', 'a', 'b', 'c', 'c', 'c', 'c']);
  same(['שמנת לבישול', 'מפיות', 'סודה'].map((x) => at(x)), [null, null, null]);
  same([at('חסה', 'ירקות'), at('חסה', 'ירקות', { חסה: 'b' }), at('בשר טחון', '', { 'בשר טחון': '' }), at('חסה', 'ירקות', { חסה: 'נמחק' })], ['d', 'b', null, 'd']);
});
Deno.test('an amount said in another message is taken from the note', () => {
  const o = orderOf({ type: 'open', text: 'להזמין קמח 2, שמן קרטון, אורז 3, סודה', from: [{ text: 'קמח 2\nשמן\nאורז 3\nסודה' }, { text: 'שמן קרטון' }] });
  same(o.groups[0].rows.map((r) => r.amount), ['2', 'קרטון', '3', '']);
});
Deno.test('a product taken off the list is out of the counts and the words', () => {
  const o = orderOf({ type: 'open', text: 'להזמין חסה, לימון 2, מלח', from: [] }), now = without(o, { לימון: 1 });
  same([now.count, now.off.map((r) => r.name), orderText(now), o.count], [2, ['לימון'], 'חסה\nמלח', 3]);
  same(without(o, { חסה: 1, לימון: 1, מלח: 1 }).count, 0);
});
Deno.test('characters that cannot be seen do not make another product, and an amount is not said twice', () => {
  const o = orderOf({ type: 'open', text: 'להזמין אננס קרטון, חסה, מלח, סודה', from: [{ text: 'חסרים\n* \u2060אננס – קרטון גדול\n* \u200fחסה\n* מלח\n* סודה' }] });
  same(o.groups[0].rows.slice(0, 2).map((r) => [r.key, r.amount, r.note]), [['אננס', '', 'קרטון גדול'], ['חסה', '', '']]);
});
Deno.test('a product with another name keeps its key, and is sent by the new one', () => {
  const o = orderOf({ type: 'open', text: 'להזמין חסה, לימון 2, מלח', from: [] }), now = named(o, { לימון: 'לימון פרסי', חסה: '' });
  same(now.groups[0].rows.map((r) => [r.key, r.name, r.was ?? '']), [['חסה', 'חסה', ''], ['לימון', 'לימון פרסי', 'לימון'], ['מלח', 'מלח', '']]);
  same(orderText(now), 'חסה\nלימון פרסי 2\nמלח');
  same(without(now, { לימון: 1 }).off.map((r) => r.name), ['לימון פרסי']);
  same(o.groups[0].rows[1].name, 'לימון');
});
Deno.test('a product put somewhere goes there next time, also written a little differently', () => {
  const places = [{ id: 'a', name: 'ראשון', sells: '' }, { id: 'b', name: 'שני', sells: 'גבינות' }], kept = { 'עגבניות שרי': 'a', 'גבינה צהובה': 'a', 'סודה': '', 'כוס גדולה': 'a', 'כוסות גדולות': 'b' };
  const at = (name) => placeOf(name, '', places, kept, name);
  same(['עגבניות שרי', 'עגבנייה שרי', 'שרי עגבניות', 'גבינות צהובות'].map(at), ['a', 'a', 'a', 'a']);
  same(['עגבניות', 'עגבניות שרי צהובות', 'גבינה לבנה', 'סודה', 'כוסות גדולה'].map(at), [null, null, 'b', null, null]);
});
Deno.test('an amount is parted into a number and a unit, and goes up and down', () => {
  const q = (t) => { const { n, unit } = quantity(t); return [n, unit]; };
  same(['2 דליים', 'קרטון 1', 'קרטון', '10', 'x4', '2 ק"ג', 'חצי קילו', '1.5 ליטר', '1/2 שק', '3-4', 'הרבה', ''].map(q),
    [['2', 'דליים'], ['1', 'קרטון'], ['1', 'קרטון'], ['10', ''], ['4', ''], ['2', 'ק"ג'], ['0.5', 'קילו'], ['1.5', 'ליטר'], ['1/2', 'שק'], ['3-4', ''], ['הרבה', ''], ['', '']]);
  same([['', 1], ['2', 1], ['2', -1], ['1', -1], ['0.5', 1], ['1/2', -1], ['1,5', -1], ['הרבה', 1], ['', -1]].map(([n, by]) => stepped(n, by)), ['1', '3', '1', '', '1', '', '1', '1', '']);
});
Deno.test('an amount the owner set is what is sent, and the message keeps its own', () => {
  const i = { type: 'open', text: 'להזמין חסה, לימון 2, מלח', from: [] }, now = counted(orderOf(i), { לימון: '5 ארגזים', חסה: '1' });
  same(now.groups[0].rows.map((r) => [r.amount, r.asked]), [['1', ''], ['5 ארגזים', '2'], ['', '']]);
  same(orderText(now), 'חסה 1\nלימון 5 ארגזים\nמלח');
  same(orderText(counted(orderOf(i), { לימון: '' })), 'חסה\nלימון\nמלח');
});
Deno.test('an amount at the head of the note is the amount', () => {
  const o = orderOf({ type: 'open', text: 'חסר', from: [{ text: 'חסרים\n* מיונז – 2 דליים גדולים\n* חלב – 3% שומן\n* מלח – גס\n* סודה' }] });
  same(o.groups[0].rows.map((r) => [r.amount, r.note]), [['2 דליים', 'גדולים'], ['', '3% שומן'], ['', 'גס'], ['', '']]);
});
Deno.test('"חוסרים" is a heading, however it came', () => {
  const names = (i) => orderOf({ type: 'open', ...i }).groups.flatMap((g) => g.rows.map((r) => r.name)), all = ['כוסות', 'מגבות', 'סבון', 'קשיות'];
  for (const text of ['חוסרים\n' + all.join('\n'), 'חוסרים:\n' + all.join('\n'), 'היי\nחוסרים\n\n' + all.join('\n'), all.join('\n') + '\nחוסרים', '* חוסרים\n* ' + all.join('\n* ')]) same(names({ text: 'חסר ציוד', from: [{ text }] }), all);
  same(names({ text: 'חוסרים', list: ['חוסרים', ...all].map((name) => ({ name, group: '', amount: '', note: '' })) }), all);
  same(names({ text: 'חוסרים כוסות, מגבות, סבון, קשיות', from: [] }), all);
});
Deno.test('orders of several people are one list, the same product once', () => {
  const said = (text) => counted(orderOf({ type: 'open', text, from: [] })), ref = (list, take) => together(list, take);
  const a = said('להזמין מיונז 2 דליים, חסה, כוס 8'), b = said('להזמין חסה 3, מיונז 5 דליים, כוס 4'), now = ref([{ ref: 'a', by: 'דליה', o: a }, { ref: 'b', by: 'עמית', o: b }]);
  same(now.groups[0].rows.map((r) => [r.key, r.name, r.amount, r.by]), [['a/מיונז', 'מיונז', '2 דליים', 'דליה (2 דליים), עמית (5 דליים)'], ['a/חסה', 'חסה', '3', 'דליה, עמית'], ['a/כוס', 'כוס', '8', 'דליה (8), עמית (4)']]);
  same(ref([{ ref: 'a', by: '', o: a }, { ref: 'b', by: '', o: counted(b, { חסה: '9' }) }]).groups[0].rows[1].amount, '9');
  same(ref([{ ref: 'a', by: '', o: said('להזמין נוזל, חסה, מלח') }, { ref: 'b', by: '', o: named(said('להזמין סבון, קשיות, כוסות'), { סבון: 'נוזל' }) }]).count, 5);
  same(ref([{ ref: 'a', by: '', o: a }, { ref: 'b', by: '', o: b }], (r) => r === 'b').groups[0].rows.map((r) => r.key), ['b/חסה', 'b/מיונז', 'b/כוס']);
  const twice = orderOf({ type: 'open', text: 'חסר', from: [{ text: 'חסרים\n* קרח\n* מלח\n* קרח\n* סודה' }] });
  same(ref([{ ref: 'a', by: '', o: twice }]).count, 4);
});
