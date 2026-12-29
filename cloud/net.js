// Fetching a page or a file from an address that came in an email: public web addresses only, checked on every hop and on
// the very address that is connected to (a name may answer a public address first and an internal one a moment later).
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';

const MAX_REDIRECTS = 6;
const TIMEOUT = 20000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

/** True for every address that is not on the public internet (and for what is not an address). */
export function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
  }
  if (!net.isIPv6(ip)) return true;
  // Public IPv6 is 2000::/3 alone: an IPv4 address written as IPv6, loopback, local and link addresses are all outside it.
  const [first, second] = ip.toLowerCase().split(':');
  const [h, h2] = [parseInt(first || '0', 16), parseInt(second || '0', 16)];
  return (h & 0xe000) !== 0x2000 || h === 0x2002 || (h === 0x2001 && (h2 < 0x200 || h2 === 0xdb8));
}

const DECODE = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

/** [isPrivate], [ports] and [resolve] are changed only by the tests, which have no public server to ask. */
export function getter({ maxBytes, isPrivate = privateIp, ports = ['', '80', '443'], resolve = dns.lookup }) {
  /** The connection's own name lookup: refuses a name with any internal address, and connects to what was checked. */
  const lookup = (host, options, done) => resolve(host, { ...options, all: true }, (err, addrs) => {
    if (err) return done(err);
    if (!addrs.length || addrs.some((a) => isPrivate(a.address))) return done(new Error('not a public address'));
    return options.all ? done(null, addrs) : done(null, addrs[0].address, addrs[0].family);
  });
  const publicUrl = (raw) => {
    let u;
    try { u = new URL(raw); } catch { return null; }
    if (!['http:', 'https:'].includes(u.protocol) || !ports.includes(u.port)) return null;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (/(^|\.)(internal|local|localhost)\.?$/i.test(host)) return null;
    // An address written as a number is connected to without a lookup, so it is checked here.
    return net.isIP(host) && isPrivate(host) ? null : u;
  };
  const request = (u) => new Promise((ok, fail) => {
    const headers = { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': '*', 'Accept-Encoding': 'gzip, deflate, br' };
    (u.protocol === 'https:' ? https : http).get(u, { headers, lookup, agent: false, signal: AbortSignal.timeout(TIMEOUT) }, ok).on('error', fail);
  });

  /** GET with redirects followed by hand. {bytes, type, disposition, url}, or null for anything refused. */
  return async function get(raw) {
    let url = raw;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const u = publicUrl(url);
      if (!u) return null;
      const r = await request(u);
      const drop = () => { r.on('error', () => {}); r.destroy(); return null; };
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { drop(); url = new URL(r.headers.location, u).toString(); continue; }
      if (r.statusCode < 200 || r.statusCode > 299 || +(r.headers['content-length'] ?? 0) > maxBytes) return drop();
      const open = DECODE[String(r.headers['content-encoding'] ?? '').trim().toLowerCase()];
      const body = open ? pipeline(r, open(), () => {}) : r;
      // Counted after unpacking: a small packed file may hold a huge one.
      const chunks = [];
      let size = 0;
      for await (const c of body) { size += c.length; if (size > maxBytes) return drop(); chunks.push(c); }
      return { bytes: Buffer.concat(chunks), type: r.headers['content-type'] ?? null, disposition: r.headers['content-disposition'] ?? null, url: u.toString() };
    }
    return null;
  };
}
