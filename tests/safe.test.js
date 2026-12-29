// deno test --allow-read tests/safe.test.js
import { csvCell, safeHref, shownType } from '../safe.js';

const same = (got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) throw new Error(`\n got: ${a}\nwant: ${b}`); };
const read = (f) => Deno.readTextFileSync(new URL('../' + f, import.meta.url)).replace(/\r\n/g, '\n');

Deno.test('a file opens as what it is only when it cannot run a script', () => {
  for (const t of ['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'audio/ogg', 'video/mp4']) same(shownType(t), t);
  same([shownType('image/JPEG; x=1'), shownType('audio/ogg; codecs=opus')], ['image/jpeg', 'audio/ogg']);
  for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'text/javascript', '', null, undefined]) same(shownType(t), 'application/octet-stream');
});
Deno.test('a link never runs a script', () => {
  for (const u of ['javascript:alert(1)', ' JaVaScript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:x', 'data:text/html,x', 'vbscript:x']) same(safeHref(u), null);
  for (const u of ['https://a.test/?q=javascript:', '#', 'kanibar://whatsapp', 'blob:https://a.test/1', 'staff/']) same(safeHref(u), u);
});
Deno.test('a formula in a CSV is text; numbers stay numbers', () => {
  same(['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\t=1'].map(csvCell), ['"\'=HYPERLINK(""http://x"",""y"")"', '"\'+1+1"', '"\'-2+3"', '"\'@SUM(A1)"', '"\'\t=1"']);
  same([-12.5, 0, null, '123-4', 'מכולת "השכן"', '-5'].map(csvCell), ['"-12.5"', '"0"', '""', '"123-4"', '"מכולת ""השכן"""', '"-5"']);
});
// The import map is the one script written inside index.html, and the page allows it by its hash alone. After raising the
// version: deno run --allow-read --allow-write docs/csp.js
Deno.test('index.html: the page\'s rules allow its own import map, and nothing written into the page', async () => {
  const html = read('index.html');
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1];
  const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(map)))));
  const rules = /script-src ([^;]*);/.exec(html)[1];
  if (!rules.includes(`'sha256-${hash}'`)) throw new Error('the hash is old: deno run --allow-read --allow-write docs/csp.js');
  for (const f of ['index.html', 'staff/index.html']) if (/unsafe-(inline|eval)/.test(/script-src ([^;]*);/.exec(read(f))[1])) throw new Error(f);
  if (/<script(?![^>]*(src=|importmap))/.test(html + read('staff/index.html')) || /\son[a-z]+=/i.test(html + read('staff/index.html'))) throw new Error('a script inside the page');
});
Deno.test('every module has its line in the import map, all of one version', () => {
  const html = read('index.html');
  const js = [...Deno.readDirSync(new URL('..', import.meta.url))].map((f) => f.name).filter((n) => n.endsWith('.js') && !['app.js', 'sw.js'].includes(n));
  same(js.filter((n) => !html.includes(`"./${n}": "./${n}?v=`)), []);
  same(new Set([...html.matchAll(/\.js\?v=(\d+)/g)].map((m) => m[1])).size, 1);
});
