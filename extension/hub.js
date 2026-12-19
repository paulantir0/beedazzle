// The mod hub, from the extension's side (the server's contract is docs/API.md, "Mod hub"):
// - beedazzle.app asks to install a public site mod (runtime.onMessageExternal; the manifest's
//   externally_connectable lets only that site ask). The extension fetches that exact version itself,
//   checks its fingerprint, and shows the code in its own window (hub-install.html). Nothing is saved
//   until the person clicks Install there. The site only ever learns the outcome.
// - Installed hub mods are ordinary mods with a `source`; once an hour (and when the side panel asks)
//   the extension asks the hub whether they have new versions or were taken down. It never applies an
//   update by itself. A mod BeeDazzle took down is switched off and stays off.
// - The side panel's "Share publicly" sends a local mod to the hub as a draft and opens it on
//   beedazzle.app, where the person reviews and publishes it.
import { getMods, putMods, registerAll, userScriptsOn } from './shared.js';
import { takeOff } from './actions.js';
import { track } from './analytics.js';

const DEFAULT_API = 'https://api.beedazzle.app';
const SITE = 'https://beedazzle.app';
const NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const REPO_ID = /^rep_[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^bd_(desktop|browser)_[A-Za-z0-9]+$/;
const CHECK_ALARM = 'beedazzle-hub-check';
const CONFIRM_MS = 10 * 60 * 1000; // how long an install waits for the person's answer
const PANEL_CHECK_MS = 5 * 60 * 1000; // the panel asks at most this often
const FILE_MAX = 200 * 1000;

const fail = (code, error) => ({ ok: false, code, error });
class HubError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// sha256 hex of the version's files, the way the hub computes it.
export async function filesSha(files) {
  const canon = JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]]));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hubToken() {
  const { accountToken, cloudToken } = await chrome.storage.local.get(['accountToken', 'cloudToken']);
  return [accountToken, cloudToken].find((t) => TOKEN.test(t ?? '')) ?? null;
}

async function call(path, { method = 'GET', body, token } = {}) {
  const { cloudApi } = await chrome.storage.local.get('cloudApi');
  const res = await fetch(`${(cloudApi || DEFAULT_API).replace(/\/$/, '')}/v1/hub/${path}`, {
    method, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `BeeDazzle answered ${res.status}.`), { status: res.status });
  return data;
}

// A page on the website (or a local copy of it in development), never anything else.
function webUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) ? u.href : null;
  } catch {
    return null;
  }
}

