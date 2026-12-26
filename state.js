// The data and the screen state, the slots the page is wired to at startup, and the small questions every part asks
// (is the sign-in fresh, is this the phone's list).

import { ASIDE_TABS, AUTH, LOCAL } from './const.js';

export const empty = () => ({ version: 1, invoices: [], scanned: {}, supplierCategory: {}, supplierLocation: {}, lastScan: 0 });
export let data = load();
/** The copy here and the copy in Drive became one: from now on that is the data. */
export const setData = (d) => { data = d; };
export const ui = { tab: 'summary', f: {}, search: '', token: null, email: '', busy: null, message: null, dialog: null };

function load() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(LOCAL) || '{}') }; } catch { return empty(); }
}
export const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// The same two states written the same way, so that a merge which only reordered the keys does not look like a change.
export const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
export const note = (text, kind = 'error') => { ui.message = { text, kind }; render(); };
// This device's own id, kept in the browser, to tell its own import (one it will go on with) apart from another device's.
export const SESSION = localStorage.getItem('kanibar-device') || (() => { const id = Math.random().toString(36).slice(2); localStorage.setItem('kanibar-device', id); return id; })();
// The Google token lasts an hour. Renew it quietly when it ran out, or when Google says 401 anyway.
export const tokenFresh = () => { try { const a = JSON.parse(localStorage.getItem(AUTH) || 'null'); return !!a && a.token === ui.token && a.until > Date.now(); } catch { return false; } };

// Where the invoices tab is the phone's list (phone.js) and not the table.
export const narrow = matchMedia('(max-width: 640px)');
export const onPhone = () => narrow.matches && data.invoices.length > 0 && ['list', ...ASIDE_TABS].includes(ui.tab);

// The page is drawn by shell.js and a sign-in is finished by app.js, and the parts below must not import either of
// them: that would close a circle of imports. app.js fills both slots when it starts.
export let render = () => {};
export let afterSignIn = async () => {};
export const wire = (drawPage, signedIn) => { render = drawPage; afterSignIn = signedIn; };
