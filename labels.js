// What a document is marked with: its state, its source, its link to the email.

import { CONFIG } from './config.js';
import { h, icon } from './dom.js';
import { mimeType } from './gmail.js';
import { ui } from './state.js';

/** What matters about an invoice at a glance: [text, tone] pairs, its state first. */
export function labels(i) {
  const state = i.excluded ? ['לא הוצאה של המסעדה', 'muted'] : i.dup ? ['כפילות', 'muted'] : i.covered ? ['קבלה על חשבונית קיימת', 'muted']
    : i.notExpense ? [i.notExpense, 'muted'] : i.status === 'not' ? ['לא חשבונית', 'muted'] : i.early ? ['לפני תחילת הפעילות', 'muted']
    : i.recheck ? ['הוחזרה לבדיקה', 'warn'] : i.waiting ? ['ממתין לאישור', 'warn'] : i.needsCheck ? ['צריך השלמה', 'warn'] : i.counted ? ['נספר בדוח', 'ok'] : ['לבדיקה', 'warn'];
  const short = (s) => (s.length > 28 ? s.slice(0, 27) + '…' : s);
  return [state,
    i.noTaxInvoice ? ['🚩 קבלה בלי חשבונית מס', 'warn'] : null,
    i.approved ? ['אושרה ידנית ✓', 'ok'] : null,
    i.waiting && i.missing.some((c) => c.id !== 'buyer') ? ['חסר: ' + i.missing.filter((c) => c.id !== 'buyer').map((c) => c.name).join(', '), 'warn'] : null,
    i.waiting && i.buyer === 'unknown' ? ['לא כתוב שם לקוח', 'warn'] : null,
    i.waiting && i.buyer === 'other' ? ['על שם: ' + short(i.buyerName || i.buyerTaxId || ''), 'warn'] : null,
    { error: ['הקריאה נכשלה', 'warn'], link: ['קישור שלא הצלחתי להוריד', 'warn'], nofile: ['אין קובץ ואין קישור', 'warn'], locked: ['קובץ מוגן בסיסמה', 'warn'] }[i.status] ?? null,
    i.status === 'ok' && !i.excluded && !i.notExpense && i.total == null ? ['חסר סכום', 'warn'] : null,
    i.status === 'ok' && !i.excluded && !i.notExpense && !i.date ? ['חסר תאריך', 'warn'] : null,
    i.keepAsInvoice ? ['סומן ידנית כחשבונית', 'muted'] : null,
  ].filter(Boolean);
}
/** The row whose file is open in the side panel. */
const isOpen = (i) => !!ui.viewer && ui.viewer.inv?.id === i.id;
// After the panel closes, its row stays marked and fades out over a few seconds, so you see where you were.
export const FADE = 5000;
/** The marking of a row: 'active' while its file is open, 'fade' (with the time already gone) right after. */
export const mark = (i) => {
  if (isOpen(i)) return { class: 'active' };
  const gone = ui.lastOpen?.id === i.id ? Date.now() - ui.lastOpen.at : Infinity;
  return gone < FADE ? { class: 'fade', style: `animation-delay:-${gone}ms` } : { class: '' };
};
// Where an invoice came from, shown beside it: the email scan, a link in an email, WhatsApp (an exported chat), a file
// shared to the app from the phone, or added by hand (a photo or typed in).
export const sourceName = (i) => i.source === 'whatsapp' ? 'ווטסאפ' + (i.chat ? ` · ${i.chat}` : '') : i.shared ? 'שיתוף מהטלפון' : i.source === 'files' ? 'קובץ'
  : i.source === 'manual' ? (/^image\//.test(mimeType(i.fileName ?? '')) ? 'תמונה' : 'ידני') : i.link ? 'קישור במייל' : 'מייל';
export const sourceKind = (i) => (i.source === 'whatsapp' ? 'wa' : i.shared ? 'share' : i.source === 'manual' || i.source === 'files' ? 'manual' : i.link ? 'link' : 'mail');
const sourceIcon = (i) => icon(i.source === 'whatsapp' ? 'chat' : i.shared ? 'phone' : i.source === 'files' ? 'clip'
  : i.source === 'manual' ? (/^image\//.test(mimeType(i.fileName ?? '')) ? 'camera' : 'pencil') : i.link ? 'link' : 'mail');
export const SOURCES = [['mail', 'מייל'], ['link', 'קישור במייל'], ['wa', 'ווטסאפ'], ['share', 'שיתוף מהטלפון'], ['manual', 'ידני / תמונה / קובץ']];
export const sourceTag = (i) => h('span', { class: 'tag srctag src-' + sourceKind(i), title: 'מקור החשבונית' }, sourceIcon(i), sourceName(i));
// authuser picks the restaurant account, or asks to sign in to it; /u/<email>/ gave a 404 when that account was not signed in.
export const emailUrl = (inv) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(ui.email || CONFIG.expectedEmail || 0)}#all/${inv.emailId}`;
