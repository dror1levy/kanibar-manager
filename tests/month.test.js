// The rules of the calendar tab, with invented people: deno test tests/
import { dropHours, giveColors, monthView, plusMonths, putHours, roleOf, rolesFrom, shortNames, waited, weeksOf } from '../month.js';
import { emptyPay, payments, unpaid } from '../pay.js';

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const some = () => ({ ...emptyPay(), people: { a: { name: 'אלף', role: 'service' }, b: { name: 'בית' }, c: { name: 'גימל' } } });
const names = (view, date) => (view.days[date] ?? []).map((x) => x.name + ' ' + x.role);

Deno.test('months and their weeks, over a year\'s end', () => {
  same([plusMonths('2026-12', 1), plusMonths('2026-01', -1)], ['2027-01', '2025-12']);
  same(weeksOf('2026-12'), ['2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27']);
  same(weeksOf('2026-02').length, 4);
});
Deno.test('a day shows who worked, cooks first, only of its month and without what was removed', () => {
  const pay = some();
  pay.work = { 1: { person: 'a', date: '2026-03-02', hours: 6 }, 2: { person: 'b', date: '2026-03-02', hours: 6 }, 3: { person: 'c', date: '2026-03-02', hours: 6, off: true }, 4: { person: 'c', date: '2026-04-01', hours: 6 } };
  const view = monthView(pay, { b: 'kitchen' }, '2026-03');
  same(names(view, '2026-03-02'), ['בית kitchen', 'אלף service']);
  same([Object.keys(view.days), Object.keys(view.people)], [['2026-03-02'], ['a', 'b']]);
});
Deno.test('hours that were paid stay as they were paid, once', () => {
  const pay = some();
  pay.work = { 1: { person: 'a', date: '2026-03-02', hours: 9 } };
  pay.paid = { p: { person: 'a', lines: [{ id: '1', date: '2026-03-02', hours: 6, rate: 1 }, { id: 'gone', date: '2026-03-03', hours: 5, rate: 1 }] } };
  const view = monthView(pay, {}, '2026-03');
  same([view.days['2026-03-02'].map((x) => x.hours), view.days['2026-03-03'].map((x) => x.hours)], [[6], [5]]);
});
Deno.test('the times come along, and the mark of a guess', () => {
  const pay = some();
  pay.work = { 1: { person: 'a', date: '2026-03-02', from: '10:30', to: '17:00', hours: 6.5 }, 2: { person: 'a', date: '2026-03-03', hours: 8, check: 'half' } };
  const { days } = monthView(pay, {}, '2026-03'), pick = (d) => { const { from, to, hours, check } = days[d][0]; return [from, to, hours, check ?? null]; };
  same([pick('2026-03-02'), pick('2026-03-03')], [['10:30', '17:00', 6.5, null], ['', '', 8, 'half']]);
});
Deno.test('hours of several days are apart, in every month they touch', () => {
  const pay = some();
  pay.work = { 1: { person: 'b', date: '2026-03-30', end: '2026-04-02', hours: 20 } };
  for (const m of ['2026-03', '2026-04']) { const v = monthView(pay, {}, m); same([v.days, v.loose.length, v.people.b.role], [{}, 1, 'other']); }
  same(monthView(pay, {}, '2026-05').loose, []);
});
Deno.test('roles by the link, or by the only same name', () => {
  const people = { a: { name: 'אלף', staff: 'h1' }, b: { name: 'בית ' }, c: { name: 'גימל' } };
  same(rolesFrom(people, [{ id: 'h1', name: 'אחר', role: 'kitchen' }, { id: 'h2', name: 'בית', role: 'service' }, { id: 'h3', name: 'גימל', role: 'service' }, { id: 'h4', name: 'גימל', role: 'kitchen' }]), { a: 'kitchen', b: 'service' });
});
Deno.test('a colour stays, a new one is the least used; a short name only when it is the only one', () => {
  const colors = { a: 1 };
  same([giveColors(colors, ['a', 'b', 'c', 'd'], 3), colors, giveColors(colors, ['a'], 3)], [true, { a: 1, b: 0, c: 2, d: 0 }, false]);
  same(shortNames({ a: { name: 'אלף לוי' }, b: { name: 'בית לוי' }, c: { name: 'בית כהן' } }), { a: 'אלף', b: 'בית לוי', c: 'בית כהן' });
});
Deno.test('the role is of the hours: a cook one day, a waiter the next, both in one day', () => {
  const pay = some();
  putHours(pay, '1', { person: 'a', date: '2026-03-02', role: 'kitchen', hours: 6 });
  putHours(pay, '2', { person: 'a', date: '2026-03-02', role: 'service', hours: 5 });
  putHours(pay, '3', { person: 'a', date: '2026-03-04', role: 'service', hours: 5 });
  same(names(monthView(pay, {}, '2026-03'), '2026-03-02'), ['אלף kitchen', 'אלף service']);
  same(unpaid(pay, 'a').length, 3);
});
Deno.test('changed hours that were paid keep the sum, and the difference is owed; they are not removed', () => {
  const pay = some();
  pay.work = { 1: { person: 'a', date: '2026-03-02', hours: 6, check: 'half' }, 2: { person: 'a', date: '2026-03-03', hours: 6, src: 'shift' } };
  pay.paid = { p: { person: 'a', date: '2026-03-05', at: 1, amount: 240, lines: [{ id: '1', date: '2026-03-02', hours: 6, rate: 40, check: 'half' }] } };
  same(putHours(pay, '1', { person: 'a', date: '2026-03-02', role: 'kitchen', from: '10:00', to: '16:00', hours: 6 }), 0);
  same(putHours(pay, '1', { person: 'a', date: '2026-03-02', role: 'kitchen', from: '10:00', to: '18:00', hours: 8 }), 80);
  same([pay.paid.p.amount, payments(pay, 'a')[0].after, pay.paid.p.lines[0].check ?? null, pay.work[1].hours], [240, 80, null, 8]);
  same([dropHours(pay, '1'), dropHours(pay, '2'), pay.work[2].off, Object.keys(monthView(pay, {}, '2026-03').days)], [false, true, true, ['2026-03-02']]);
});
Deno.test('what an employee may be; hours of who is both have no role until one is given', () => {
  same([roleOf({ role: 'both' }, 'kitchen'), roleOf({}, 'service'), roleOf({}, 'manager'), roleOf({ role: 'kitchen' }, 'service'), roleOf({})], ['both', 'service', null, 'kitchen', null]);
  const pay = some();
  pay.people.b.role = 'both';
  pay.work = { 1: { person: 'b', date: '2026-03-02', hours: 6 }, 2: { person: 'b', date: '2026-03-03', hours: 6, role: 'service' } };
  const view = monthView(pay, { b: 'kitchen' }, '2026-03');
  same([names(view, '2026-03-02'), names(view, '2026-03-03')], [['בית other'], ['בית service']]);
});
Deno.test('hours corrected on a day taken as paid from the till change its sum, and nothing is owed', () => {
  const pay = some(); pay.people.a.rates = { '2026-03-01': 40 };
  pay.work.w = { person: 'a', date: '2026-03-15', hours: 8 };
  pay.paid.t = { person: 'a', date: '2026-03-15', at: 1, amount: 320, auto: true, lines: [{ id: 'w', date: '2026-03-15', hours: 8, rate: 40 }] };
  same([putHours(pay, 'w', { person: 'a', date: '2026-03-15', role: 'service', hours: 6 }), pay.paid.t.amount], [0, 240]);
});
Deno.test('tips are a waiter\'s: by the shift, otherwise by the person; and hours corrected keep them', () => {
  const pay = some(); pay.people.b.role = 'both'; pay.work.w = { person: 'a', date: '2026-03-15', hours: 8, tips: 30 };
  const at = (role, person, usual) => waited(pay, { id: 'x', role }, person, usual);
  same([at(undefined, pay.people.a), at('kitchen', pay.people.a), at(undefined, pay.people.b), at('kitchen', pay.people.b), at('service', pay.people.b), at(undefined, pay.people.c), at(undefined, pay.people.c, 'service')], [true, false, true, false, true, false, true]);
  putHours(pay, 'w', { person: 'a', date: '2026-03-15', role: 'service', hours: 6 });
  same(pay.work.w.tips, 30);
});
Deno.test('hours corrected keep a day\'s own pay, and one sum for the day stays that sum', () => {
  const pay = some(); pay.work.w = { person: 'a', date: '2026-03-15', hours: 8, base: { day: 400 } };
  putHours(pay, 'w', { person: 'a', date: '2026-03-15', hours: 5 });
  same(pay.work.w.base, { day: 400 });
  pay.paid.z = { person: 'a', date: '2026-03-16', at: 1, amount: 400, lines: [{ id: 'w', date: '2026-03-15', hours: 5, rate: 80, base: { day: 400 } }] };
  putHours(pay, 'w', { person: 'a', date: '2026-03-15', hours: 8 });
  same(pay.paid.z.lines[0].rate, 50);
});
