// What comes from outside (an email, a file, a chat, a reading by Gemini) made harmless before the page or Excel uses it.
// Pure functions, tested in tests/safe.test.js.

const SHOWN = /^(application\/pdf|image\/(jpeg|png|webp|gif|heic|heif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+)$/;
/** A file's type as the page may open it. A web page or an SVG picture can run a script with the page's own sign-in, so
 *  any type that is not a document, picture, recording or video opens as plain bytes. */
export function shownType(type) {
  const t = String(type ?? '').split(';')[0].trim().toLowerCase();
  return SHOWN.test(t) ? t : 'application/octet-stream';
}

/** An address a link may lead to: never one that runs a script. */
export const safeHref = (href) => (/^(javascript|data|vbscript):/i.test(String(href).replace(/[\u0000-\u0020]/g, '')) ? null : href);

/** A cell of a CSV file. Excel runs a text that starts like a formula, so one gets an apostrophe before it; numbers stay. */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d.,]+%?$/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
