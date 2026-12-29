// Who may use the invoice functions: the owner alone. The site's sign-in is open to any Google account, so a token issued to
// the site is not enough: it must be of the account in env OWNER_EMAIL. With no OWNER_EMAIL nobody is let in.
const KEEP = 600; // seconds a checked sign-in is remembered

export function ownerCheck({ clientId, email, ask = fetch }) {
  const owner = String(email ?? '').trim().toLowerCase();
  const verified = new Map(); // token -> {until, scopes}
  /** The owner's token when it is issued to the site's client with [scope]; else null. */
  async function check(auth, scope) {
    const token = /^Bearer ([\w.~+/=-]{20,4096})$/.exec(auth ?? '')?.[1];
    if (!token || !clientId || !owner) return null;
    let v = verified.get(token);
    if (!v || v.until < Date.now()) {
      const r = await ask('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const info = await r.json();
      if (info.aud !== clientId && info.azp !== clientId) return null;
      // The site signs in with drive.file, which can read whose account it is.
      const a = await ask('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10000) });
      if (!a.ok || String((await a.json()).user?.emailAddress ?? '').trim().toLowerCase() !== owner) return null;
      v = { until: Date.now() + Math.min(+info.expires_in || 0, KEEP) * 1000, scopes: String(info.scope ?? '').split(' ') };
      if (verified.size > 200) verified.clear();
      verified.set(token, v);
    }
    return v.scopes.includes(scope) ? token : null;
  }
  // Google did not answer: not let in, and asked again next time.
  return (auth, scope) => check(auth, scope).catch((e) => { console.warn('sign-in check failed', e?.name); return null; });
}
