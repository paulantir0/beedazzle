// The mod hub in the Linux/Windows window (docs/API.md, "The mod hub in the BeeDazzle app"). The companion
// (../hub.mjs) reads and saves the changes; this side talks to beedazzle.app's hub API, with the account's
// desktop token where it needs one, and keeps what the window shows:
// - offers: a hub version waiting for a yes, from a beedazzle:// link, the account's install queue (the
//   website's "Send to my BeeDazzle app") or an author's update. Each is pinned to one version and its sha,
//   shows the code and the app it changes, and nothing is installed until Install is clicked.
// - links: which saved changes came from the hub or were shared there (the companion reports them);
// - updates: newer versions of installed mods, checked every few hours and offered, never installed by themselves;
// - shares: "Share publicly" drafts waiting to be published on beedazzle.app.
import { createHash, randomUUID } from 'node:crypto';
import { slug } from './apps.mjs';
import { GAME_KEY, RULES, readPreset } from './minecraft.mjs';

export const HUB_WEB = 'https://beedazzle.app';
const fail = text => Object.assign(new Error(text), { expected: true });
const PART = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/, REPO = /^[A-Za-z0-9_-]{1,80}$/, SHA = /^[0-9a-f]{64}$/, QUEUE = /^inq_[A-Za-z0-9]{1,80}$/;
const RUNS = ['style.css', 'script.js', 'native.js', RULES];
const OFFERS = 5, FILE_LIMIT = 200_000;
const clip = (value, max) => typeof value === 'string' ? value.replace(/[\x00-\x09\x0b-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '';

// The hub's sha of a version: sha256 of its files as sorted [path, text] pairs (docs/API.md).
export const hubSha = files => createHash('sha256').update(JSON.stringify(Object.keys(files).sort().map(p => [p, files[p]]))).digest('hex');

// The hub's name for an app: discord, notion, or a slug of its display name. The same app has different
// ids here on Linux and Windows (app:com.spotify.client, app:spotify), never a different name.
export function appKey(id, name) {
  if (id === 'discord' || id === 'notion') return id;
  return slug(name).replace(/[._]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '') || null;
}

// beedazzle://install?mod=<handle>/<slug>&version=<n>[&sha=<sha>][&queue=<inq_…>]: the website's Install for an
// app mod. The link only names a version: the code always comes from the hub, and is shown before anything changes.
// beedazzle:// (or beedazzle://open) just opens the window.
export function parseLink(url) {
  let u;
  try { u = new URL(String(url).slice(0, 2000)); } catch { throw fail('BeeDazzle can’t open this link.'); }
  if (u.protocol !== 'beedazzle:') throw fail('BeeDazzle can’t open this link.');
  const what = (u.hostname || u.pathname.replace(/^\/+|\/+$/g, '')).toLowerCase();
  if (!what || what === 'open') return { open: true };
  if (what !== 'install' || (u.hostname && !['', '/'].includes(u.pathname))) throw fail('BeeDazzle can’t open this link. Update BeeDazzle if it came from beedazzle.app.');
  const q = u.searchParams, [handle, name, extra] = String(q.get('mod') || '').split('/'), n = Number(q.get('version'));
  if (!PART.test(handle || '') || !PART.test(name || '') || extra !== undefined || !Number.isInteger(n) || n < 1 || n > 1e6) throw fail('This install link is incomplete. Click Install on beedazzle.app again.');
  const sha = q.get('sha'), queue = q.get('queue');
  if (sha != null && !SHA.test(sha)) throw fail('This install link is incomplete. Click Install on beedazzle.app again.');
  return { handle, slug: name, version: n, ...(sha ? { sha } : {}), ...(queue && QUEUE.test(queue) ? { queue } : {}) };
}

export class Hub {
  // apps(): the window's app rows (shell.apps()); submit(message): a request to the companion, answering its
  // value; openUrl(url): the browser; openWindow(): BeeDazzle's window; turnOff(app, id): a change's switch off.
  // track(event, props): usage analytics (../analytics.mjs, docs/ANALYTICS.md): the app the mod is for by its hub
  // name, its kind and how it came; never its name, author or code.
  constructor({ account, minecraft, api, web = HUB_WEB, fetch = globalThis.fetch, submit, openUrl = async () => {}, openWindow = async () => {}, apps = () => [], turnOff = async () => {}, track = () => {},
    note = () => {}, onChange = () => {}, now = Date.now, tickMs = 5000, queueMs = 20000, updateMs = 6 * 3600e3 }) {
    Object.assign(this, { account, minecraft, api: api.replace(/\/+$/, ''), web: web.replace(/\/+$/, ''), fetch, submit, openUrl, openWindow, apps, turnOff, track, note, onChange, now, tickMs, queueMs, updateMs });
    this.offers = []; this.links = {}; this.updates = {}; this.shares = {};
    this.queueAt = 0; this.checkedAt = 0; this.refused = false; this.handled = new Set(); this.removedSeen = new Set();
  }
  start() {
    this.timer = setInterval(() => this.tick(), this.tickMs); this.timer.unref?.();
    setTimeout(() => this.tick(), 1500).unref?.();
  }
  stop() { clearInterval(this.timer); }
  accountChanged() { this.refused = false; this.queueAt = 0; if (!this.account.token()) this.shares = {}; this.changed(); }
  changed() { try { this.onChange(); } catch {} }

  // ---- what the window shows ----
  view() {
    const links = {};
    for (const [app, list] of Object.entries(this.links)) for (const [id, l] of Object.entries(list)) {
      const u = this.updates[l.id], handle = u?.handle || l.handle, name = u?.slug || l.slug;
      (links[app] ||= {})[id] = { id: l.id, own: l.own, version: l.version, edited: l.edited, url: `${this.web}/mods/${handle}/${name}`,
        ...(!l.own && u?.status === 'public' && u.head > l.version ? { update: u.head } : {}), ...(u?.status === 'removed' ? { removed: true } : {}) };
    }
    const shares = Object.fromEntries(Object.entries(this.shares).map(([k, s]) => [k, { status: s.status, url: s.url, ...(s.repo ? { repo: s.repo } : {}) }]));
    return { signedIn: !!this.account.token(), offers: this.offers.map(o => this.offerView(o)), links, shares };
  }
  offerView(o) {
    return { key: o.key, kind: o.kind, source: o.source, busy: !!o.busy, problem: o.problem || '', mod: o.mod, version: o.version, files: o.files, app: o.app,
      ...(o.previous ? { previous: o.previous } : {}), ...(o.needsEnable ? { needsEnable: true } : {}) };
  }
  setLinks(links) {
    const clean = {};
    for (const [app, list] of Object.entries(links && typeof links === 'object' ? links : {})) {
      if (!/^(discord|notion|app:[a-z0-9][a-z0-9._-]{0,80})$/.test(app) || !list || typeof list !== 'object') continue;
      for (const [id, l] of Object.entries(list)) {
        if (!/^[\w-]{1,80}$/.test(id) || !REPO.test(l?.id || '') || !PART.test(l.handle || '') || !PART.test(l.slug || '') || !Number.isInteger(l.version)) continue;
        (clean[app] ||= {})[id] = { id: l.id, handle: l.handle, slug: l.slug, version: l.version, own: !!l.own, edited: !!l.edited };
      }
    }
    const fresh = Object.values(clean).flatMap(Object.values).some(l => !this.updates[l.id]);
    this.links = clean; this.changed();
    if (fresh) this.checkedAt = 0; // a mod installed or shared just now: look it up on the next tick
  }

  // ---- talking to the hub ----
  async call(method, route, { body, auth = true } = {}) {
    const token = auth ? this.account.token() : null;
    let response, data;
    try {
      response = await this.fetch(`${this.api}/v1/hub/${route}`, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
      data = await response.json().catch(() => ({}));
    } catch { throw fail('BeeDazzle’s server can’t be reached. Check your connection and try again.'); }
    if (!response.ok) throw Object.assign(fail(typeof data?.error === 'string' && data.error ? data.error : `BeeDazzle’s server refused (${response.status}).`), { status: response.status, code: data?.code });
    return data;
  }
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (this.account.token() && !this.refused && this.now() - this.queueAt >= this.queueMs) { this.queueAt = this.now(); await this.pollQueue().catch(() => {}); }
      await this.pollShares().catch(() => {});
      if (this.now() - this.checkedAt >= this.updateMs) { this.checkedAt = this.now(); await this.checkUpdates().catch(() => { this.checkedAt = this.now() - this.updateMs + 10 * 60e3; }); }
    } finally { this.ticking = false; }
  }
  // The website's "Send to my BeeDazzle app": installs waiting for this account, each asked about here.
  async pollQueue() {
    let data;
    try { data = await this.call('GET', 'queue'); }
    catch (e) { if (e.status === 401 || e.status === 403) { this.refused = true; this.changed(); } throw e; }
    for (const entry of Array.isArray(data.queue) ? data.queue.slice(0, 20) : []) {
      if (!QUEUE.test(entry?.id || '') || this.handled.has(entry.id) || this.offers.some(o => o.queue.includes(entry.id))) continue;
      const repo = entry.repo || {}, fresh = this.now() - (Number(entry.requested_at) || 0) < 10 * 60e3;
      await this.offer({ handle: repo.handle, slug: repo.slug, version: entry.version, sha: entry.sha, queue: entry.id, source: 'account', open: fresh })
        .catch(e => { this.handled.add(entry.id); this.note(`BeeDazzle couldn’t get a mod sent from beedazzle.app: ${e.message}`); });
    }
  }
  async openLink(url) {
    const link = parseLink(url);
    // The window first, so the click on beedazzle.app shows something at once; the mod follows when it has loaded.
    await this.openWindow();
    if (!link.open) await this.offer({ ...link, source: 'link' });
  }
  // Fetches the pinned version, checks it is the one asked for, and works out which app here it changes.
  async offer({ handle, slug: name, version: n, sha, queue, source, open = false }) {
    if (!PART.test(handle || '') || !PART.test(name || '') || !Number.isInteger(n) || n < 1) throw fail('Unknown mod.');
    const same = this.offers.find(o => o.mod.handle.toLowerCase() === handle.toLowerCase() && o.mod.slug.toLowerCase() === name.toLowerCase() && o.version.n === n);
    if (same) {
      if (sha && sha !== same.version.sha) throw fail('This version does not match the requested files.');
      if (queue && !same.queue.includes(queue)) same.queue.push(queue);
      this.changed(); if (open) await this.openWindow();
      return same;
    }
    if (this.offers.filter(o => !o.busy).length >= OFFERS) throw fail('Several mods are already waiting in BeeDazzle. Install or close those first.');
    const path = `mods/${encodeURIComponent(handle)}/${encodeURIComponent(name)}`;
    const { repo } = await this.call('GET', path, { auth: false });
    const { version } = await this.call('GET', `${path}/versions/${n}`, { auth: false });
    if (!repo || !REPO.test(repo.id || '') || !version || version.n !== n || !version.files || typeof version.files !== 'object') throw fail('BeeDazzle’s server sent an unexpected answer.');
    const files = Object.fromEntries(Object.entries(version.files).filter(([p, t]) => typeof p === 'string' && typeof t === 'string'));
    const o = {
      key: randomUUID(), kind: 'install', source, queue: queue ? [queue] : [],
      mod: { id: repo.id, handle: String(repo.handle), slug: String(repo.slug), name: clip(repo.name, 120) || 'A mod', summary: clip(repo.summary, 300), app: clip(repo.app, 80), appName: clip(repo.app_name, 120),
        license: clip(repo.license, 40), runsCode: !!repo.runs_code, installs: Number(repo.installs) || 0, url: `${this.web}/mods/${repo.handle}/${repo.slug}` },
      version: { n, sha: String(version.sha || ''), message: clip(version.message, 300), author: clip(version.author?.handle, 80), at: Number(version.created_at) || 0 },
      files: Object.fromEntries(Object.entries(files).filter(([p]) => RUNS.includes(p)).map(([p, t]) => [p, t.slice(0, FILE_LIMIT)])), app: null, problem: '',
    };
    // Pinned: the files are the version's (their sha), and the version is the one the link or the queue named.
    if (hubSha(files) !== version.sha || (sha && sha !== version.sha)) o.problem = 'The files BeeDazzle received don’t match the version you chose, so nothing can be installed. Try Install on beedazzle.app again.';
    else if (repo.kind !== 'app') o.problem = 'This mod changes websites. Install it from beedazzle.app in Chrome with the BeeDazzle extension.';
    else if (o.mod.app === GAME_KEY || Object.hasOwn(files, RULES)) {
      // Only the built-in behaviors can be activated. A source repository never supplies client code.
      try {
        if (o.mod.app !== GAME_KEY || !this.minecraft) throw fail('Use BeeDazzle with the Minecraft Java add-on to install these rules.');
        const manifest = JSON.parse(files['mod.json'] || '{}');
        if (manifest.kind !== 'app' || manifest.app !== GAME_KEY) throw fail('The game and manifest do not match.');
        readPreset(files);
        const active = await this.minecraft.target();
        o.world = active.world;
        o.app = { id: GAME_KEY, name: 'Minecraft: Java Edition', native: false };
      } catch (error) { o.problem = error.expected ? error.message : 'Invalid Minecraft change.'; }
    } else if (!Object.keys(o.files).length) o.problem = 'This mod has no style.css, script.js or native.js for BeeDazzle to install.';
    else if (o.files['native.js'] && (o.files['style.css'] || o.files['script.js'])) o.problem = 'This mod mixes a Windows app change with a web change. BeeDazzle can’t install it.';
    else if (Object.values(o.files).some(t => t.length > 100_000)) o.problem = 'One of this mod’s files is over 100 KB, more than BeeDazzle installs.';
    else await this.place(o);
    this.offers.push(o); this.changed();
    this.count('mod_install_offered', o, { ok: !o.problem });
    if (open) await this.openWindow();
    return o;
  }
  // The app here this mod is for, and whether it replaces a change installed from the same mod (an update).
  async place(o) {
    const native = !!o.files['native.js'], name = o.mod.appName || o.mod.app || 'This app';
    const app = this.apps().find(a => a.group === 'ready' && (a.id === o.mod.app || a.id === `app:${o.mod.app}` || appKey(a.id, a.name) === o.mod.app));
    // Looked for again when the app list changes (a link can come in while BeeDazzle is still listing them).
    if (!app) { o.problem = `${name} isn’t on this computer, or BeeDazzle can’t change it here.`; o.missing = true; return; }
    o.app = { id: app.id, name: app.name, native: !!app.native };
    if (native && !app.native) { o.problem = `This mod is for ${name} on Windows, changed while it runs. It can’t be installed in ${app.name} here.`; return; }
    if (!native && app.native) { o.problem = `This mod changes ${name} through its web frontend, which ${app.name} on this computer doesn’t have.`; return; }
    if (app.state === 'enable' && app.id.startsWith('app:')) o.needsEnable = true;
    const local = Object.entries(this.links[app.id] || {}).find(([, l]) => l.id === o.mod.id && !l.own);
    if (!local) return;
    const [id, link] = local;
    if (link.version === o.version.n && !link.edited) { o.problem = `Version ${o.version.n} of this mod is already installed in ${app.name}.`; return; }
    o.kind = 'update';
    try {
      const before = await this.submit({ type: 'hub-files', target: targetOf(app.id), id });
      o.previous = { id, version: link.version, edited: link.edited, files: before.files };
    } catch { o.previous = { id, version: link.version, edited: link.edited, files: {} }; }
  }
  // The app list changed: a mod waiting for an app that wasn't there is placed again.
  async appsChanged() {
    let moved = false;
    for (const o of this.offers.filter(x => x.missing)) {
      if (!this.apps().some(a => a.group === 'ready')) break;
      Object.assign(o, { missing: false, problem: '', app: null, kind: 'install' }); delete o.needsEnable; delete o.previous;
      await this.place(o).catch(e => { o.problem = e.message; });
      moved = true;
    }
    if (moved) this.changed();
  }
  // The confirm's events: the app it is for (the hub's name for it), css/js/css+js, an author's update or not, and how it came.
  count(event, o, extra = {}) {
    this.track(event, { app: o.mod.app || 'other', kind: kindOf(o.files), update: o.kind === 'update', via: { link: 'link', account: 'queue', update: 'update' }[o.source] || 'link', ...extra });
  }
  async accept(key) {
    const o = this.offers.find(x => x.key === key);
    if (!o) throw fail('This mod is no longer waiting. Click Install on beedazzle.app again.');
    if (o.problem || !o.app) throw fail(o.problem || 'This mod can’t be installed here.');
    if (o.busy) return;
    const row = this.apps().find(a => a.id === o.app.id);
    if (o.app.id.startsWith('app:') && row?.state === 'enable') throw fail(`Turn on changes for ${o.app.name} first.`);
    o.busy = true; this.changed();
    let result;
    try {
      if (o.world) result = await this.minecraft.update(o.world, readPreset(o.files));
      else result = await this.submit({ type: 'hub-install', target: targetOf(o.app.id), mod: { id: o.mod.id, handle: o.mod.handle, slug: o.mod.slug, version: o.version.n, name: o.mod.name, description: o.mod.summary }, files: o.files });
    } catch (e) { o.busy = false; this.changed(); this.track('error', { type: 'hub', message: 'a mod from the hub could not be installed' }); throw e; }
    this.offers = this.offers.filter(x => x !== o); this.changed();
    this.count('mod_installed', o);
    // Counted once per account on the hub, and the queue entries are done; neither stops the install.
    if (this.account.token()) this.call('POST', `mods/${encodeURIComponent(o.mod.handle)}/${encodeURIComponent(o.mod.slug)}/installs`, { body: { version: o.version.n } }).catch(() => {});
    for (const id of o.queue) { this.handled.add(id); this.call('POST', `queue/${id}/done`, { body: { installed: true } }).catch(() => {}); }
    return { app: o.app.id, id: result?.id };
  }
  async decline(key) {
    const o = this.offers.find(x => x.key === key);
    if (!o) return;
    if (o.busy) throw fail('This mod is being installed.');
    this.offers = this.offers.filter(x => x !== o); this.changed();
    this.count('mod_install_cancelled', o);
    for (const id of o.queue) { this.handled.add(id); this.call('POST', `queue/${id}/done`, { body: { installed: false } }).catch(() => {}); }
  }
  // An author's newer version, offered with the same confirm (and what changes) when the person asks.
  async update(app, id) {
    const link = this.links[app]?.[id], u = link && this.updates[link.id];
    if (!link || link.own || !u || !(u.head > link.version)) throw fail('There’s no newer version of this mod.');
    await this.offer({ handle: u.handle, slug: u.slug, version: u.head, sha: u.sha, source: 'update' });
  }
  async checkUpdates() {
    const ids = [...new Set(Object.values(this.links).flatMap(Object.values).map(l => l.id))];
    for (let i = 0; i < ids.length; i += 50) {
      const { mods } = await this.call('GET', `check?ids=${ids.slice(i, i + 50).join(',')}`, { auth: false });
      for (const [id, m] of Object.entries(mods && typeof mods === 'object' ? mods : {})) {
        if (!ids.includes(id) || !m) continue;
        this.updates[id] = { head: Number.isInteger(m.head) ? m.head : 0, sha: SHA.test(m.sha || '') ? m.sha : null, status: ['public', 'unavailable', 'removed'].includes(m.status) ? m.status : 'unavailable',
          handle: PART.test(m.handle || '') ? m.handle : null, slug: PART.test(m.slug || '') ? m.slug : null };
      }
    }
    for (const id of ids) if (this.updates[id] && (!this.updates[id].handle || !this.updates[id].slug)) {
      const l = Object.values(this.links).flatMap(Object.values).find(x => x.id === id);
      Object.assign(this.updates[id], { handle: this.updates[id].handle || l.handle, slug: this.updates[id].slug || l.slug });
    }
    // BeeDazzle took the mod down (it broke rules or was harmful): the change installed from it goes off, once.
    for (const [app, list] of Object.entries(this.links)) for (const [local, l] of Object.entries(list)) {
      if (l.own || this.updates[l.id]?.status !== 'removed' || this.removedSeen.has(`${app}|${local}`)) continue;
      this.removedSeen.add(`${app}|${local}`);
      await this.turnOff(app, local).catch(() => {});
      this.track('mod_taken_down', { app: appSlugOf(app, this.apps()) });
    }
    this.changed();
  }

  // ---- "Share publicly": a draft the person reviews and publishes on beedazzle.app ----
  async share(app, id) {
    if (!this.account.token()) throw fail('Sign in to share.');
    const row = this.apps().find(a => a.id === app), key = row && appKey(row.id, row.name);
    if (!row || !key) throw fail('Choose an app from the list.');
    const change = await this.submit({ type: 'hub-files', target: targetOf(app), id });
    const manifest = { kind: 'app', name: change.name, app: key, app_name: row.name, license: 'MIT' };
    const own = change.link?.own ? change.link.id : null;
    const data = await this.call('POST', 'drafts', { body: { kind: 'app', name: change.name, description: change.description, app: key, app_name: row.name,
      files: { 'mod.json': JSON.stringify(manifest, null, 2) + '\n', ...change.files }, source_id: id, ...(own ? { repo_id: own } : {}) } })
      .catch(e => { throw e.status === 401 ? fail('Sign in again to share: this computer was signed out.') : e; });
    if (typeof data.draft !== 'string' || !/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(data.url || '')) throw fail('BeeDazzle’s server sent an unexpected answer.');
    this.shares[`${app}|${id}`] = { draft: data.draft, url: data.url, status: 'open', until: Math.min(Number(data.expires_at) || Infinity, this.now() + 3600e3), app, id };
    this.changed();
    this.track('mod_share_started', { app: key, kind: kindOf(change.files) });
    await this.openUrl(data.url);
  }
  async pollShares() {
    for (const [k, s] of Object.entries(this.shares)) {
      if (s.status !== 'open') continue;
      if (this.now() > s.until) { s.status = 'expired'; this.changed(); continue; }
      let draft;
      try { ({ draft } = await this.call('GET', `drafts/${encodeURIComponent(s.draft)}`)); }
      catch (e) { if (e.status === 404 || e.status === 401) { s.status = 'unknown'; this.changed(); } continue; }
      if (draft?.status === 'expired') { s.status = 'expired'; this.changed(); continue; }
      const repo = draft?.repo;
      if (draft?.status !== 'published' || !repo || !Number.isInteger(draft.version)) continue;
      s.status = 'published'; s.repo = { handle: repo.handle, slug: repo.slug, url: `${this.web}/mods/${repo.handle}/${repo.slug}` };
      await this.submit({ type: 'hub-shared', target: targetOf(s.app), id: s.id, mod: { id: repo.id, handle: repo.handle, slug: repo.slug, version: draft.version } }).catch(() => {});
      this.changed();
      if (k) delete this.shares[k];
    }
  }

  // "Browse mods for Discord": the hub on beedazzle.app, filtered to that app (or to websites).
  async browse(app) {
    if (!app) return this.openUrl(`${this.web}/mods?kind=app`);
    if (app === 'web') return this.openUrl(`${this.web}/mods?kind=site`);
    const row = this.apps().find(a => a.id === app), key = app === 'discord' || app === 'notion' ? app : row && appKey(row.id, row.name);
    await this.openUrl(key ? `${this.web}/mods?app=${encodeURIComponent(key)}` : `${this.web}/mods?kind=app`);
  }
  // A change's page on the hub, or its share page while that waits to be published.
  async openMod(app, id) {
    const share = this.shares[`${app}|${id}`], l = this.view().links[app]?.[id];
    if (share?.status === 'open') return this.openUrl(share.url);
    if (!l) throw fail('This change isn’t on the mod hub.');
    await this.openUrl(l.url);
  }
  async openOffer(key) {
    const o = this.offers.find(x => x.key === key);
    if (!o) throw fail('This mod is no longer waiting.');
    await this.openUrl(o.mod.url);
  }
}

const kindOf = files => files[RULES] ? 'rules' : files['native.js'] || (files['script.js'] && !files['style.css']) ? 'js' : files['script.js'] ? 'css+js' : 'css';
const appSlugOf = (id, rows) => appKey(id, rows.find(a => a.id === id)?.name || id.replace(/^app:/, '')) || 'other';

// The companion's target for an app the window names (shell.mjs targetOf, kept here so this file stands alone).
export const targetOf = app => app === 'discord' || app === 'notion' ? `${app}:installed` : app;
