// deno test --no-check --allow-net=127.0.0.1 cloud/net.test.js (a server on this computer only; nothing outside is asked)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { getter, privateIp } from './net.js';
import { ownerCheck } from './owner.js';

test('addresses that are not public, in every way they are written', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:0:1::1', '2001:db8::1', 'fd00::1', 'fc00::1', 'fe80::1', 'febf::1', 'ff02::1', 'nonsense', '']) assert.equal(privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.0.3.1', '2a00:1450:4028:80a::200e', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(privateIp(ip), false, ip);
});

test('internal addresses are refused before anything is asked', async () => {
  let asked = 0;
  const get = getter({ maxBytes: 1000, resolve: (h, o, cb) => { asked++; cb(new Error('no')); } });
  for (const u of ['http://127.0.0.1/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:169.254.169.254]/', 'http://2130706433/', 'http://0x7f.1/', 'http://metadata.google.internal/', 'http://metadata.google.internal./',
    'http://localhost/', 'https://example.com:8080/', 'file:///etc/passwd', 'ftp://example.com/', 'not an address']) assert.equal(await get(u), null, u);
  assert.equal(asked, 0);
});

test('a name that answers an internal address is refused at the connection itself', async () => {
  for (const addrs of [[{ address: '127.0.0.1', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }], [{ address: '::ffff:7f00:1', family: 6 }], []]) {
    const get = getter({ maxBytes: 1000, resolve: (h, o, cb) => cb(null, addrs) });
    await assert.rejects(get('http://rebind.example/'), /not a public address/);
  }
});

test('files, redirects, packed answers and the size limit', async () => {
  const server = http.createServer((q, s) => {
    if (q.url === '/hop') { s.writeHead(302, { location: '/file' }); return s.end(); }
    if (q.url === '/inside') { s.writeHead(302, { location: 'http://10.0.0.1/' }); return s.end(); }
    if (q.url === '/loop') { s.writeHead(302, { location: '/loop' }); return s.end(); }
    if (q.url === '/packed') { s.writeHead(200, { 'content-encoding': 'gzip' }); return s.end(zlib.gzipSync('%PDF packed')); }
    if (q.url === '/bomb') { s.writeHead(200, { 'content-encoding': 'gzip' }); return s.end(zlib.gzipSync(Buffer.alloc(500000))); }
    if (q.url === '/big') { s.writeHead(200); return s.end(Buffer.alloc(5000)); }
    if (q.url === '/gone') { s.writeHead(404); return s.end('no'); }
    s.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="a.pdf"' });
    s.end('%PDF 1');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = String(server.address().port), at = (p) => `http://shop.example:${port}${p}`;
  // Only this test's own server counts as public.
  const get = getter({ maxBytes: 1000, ports: ['', port], isPrivate: (ip) => ip !== '127.0.0.1', resolve: (h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]) });
  try {
    const f = await get(at('/hop'));
    assert.deepEqual([f.bytes.toString(), f.type, f.disposition, f.url], ['%PDF 1', 'application/pdf', 'attachment; filename="a.pdf"', at('/file')]);
    assert.equal((await get(at('/packed'))).bytes.toString(), '%PDF packed');
    for (const p of ['/inside', '/loop', '/bomb', '/big', '/gone']) assert.equal(await get(at(p)), null, p);
  } finally { await new Promise((ok) => { server.close(ok); server.closeAllConnections?.(); }); }
});

test('only the owner\'s sign-in, issued to the site, with the scope', async () => {
  const SCOPE = 'drive.file', TOKEN = 'Bearer ' + 't'.repeat(30);
  const google = (over = {}) => {
    const g = { aud: 'site', email: 'Owner@x.test', scope: 'openid drive.file', ok: true, calls: 0, ...over };
    g.ask = (url) => { g.calls++; return Promise.resolve({ ok: g.ok, json: () => Promise.resolve(url.includes('tokeninfo') ? { aud: g.aud, scope: g.scope, expires_in: '3000' } : { user: { emailAddress: g.email } }) }); };
    return g;
  };
  const check = (g, email = 'owner@x.test') => ownerCheck({ clientId: 'site', email, ask: g.ask });
  const g = google(), allowed = check(g);
  assert.equal(await allowed(TOKEN, SCOPE), 't'.repeat(30));
  assert.equal(await allowed(TOKEN, SCOPE), 't'.repeat(30));
  assert.equal(g.calls, 2); // remembered
  assert.equal(await allowed(TOKEN, 'gmail.readonly'), null);
  assert.equal(await check(google({ email: 'stranger@x.test' }))(TOKEN, SCOPE), null);
  assert.equal(await check(google({ email: undefined }))(TOKEN, SCOPE), null);
  assert.equal(await check(google({ aud: 'another app' }))(TOKEN, SCOPE), null);
  assert.equal(await check(google({ ok: false }))(TOKEN, SCOPE), null);
  assert.equal(await ownerCheck({ clientId: 'site', email: 'owner@x.test', ask: () => Promise.reject(new Error('no network')) })(TOKEN, SCOPE), null);
  for (const unset of ['', undefined]) assert.equal(await check(google({ email: '' }), unset)(TOKEN, SCOPE), null);
  for (const bad of [undefined, '', 'Bearer short', 'Basic ' + 't'.repeat(30)]) assert.equal(await allowed(bad, SCOPE), null);
});
