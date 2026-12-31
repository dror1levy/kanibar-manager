// The people tab's data between the site and the phone. The site leaves the list of people in Drive (role=wa-people), the
// Android app summarizes their chats (People.kt), leaves the groups' names to pick from (role=wa-groups), how its last run went (role=wa-people-run) and leaves a file for each (role=wa-people-summary), and the site shows them.

import { withToken } from './auth.js';
import { APP, DRIVE, PEOPLE_TABS, UPLOAD } from './const.js';
import { orderOf } from './orders.js';
import { shownType } from './safe.js';
import { data, render, tokenFresh, ui } from './state.js';
import { drive, driveList, uploadFile } from './store.js';

const SENT = 'kanibar-people-sent';
const AGAIN = 5 * 60000;
const role = (r) => `appProperties has { key='app' and value='${APP}' } and appProperties has { key='role' and value='${r}' } and trashed=false`;

/** A phone number as WhatsApp keeps it: digits with the country code (the same rule as WaBackup.normalizePhone), or null. */
export function waPhone(text) {
  const t = String(text ?? '').trim();
  let d = t.replace(/\D/g, '');
  if (!t.startsWith('+')) d = d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? '972' + d.slice(1) : d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}
/** What the phone needs to know, and no more: the owner's notes stay out. */
export const phoneList = (people) => ({ v: 1, people: Object.entries(people ?? {}).map(([id, p]) => ({ id, name: p.name, kind: p.kind, phones: p.phones ?? [], groups: p.groups ?? [], done: Object.keys(p.done ?? {}) })) });

/** Whose move a note is: 'me' (the owner's), 'them', or 'news', which asks for nothing. Where the owner moved it to comes first. */
export function sideOf(person, i) {
  const moved = person?.moved?.[i.id];
  if (moved) return moved;
  if (i.type !== 'open') return 'news';
  // An order that somebody sent waits for the owner, whoever it names; one that the owner sent waits for them.
  if (orderOf(i) && i.from?.length) return i.from.every((m) => m.who === 'אני') ? 'them' : 'me';
  return !i.who || /(^|[\s,])אני($|[\s,])/.test(i.who) ? 'me' : 'them';
}
/** A person's notes by whose move they are, and those that are done. */
export function notesOf(person, summary) {
  const done = person?.done ?? {}, out = { me: [], them: [], news: [], closed: [] };
  for (const i of summary?.items ?? []) out[done[i.id] || i.closed ? 'closed' : sideOf(person, i)].push(i);
  for (const k of ['me', 'them']) out[k].sort(byDue);
  for (const k of ['news', 'closed']) out[k].sort(latest);
  return out;
}
const latest = (a, b) => (b.date ?? '').localeCompare(a.date ?? '');
export const byDue = (a, b) => (a.due || '9').localeCompare(b.due || '9') || latest(a, b);

/** The list in Drive, written when it changed since the last time from here. */
let sending = Promise.resolve();
export function sendPeople() {
  sending = sending.catch(() => {}).then(async () => {
    const text = JSON.stringify(phoneList(data.people));
    if (!ui.token || localStorage.getItem(SENT) === text || (!data.people && !localStorage.getItem(SENT))) return;
    await withToken(async () => {
      const f = (await driveList(role('wa-people'), 'id'))[0];
      const blob = new Blob([text], { type: 'application/json' });
      if (f) await drive(`${UPLOAD}/${f.id}?uploadType=media&fields=id`, { method: 'PATCH', body: blob });
      else await uploadFile('אנשים.json', 'application/json', blob, { role: 'wa-people' });
    });
    localStorage.setItem(SENT, text);
  });
  return sending;
}

