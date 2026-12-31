// The rules of the wages tab, with invented people and sums: deno test tests/
import { byDay, carried, clashes, emptyPay, firstWeek, hoursOf, inMonth, ledger, otherMonths, payable, payDaily, payments, rateFor, rateOn, standing, sundayOf, takeShifts, tipsIn, typedNumber, unpaid, worth } from '../pay.js';

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const TODAY = '2026-03-20'; // a Friday
/** One person at 40 an hour with a day of 8 hours on each of [dates]. */
function one(...dates) {
  const pay = emptyPay();
  pay.people.a = { name: 'א', every: 7, rates: { '2026-03-01': 40 }, since: '2026-03-01', staff: 'ha' };
  for (const d of dates) pay.work['w' + d.slice(8)] = { person: 'a', date: d, hours: 8 };
  return pay;
}
const pays = (pay, id, date, amount, ids, more = {}) => { pay.paid[id] = { person: 'a', date, at: 1, amount, lines: payable(pay, 'a').filter((l) => ids.includes(l.id)), ...more }; };

Deno.test('hours, past midnight too, and numbers as typed', () => {
  same([hoursOf('10:00', '16:00'), hoursOf('16:00', '00:30'), hoursOf('09:20', '10:00'), hoursOf('10:00', ''), hoursOf('10:00', '10:00')], [6, 8.5, 0.67, null, null]);
  same(['1,250.5', '₪ 40', '', 'x', '-5', '12.'].map(typedNumber), [1250.5, 40, null, null, null, null]);
});
Deno.test('a payment covers the hours ticked, and the rest stay unpaid', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17');
  same([standing(pay, 'a', TODAY).hours, standing(pay, 'a', TODAY).owed], [24, 960]);
  pays(pay, 'p', '2026-03-18', 640, ['w15', 'w16']);
  const s = standing(pay, 'a', TODAY);
  same([s.lines.map((l) => l.id), s.owed, s.carry], [['w17'], 320, 0]);
});
Deno.test('a new rate counts from its day, and never changes what was paid', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17');
  pays(pay, 'p', '2026-03-16', 320, ['w15']);
  pay.people.a.rates['2026-03-17'] = 50;
  same([standing(pay, 'a', TODAY).owed, payments(pay, 'a')[0].due], [320 + 400, 320]);
  pay.people.a.rates = { '2026-03-01': 99 };
  same(payments(pay, 'a')[0].due, 320);
  same(rateOn({ rates: { '2026-03-10': 40 } }, '2026-03-01'), 40);
  same(rateOn({}, '2026-03-01'), null);
});
Deno.test('paid less is still owed, paid more is an advance, and a closed payment carries nothing', () => {
  const pay = one('2026-03-15', '2026-03-16');
  pays(pay, 'p', '2026-03-15', 300, ['w15']);
  same(standing(pay, 'a', TODAY).owed, 340);
  pays(pay, 'adv', '2026-03-16', 500, []);
  same([standing(pay, 'a', TODAY).carry, standing(pay, 'a', TODAY).owed], [-480, -160]);
  pays(pay, 'q', '2026-03-17', 0, ['w16'], { close: true });
  same([payments(pay, 'a').at(-1).before, standing(pay, 'a', TODAY).owed], [-480, 0]);
});
Deno.test('what is due comes after every payment, wages with no hours written too', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17');
  pays(pay, 'p', '2026-03-15', 400, [], { close: true }); pays(pay, 'q', '2026-03-16', 80, []);
  same([standing(pay, 'a', TODAY).carry, standing(pay, 'a', TODAY).owed], [-480, 480]);
  // A payment for a day is taken off once: its hours are no longer open.
  pays(pay, 'r', '2026-03-17', 320, ['w15']);
  same([standing(pay, 'a', TODAY).carry, standing(pay, 'a', TODAY).owed], [-480, 160]);
  // Hours paid with no rate do not wipe what was paid before.
  pay.people.a.rates = {}; pays(pay, 's', '2026-03-18', 500, ['w16']);
  same(standing(pay, 'a', TODAY).carry, -480);
});
Deno.test('no rate: hours are followed, nothing is invented', () => {
  const pay = one('2026-03-15', '2026-03-16'); pay.people.a.rates = {};
  same(standing(pay, 'a', TODAY).owed, null);
  pays(pay, 'p', '2026-03-16', 700, ['w15', 'w16']);
  same([standing(pay, 'a', TODAY).owed, standing(pay, 'a', TODAY).carry], [0, 0]);
});
Deno.test('time to pay: by the oldest unpaid day', () => {
  const pay = one('2026-03-13');
  same(standing(pay, 'a', '2026-03-19').late, false);
  same(standing(pay, 'a', TODAY).late, true);
  pay.people.a.every = 0;
  same(standing(pay, 'a', TODAY).late, false);
});
Deno.test('editing a payment keeps its hours at their rate, and offers the unpaid ones', () => {
  const pay = one('2026-03-15', '2026-03-16');
  pays(pay, 'p', '2026-03-16', 320, ['w15']);
  pay.people.a.rates = { '2026-03-01': 60 };
  same(payable(pay, 'a', 'p').map((l) => [l.id, l.rate]), [['w15', 40], ['w16', 60]]);
});
Deno.test('hours written twice are noticed, paid ones too, but not two shifts of a day', () => {
  const pay = one('2026-03-15');
  pays(pay, 'p', '2026-03-16', 320, ['w15']);
  same(clashes(pay, { person: 'a', date: '2026-03-14', end: '2026-03-20', hours: 40 }).length, 1);
  same(clashes(pay, { person: 'b', date: '2026-03-15', hours: 4 }).length, 0);
  pay.work.m = { person: 'a', date: '2026-03-18', from: '10:00', to: '16:00', hours: 6 };
  same(clashes(pay, { person: 'a', date: '2026-03-18', from: '16:00', to: '23:30', hours: 7.5 }).length, 0);
  same(clashes(pay, { person: 'a', date: '2026-03-18', from: '15:00', to: '23:30', hours: 8.5 }).length, 1);
  same(clashes(pay, { person: 'a', date: '2026-03-18', from: '10:00', to: '16:00', hours: 6 }, 'm').length, 0);
});

