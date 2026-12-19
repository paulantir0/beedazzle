// Changes follow the account: every browser signed in to it keeps the same ones (server/src/sync.js;
// the contract is docs/API.md, "Syncing changes"). Runs in the background worker, whatever answers the
// chat: a save, an edit, a switch, an undo or a delete goes to the server within a second, and the other
// browsers pick it up within half a minute, or at once when one of their windows is looked at.
//
// Local storage `modSync` is what this browser and the server last agreed on: { account, rev, synced:
// { id: updatedAt }, deleted: { id: { at, base } }, skipped: { id: updatedAt } }. A change whose
// updatedAt isn't the one in `synced` was made here since; one in `synced` that is gone was deleted here.
// So nothing that edits changes has to know about syncing.
import { getMods, registerAll, runInTab, undoCode, userScriptsOn } from './shared.js';
import { applyNow } from './actions.js';

const DEFAULT_API = 'https://api.beedazzle.app';
const TOKEN = /^bd_(desktop|browser)_[A-Za-z0-9]+$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const PATTERN = /^(<all_urls>|(\*|https?|ftp):\/\/(\*|(\*\.)?[^/*]+)\/.*|file:\/\/\/.*)$/;
const BATCH = 1_200_000; // characters of CSS and JavaScript sent at once
const J = JSON.stringify;

const version = (m) => Math.round(Number(m.updatedAt ?? m.createdAt) || 1);
const fresh = (account = null) => ({ account, rev: null, synced: {}, deleted: {}, skipped: {} });

// The account's sign-in (the app's, or the panel's), or the browser link of people who use their own agents.
export async function syncToken() {
  const { accountToken, cloudToken } = await chrome.storage.local.get(['accountToken', 'cloudToken']);
  return [accountToken, cloudToken].find((t) => TOKEN.test(t ?? '')) ?? null;
}

// One at a time; a call while one runs asks it to look once more before it ends.
let running = null, again = false, lastAt = 0, timer = null;
export function syncChanges() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await run();
    } while (again);
  })().catch((e) => tell({ error: e?.status === 401 ? 'signin' : String(e?.message || e) })).finally(() => {
    running = null;
    lastAt = Date.now();
  });
  return running;
}
export function syncSoon(ms = 400) {
  clearTimeout(timer);
  timer = setTimeout(syncChanges, ms);
}
// Someone is looking at this browser: show what changed on their other computers now.
export const syncIfStale = (ms = 3000) => (Date.now() - lastAt > ms ? syncChanges() : null);

// For the panel: { on, skipped } after a sync, { error } when it didn't work ('signin': the sign-in has
// ended), {} signed out.
let told = '';
async function tell(state) {
  if (J(state) === told) return;
  told = J(state);
  await chrome.storage.session.set({ syncState: state });
}

async function ask(token, body) {
  const { cloudApi } = await chrome.storage.local.get('cloudApi');
  const res = await fetch(`${(cloudApi || DEFAULT_API).replace(/\/$/, '')}/v1/mods/sync`, {
    method: 'POST', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(25000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: J(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `BeeDazzle answered ${res.status}.`), { status: res.status });
  return data;
}

// What is saved here and what was agreed on, read together so a half-made save is never sent.
function snapshot() {
  return navigator.locks.request('beedazzle-mod-edit', async () => {
    const { mods = {}, modSync } = await chrome.storage.local.get(['mods', 'modSync']);
    const s = { ...fresh(), ...modSync };
    const before = J(s);
    for (const [id, at] of Object.entries(s.synced)) {
      if (mods[id]) continue;
      s.deleted[id] = { at: Math.max(Date.now(), at + 1), base: at };
      delete s.synced[id];
    }
    // Deleted and brought back (undo) before the server heard of it.
    for (const id of Object.keys(s.deleted)) {
      if (!mods[id]) continue;
      s.synced[id] = s.deleted[id].base;
      delete s.deleted[id];
    }
    if (J(s) !== before) await chrome.storage.local.set({ modSync: s });
    return { mods, s };
  });
}

async function run() {
  // Signed out: deletions are still noted, with their time.
  const token = await syncToken();
  for (let round = 0; round < 40; round++) {
    const { mods, s } = await snapshot();
    if (!token) return tell({});
    const made = Object.values(mods).filter((m) => s.synced[m.id] !== version(m) && s.skipped[m.id] !== version(m));
    if (!made.length && !Object.keys(s.deleted).length && s.account && s.rev != null) {
      const r = await ask(token, { account: s.account, rev: s.rev });
      if (r.unchanged) return tell({ on: true, skipped: Object.keys(s.skipped).length });
      if (r.reset) {
        await chrome.storage.local.set({ modSync: fresh(r.account) });
        continue;
      }
    }
    const put = [];
    let size = 0;
    for (const m of made) {
      const n = (m.css?.length ?? 0) + (m.js?.length ?? 0);
      if (put.length && size + n > BATCH) break;
      size += n;
      put.push({ ...m, updatedAt: version(m), ...(s.synced[m.id] ? { base: s.synced[m.id] } : {}) });
    }
    // Left out of `have`: what waits for the next round, and what the server wouldn't take.
    const waiting = new Set(made.slice(put.length).map((m) => m.id));
    const have = Object.fromEntries(Object.values(mods).filter((m) => !waiting.has(m.id) && s.skipped[m.id] !== version(m)).map((m) => [m.id, version(m)]));
    const r = await ask(token, { account: s.account, rev: s.rev, have, put, deleted: s.deleted });
    if (r.reset) {
      await chrome.storage.local.set({ modSync: fresh(r.account) });
      continue;
    }
    const dropped = await take(r, have, Object.keys(s.deleted));
    if (waiting.size || r.more || r.want?.length || dropped) continue;
    const { modSync } = await chrome.storage.local.get('modSync');
    return tell({ on: true, skipped: Object.keys(modSync.skipped).length });
  }
}

// A change from the server in the shape shared.js keeps, or null when it isn't one.
function change(m) {
  if (!m || !ID.test(m.id ?? '') || !Array.isArray(m.matches) || !m.matches.length || !m.matches.every((p) => typeof p === 'string' && PATTERN.test(p))) return null;
  return {
    id: m.id, name: String(m.name || 'Untitled'), description: String(m.description ?? ''), matches: m.matches, css: String(m.css ?? ''), js: String(m.js ?? ''),
    enabled: m.enabled !== false, createdAt: Number(m.createdAt) || version(m), updatedAt: version(m),
    ...(m.featuredKey ? { featuredKey: String(m.featuredKey) } : {}), ...(m.source && typeof m.source === 'object' ? { source: m.source } : {}),
  };
}

// The same change added on two computers before they synced: the same one that comes with BeeDazzle, or
// the same name, sites and code.
const twins = (a, b) => a.id !== b.id && J(a.matches) === J(b.matches) && !a.source === !b.source &&
  ((a.featuredKey && a.featuredKey === b.featuredKey) || (a.name === b.name && (a.css || '') === (b.css || '') && (a.js || '') === (b.js || '')));

// Saves what the server answered to `have`. A change edited or deleted here while the answer was on its
// way keeps what was done here; the next round sends it. Returns whether twins were dropped (to send too).
async function take(r, have, sentDeleted) {
  const was = new Map(); // id -> the change as it was here, for each one this touches
  let after = {}, dropped = false;
  await navigator.locks.request('beedazzle-mod-edit', async () => {
    const mods = await getMods();
    const { modSync } = await chrome.storage.local.get('modSync');
    const s = { ...fresh(), ...modSync, account: r.account, rev: r.rev ?? null };
    for (const id of sentDeleted) delete s.deleted[id];
    for (const [id, at] of Object.entries(have)) s.synced[id] = at;
    for (const id of r.want ?? []) delete s.synced[id];
    const same = (id) => (mods[id] ? version(mods[id]) : undefined) === have[id];
    const touch = (id) => was.has(id) || was.set(id, mods[id] ?? null);
    for (const id of r.deleted ?? []) {
      if (!same(id) || !mods[id]) continue;
      touch(id);
      delete mods[id];
      delete s.synced[id];
    }
    for (const raw of r.mods ?? []) {
      const m = change(raw);
      if (!m || !same(m.id)) continue;
      touch(m.id);
      mods[m.id] = m;
      s.synced[m.id] = m.updatedAt;
      const twin = Object.values(mods).find((x) => twins(x, m));
      if (!twin) continue;
      // The later one stays, so every computer picks the same one.
      const loser = [twin, m].sort((a, b) => version(a) - version(b) || (a.id < b.id ? 1 : -1))[0];
      touch(loser.id);
      delete mods[loser.id];
      dropped = true;
    }
    s.skipped = Object.fromEntries(Object.entries(s.skipped).filter(([id, at]) => mods[id] && version(mods[id]) === at));
    for (const { id } of r.skipped ?? []) {
      if (!(id in have)) continue;
      s.skipped[id] = have[id];
      delete s.synced[id];
    }
    await chrome.storage.local.set(was.size ? { mods, modSync: s } : { modSync: s });
    if (was.size) await registerAll();
    after = mods;
  });
  for (const [id, before] of was) await show(before, after[id] ?? null).catch(() => {});
  return dropped;
}

// Puts a change from another computer on the pages open here. Turning one off there never reloads a page
// here, which could lose what is being typed into it: what its JavaScript can't undo goes at the next load.
async function show(before, after) {
  const on = after && after.enabled !== false;
  const was = before && before.enabled !== false;
  if (on && was && before.css === after.css && before.js === after.js && J(before.matches) === J(after.matches)) return;
  const tabsOf = (m) => chrome.tabs.query({ url: m.matches, discarded: false }).catch(() => []);
  const now = on ? await tabsOf(after) : [];
  if (was && before.js?.trim() && userScriptsOn()) {
    for (const t of await tabsOf(before)) if (!now.some((x) => x.id === t.id)) await runInTab(t.id, undoCode(before.id));
  }
  for (const t of now) await applyNow(after, t);
}
