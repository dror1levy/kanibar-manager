// The page allows its import map by a hash, which changes with every version: writes the right one into index.html.
//   deno run --allow-read --allow-write docs/csp.js
const file = new URL('../index.html', import.meta.url);
const html = Deno.readTextFileSync(file);
const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1].replace(/\r\n/g, '\n');
const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(map)))));
Deno.writeTextFileSync(file, html.replace(/'sha256-[^']*'/, `'sha256-${hash}'`));
