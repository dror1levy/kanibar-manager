// Saving: localStorage, the one folder in Drive with the state file and the files added by hand, and the three-way merge.

import { APP, BASE, DRIVE, LOCAL, UPLOAD } from './const.js';
import { data, empty, note, same, setData, stable, tokenFresh, ui } from './state.js';

let driveFileId = null, folderId = null, saveTimer = null;
// What Drive held at the last sync. Everything that changed here since is what this computer has to say;
// the rest Drive may have changed meanwhile (the phone), and that comes along.
let base = (() => { try { return JSON.parse(localStorage.getItem(BASE) || 'null'); } catch { return null; } })();
function setBase(d) { base = d; try { localStorage.setItem(BASE, JSON.stringify(d)); } catch { /* no room: the next sync keeps whichever copy is fuller */ } }
/** An invoice without the stamp that only says when it last changed. */
const invBody = (i) => { if (!i) return null; const { touched: _t, ...rest } = i; return rest; };
/** The invoices that are not in the deleted list. A deleted one keeps its place in data.invoices (with `deleted`, the
 *  time it was deleted) so it can be restored, and so the scans still know its email and file and never bring it back. */
export const live = () => data.invoices.filter((i) => !i.deleted);
/** Deletes an invoice into the deleted list, or brings it back from there. */
export function setDeleted(id, on) {
  const stored = data.invoices.find((x) => x.id === id);
  if (!stored) return;
  if (on) stored.deleted = Date.now(); else delete stored.deleted;
  save();
}
/** Marks every invoice that changed here since the last sync, so a merge can tell whose edit is the newer one. */
function stampTouched() {
  if (!base) return;
  const was = new Map((base.invoices ?? []).map((i) => [i.id, invBody(i)]));
  const now = Date.now();
  for (const i of data.invoices) if (!same(invBody(i), was.get(i.id))) i.touched = now;
}
export let pendingSave = false, lastLocalSave = 0;
export let savedAt = 0; // bumped on every save, so what is derived from the invoices is worked out again
export function save(toDrive = true) {
  savedAt++;
  if (toDrive) { lastLocalSave = Date.now(); stampTouched(); }
  localStorage.setItem(LOCAL, JSON.stringify(data));
  if (!toDrive || !ui.token) return;
  // The token ran out: the copy here is kept, and Drive gets it right after the next click renews the token.
  if (ui.stale || !tokenFresh()) { pendingSave = true; return; }
  clearTimeout(saveTimer); saveTimer = setTimeout(() => saveDrive().then(() => { saveFails = 0; }).catch(saveFailed), 1500);
}
/** What was kept here while the sign-in was old goes up now. */
export function savePending() { if (pendingSave) { pendingSave = false; save(); } }
// A failed save (no network for a moment, the phone's screen off) is tried again quietly; only a lasting failure is said.
export let saveFails = 0;
function saveFailed(e) {
  saveFails++;
  if (saveFails >= 4) note('השמירה ב-Drive נכשלה כמה פעמים: ' + e.message + '. השינויים שמורים כאן וישמרו כשהחיבור יחזור.');
  clearTimeout(saveTimer); saveTimer = setTimeout(() => save(), Math.min(60000, 5000 * saveFails));
}