/** The summaries, from Drive into ui.people (kept in memory only). Only files that changed are read again. */
export async function loadSummaries() {
  const st = (ui.people ??= { by: {} });
  if (st.loading) return;
  st.loading = true;
  try {
    const files = await withToken(() => driveList(role('wa-people-summary'), 'id,modifiedTime,appProperties'));
    const by = {};
    for (const f of files.sort((a, b) => a.modifiedTime.localeCompare(b.modifiedTime))) {
      const id = f.appProperties?.person, had = st.by[id];
      if (!data.people?.[id]) continue;
      by[id] = had?.file === f.id && had.modified === f.modifiedTime ? had : { file: f.id, modified: f.modifiedTime, summary: await withToken(() => drive(`${DRIVE}/${f.id}?alt=media`)) };
    }
    st.by = by; st.error = null;
    await loadRun();
    if (running()) watchRun();
  } catch (e) { st.error = e.message; }
  st.loading = false; st.at = Date.now();
}
/** Called whenever the tab is drawn: reads when it was not read lately, never with a sign-in that ran out. */
export function freshSummaries() {
  if (!ui.token || ui.stale || !tokenFresh() || ui.people?.loading || Date.now() - (ui.people?.at ?? 0) < AGAIN) return;
  // The number on the part is seen from the others too; not while hours are being typed there.
  loadSummaries().then(() => { if (PEOPLE_TABS.includes(ui.tab) && !ui.dragging && !ui.payForm && !ui.calForm) render(); });
}
/** How the phone's last run went, into ui.waRun: {state: backup/running/retry/done, at, backup, done, of, updated, error, press: how the button's backup went}. */
async function loadRun() {
  const f = (await withToken(() => driveList(role('wa-people-run'), 'id')))[0];
  if (f) ui.waRun = await withToken(() => drive(`${DRIVE}/${f.id}?alt=media`));
}
/** The phone says it is reading; one that was not heard from for long was stopped. */
export const running = () => ['backup', 'running'].includes(ui.waRun?.state) && Date.now() - ui.waRun.at < 15 * 60000;
/** The button was pressed and the phone has not answered yet. */
export const waiting = () => !!ui.waAsked && !(ui.waRun?.at > ui.waAsked);
const LOOK = 6000;
let watching = false;
/** Follows a run until it is over, showing each summary as it arrives. */
export async function watchRun() {
  if (watching) return;
  watching = true;
  try {
    const end = Date.now() + 20 * 60000;
    while (Date.now() < end && (running() || (waiting() && Date.now() - ui.waAsked < 3 * 60000))) {
      await new Promise((r) => setTimeout(r, LOOK));
      if (document.hidden || !ui.token || ui.stale || !tokenFresh()) continue;
      await loadSummaries();
      // Not under the owner's fingers: a form or a note being written stays as it is.
      if (ui.tab === 'people' && !ui.personForm && !ui.dragging && !document.activeElement?.matches('input, textarea')) render();
    }
  } finally { watching = false; }
}
/** WhatsApp's groups as the phone last listed them, into ui.waGroups: {at, groups: [{jid, name}]}, or {none} when it never did. */
export async function loadGroups() {
  if (ui.waGroups?.loading) return;
  ui.waGroups = { ...ui.waGroups, loading: true };
  try {
    const f = (await withToken(() => driveList(role('wa-groups'), 'id')))[0];
    ui.waGroups = f ? await withToken(() => drive(`${DRIVE}/${f.id}?alt=media`)) : { none: true };
  } catch (e) { ui.waGroups = { error: e.message }; }
}
/** A recording, picture or video a note was taken from, as an address the page can show. */
export const chatFile = (id, type) => withToken(async () => {
  const r = await fetch(`${DRIVE}/${id}?alt=media`, { headers: { Authorization: 'Bearer ' + ui.token } });
  if (!r.ok) throw new Error(`Drive ${r.status}`);
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: shownType(type || 'audio/ogg') }));
});
/** The summary and media of someone taken off the list go to Drive's bin. */
export async function dropSummary(id) {
  const of = (r) => withToken(() => driveList(role(r) + ` and appProperties has { key='person' and value='${id}' }`, 'id'));
  const files = [...await of('wa-people-summary'), ...await of('wa-media')];
  for (const f of files) await withToken(() => drive(`${DRIVE}/${f.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }));
  if (ui.people) delete ui.people.by[id];
}