// Chrome match patterns, as css-runtime.js and chrome.userScripts read them.
const validPattern = (p) => typeof p === 'string' && p.length <= 2000 && (p === '<all_urls>' || /^(\*|https?|ftp):\/\/(\*|(\*\.)?[^/*]+)\/.*$/.test(p) || /^file:\/\/\/.*$/.test(p));
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- installing, from beedazzle.app ----------

let pending = null; // the one install waiting for an answer: { id, request, windowId, resolve, timer }

async function hello() {
  const installed = {};
  for (const m of Object.values(await getMods())) {
    if (REPO_ID.test(m.source?.repo_id ?? '')) installed[m.source.repo_id] = { version: m.source.version, sha: m.source.sha, enabled: m.enabled !== false };
  }
  return { ok: true, version: chrome.runtime.getManifest().version, user_scripts: userScriptsOn(), installed };
}

// Fetches the version from the hub itself (whatever the site said), checks it, and returns what the
// confirm window shows and what Install saves: the same object, so what was shown is what runs.
// `seen`: the fingerprint the visitor saw on beedazzle.app, if the site sent it.
async function prepare(handle, slug, n, id, seen) {
  const base = `mods/${handle}/${slug}`;
  let repo, version;
  try {
    ({ repo } = await call(base));
    ({ version } = await call(`${base}/versions/${n}`));
  } catch (e) {
    if (e.status === 404 || e.status === 410) throw new HubError('not_found', 'BeeDazzle has no such mod, or no such version of it.');
    throw new HubError('failed', `BeeDazzle couldn't fetch this mod: ${e.message}`);
  }
  if (!repo || !REPO_ID.test(repo.id ?? '')) throw new HubError('failed', 'BeeDazzle sent this mod back incomplete.');
  if (repo.kind !== 'site') throw new HubError('not_site', 'This mod changes an app, not a website. Install it from the BeeDazzle app.');
  const files = version?.files;
  if (!files || typeof files !== 'object' || Object.values(files).some((f) => typeof f !== 'string') || version.n !== n) throw new HubError('failed', 'BeeDazzle sent this version back incomplete.');
  const sha = await filesSha(files);
  if (sha !== version.sha) throw new HubError('sha_mismatch', 'This version’s files don’t match their fingerprint, so BeeDazzle won’t install them.');
  if (seen && seen !== sha) throw new HubError('sha_mismatch', 'This version’s fingerprint doesn’t match the one the page showed, so BeeDazzle won’t install it. Reload the page and try again.');
  let meta;
  try {
    meta = JSON.parse(files['mod.json']);
  } catch {
    throw new HubError('failed', 'This mod’s mod.json can’t be read.');
  }
  if (meta?.kind && meta.kind !== 'site') throw new HubError('not_site', 'This mod changes an app, not a website. Install it from the BeeDazzle app.');
  const matches = Array.isArray(meta?.matches) && meta.matches.length ? meta.matches : repo.matches;
  if (!Array.isArray(matches) || !matches.length || matches.length > 50 || !matches.every(validPattern)) throw new HubError('failed', 'This mod doesn’t say which sites it runs on in a way Chrome understands.');
  const css = files['style.css'] ?? '', js = files['script.js'] ?? '';
  if (!css.trim() && !js.trim()) throw new HubError('failed', 'This mod has no CSS or JavaScript to install.');
  if (css.length > FILE_MAX || js.length > FILE_MAX) throw new HubError('failed', 'This mod is bigger than the hub allows.');
  const existing = (await getMods())[`hub-${repo.id}`];
  const who = NAME.test(repo.handle ?? '') ? repo.handle : handle;
  const where = NAME.test(repo.slug ?? '') ? repo.slug : slug;
  return {
    id, repo_id: repo.id, handle: who, slug: where, url: webUrl(repo.url) ?? `${SITE}/mods/${who}/${where}`,
    name: text(repo.name || meta.name || where, 80), summary: text(repo.summary, 300), license: text(repo.license || meta.license, 40),
    version: n, sha: version.sha, head: Number.isInteger(repo.head) ? repo.head : n, head_sha: typeof repo.sha === 'string' ? repo.sha : null,
    matches: [...matches], css, js, previous: Number.isInteger(existing?.source?.version) ? existing.source.version : null, edited: !!existing?.source?.edited,
    expires_at: Date.now() + CONFIRM_MS,
  };
}

async function install(msg) {
  const { handle, slug, version: n, sha: seen } = msg ?? {};
  if (!NAME.test(handle ?? '') || !NAME.test(slug ?? '') || !Number.isInteger(n) || n < 1) return fail('failed', 'That isn’t a mod address BeeDazzle can install from.');
  if (seen != null && !/^[0-9a-f]{64}$/.test(seen)) return fail('sha_mismatch', 'That fingerprint isn’t one BeeDazzle can check, so it won’t install the mod.');
  if (pending) {
    if (pending.windowId != null) chrome.windows.update(pending.windowId, { focused: true }).catch(() => {});
    return fail('busy', 'Another mod is waiting for your answer in a BeeDazzle window. Finish that one first.');
  }
  const slot = (pending = { id: crypto.randomUUID() });
  try {
    slot.request = await prepare(handle, slug, n, slot.id, seen);
    await chrome.storage.session.set({ hubRequest: slot.request });
    const answer = new Promise((resolve) => (slot.resolve = resolve));
    const win = await chrome.windows.create({ type: 'popup', width: 520, height: 720, focused: true, url: `hub-install.html?req=${slot.id}` });
    slot.windowId = win?.id ?? null;
    track('mod_install_offered', facts(slot.request));
    slot.timer = setTimeout(() => {
      if (slot.windowId != null) chrome.windows.remove(slot.windowId).catch(() => {});
      finish(slot, fail('cancelled', 'Nobody answered within 10 minutes, so nothing was installed.'));
    }, CONFIRM_MS);
    return await answer;
  } catch (e) {
    if (pending === slot) pending = null;
    return e instanceof HubError ? fail(e.code, e.message) : fail('failed', `BeeDazzle couldn't install it: ${e?.message || e}`);
  }
}

const dropRequest = async () => chrome.storage.session.remove('hubRequest');

// Usage analytics (docs/ANALYTICS.md): the site's domain, CSS or JS, and whether it was an update.
const facts = (request) => ({ domain: request.matches?.[0], kind: [request.css?.trim() && 'css', request.js?.trim() && 'js'].filter(Boolean).join('+'), update: request.previous != null });

function finish(slot, result) {
  if (pending !== slot) return;
  if (slot.request) track(result.ok ? 'mod_installed' : result.code === 'cancelled' ? 'mod_install_cancelled' : 'error', result.ok || result.code === 'cancelled' ? facts(slot.request) : { type: 'hub_install', message: result.error });
  pending = null;
  clearTimeout(slot.timer);
  dropRequest().catch(() => {});
  slot.resolve?.(result);
}

// The confirm window asks for its request. After a worker restart the in-memory one is gone, but the
// copy in session storage still lets the person finish (the site then just doesn't hear back).
async function requestFor(req) {
  const request = pending?.id === req && pending.request ? pending.request : (await chrome.storage.session.get('hubRequest')).hubRequest;
  if (!request || request.id !== req || request.expires_at < Date.now()) return null;
  return request;
}

async function decide(req, yes) {
  const request = await requestFor(req);
  if (!request) return { ok: false, error: 'This install request has expired. Start again from beedazzle.app.' };
  const slot = pending?.id === req ? pending : null;
  if (!yes) {
    if (slot) finish(slot, fail('cancelled', 'You cancelled, so nothing was installed.'));
    else {
      track('mod_install_cancelled', facts(request));
      await dropRequest();
    }
    return { ok: true };
  }
  let result;
  try {
    await save(request);
    result = { ok: true, installed: true, version: request.version, sha: request.sha, repo_id: request.repo_id };
  } catch (e) {
    result = fail('failed', String(e?.message || e));
  }
  if (slot) finish(slot, result);
  else {
    track(result.ok ? 'mod_installed' : 'error', result.ok ? facts(request) : { type: 'hub_install', message: result.error });
    await dropRequest();
  }
  return result;
}

async function save(request) {
  const id = `hub-${request.repo_id}`;
  await navigator.locks.request('beedazzle-mod-edit', async () => {
    const mods = await getMods();
    const existing = mods[id];
    const now = Date.now();
    const mod = {
      id, name: request.name, description: request.summary, matches: request.matches, css: request.css, js: request.js,
      // First install: on. An update keeps the person's switch (a mod that was taken down comes back on
      // only when it is installed again on purpose, which this is).
      enabled: existing && !existing.source?.removed ? existing.enabled !== false : true,
      createdAt: existing?.createdAt ?? now, updatedAt: now,
      source: { repo_id: request.repo_id, handle: request.handle, slug: request.slug, version: request.version, sha: request.sha, url: request.url },
    };
    mods[id] = mod;
    await putMods(mods);
    const errors = (await registerAll()).filter((e) => e.startsWith(`${id}--`));
    if (errors.length && userScriptsOn()) {
      if (existing) mods[id] = existing;
      else delete mods[id];
      await putMods(mods);
      await registerAll();
      throw new Error(`Chrome refused this mod: ${errors.join('; ')}`);
    }
  });
  const { hubStatus = {} } = await chrome.storage.local.get('hubStatus');
  hubStatus[request.repo_id] = { head: Math.max(request.head, request.version), sha: request.head_sha, status: 'public', reason: null, url: request.url, checked_at: Date.now() };
  await chrome.storage.local.set({ hubStatus });
  // Counted only for a signed-in browser; the website counts its own.
  const token = await hubToken();
  if (token) call(`mods/${request.handle}/${request.slug}/installs`, { method: 'POST', body: { version: request.version }, token }).catch(() => {});
}

// ---------- update checks ----------

let checking = null;
export function checkUpdates({ maxAge = 0 } = {}) {
  return (checking ||= runCheck(maxAge).finally(() => (checking = null)));
}

async function runCheck(maxAge) {
  try {
    const ids = [...new Set(Object.values(await getMods()).map((m) => m.source?.repo_id).filter((id) => REPO_ID.test(id ?? '')))];
    if (!ids.length) return { ok: true, checked: 0 };
    const { hubCheckedAt = 0, hubStatus = {} } = await chrome.storage.local.get(['hubCheckedAt', 'hubStatus']);
    if (maxAge && Date.now() - hubCheckedAt < maxAge) return { ok: true, skipped: true };
    const found = {};
    for (let i = 0; i < ids.length; i += 50) Object.assign(found, (await call(`check?ids=${ids.slice(i, i + 50).join(',')}`)).mods ?? {});
    const now = Date.now();
    const next = {};
    for (const id of ids) {
      const s = found[id];
      if (!s) {
        if (hubStatus[id]) next[id] = hubStatus[id];
        continue;
      }
      next[id] = { head: Number.isInteger(s.head) ? s.head : null, sha: s.sha ?? null, status: ['public', 'unavailable', 'removed'].includes(s.status) ? s.status : 'unavailable', reason: s.reason ? text(s.reason, 300) : null, url: webUrl(s.url) ?? hubStatus[id]?.url ?? null, checked_at: now };
    }
    await chrome.storage.local.set({ hubStatus: next, hubCheckedAt: now });
    await applyTakeDowns(next);
    return { ok: true, checked: ids.length };
  } catch {
    return { ok: false }; // offline, or the hub is down: try again next time, quietly
  }
}

// Mods BeeDazzle took down go off and stay off; one it puts back can be switched on again by hand.
async function applyTakeDowns(status) {
  const off = [];
  await navigator.locks.request('beedazzle-mod-edit', async () => {
    const mods = await getMods();
    let changed = false;
    for (const mod of Object.values(mods)) {
      const s = mod.source, st = status[s?.repo_id];
      if (!st) continue;
      if (st.status === 'removed' && (mod.enabled !== false || !s.removed)) {
        if (mod.enabled !== false) off.push(mod);
        if (!s.removed) track('mod_taken_down', { domain: mod.matches?.[0] });
        mods[mod.id] = { ...mod, enabled: false, updatedAt: Date.now(), source: { ...s, removed: st.reason || true } };
        changed = true;
      } else if (st.status === 'public' && s.removed) {
        const { removed, ...rest } = s;
        mods[mod.id] = { ...mod, source: rest };
        changed = true;
      }
    }
    if (!changed) return;
    await putMods(mods);
    await registerAll();
  });
  for (const mod of off) await takeOff(mod).catch(() => {});
}

// ---------- sharing a local mod ----------

async function share(id) {
  const mod = (await getMods())[id];
  if (!mod) return { ok: false, error: 'That change isn’t saved any more.' };
  if (mod.featuredKey) return { ok: false, error: 'This change already comes with BeeDazzle.' };
  const files = {};
  if (mod.css?.trim()) files['style.css'] = mod.css;
  if (mod.js?.trim()) files['script.js'] = mod.js;
  if (!Object.keys(files).length) return { ok: false, error: 'This change has no CSS or JavaScript to share.' };
  try {
    const d = await call('drafts', {
      method: 'POST', token: await hubToken(),
      body: { kind: 'site', name: mod.name, description: mod.description ?? '', matches: mod.matches, files, source_id: mod.id },
    });
    const url = webUrl(d.url);
    if (!url) return { ok: false, error: 'BeeDazzle didn’t say where to finish sharing.' };
    await chrome.tabs.create({ url });
    track('mod_share_started', { domain: mod.matches?.[0], kind: Object.keys(files).map((f) => (f === 'style.css' ? 'css' : 'js')).join('+') });
    return { ok: true, url };
  } catch (e) {
    return { ok: false, error: e.status === 429 ? 'You’ve shared a lot in the last hour. Try again later.' : `Couldn’t share it: ${e.message}` };
  }
}

// ---------- wiring ----------

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
const ownOrigin = () => (chrome.runtime.getURL ? originOf(chrome.runtime.getURL('')) : `chrome-extension://${chrome.runtime.id}`);
// Only the extension's own pages: content scripts send from the web page's address.
const ownPage = (sender, path) => sender?.id === chrome.runtime.id && (sender.origin ?? originOf(sender.url)) === ownOrigin() && (!path || originOf(sender.url) && new URL(sender.url).pathname === path);
const fromSite = (sender) => (sender?.origin ?? originOf(sender?.url)) === SITE;

function onExternal(msg, sender, reply) {
  if (!fromSite(sender)) return false;
  const answer = (p) => (p.then(reply, (e) => reply(fail('failed', String(e?.message || e)))), true);
  if (msg?.type === 'beedazzle-hub-hello') return answer(hello());
  if (msg?.type === 'beedazzle-hub-install') return answer(install(msg));
  return false;
}

function onInternal(msg, sender, reply) {
  if (typeof msg?.type !== 'string' || !msg.type.startsWith('beedazzle-hub-') || !ownPage(sender)) return false;
  const answer = (p) => (p.then(reply, (e) => reply({ ok: false, error: String(e?.message || e) })), true);
  switch (msg.type) {
    case 'beedazzle-hub-request':
      if (!ownPage(sender, '/hub-install.html')) return false;
      return answer(requestFor(msg.req).then((request) => (request ? { ok: true, request, user_scripts: userScriptsOn() } : { ok: false, error: 'This install request has expired. Start again from beedazzle.app.' })));
    case 'beedazzle-hub-decide':
      if (!ownPage(sender, '/hub-install.html')) return false;
      return answer(decide(msg.req, msg.install === true));
    case 'beedazzle-hub-check':
      return answer(checkUpdates({ maxAge: msg.force ? 0 : PANEL_CHECK_MS }));
    case 'beedazzle-hub-share':
      return answer(share(msg.id));
  }
  return false;
}

export function startHub() {
  chrome.runtime.onMessageExternal?.addListener(onExternal);
  chrome.runtime.onMessage.addListener(onInternal);
  // Closing the confirm window is the same as Cancel.
  chrome.windows.onRemoved?.addListener((windowId) => {
    if (pending && pending.windowId === windowId) finish(pending, fail('cancelled', 'You closed the install window, so nothing was installed.'));
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === CHECK_ALARM) checkUpdates({ maxAge: 30 * 60 * 1000 });
  });
  // Created once: making it again on every worker start would keep pushing it back.
  Promise.resolve(chrome.alarms.get?.(CHECK_ALARM))
    .then((alarm) => alarm || chrome.alarms.create(CHECK_ALARM, { delayInMinutes: 1, periodInMinutes: 60 }))
    .catch(() => {});
}
