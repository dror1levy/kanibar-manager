// Showing files: a PDF's pages, a photo with its marks, and the comparison of a duplicate with its original.

import { withToken } from './auth.js';
import { typeName } from './const.js';
import { fmtDate, h, money } from './dom.js';
import { signed, view } from './invoices.js';
import { emailUrl, sourceName } from './labels.js';
import { invoiceFile } from './read.js';
import { shownType } from './safe.js';
import { data, note, render, ui } from './state.js';
import { save } from './store.js';

/** A duplicate and the document it repeats, side by side, each with what was read from it. */
export async function openCompare(dupe, originalId) {
  const original = view().find((x) => x.id === originalId);
  if (!original) return note('החשבונית המקורית כבר לא ברשימה.');
  closeCompare();
  ui.compare = { panes: [{ inv: dupe, label: 'הכפילות', loading: true }, { inv: original, label: 'המקורית', loading: true }] };
  render();
  await Promise.all(ui.compare.panes.map(async (p) => {
    try {
      if (!p.inv.fileName && !p.inv.driveId && !p.inv.link) throw new Error('אין קובץ למסמך הזה.');
      const { bytes, type } = await withToken(() => invoiceFile(p.inv));
      Object.assign(p, { loading: false, type, url: URL.createObjectURL(new Blob([bytes], { type: shownType(type) })) });
    } catch (e) { Object.assign(p, { loading: false, error: e.message }); }
    render();
  }));
}
export function closeCompare() {
  ui.compare?.panes.forEach((p) => p.url && URL.revokeObjectURL(p.url));
  ui.compare = null;
  render();
}
export function compareView() {
  const [a, b] = ui.compare.panes;
  const now = (p) => view().find((x) => x.id === p.inv.id) ?? p.inv;
  // The details that tell two documents apart; the ones that differ are marked.
  const rows = [['ספק', (i) => i.legalName], ['ח.פ / ע.מ', (i) => i.taxId], ['סוג', (i) => typeName(i.docType)], ['מספר', (i) => i.number],
    ['תאריך', (i) => fmtDate(i.date)], ['סה"כ', (i) => (i.total != null ? money(signed(i)) : '—')], ['קובץ', (i) => i.fileName], ['מקור', (i) => sourceName(i)]];
  const [ca, cb] = [now(a), now(b)];
  const pane = (p, cur) => h('div', { class: 'cmp-pane' },
    h('div', { class: 'cmp-head' }, h('strong', {}, p.label), ' · ', cur.supplierName,
      cur.emailId ? h('a', { class: 'link', href: emailUrl(cur), target: '_blank' }, 'מייל') : null,
      p.url ? h('a', { class: 'link', href: p.url, target: '_blank' }, 'פתח בלשונית') : null),
    p.loading ? h('p', { class: 'muted center' }, 'טוען…')
      : p.error ? h('p', { class: 'warn-text center' }, p.error)
      : p.type?.startsWith('image/') ? h('img', { src: p.url }) : pdfFrame(p.url));
  return h('div', { class: 'compare', onclick: (e) => { if (e.target.classList.contains('compare')) closeCompare(); } },
    h('div', { class: 'cmp-box' },
      h('div', { class: 'cmp-bar' }, h('strong', {}, 'השוואת כפילות'),
        h('span', {},
          h('button', { onclick: () => { Object.assign(data.invoices.find((x) => x.id === ca.id), { keep: true, manualDup: false }); save(); closeCompare(); } }, 'זו לא כפילות'),
          h('button', { class: 'primary', onclick: closeCompare }, 'זו כפילות, סגור'),
          h('button', { class: 'x', onclick: closeCompare }, '×'))),
      h('table', { class: 'cmp-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, a.label), h('th', {}, b.label))),
        h('tbody', {}, rows.map(([name, get]) => {
          const [x, y] = [get(ca) ?? '—', get(cb) ?? '—'];
          return h('tr', { class: String(x) !== String(y) ? 'diff' : '' }, h('th', {}, name), h('td', {}, x), h('td', {}, y));
        }))),
      h('div', { class: 'cmp-files' }, pane(a, ca), pane(b, cb))));
}
/** pdf.js from its public server, run only when it is exactly the published file (its hash): it runs with this page's sign-in. */
let pdfjsReady = null;
const loadPdfjs = (lib) => pdfjsReady ??= (async () => {
  const [main, worker] = await Promise.all([['pdf.min.mjs', '+0ti2moQlmLN7WZHE2RHIf5lV8hHxhxEalN0il3YZceG26fUPyOkR0hp9daxk1i7'],
    ['pdf.worker.min.mjs', 'ToeVvShCxKc6CEvhHeMt0Q8A06pSPDbAlngO9nokrDmh914gk/pYd0N7D0a4Lz2o']].map(async ([f, hash]) => {
    const r = await fetch(lib + f, { integrity: 'sha384-' + hash });
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'text/javascript' }));
  }));
  const pdfjs = await import(main);
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs;
})().catch((e) => { pdfjsReady = null; throw e; });
/** A PDF in the panel. Where the browser cannot show a PDF in a frame (Chrome on Android), its pages are drawn with pdf.js. */
export function pdfFrame(url) {
  if (navigator.pdfViewerEnabled !== false) return h('iframe', { src: url + '#navpanes=0&view=FitH' });
  const box = h('div', { class: 'pdf-pages' }, h('p', { class: 'muted center' }, 'טוען…'));
  (async () => {
    const lib = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
    const pdfjs = await loadPdfjs(lib);
    // Chrome on Android drops letters, dots and slashes from a PDF's embedded fonts when they are loaded as web fonts:
    // pdf.js draws every glyph as a path instead (disableFontFace). The character maps and standard fonts are for
    // PDFs that name a font without carrying it.
    const doc = await pdfjs.getDocument({ url, cMapUrl: lib.replace('build/', 'cmaps/'), cMapPacked: true,
      standardFontDataUrl: lib.replace('build/', 'standard_fonts/'), disableFontFace: true }).promise;
    await new Promise((r) => requestAnimationFrame(r));
    const width = (box.clientWidth || innerWidth) * (devicePixelRatio || 1);
    box.textContent = '';
    for (let n = 1; n <= doc.numPages; n++) {
      if (!box.isConnected) return;
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = h('canvas', { width: Math.round(vp.width), height: Math.round(vp.height) });
      box.append(canvas);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
  })().catch((e) => { box.textContent = ''; box.append(h('p', { class: 'warn-text' }, 'לא הצלחתי להציג את ה-PDF: ' + e.message)); });
  return box;
}
/**
 * An invoice image in the panel: turned as saved, the wheel zooms in and out around the pointer, a drag moves a
 * zoomed image, and a click (not a drag) makes the panel bigger or smaller.
 */
export function imageStage(v, stored, toggle) {
  const rot = stored.rotate ?? 0;
  v.zoom ??= 1; v.pan ??= [0, 0];
  const img = h('img', { src: v.url, draggable: 'false', class: rot % 180 ? 'turned' : '' });
  const place = () => {
    img.style.transform = `translate(-50%, -50%) translate(${v.pan[0]}px, ${v.pan[1]}px) rotate(${rot}deg) scale(${v.zoom})`;
    img.style.cursor = v.zoom > 1 ? 'grab' : v.big ? 'zoom-out' : 'zoom-in';
  };
  const stage = h('div', { class: 'img-stage', title: 'גלגלת: זום · גרירה: הזזה · לחיצה: הגדלת החלון',
    onwheel: (e) => {
      e.preventDefault();
      const z = Math.min(8, Math.max(1, v.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      const b = stage.getBoundingClientRect();
      const c = [e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2];
      // The point under the pointer stays under it.
      v.pan = z === 1 ? [0, 0] : v.pan.map((p, i) => c[i] - (c[i] - p) * (z / v.zoom));
      v.zoom = z;
      place();
    },
    onmousedown: (e) => {
      if (e.button) return;
      const start = [e.clientX, e.clientY], from = [...v.pan];
      let moved = false;
      const move = (m) => {
        const d = [m.clientX - start[0], m.clientY - start[1]];
        if (Math.abs(d[0]) + Math.abs(d[1]) > 4) moved = true;
        if (moved && v.zoom > 1) { v.pan = [from[0] + d[0], from[1] + d[1]]; place(); }
      };
      const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); if (!moved) toggle(); };
      addEventListener('mousemove', move);
      addEventListener('mouseup', up);
    } }, img);
  place();
  return stage;
}