export async function drive(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { Authorization: 'Bearer ' + ui.token, ...(init.headers ?? {}) } });
  if (r.status === 401) { ui.stale = true; throw new Error('פג תוקף ההתחברות, התחבר שוב'); }
  if (!r.ok) throw new Error(`Drive ${r.status}`);
  return r.status === 204 ? null : r.json();
}
export async function folder() {
  if (folderId) return folderId;
  const q = `mimeType='application/vnd.google-apps.folder' and appProperties has { key='app' and value='${APP}' } and trashed=false`;
  folderId = (await drive(`${DRIVE}?q=${encodeURIComponent(q)}&fields=files(id)`)).files?.[0]?.id;
  folderId ??= (await drive(`${DRIVE}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'קניבר - חשבוניות', mimeType: 'application/vnd.google-apps.folder', appProperties: { app: APP } }) })).id;
  return folderId;
}
export async function uploadFile(name, type, bytes, props) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [await folder()], appProperties: { app: APP, ...props } })], { type: 'application/json' }));
  form.append('file', new Blob([bytes], { type }));
  return (await drive(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form })).id;
}
export async function loadDrive() {
  const q = `appProperties has { key='app' and value='${APP}' } and appProperties has { key='role' and value='state' } and trashed=false`;
  const f = (await drive(`${DRIVE}?q=${encodeURIComponent(q)}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`)).files?.[0];
  if (!f) return;
  driveFileId = f.id;
  const remote = await drive(`${DRIVE}/${f.id}?alt=media`);
  const merged = mergeState(remote);
  const mine = stable(merged);
  if (mine !== stable(data)) { setData(merged); save(false); }
  setBase(JSON.parse(JSON.stringify(merged)));
  ui.synced = Date.now();
  // What this computer had and Drive did not now goes up, so the phone sees it too.
  if (mine !== stable(remote) && ui.token && !ui.stale && tokenFresh()) saveDrive().catch(() => {});
}
/**
 * The copy here and the copy in Drive, brought together against the one Drive last had: an invoice or a
 * setting that changed on one side only takes that side's value, so the phone's import and an edit here no
 * longer wipe each other. Changed on both: for an invoice the newer edit wins, elsewhere this computer does.
 */
function mergeState(remote) {
  // Nothing to compare against (first sign-in here, or the base was lost): keep whichever copy has more work in it.
  if (!base) {
    const size = (d) => (d.invoices?.length ?? 0) + Object.keys(d.scanned ?? {}).length;
    return size(remote) >= size(data) ? { ...empty(), ...remote } : data;
  }
  const out = { ...empty(), ...merge3(base, data, remote) };
  out.invoices = mergeInvoices(base.invoices ?? [], data.invoices ?? [], remote.invoices ?? []);
  out.lastScan = Math.max(data.lastScan ?? 0, remote.lastScan ?? 0);
  return out;
}
/** One invoice per id: the side that changed it decides, and if both did, the one edited later. */
function mergeInvoices(b, l, r) {
  const [mb, ml, mr] = [b, l, r].map((list) => new Map(list.map((i) => [i.id, i])));
  const out = [];
  for (const id of new Set([...mr.keys(), ...ml.keys()])) {
    const [was, here, there] = [mb.get(id), ml.get(id), mr.get(id)];
    const changedHere = !same(invBody(here), invBody(was)), changedThere = !same(invBody(there), invBody(was));
    // Gone on one side is a deletion that side made, and it stands unless the other side changed the invoice.
    // Moved to the deleted list on one side while the other only edited it: the deletion stands, whichever was later,
    // so an edit made elsewhere before that device heard of the deletion does not bring the invoice back.
    const binned = (x) => !was?.deleted && !!x?.deleted;
    const pick = !changedHere ? there : !changedThere ? here : binned(here) !== binned(there) ? (binned(here) ? here : there)
      : (here?.touched ?? 0) >= (there?.touched ?? 0) ? here : there;
    if (pick) out.push(pick);
  }
  return out;
}
/** The settings, key by key: what changed here wins over what did not, and what Drive changed comes along. */
function merge3(was, here, there) {
  if (same(here, there)) return here;
  if (same(here, was)) return there;
  if (same(there, was)) return here;
  const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isMap(here) || !isMap(there)) return here;
  const out = {};
  for (const k of new Set([...Object.keys(here), ...Object.keys(there)])) {
    const v = merge3(isMap(was) ? was[k] : undefined, here[k], there[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
async function saveDrive() {
  const text = JSON.stringify(data);
  const blob = new Blob([text], { type: 'application/json' });
  if (driveFileId) {
    await drive(`${UPLOAD}/${driveFileId}?uploadType=media&fields=id`, { method: 'PATCH', body: blob });
  } else {
    driveFileId = await uploadFile('kanibar-invoices.json', 'application/json', blob, { role: 'state' });
  }
  // Drive now holds exactly this: it is what the next merge compares both copies against.
  setBase(JSON.parse(text));
}
export async function driveList(q, fields) {
  const out = [];
  let page = '';
  do {
    const r = await drive(`${DRIVE}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(${fields})&pageSize=1000${page ? '&pageToken=' + page : ''}`);
    out.push(...(r.files ?? []));
    page = r.nextPageToken;
  } while (page);
  return out;
}
export const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
