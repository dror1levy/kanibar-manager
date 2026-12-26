// The line charts over time.

import { fmtDate, fmtQty, h, money, perUnit, svg } from './dom.js';

/** Prices per unit over the range, a line for each product: one product small in the products table, or one or more
 *  with axes. Time runs right to left, as the page reads; each point is a delivery (its details on hover). */
/** Quantity (or shekels) over time: a point on every day something was bought, placed by its date, joined by a line;
 *  a line for every product. Time runs right to left, as the page reads. */
export function lineChart(series, from, to, fmtVal, onPick, wide = false) {
  series = series.filter((s) => s.pts.length);
  if (!series.length) return h('p', { class: 'muted' }, 'אין רכישות בתקופה.');
  const W = wide ? 900 : 560, H = wide ? 260 : 230, padL = 10, padR = 64, padT = 12, padB = 26;
  const t0 = Date.parse(from), t1 = Math.max(Date.parse(to), t0 + 864e5);
  const hi = Math.max(...series.flatMap((s) => s.pts.map((p) => p.v))) * 1.1 || 1;
  const x = (d) => W - padR - ((Date.parse(d) - t0) / (t1 - t0)) * (W - padL - padR);
  const y = (v) => padT + (1 - v / hi) * (H - padT - padB);
  const kids = [];
  for (const v of [0, hi / 2, hi]) kids.push(svg('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: 'grid-line' }), svg('text', { x: W - padR + 6, y: y(v) + 4, class: 'axis' }, fmtVal(v < 10 ? Math.round(v * 10) / 10 : Math.round(v))));
  for (const [f, anchor] of [[0, 'end'], [1 / 3, 'middle'], [2 / 3, 'middle'], [1, 'start']]) {
    const d = new Date(t0 + f * (t1 - t0)).toISOString().slice(0, 10);
    kids.push(svg('text', { x: x(d), y: H - 6, class: 'axis', 'text-anchor': anchor }, fmtDate(d)));
  }
  for (const { p, pts } of series) {
    kids.push(svg('polyline', { points: pts.map((q) => `${x(q.d)},${y(q.v)}`).join(' '), class: 'price-line ' + p.color }));
    for (const q of pts) kids.push(svg('circle', { cx: x(q.d), cy: y(q.v), r: 4.5, class: 'price-dot ' + p.color + (onPick ? ' go' : ''), 'data-tip': q.tip, onclick: onPick ? () => onPick(p.id) : null }));
  }
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'price-chart', direction: 'ltr' }, kids);
}

export function priceChart(ps, from, to, small = false, wide = false) {
  ps = (Array.isArray(ps) ? ps : [ps]).filter((p) => p.priced.length);
  if (!ps.length) return small ? h('span', { class: 'muted' }, '—') : null;
  const all = ps.flatMap((p) => p.priced);
  const W = small ? 120 : wide ? 900 : 560, H = small ? 28 : wide ? 260 : 230, padL = small ? 4 : 10, padR = small ? 4 : 64, padT = small ? 4 : 12, padB = small ? 4 : 26;
  const t0 = Date.parse(from), t1 = Math.max(Date.parse(to), t0 + 864e5);
  let lo = Math.min(...all.map((l) => l.price)), hi = Math.max(...all.map((l) => l.price));
  // At least 10% of the price above and below: a few agorot of rounding is not a slope.
  const pad = Math.max((hi - lo) * 0.15, hi * 0.1) || 1;
  lo = Math.max(0, lo - pad); hi += pad;
  const x = (d) => W - padR - ((Date.parse(d) - t0) / (t1 - t0)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const tip = (p, l) => (ps.length > 1 ? p.name + '\n' : '') + `${fmtDate(l.date)} · ${money(l.price)} ${perUnit(p.unit)}\n${fmtQty(l.qty)} ${p.unit} · ${money(l.total)}` + (l.inv.number ? ` · חשבונית ${l.inv.number}` : '');
  const kids = [];
  if (!small) {
    for (const v of [lo, (lo + hi) / 2, hi]) kids.push(svg('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: 'grid-line' }), svg('text', { x: W - padR + 6, y: y(v) + 4, class: 'axis' }, money(Math.round(v * 10) / 10)));
    if (ps.length === 1 && ps[0].avg != null) kids.push(svg('line', { x1: padL, x2: W - padR, y1: y(ps[0].avg), y2: y(ps[0].avg), class: 'avg-line' }, svg('title', {}, 'ממוצע ' + money(ps[0].avg))));
    // Dates under the line: the ends and two between them.
    for (const [f, anchor] of [[0, 'end'], [1 / 3, 'middle'], [2 / 3, 'middle'], [1, 'start']]) {
      const d = new Date(t0 + f * (t1 - t0)).toISOString().slice(0, 10);
      kids.push(svg('text', { x: x(d), y: H - 6, class: 'axis', 'text-anchor': anchor }, fmtDate(d)));
    }
  }
  for (const p of ps) {
    kids.push(svg('polyline', { points: p.priced.map((l) => `${x(l.date)},${y(l.price)}`).join(' '), class: 'price-line ' + p.color }));
    for (const l of p.priced) kids.push(svg('circle', { cx: x(l.date), cy: y(l.price), r: small ? 2.2 : 4.5, class: 'price-dot ' + p.color, 'data-tip': tip(p, l) }));
  }
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: small ? 'spark' : 'price-chart', direction: 'ltr' }, kids);
}