const week = (sunday, shifts) => ({ week: sunday, days: Array.from({ length: 7 }, (_, i) => {
  const date = `2026-03-${String(+sunday.slice(8) + i).padStart(2, '0')}`;
  return { date, slots: Object.fromEntries(['morning', 'evening'].map((s) => [s, { staff: shifts.filter((x) => x[0] === date && x[1] === s).map(([, , from, to, key = 'ha']) => ({ key, from, to })) }])) };
}) });
Deno.test('shifts of the schedule come in once, only days that are over, and only for whom they are', () => {
  const pay = one(), w = week('2026-03-15', [['2026-03-16', 'morning', '10:00', '16:00'], ['2026-03-16', 'evening', '16:00', '00:30'], ['2026-03-17', 'morning', '10:00', '16:00', 'hb'], ['2026-03-20', 'morning', '10:00', '16:00'], ['2026-03-18', 'morning', '10:00', '']]);
  same(takeShifts(pay, [w], TODAY), true);
  same(unpaid(pay, 'a').map((l) => l.hours), [6, 8.5]);
  same(takeShifts(pay, [w], TODAY), false);
  pay.people.a.since = '2026-03-17';
  same(takeShifts(emptyPay(), [w], TODAY), false);
});
Deno.test('a shift changed later is changed here, unless it was paid, edited or removed by hand', () => {
  const pay = one(), at = (from) => week('2026-03-15', ['15', '16', '17', '18'].map((d) => ['2026-03-' + d, 'morning', from, '16:00']));
  takeShifts(pay, [at('10:00')], TODAY);
  const id = (d) => `s-a-2026-03-${d}-morning`;
  pays(pay, 'p', '2026-03-19', 240, [id(15)]);
  Object.assign(pay.work[id(16)], { hours: 5, edited: true });
  pay.work[id(17)].off = true;
  takeShifts(pay, [at('12:00')], TODAY);
  same(['15', '16', '17', '18'].map((d) => pay.work[id(d)].hours), [6, 5, 6, 4]);
  takeShifts(pay, [week('2026-03-15', [])], TODAY);
  same(unpaid(pay, 'a').map((l) => l.id), [id(16)]);
  same(payments(pay, 'a')[0].lines[0].hours, 6);
});
Deno.test('the weeks asked for', () => {
  same(sundayOf(TODAY), '2026-03-15');
  same(firstWeek({ since: '2026-03-04' }, TODAY), '2026-03-01');
  same(firstWeek({ since: '2025-12-01', synced: '2026-03-15' }, TODAY), '2026-02-08');
  same(firstWeek({ since: '2020-01-01' }, TODAY), '2025-03-23');
});
Deno.test('a row for each day of work, and the rows of a payment add up to it', () => {
  const pay = one('2026-03-15', '2026-03-16');
  Object.assign(pay.work.w15, { from: '10:00', to: '18:00' });
  pays(pay, 'p', '2026-03-17', 600, ['w15', 'w16'], { by: 'ב' });
  same(ledger(pay, 'a').map((r) => [r.kind, r.date, r.from, r.hours, r.rate, r.sum, r.paidOn, r.by]), [['work', '2026-03-15', '10:00', 8, 40, 320, '2026-03-17', 'ב'], ['work', '2026-03-16', null, 8, 40, 320, '2026-03-17', 'ב'], ['gap', null, null, null, null, -40, '2026-03-17', 'ב']]);
  pays(pay, 'q', '2026-03-18', 900, [], { close: true });
  same(ledger(pay, 'a').map((r) => [r.kind, r.sum]).slice(0, 2), [['none', 900], ['work', 320]]);
});
Deno.test('hours paid with no rate: the sum divided by them, to the agora', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17'); pay.people.a.rates = {};
  pays(pay, 'p', '2026-03-18', 1000, ['w15', 'w16', 'w17']);
  const rows = ledger(pay, 'a');
  same([rows.map((r) => r.about), rows[0].rate, Math.round(rows.reduce((n, r) => n + r.sum, 0) * 100) / 100], [[true, true, true], 41.67, 1000]);
});
Deno.test('a day that is half of two days\' total stays marked, unpaid and paid', () => {
  const pay = one('2026-03-15', '2026-03-16'); pay.work.w15.check = 'half';
  same(payable(pay, 'a').map((l) => l.check ?? null), ['half', null]);
  pays(pay, 'p', '2026-03-17', 640, ['w15', 'w16']);
  same(ledger(pay, 'a').map((r) => r.check ?? null), ['half', null]);
});
Deno.test('paid every day: time to pay from the day after the oldest unpaid one', () => {
  const pay = one('2026-03-19'); pay.people.a.every = 1;
  same([standing(pay, 'a', '2026-03-19').late, standing(pay, 'a', TODAY).late], [false, true]);
});
Deno.test('paid every day: each day is taken as paid from the till, but for what the owner said was not', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17'); pay.people.a.every = 1; pay.people.a.tillFrom = '2026-03-16';
  pay.work.x16 = { person: 'a', date: '2026-03-16', hours: 2 }; pay.work.w17.owed = true;
  same([payDaily(pay, TODAY), payDaily(pay, TODAY)], [true, false]);
  same(payments(pay, 'a').map((p) => [p.date, p.amount, p.auto, p.after]), [['2026-03-16', 400, true, 0]]);
  same(unpaid(pay, 'a').map((l) => l.id), ['w15', 'w17']);
  // A shift written later joins the day; a payment by hand for the same hours, or "not paid", takes the automatic one off.
  pay.work.y16 = { person: 'a', date: '2026-03-16', hours: 1 }; payDaily(pay, TODAY);
  same(payments(pay, 'a').map((p) => p.amount), [440]);
  pay.paid.hand = { person: 'a', date: '2026-03-18', at: 1, amount: 320, lines: [{ id: 'w16', date: '2026-03-16', hours: 8, rate: 40 }] };
  payDaily(pay, TODAY);
  same(payments(pay, 'a').map((p) => [p.amount, !!p.auto]), [[120, true], [320, false]]);
  pay.work.x16.owed = pay.work.y16.owed = true; payDaily(pay, TODAY);
  same(Object.keys(pay.paid), ['hand']);
});
Deno.test('paid every day: no rate, several days together or a day to come stay open', () => {
  const pay = one('2026-03-21'); pay.people.a.every = 1; pay.work.r = { person: 'a', date: '2026-03-10', end: '2026-03-11', hours: 9 };
  pay.people.b = { name: 'ב', every: 1, rates: {} }; pay.work.b1 = { person: 'b', date: '2026-03-15', hours: 8 };
  same([payDaily(pay, TODAY), Object.keys(pay.paid)], [false, []]);
});
Deno.test('on an employee\'s page the payments go by the day of work, the last first', () => {
  const row = (date, paidOn, from) => ({ date, paidOn, from });
  same(byDay([row('2026-03-02', '2026-03-20'), row('2026-03-09', '2026-03-20', '10:00'), row(undefined, '2026-03-05'), row('2026-03-09', '2026-03-09', '18:00'), row('2026-03-05', '2026-03-05')]).map((r) => (r.date ?? 'paid ' + r.paidOn) + (r.from ? ' ' + r.from : '')),
    ['2026-03-09 18:00', '2026-03-09 10:00', 'paid 2026-03-05', '2026-03-05', '2026-03-02']);
});
Deno.test('tips of a day are owed beside its hours, and are paid with it', () => {
  const pay = one('2026-03-15', '2026-03-16'); pay.work.w15.tips = 55.5;
  same([standing(pay, 'a', TODAY).owed, tipsIn(unpaid(pay, 'a'))], [695.5, 55.5]);
  pays(pay, 'p', '2026-03-17', 375.5, ['w15']);
  same(ledger(pay, 'a').map((r) => [r.kind, r.sum, r.tips]), [['work', 375.5, 55.5]]);
  same(standing(pay, 'a', TODAY).owed, 320);
  // With no rate the sum less the tips is divided by the hours.
  const none = one('2026-03-15', '2026-03-16'); none.people.a.rates = {}; none.work.w15.tips = 40;
  pays(none, 'p', '2026-03-17', 680, ['w15', 'w16']);
  same(ledger(none, 'a').map((r) => [r.rate, r.sum]), [[40, 360], [40, 320]]);
});
Deno.test('each month stands by itself, and one that is not settled is named in the others', () => {
  const pay = one('2026-02-20', '2026-03-15'); pay.work.w15.tips = 10;
  pay.work.f = { person: 'a', date: '2026-02-20', hours: 8 }; delete pay.work.w20;
  pays(pay, 'p', '2026-03-13', 400, [], { close: true });
  same([inMonth(pay, 'a', '2026-03').owed, inMonth(pay, 'a', '2026-03').earned, inMonth(pay, 'a', '2026-03').paid], [-70, 330, 400]);
  same(otherMonths(pay, 'a', '2026-03'), [{ month: '2026-02', owed: 320 }]);
  // The same payment, said to be for February.
  pay.paid.p.month = '2026-02';
  same([inMonth(pay, 'a', '2026-03').owed, otherMonths(pay, 'a', '2026-03')], [330, [{ month: '2026-02', owed: -80 }]]);
  // Hours of March paid in April are of March; the months together are what is owed in all.
  pays(pay, 'q', '2026-04-02', 330, ['w15']);
  same([inMonth(pay, 'a', '2026-03').owed, inMonth(pay, 'a', '2026-03').paid, inMonth(pay, 'a', '2026-04').list.length, standing(pay, 'a', '2026-04-03').owed], [0, 330, 0, -80]);
});
Deno.test('a month said to have nothing due shows nothing, and what comes later still counts', () => {
  const pay = one('2026-03-15');
  pays(pay, 'p', '2026-03-13', 400, [], { close: true }); pays(pay, 'q', '2026-03-16', 320, ['w15']);
  pay.people.a.settled = { '2026-03': inMonth(pay, 'a', '2026-03').owed };
  same([pay.people.a.settled['2026-03'], inMonth(pay, 'a', '2026-03').owed, standing(pay, 'a', TODAY).owed, otherMonths(pay, 'a', '2026-04')], [-400, 0, 0, []]);
  pay.work.n = { person: 'a', date: '2026-03-18', hours: 2 };
  same(inMonth(pay, 'a', '2026-03').owed, 80);
  // Owed, and with no payment at all.
  const b = one('2026-03-15'); b.people.a.settled = { '2026-03': 320 };
  same([inMonth(b, 'a', '2026-03').owed, carried(b, 'a')], [0, -320]);
});
Deno.test('a day may be paid by a percent, another rate or one sum, and tips stay outside it', () => {
  const pay = one('2026-03-15', '2026-03-16', '2026-03-17', '2026-03-18');
  Object.assign(pay.work.w15, { base: { pct: 150 }, tips: 30 }); pay.work.w16.base = { hour: 55 }; Object.assign(pay.work.w17, { hours: 7.05, base: { day: 400 } });
  same(unpaid(pay, 'a').map((l) => worth([l])), [510, 440, 400, 320]);
  pays(pay, 'p', '2026-03-19', 1350, ['w15', 'w16', 'w17']);
  same([payments(pay, 'a')[0].after, standing(pay, 'a', TODAY).owed, ledger(pay, 'a').map((r) => r.sum)], [0, 320, [510, 440, 400]]);
  // A later rate changes the percent of what is still unpaid, never what was paid.
  pay.work.w18.base = { pct: 125 }; pay.people.a.rates['2026-03-18'] = 48;
  same([payments(pay, 'a')[0].after, standing(pay, 'a', TODAY).owed], [0, 480]);
  same([rateFor({ hours: 8, base: { pct: 150 } }, null), rateFor({ hours: 8, base: { hour: 50 } }, null), rateFor({ hours: 8, base: { pct: 0 } }, 40)], [null, 50, 0]);
});
Deno.test('a day\'s own pay goes with it when it is paid from the till, and its shift comes again', () => {
  const pay = one('2026-03-15'); pay.people.a.every = 1; pay.work.w15.base = { pct: 125 };
  payDaily(pay, TODAY);
  same(Object.values(pay.paid).map((p) => [p.amount, p.lines[0].base]), [[400, { pct: 125 }]]);
});
