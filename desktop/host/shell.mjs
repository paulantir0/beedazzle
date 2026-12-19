import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { spawn as spawnChild } from 'node:child_process';
import { CHROME_APP } from '../browser.mjs';
import { AGENTS, EFFORT_LABELS, modelCatalog, modelChoices, resolveChoice } from '../models.mjs';
import { Account, API } from './account.mjs';
import { Dictation } from './dictation.mjs';
import { Minecraft, gameFolder } from './minecraft.mjs';
import { Hub, HUB_WEB, appKey } from './hub.mjs';
import { featured } from '../../extension/featured/index.mjs';
import { MEDIA_NAME, saveMedia, readMedia } from '../media.mjs';
import { Analytics } from '../analytics.mjs';

// The Linux/Windows counterpart of HarnessModel in BeeDazzle.swift: runs desktop/companion.mjs,
// answers its host requests through the platform adapter, and keeps the state the window shows:
// every app on this computer (from the adapter), what BeeDazzle can do with each (from the
// companion), and a conversation per app. The companion and its JSON-lines protocol are shared with
// the Mac app; see PLATFORMS.md.

export const APPS = ['discord', 'notion'];
const NAMES = { discord: 'Discord', notion: 'Notion' };
const WEB = 'web', ANOTHER = '__another';
const APP_ID = /^(discord|notion|app:[a-z0-9][a-z0-9._-]{0,80})$/;
// store: the extension's Chrome Web Store listing, which the window opens in Chrome (it installs only there).
const LINKS = { setup: 'https://beedazzle.app/docs', extension: 'https://beedazzle.app/?browser=chrome#extension' };
export const CHROME_STORE = 'https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba';
const UPLOAD_LIMIT = 10 * 1024 * 1024, UPLOAD_COUNT = 6, UPLOAD_SLOTS = 24;
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHAT_LIMIT = 200, CHATS_PER_APP = 50;
const fail = text => Object.assign(new Error(text), { expected: true });
// A chat's name in the list: its first request, on one line.
const chatTitle = chat => {
  const first = chat.messages.find(m => m.role === 'you') || chat.messages[0];
  return String(first?.text || first?.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
};
// The chat's last few requests and their answers, for the agent: each chat remembers only its own.
const historyOf = chat => {
  const pairs = [];
  for (const m of chat.messages) {
    if (m.role === 'you') pairs.push({ request: String(m.text || '').slice(0, 2000) });
    else if ((m.role === 'bee' || m.role === 'error') && pairs.length && !('reply' in pairs.at(-1))) pairs.at(-1).reply = String(m.text || '').slice(0, 2000);
  }
  return pairs.filter(p => 'reply' in p).slice(-4);
};
// The companion's tool-call trace (desktop/progress.mjs), kept to plain fields and sizes before it is
// shown and saved with the chat.
// A run's steps as the window shows them: each tool call (what, its input, its result or error, when it
// started and how long it took) and what the agent said or thought between them (note).
const cleanSteps = list => (Array.isArray(list) ? list : []).slice(-60).filter(s => s && typeof s.what === 'string').map(s => ({
  what: s.what.slice(0, s.note ? 640 : 200), ...(s.note === 'say' || s.note === 'think' ? { note: s.note } : {}),
  ...(typeof s.tool === 'string' && /^[a-z][a-z0-9_]{0,60}$/.test(s.tool) ? { tool: s.tool } : {}),
  ...(typeof s.detail === 'string' && s.detail ? { detail: s.detail.slice(0, 4200) } : {}),
  ...(typeof s.input === 'string' && s.input ? { input: s.input.slice(0, 1600) } : {}),
  ...(Array.isArray(s.shots) ? { shots: s.shots.filter(f => typeof f === 'string' && MEDIA_NAME.test(f)).slice(-12) } : {}),
  ok: s.ok === true ? true : s.ok === false ? false : null, ...(typeof s.error === 'string' && s.error ? { error: s.error.slice(0, 420) } : {}),
  ...(typeof s.result === 'string' && s.result ? { result: s.result.slice(0, 640) } : {}),
  ms: Math.max(0, Math.min(36e5, Number(s.ms) || 0)), ...(Number.isFinite(s.at) && s.at > 0 ? { at: Math.round(s.at) } : {}),
}));
// Tokens a run used and, where the price is known, what it would have cost at API prices.
const cleanUsage = u => u && typeof u === 'object' && Number.isFinite(u.tokens) && u.tokens >= 0
  ? { tokens: Math.round(Math.min(u.tokens, 1e10)), ...(Number.isFinite(u.usd) && u.usd >= 0 && u.usd < 1e5 ? { usd: Math.round(u.usd * 1e6) / 1e6 } : {}) } : null;
const day = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// What a picture file is, from its first bytes.
const pictureType = b => b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('ascii', 0, 4) === 'GIF8' ? 'image/gif' : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;

export { codexModels } from '../models.mjs';
// Browsers are changed through the Chrome extension (the Websites row), not as apps.
const BROWSER = /^(google-chrome|chrome|chromium|microsoft-edge|msedge|edge|brave|vivaldi|opera|firefox|librewolf|waterfox|zen|floorp|thorium|arc)(\b|-|$)/;
export const isBrowser = (id, name = '') => BROWSER.test(String(id).replace(/^app:/, '')) || BROWSER.test(String(name).toLowerCase().replace(/\s+/g, '-'));
const IDEAS = {
  discord: ['Hide the member list', 'Make messages easier to read', 'A calmer, darker sidebar'],
  notion: ['A wider page', 'Hide the sidebar until I hover', 'Serif headings'],
  'app:slack': ['Collapse the sidebar to icons', 'Hide the Huddles button', 'Bigger message text'],
  'app:code': ['A quieter status bar', 'Hide the minimap everywhere', 'Rounder tabs'],
  'app:obsidian': ['A wider reading column', 'Serif headings', 'Hide the ribbon'],
  'app:spotify': ['Hide podcasts on Home', 'Bigger album art', 'A compact now-playing bar'],
  [WEB]: ['Hide this site’s sidebar', 'Turn this page dark', 'Remove the cookie banner'],
};
export const IDEAS_ANY = ['Make the text bigger', 'A calmer, darker look', 'Hide the parts I never use'];

// A file name that is safe on every OS: no separators or characters Windows forbids, no leading
// dots, no trailing dots or spaces (Windows drops them), never a device name such as CON or COM1
// with or without an extension (Windows would open the device instead), and at most NAME_BYTES of
// UTF-8 (Linux allows 255 bytes; Windows 255 UTF-16 units), cut between whole characters with the
// extension kept.
const NAME_BYTES = 150;
function fitBytes(name, max) {
  if (Buffer.byteLength(name) <= max) return name;
  const ext = /\.[^.\s]{1,16}$/.exec(name)?.[0] || '';
  let out = '', used = Buffer.byteLength(ext);
  for (const ch of name.slice(0, name.length - ext.length)) { used += Buffer.byteLength(ch); if (used > max) break; out += ch; }
  return out + ext;
}
export function uploadName(name) {
  let clean = String(name || '').slice(0, 1024).toWellFormed().replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '').replace(/^[.\s]+/, '');
  clean = fitBytes(clean, NAME_BYTES).replace(/[.\s]+$/, '');
  if (/^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$)\s*(\.|$)/i.test(clean)) clean = '_' + clean;
  return clean || 'Attachment';
}

// The companion's targets for an app the window names, and back.
// [mac] mac:<bundle id> apps (turned on with the Mac's bee) are their own targets; only the Mac shell accepts them (mac.mjs).
export const targetOf = app => APPS.includes(app) ? `${app}:installed` : app?.startsWith('app:') || app?.startsWith('mac:') ? app : app === WEB ? CHROME_APP : null;
export const appOf = target => target === CHROME_APP ? WEB : typeof target === 'string' && target.endsWith(':installed') ? target.slice(0, -10) : target;

// The last line a window's event stream gets: BeeDazzle is quitting.
const QUIT = '{"type":"quit"}\n';

export function initialState(adapter) {
  return { os: adapter.label, companion: 'starting', error: '', version: '', agents: [], selectedAgent: 'claude', runs: [],
    browserConnected: false, pairing: null, connections: [], connectionExport: null, externalActivity: '', autostart: false };
}

export class Shell {
  constructor({ adapter, desktopDir, bundleDir, dataDir, node = process.execPath, spawn = spawnChild, env = process.env, launcher, onQuit = () => {}, onActivity = () => {}, onWindow = null, onBee = null, onUpdate = null, api = env.BEEDAZZLE_API || API, fetch = globalThis.fetch, connect, analytics }) {
    // onActivity({ busy }) when work starts or stops, ({ done }) when a request is answered: the
    // app window shows them on the taskbar and as a notification. onWindow(op): the window's own
    // minimise, maximise and close buttons (a frameless app window only). onBee({ op, … }): the floating
    // bee (sidebee.mjs): its box's buttons and the setting. onUpdate({ op, … }): in-app updates (updater.mjs).
    Object.assign(this, { adapter, desktopDir, bundleDir, dataDir, node, spawn, env, launcher, onQuit, onActivity, onWindow, onBee, onUpdate });
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.mediaDir = path.join(dataDir, 'media');
    this.spendFile = path.join(dataDir, 'spend.json');
    this.spend = { days: {}, total: { usd: 0, tokens: 0 } };
    this.chatsFile = path.join(dataDir, 'chats.json');
    this.prefsFile = path.join(dataDir, 'window.json');
    this.state = initialState(adapter);
    this.subscribers = new Set(); this.pending = new Map(); this.uploads = new Map(); this.sending = new Set();
    this.child = null; this.stopping = false; this.restarts = []; this.stderr = '';
    this.listed = []; this.installed = new Map(); this.chats = {}; this.prefs = { models: {}, efforts: {}, sideBee: true, autoUpdate: true };
    // The floating bee's state for its box (sidebee.mjs publishes it), and a chat a window should open ("Open in BeeDazzle").
    this.bee = null; this.show = null; this.appsLoaded = false;
    // In-app updates (updater.mjs): where this copy stands, for the window's version badge.
    this.update = null;
    this.catalog = { ...Object.fromEntries(Object.entries(AGENTS).map(([n, a]) => [n, a.models])) };
    // Per app: the saved changes last seen (id -> updatedAt), a request in flight, change cards held until its reply.
    this.mods = new Map(); this.asking = new Map(); this.held = new Map(); this.undoing = new Map(); this.focus = null;
    this.adding = new Set(); // one install at a time per app, across all open windows
    // The chat each window page shows (page id -> { app, chat }), and per app the one last opened or
    // asked in, where answers nobody asked for (an undo's, a change saved from elsewhere) go.
    this.viewing = new Map(); this.focusChat = new Map();
    // Usage analytics (../analytics.mjs): the window's, the floating bee's and updates' events; the companion
    // counts requests and changes. Both share analytics.json, so the window's switch stops both. This
    // process's own environment counts too (a test run, CI), not only what the companion is given.
    this.analytics = analytics || new Analytics({ dataDir, env: { ...process.env, ...env } });
    this.account = new Account({ dataDir, api, fetch, name: `BeeDazzle on ${adapter.label}`, openUrl: url => adapter.openExternal(url), onChange: view => { this.publish(); this.followAccount(view); this.hub?.accountChanged(); } });
    // The mod hub (hub.mjs): sharing a change, mods waiting for a yes, authors' updates.
    this.minecraft = new Minecraft({ home: gameFolder({ env }), changed: () => this.publish() });
    this.hub = new Hub({ minecraft: this.minecraft, account: this.account, api, web: env.BEEDAZZLE_WEB || HUB_WEB, fetch, submit: m => this.submit(m), openUrl: url => adapter.openExternal(url),
      openWindow: () => this.openWindow?.(), apps: () => this.apps(), turnOff: (app, id) => this.hubRemoved(app, id), note: text => this.change({ error: text }), onChange: () => this.publish(),
      track: (event, props) => this.analytics.track(event, props) });
    this.dictation = new Dictation({ account: this.account, api, ...(connect ? { connect } : {}), userAgent: `BeeDazzle (${adapter.label})`, onUsed: used => this.analytics.track('dictation_used', used) });
  }

  // ---- state for the window ----
  change(patch) {
    const was = this.state.runs.length > 0;
    Object.assign(this.state, patch); this.publish();
    if (was !== this.state.runs.length > 0) this.activity({ busy: !was });
  }
  activity(event) { try { this.onActivity(event); } catch {} }
  publish() {
    if (this.publishing) return;
    this.publishing = true;
    // A state the windows already have is not sent again (the companion reports every second or two).
    queueMicrotask(() => {
      this.publishing = false;
      if (this.stopping) return;
      const line = JSON.stringify(this.view()) + '\n';
      if (line === this.published) return;
      this.published = line;
      for (const write of this.subscribers) { try { write(line); } catch {} }
    });
  }
  subscribe(write) { this.subscribers.add(write); write(this.stopping ? QUIT : JSON.stringify(this.view()) + '\n'); return () => this.subscribers.delete(write); }
  view() {
    const s = this.state, apps = this.apps();
    return {
      os: s.os, companion: s.companion, error: s.error, version: s.version,
      agents: s.agents.map(({ plan, ...a }) => ({ ...a, label: AGENTS[a.name]?.label || a.name, models: modelChoices(this.modelsOf(a.name)) })),
      selectedAgent: s.selectedAgent, selectedModel: Object.fromEntries(Object.keys(AGENTS).map(n => [n, this.modelOf(n)])),
      selectedEffort: Object.fromEntries(Object.keys(AGENTS).map(n => [n, this.effortOf(n)])),
      apps, suggestions: this.ideas(), chats: this.chatIndex(), messages: this.openMessages(), lastChange: this.lastChanges(), runs: s.runs, focus: this.focus,
      featured: this.featuredFor(apps), adding: [...this.adding],
      pairing: s.pairing ? { id: s.pairing.id, code: s.pairing.code } : null,
      browserConnected: s.browserConnected, connections: s.connections, connectionExport: s.connectionExport,
      externalActivity: s.externalActivity, autostart: s.autostart, account: this.account.view(),
      // Every app's saved changes (no code), for the home page and each app's Changes.
      mods: Object.fromEntries([...this.installed].filter(([, info]) => info.mods.length).map(([id, info]) => [id, info.mods])),
      spend: this.spendView(),
      sideBee: this.prefs.sideBee !== false, bee: this.bee, show: this.show,
      update: this.update, hub: this.hub.view(), minecraft: this.minecraft.status,
      analytics: { on: this.analytics.enabled(), sends: !this.analytics.blocked },
    };
  }
  // Usage analytics follow the BeeDazzle account once its server says which it is (GET /v1/me), asked at
  // each start and sign-in; signing out goes back to this install's anonymous id. An account that turned
  // "Share usage analytics" off on the website turns it off here too.
  followAccount(view) {
    if (!!view?.signedIn === this.signedIn) return;
    this.signedIn = !!view?.signedIn;
    if (this.signedIn) this.identify().catch(() => {}); else this.analytics.forget();
  }
  async identify() {
    if (!this.account.token() || !this.analytics.active()) return;
    const me = await this.account.me();
    if (me === null) return this.analytics.forget();
    if (me?.share === false) { this.analytics.setEnabled(false); this.publish(); return; }
    if (me?.userId) this.analytics.identify(me.userId);
  }
  setBee(state) { this.bee = state && typeof state === 'object' ? state : null; this.publish(); }
  setUpdate(state) { this.update = state && typeof state === 'object' ? state : null; this.publish(); }
  // An agent is working (one of the window's requests, or one from elsewhere): an update waits for it.
  busy() { return this.state.runs.length > 0 || this.asking.size > 0; }
  // What the agents' work would have cost at API prices: today, and since BeeDazzle started counting.
  spendView() {
    const today = this.spend.days[day()] || { usd: 0, tokens: 0 };
    return { today: { usd: today.usd, tokens: today.tokens }, total: { ...this.spend.total } };
  }
  addSpend(usage) {
    if (!usage) return;
    const key = day(), d = this.spend.days[key] || { usd: 0, tokens: 0 };
    this.spend.days = { ...Object.fromEntries(Object.entries(this.spend.days).sort().slice(-400)), [key]: { usd: d.usd + (usage.usd || 0), tokens: d.tokens + usage.tokens } };
    this.spend.total = { usd: this.spend.total.usd + (usage.usd || 0), tokens: this.spend.total.tokens + usage.tokens };
    this.writeJson(this.spendFile, this.spend).catch(() => {});
  }

  // Every app on this computer, with what BeeDazzle can do with it. Electron and Chromium apps can be
  // changed; the rest are listed so people see why not. Websites are their own row (the extension).
  modelsOf(name) { return this.catalog[name] || AGENTS[name]?.models || []; }
  // The saved model while the list has it, else the agent's preferred one; the saved level if that
  // model offers it, else High or the nearest below (models.mjs).
  choiceOf(name) { return resolveChoice(this.modelsOf(name), this.prefs.models[name] || '', this.prefs.efforts[name] || ''); }
  modelOf(name) { return this.choiceOf(name).model; }
  effortOf(name) { return this.choiceOf(name).effort; }
  async loadModels() {
    this.catalog = await modelCatalog({ env: this.env, plans: Object.fromEntries(this.state.agents.map(a => [a.name, a.plan || ''])) });
    this.publish();
  }
  apps() {
    const rows = new Map();
    for (const item of this.listed) if (item?.id && this.isAppId(item.id)) rows.set(item.id, item);
    for (const [id, info] of this.installed) {
      if (rows.has(id)) continue;
      // Discord or Notion that the adapter did not list, or an app enabled earlier that is gone now.
      if (APPS.includes(id) ? info.installed || info.enabled || info.changes : info.enabled || info.changes) rows.set(id, { id, name: info.name || NAMES[id] || id.slice(4), engine: 'electron' });
    }
    const out = [];
    for (const item of rows.values()) {
      const info = this.installed.get(item.id), name = String(item.name || info?.name || NAMES[item.id] || item.id);
      const browser = isBrowser(item.id, name);
      // Native apps (Windows, no web engine): changed while they run by the native engine.
      const native = !browser && !item.engine && item.native && !item.native.refused ? item.native : null;
      // A web-frontend app that is a game, a game launcher or has anti-cheat: listed with why.
      const refused = typeof item.refused === 'string' ? item.refused : null;
      const changeable = !browser && !refused && (APPS.includes(item.id) || item.engine === 'electron' || item.engine === 'chromium' || !!native || !!info?.native);
      const row = { id: item.id, name, icon: typeof item.icon === 'string' && item.icon.startsWith('data:image/') ? item.icon : null, group: changeable ? 'ready' : 'other', state: 'unsupported', changes: Number(info?.changes) || 0, note: '' };
      if (browser) row.note = 'Use Websites in Chrome';
      else if (!changeable && (refused || typeof item.native?.refused === 'string')) row.note = refused || item.native.refused;
      if (changeable) Object.assign(row, native || info?.native ? { native: true, ...this.nativeState(native, info) } : this.appState(item, info));
      out.push(row);
    }
    const rank = a => a.group !== 'ready' ? 3 : ['ready', 'connecting', 'closed'].includes(a.state) || a.changes ? 0 : a.state === 'missing' ? 2 : 1;
    out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    const web = { id: WEB, name: 'Websites in Chrome', group: 'web', state: this.state.browserConnected ? 'ready' : 'enable', changes: 0, note: this.state.browserConnected ? 'The tab you have open' : 'Connect the BeeDazzle extension' };
    const firstOther = out.findIndex(a => a.group === 'other');
    out.splice(firstOther < 0 ? out.length : firstOther, 0, web);
    return out;
  }
  // A native app is never restarted: enabling it is enough, and it connects whenever it runs.
  nativeState(native, info) {
    const status = info?.status, note = typeof native?.note === 'string' ? native.note : 'Changed while it runs';
    if (!info || !info.enabled || status === 'disabled') return { state: 'enable', note: 'No restart needed' };
    if (status === 'ready') return { state: 'ready', note: info.message && /didn’t apply/.test(info.message) ? info.message : note };
    if (status === 'closed') return { state: 'closed', note: 'Not open' };
    if (status === 'missing') return { state: 'missing', note: 'Not found on this computer' };
    if (status === 'blocked') return { state: 'enable', note: info.message || 'Couldn’t connect' };
    return { state: 'connecting', note: 'Connecting…' };
  }
  appState(item, info) {
    const status = info?.status;
    if (!info || !info.enabled || status === 'disabled') return { state: 'enable', note: 'Needs a restart' };
    if (status === 'ready') return { state: 'ready', note: 'Connected' };
    if (status === 'closed') return { state: 'closed', note: 'Not open' };
    if (status === 'missing') return item.path || item.running ? { state: 'enable', note: 'Couldn’t connect. Reconnect to try again' } : { state: 'missing', note: 'Not found on this computer' };
    if (status === 'blocked') return { state: 'enable', note: 'Couldn’t connect. Reconnect to try again' };
    if (status === 'paused') return { state: 'enable', note: 'Restart to bring changes back' };
    return { state: 'connecting', note: 'Connecting…' };
  }
  ideas() {
    const out = {};
    for (const a of this.listed) out[a.id] = IDEAS[a.id] || IDEAS_ANY;
    for (const id of APPS) out[id] = IDEAS[id];
    out[WEB] = IDEAS[WEB];
    return out;
  }

  // ---- chats, kept in the data folder ----
  // Per app (and Another app, and Websites): its conversations, each { id, at, updated, messages }.
  chatsOf(app) { return this.chats[app] || []; }
  chatIn(app, id) { return typeof id === 'string' && this.chatsOf(app).find(c => c.id === id) || null; }
  newestChat(app) { return this.chatsOf(app).reduce((a, c) => !a || c.updated >= a.updated ? c : a, null); }
  // Where an answer nobody asked for goes: the chat last opened or asked in, else the newest, else a new one.
  chatFor(app) { return this.chatIn(app, this.focusChat.get(app)) || this.newestChat(app) || this.newChat(app); }
  // An empty chat is reused rather than adding another; past the limit the oldest one goes.
  newChat(app) {
    const empty = this.chatsOf(app).find(c => !c.messages.length);
    if (empty) return empty;
    const now = Date.now(), chat = { id: randomUUID(), at: now, updated: now, messages: [] };
    const list = [...this.chatsOf(app), chat], working = this.asking.get(app)?.chat;
    while (list.length > CHATS_PER_APP) list.splice(list.indexOf(list.filter(c => c.id !== working && c !== chat).sort((a, b) => a.updated - b.updated)[0]), 1);
    this.chats = { ...this.chats, [app]: list };
    return chat;
  }
  push(app, chatId, ...items) {
    const chat = this.chatIn(app, chatId) || this.chatFor(app), now = Date.now();
    chat.messages = [...chat.messages, ...items.map(i => ({ id: randomUUID(), at: now, ...i }))].slice(-CHAT_LIMIT);
    chat.updated = now;
    this.saveChats(); this.publish();
    return chat;
  }
  // Marks messages in whichever of the app's chats holds them (change cards are undone app-wide).
  edit(app, fn) {
    let changed = false;
    for (const c of this.chatsOf(app)) c.messages = c.messages.map(m => { const next = fn(m); if (next) changed = true; return next || m; });
    if (changed) { this.saveChats(); this.publish(); }
  }
  look(app, chatId, page) {
    this.focusChat.set(app, chatId);
    if (typeof page !== 'string' || !UPLOAD_ID.test(page)) return;
    this.viewing.delete(page); this.viewing.set(page, { app, chat: chatId });
    if (this.viewing.size > 20) this.viewing.delete(this.viewing.keys().next().value);
  }
  // The list the window shows under each app, newest first; an empty chat only while a window has it open.
  chatIndex() {
    const open = new Set([...this.viewing.values()].map(v => v.chat)), out = {};
    for (const [app, list] of Object.entries(this.chats)) {
      const shown = list.filter(c => c.messages.length || open.has(c.id)).sort((a, b) => b.updated - a.updated);
      if (shown.length) out[app] = shown.map(c => ({ id: c.id, title: chatTitle(c), at: c.at, updated: c.updated }));
    }
    return out;
  }
  // Messages only of the chats a window can be showing: each app's newest, the ones open, the ones working.
  openMessages() {
    const ids = new Set([...this.viewing.values()].map(v => v.chat));
    for (const asked of this.asking.values()) ids.add(asked.chat);
    const out = {};
    for (const [app, list] of Object.entries(this.chats)) {
      const newest = this.newestChat(app);
      for (const c of list) if (c === newest || ids.has(c.id)) out[c.id] = c.messages;
    }
    return out;
  }
  // Per app, the change card Undo takes back (its newest), in whichever chat it is: only that card offers Undo.
  newestChange(app) { return this.chatsOf(app).flatMap(c => c.messages).filter(m => m.role === 'change' && !m.undone).reduce((a, m) => !a || m.at >= a.at ? m : a, null); }
  lastChanges() { return Object.fromEntries(Object.keys(this.chats).map(app => [app, this.newestChange(app)?.id]).filter(([, id]) => id)); }
  saveChats() {
    clearTimeout(this.chatTimer);
    this.chatTimer = setTimeout(() => this.writeChats().catch(() => {}), 400);
    this.chatTimer.unref?.();
  }
  writeChats() { return this.writeJson(this.chatsFile, Object.fromEntries(Object.entries(this.chats).map(([app, list]) => [app, list.filter(c => c.messages.length)]))); }
  // Older versions kept one conversation per app, a plain list of messages: it becomes that app's first chat.
  readChats(saved) {
    const chats = {};
    for (const [app, list] of Object.entries(saved)) {
      if (!Array.isArray(list)) continue;
      const kept = list.length && list.every(c => c && Array.isArray(c.messages)) ? list : [{ messages: list }];
      chats[app] = kept.map(c => {
        const messages = c.messages.filter(m => m && typeof m === 'object').slice(-CHAT_LIMIT);
        const at = Number(c.at) || Number(messages[0]?.at) || Date.now();
        return { id: typeof c.id === 'string' && UPLOAD_ID.test(c.id) ? c.id : randomUUID(), at, updated: Number(c.updated) || Number(messages.at(-1)?.at) || at, messages };
      }).filter(c => c.messages.length);
    }
    return chats;
  }
  async writeJson(file, value) {
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await fs.rename(temp, file);
  }
  async readJson(file, fallback) { try { const v = JSON.parse(await fs.readFile(file, 'utf8')); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; } }

  // ---- the companion process ----
  async start() {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await fs.rm(this.uploadsDir, { recursive: true, force: true });
    this.chats = this.readChats(await this.readJson(this.chatsFile, {}));
    const spend = await this.readJson(this.spendFile, {});
    const num = v => Number.isFinite(v) && v >= 0 ? v : 0;
    if (spend.days && typeof spend.days === 'object') this.spend = { days: Object.fromEntries(Object.entries(spend.days).filter(([k, v]) => /^\d{4}-\d\d-\d\d$/.test(k) && v && typeof v === 'object').map(([k, v]) => [k, { usd: num(v.usd), tokens: num(v.tokens) }])), total: { usd: num(spend.total?.usd), tokens: num(spend.total?.tokens) } };
    const prefs = await this.readJson(this.prefsFile, {});
    this.prefs = { models: prefs.models && typeof prefs.models === 'object' ? prefs.models : {}, efforts: prefs.efforts && typeof prefs.efforts === 'object' ? prefs.efforts : {}, sideBee: prefs.sideBee !== false, autoUpdate: prefs.autoUpdate !== false };
    await this.loadModels();
    await this.account.load();
    const source = await fs.readFile(path.join(this.desktopDir, 'companion.mjs'), 'utf8').catch(() => '');
    this.state.version = /\{ name: 'BeeDazzle', version: '(\d+\.\d+\.\d+)' \}/.exec(source)?.[1] || '';
    this.analytics.version = this.state.version;
    this.signedIn = !!this.account.token(); this.identify().catch(() => {});
    this.change({ autostart: await this.adapter.autostart.enabled().catch(() => false) });
    this.loadApps();
    await this.startCompanion();
    this.hub.start(); this.minecraft.start();
  }
  async loadApps(refresh = false) {
    if (!this.adapter.listApps) { this.appsLoaded = true; return; }
    try { this.listed = (await this.adapter.listApps({ refresh })).filter(a => a && typeof a.id === 'string'); this.appsLoaded = true; this.publish(); this.hub.appsChanged().catch(() => {}); }
    catch (e) { this.appsLoaded = true; this.change({ error: `BeeDazzle couldn’t list your apps: ${e.message}` }); }
    // The floating bee looks again at which apps it can change with the new list.
    try { await this.onBee?.({ op: 'apps' }); } catch {}
  }
  async startCompanion() {
    const extra = await this.adapter.agentPath();
    const own = (this.env.PATH || this.env.Path || '').split(path.delimiter).filter(Boolean);
    // BEEDAZZLE_LAUNCH: how the extension starts BeeDazzle when it isn't running (native-host.mjs).
    const env = { ...this.env, PATH: [...new Set([...own, ...extra])].join(path.delimiter), ...(this.launcher?.command ? { BEEDAZZLE_LAUNCH: JSON.stringify({ command: this.launcher.command, args: this.launcher.args || [] }) } : {}) };
    if (process.platform === 'win32') delete env.Path;
    const child = this.spawn(this.node, [path.join(this.desktopDir, 'companion.mjs')], { stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true });
    this.child = child; this.stderr = '';
    this.change({ companion: 'starting' });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message && typeof message.type === 'string') this.receive(message).catch(e => this.change({ error: e.message }));
    });
    child.stderr.on('data', b => { this.stderr = (this.stderr + b).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', e => this.change({ companion: 'stopped', error: `BeeDazzle couldn’t start: ${e.message}` }));
    child.on('exit', code => {
      if (this.child !== child) return;
      this.child = null;
      for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(fail('BeeDazzle stopped before answering.')); this.pending.delete(id); }
      this.endAsks('BeeDazzle stopped before answering.');
      if (this.stopping) return;
      this.analytics.track('error', { type: 'companion', message: `the companion stopped (exit ${code})` });
      const recent = this.restarts.filter(t => Date.now() - t < 60000);
      const detail = this.stderr.trim().split('\n').slice(-3).join(' ').slice(-600);
      if (recent.length < 3) {
        this.restarts = [...recent, Date.now()];
        this.change({ companion: 'starting', runs: [], error: `BeeDazzle stopped (exit ${code}) and is restarting.${detail ? ' ' + detail : ''}` });
        setTimeout(() => { if (!this.stopping) this.startCompanion().catch(e => this.change({ companion: 'stopped', error: e.message })); }, 1000).unref?.();
      } else this.change({ companion: 'stopped', runs: [], error: `BeeDazzle keeps stopping. Quit it and open it again.${detail ? ' ' + detail : ''}` });
    });
  }
  send(message) {
    if (!this.child?.stdin?.writable) throw fail('BeeDazzle isn’t running. Quit it and open it again.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  submit(message, timeout = 30000) {
    const requestID = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestID); reject(fail('The request was not acknowledged. Check BeeDazzle before sending again.')); }, timeout);
      this.pending.set(requestID, { resolve, reject, timer });
      try { this.send({ ...message, requestID }); } catch (e) { clearTimeout(timer); this.pending.delete(requestID); reject(e); }
    });
  }

  async receive(m) {
    switch (m.type) {
      case 'listening': this.change({ companion: 'running' }); break;
      case 'status': {
        const agents = (Array.isArray(m.agents) ? m.agents : []).filter(a => AGENTS[a?.name]).map(a => ({ name: String(a.name), installed: !!a.installed, ready: !!a.ready, ...(typeof a.plan === 'string' && /^[a-z_]{1,20}$/.test(a.plan) ? { plan: a.plan } : {}) }));
        const plansChanged = agents.some(a => a.plan !== this.state.agents.find(x => x.name === a.name)?.plan);
        const runs = this.runsFrom(this.lastRuns = m.runs), was = this.state.runs.length > 0;
        Object.assign(this.state, { agents, selectedAgent: AGENTS[m.selectedAgent] ? m.selectedAgent : this.state.selectedAgent, browserConnected: !!m.browserConnected, runs });
        if (was !== runs.length > 0) this.activity({ busy: !was });
        if (plansChanged) this.loadModels().catch(() => {}); // Opus or Sonnet follows the plan
        if (this.state.companion === 'starting') this.state.companion = 'running';
        this.publish();
        break;
      }
      case 'pair': this.change({ pairing: { id: String(m.id || ''), code: String(m.code || ''), origin: String(m.origin || '') } }); break;
      case 'paired': this.change({ pairing: null }); break;
      case 'browser-setup': this.change({ error: 'Connect the BeeDazzle extension first: add it to Chrome, click the bee, then Connect.' }); break;
      case 'connections': {
        const connections = (m.connections || []).filter(c => !c.revoked).map(c => ({ id: String(c.id), name: String(c.name || 'Agent'), apps: Array.isArray(c.apps) ? c.apps.map(String) : [] }));
        this.change({ connections, connectionExport: connections.some(c => c.id === this.state.connectionExport?.id) ? this.state.connectionExport : null });
        break;
      }
      case 'agent-export': this.change({ connectionExport: { id: String(m.id), name: String(m.name || ''), config: String(m.config || ''), url: String(m.url || ''), token: String(m.token || ''), setup: String(m.setup || '') } }); break;
      case 'external-activity': this.change({ externalActivity: [m.name || 'Agent', m.tool, m.app].filter(Boolean).join(', ') }); break;
      case 'reply': this.reply(appOf(String(m.target || '')), String(m.text || ''), !!m.error, m.steps, cleanUsage(m.usage)); break;
      case 'error': this.change({ error: String(m.text || 'Something went wrong.') }); break;
      case 'request-result': {
        const p = this.pending.get(m.id); if (!p) break;
        clearTimeout(p.timer); this.pending.delete(m.id);
        if (m.error) p.reject(fail(m.error)); else p.resolve(m.value);
        break;
      }
      case 'installed-status': this.installedStatus(Array.isArray(m.apps) ? m.apps : []); break;
      case 'hub-links': this.hub.setLinks(m.links); break;
      case 'native': this.send({ type: 'native-result', id: m.id, result: { isError: true, content: 'The local demo runs in the Mac app only.' } }); break;
      case 'host': await this.host(m); break;
      default: break; // mac-apps, panel-result: Mac-only features
    }
  }
  // Everything working now, one entry per request: the window lists them so each can be watched and
  // opened. A request sent from here shows at once, before the companion starts it.
  runsFrom(list) {
    const runs = (Array.isArray(list) ? list : []).filter(r => r && typeof r.id === 'string').slice(0, 20).map(r => {
      // A request from the Chrome panel is watched in Websites in Chrome.
      const app = r.kind === 'browser' ? WEB : appOf(String(r.target || '')), progress = r.progress && typeof r.progress === 'object' ? r.progress : {};
      const before = this.state.runs.find(x => x.id === r.id), asked = this.asking.get(app);
      let site = '';
      if (r.kind === 'browser') { try { site = new URL(String(r.origin)).hostname.replace(/^www\./, ''); } catch {} }
      return {
        id: r.id, app, ...(site ? { site } : {}), ...(r.chat && r.kind === 'browser' ? { panel: true } : {}),
        // The companion's text ends in its own elapsed time (" · 9s"); the window shows a clock already.
        text: String(progress.text || before?.text || 'Working').replace(/ · \d+(?:m \d+)?s$/, '').slice(0, 200),
        since: Number(r.started) || before?.since || Date.now(), steps: cleanSteps(progress.steps), ...(cleanUsage(progress.usage) ? { usage: cleanUsage(progress.usage) } : {}),
        ...(before?.handoff || (asked && !r.chat) ? { handoff: before?.handoff || asked.handoff } : {}),
        ...(asked && !r.chat ? { chat: asked.chat } : {}),
      };
    });
    for (const [app, asked] of this.asking) if (!runs.some(r => r.app === app && !r.panel)) runs.push({ id: `asked:${app}`, app, chat: asked.chat, text: `Starting ${asked.handoff.agent}`, since: asked.since, steps: [], handoff: asked.handoff });
    return runs;
  }
  // A request's answer becomes the bee's message, followed by the changes it saved. Answers nobody
  // here asked for (undo, reset, an agent connected from elsewhere) are notes.
  reply(app, text, error, steps, usage = null) {
    if (!app) return;
    usage ||= cleanUsage(this.state.runs.find(r => r.app === app && !r.panel)?.usage);
    this.addSpend(usage);
    if (this.asking.has(app)) {
      const asked = this.asking.get(app); this.asking.delete(app);
      const held = this.held.get(app) || []; this.held.delete(app);
      const answer = text || (error ? 'The request stopped.' : 'Done.');
      // What the agent did, kept above its answer so it can be opened later.
      const work = { role: 'work', seconds: Math.max(0, Math.round((Date.now() - asked.since) / 1000)), handoff: asked.handoff, steps: cleanSteps(steps ?? (this.state.runs.find(r => r.app === app && !r.panel)?.steps || [])), ...(usage ? { usage } : {}) };
      // A refusal before the agent did anything (not signed in, app closed) needs no trace.
      this.push(app, asked.chat, ...(work.steps.length || !error ? [work] : []), { role: error ? 'error' : 'bee', text: answer }, ...held);
      this.activity({ done: { app, name: app === WEB ? 'Websites in Chrome' : this.apps().find(a => a.id === app)?.name || NAMES[app] || app.replace(/^app:/, ''), text: answer, error: !!error, changes: held.length } });
    } else {
      if (error || app === WEB) this.undoing.delete(app);
      if (text) this.push(app, null, { role: error ? 'error' : 'note', text });
    }
    if (this.state.runs.some(r => r.id === `asked:${app}`)) this.change({ runs: this.state.runs.filter(r => r.id !== `asked:${app}`) });
  }
  endAsks(text) { for (const app of [...this.asking.keys()]) this.reply(app, text, true); }
  installedStatus(apps) {
    for (const a of apps) {
      const id = String(a?.app || '');
      if (!this.isAppId(id)) continue;
      const mods = Array.isArray(a.mods) ? a.mods.filter(x => x && typeof x.id === 'string').map(x => ({
        id: x.id, name: String(x.name || 'A change'), description: String(x.description || ''), enabled: x.enabled !== false,
        updatedAt: Number(x.updatedAt) || 0, ...(featured.some(f => f.key === x.featuredKey) && { featuredKey: x.featuredKey }),
      })) : [];
      this.installed.set(id, { status: String(a.status || 'checking'), message: String(a.message || ''), installed: !!a.installed, enabled: !!a.enabled, changes: Number(a.changes) || 0, name: typeof a.name === 'string' ? a.name : null, mods, native: a.native === true });
      this.diffMods(id, mods);
    }
    this.publish(); this.hub.appsChanged().catch(() => {});
  }
  // New or rewritten changes become change cards (after the bee's answer when a request is running);
  // an undo marks the newest card undone instead.
  diffMods(app, mods) {
    const before = this.mods.get(app), now = new Map(mods.map(m => [m.id, m.updatedAt]));
    this.mods.set(app, now);
    if (!before) return;
    const fresh = mods.filter(m => !before.has(m.id) || before.get(m.id) !== m.updatedAt);
    const gone = [...before.keys()].filter(id => !now.has(id));
    if (!fresh.length && !gone.length) return;
    if (Date.now() - (this.undoing.get(app) || 0) < 15000) {
      this.undoing.delete(app);
      const last = this.newestChange(app);
      if (last) this.edit(app, m => m === last ? { ...m, undone: true } : null);
      return;
    }
    for (const id of gone) this.edit(app, m => m.role === 'change' && m.mod === id ? { ...m, undone: true } : null);
    const cards = fresh.map(m => ({ role: 'change', title: m.name, detail: m.description, mod: m.id }));
    if (!cards.length) return;
    if (this.asking.has(app)) this.held.set(app, [...(this.held.get(app) || []), ...cards]);
    else this.push(app, null, ...cards);
  }
  async host({ id, name, input = {} }) {
    let result;
    try {
      const a = this.adapter;
      if (name === 'inventory') result = { apps: await a.inventory(Array.isArray(input.apps) ? input.apps.filter(x => typeof x === 'string') : []) };
      else if (name === 'engine-discover') result = await a.metadata(String(input.app || ''), { fresh: input.fresh === true });
      else if (name === 'native-capture') { if (!a.capture) throw fail(`Screenshots of apps without a web frontend are available on Windows only.`); result = await a.capture(String(input.app || ''), { pid: Number(input.pid) || 0, window: typeof input.window === 'string' ? input.window : '', list: input.list === true }); }
      else if (name === 'launch-installed') result = await a.launch({ app: String(input.app || ''), expectedPID: Number(input.expectedPID) || 0, port: Number(input.port) });
      else if (name === 'focus-installed') { await a.focus(String(input.app || ''), { port: Number(input.port) || 0 }); result = { ok: true }; }
      // Kept launchers (linux.mjs): an adapter without them keeps nothing.
      else if (name === 'keep-launcher') result = a.launcher ? await a.launcher.keep({ app: String(input.app || ''), port: Number(input.port) }) : { kept: [] };
      else if (name === 'forget-launcher') result = a.launcher ? await a.launcher.forget({ app: String(input.app || '') }) : { restored: [] };
      else if (name === 'attachment-preview') result = await a.preview({ data: input.data, mime: String(input.mime || '') });
      else if (name === 'accessibility-status') result = { granted: false, message: `Accessibility controls are available in the Mac app only. On ${a.label}, BeeDazzle changes apps through their web frontend.` };
      else if (name === 'mac-sync') result = { ok: true };
      else if (name === 'account-share') result = { token: await this.account.share(input.token) };
      else if (typeof name === 'string' && name.startsWith('mac-')) throw fail(`Side-toggle panels are available in the Mac app only.`);
      else throw fail('Unknown app operation.');
      this.send({ type: 'host-result', id, result });
    } catch (e) {
      try { this.send({ type: 'host-result', id, error: e.message || 'The app operation failed.' }); } catch {}
    }
  }

  // ---- what the window may ask for (everything is validated here, never trusted) ----
  // An app id this shell takes, and one of an app it knows. [mac] The Mac shell (mac.mjs) adds mac:<bundle id>.
  isAppId(id) { return typeof id === 'string' && APP_ID.test(id); }
  knownApp(id) { return this.isAppId(id) && (APPS.includes(id) || this.listed.some(a => a.id === id) || this.installed.has(id)); }
  // Names and destinations only. The companion reads bundled files itself. An app
  // discoverable only through native controls (including Mac accessibility) has no DOM.
  featuredFor(apps) {
    const available = apps.filter(a => a.group === 'ready' && !a.native && a.state !== 'missing' &&
      (!a.id.startsWith('mac:') || this.installed.has(a.id)));
    return featured.map(f => ({ ...f, targets: f.app ? available.filter(a => appKey(a.id, a.name) === f.app).map(a => a.id) : [] }));
  }
  async installFeatured(id, key) {
    const apps = this.apps(), app = apps.find(a => a.id === id);
    const entry = this.featuredFor(apps).find(f => f.key === key);
    if (!entry || !app || (id === WEB ? app.group !== 'web' : !entry.targets.includes(id)))
      throw fail('Choose a built-in mod for this app.');
    if (this.state.companion !== 'running') throw fail('Wait for BeeDazzle to finish starting.');
    if (id === WEB && !this.state.browserConnected) throw fail('Connect the BeeDazzle extension in Chrome first.');
    if (app.state === 'enable') throw fail(`Set up ${app.name} in BeeDazzle first.`);
    if (!['ready', 'closed'].includes(app.state)) throw fail(`Wait for ${app.name} to connect.`);
    if (this.adding.has(id) || this.asking.has(id) || this.state.runs.some(r => r.app === id))
      throw fail(`Wait for the current change in ${app.name} to finish.`);
    this.adding.add(id); this.publish();
    try {
      return await this.submit({ type: 'featured-install', target: targetOf(id), key: entry.key });
    } finally { this.adding.delete(id); this.publish(); }
  }
  async command(body) {
    const app = () => { if (!this.knownApp(body.app)) throw fail('Choose an app from the list.'); return body.app; };
    const appOrWeb = () => body.app === WEB ? WEB : app();
    const chatApp = () => body.app === ANOTHER ? ANOTHER : appOrWeb();
    const id = () => { if (typeof body.id !== 'string' || !/^[\w-]{1,80}$/.test(body.id)) throw fail('Unknown item.'); return body.id; };
    const offer = () => { if (typeof body.key !== 'string' || !UPLOAD_ID.test(body.key)) throw fail('This mod is no longer waiting.'); return body.key; };
    switch (body?.type) {
      case 'agents': this.send({ type: 'agents' }); await this.loadModels(); return;
      // Stops one app's request (body.app), or every request.
      case 'cancel': this.send({ type: 'cancel', ...(body.app ? { target: targetOf(appOrWeb()) } : {}) }); return;
      case 'refresh-apps': this.send({ type: 'refresh-apps' }); await this.loadApps(true); return;
      case 'select-agent': {
        const agent = AGENTS[body.name];
        if (!agent) throw fail('Unknown agent.');
        const model = typeof body.model === 'string' ? body.model : this.modelOf(body.name);
        const chosen = this.modelsOf(body.name).find(m => m.id === model);
        if (!chosen) throw fail('Unknown model.');
        const effort = typeof body.effort === 'string' ? body.effort : this.prefs.efforts[body.name] || '';
        if (effort && !EFFORT_LABELS[effort]) throw fail('Unknown thinking level.');
        // Kept even when this model lacks it, so switching back to one that has it restores it.
        this.prefs = { ...this.prefs, models: { ...this.prefs.models, [body.name]: model }, efforts: { ...this.prefs.efforts, [body.name]: effort } };
        await this.writeJson(this.prefsFile, this.prefs).catch(() => {});
        this.send({ type: 'select-agent', name: body.name });
        this.publish(); return;
      }
      case 'approve-pair': if (!this.state.pairing || id() !== this.state.pairing.id) throw fail('This request to connect has ended. Click Connect in the BeeDazzle extension again.'); this.send({ type: 'approve-pair', id: body.id }); return;
      case 'deny-pair': this.change({ pairing: null }); return;
      case 'create-connection': {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 80) throw fail('Name the agent (up to 80 characters).');
        this.send({ type: 'create-connection', name, macos: false, apps: true }); return;
      }
      case 'export-connection': case 'revoke-connection': this.send({ type: body.type, id: id() }); return;
      case 'enable-app': {
        const a = app(), name = this.listed.find(x => x.id === a)?.name;
        this.send({ type: 'enable-app', app: a, ...(a.startsWith('app:') && name ? { name: String(name).slice(0, 120) } : {}) }); return;
      }
      case 'disable-app': this.send({ type: 'disable-app', app: app() }); return;
      case 'open-app': {
        // An app with changes on opens through BeeDazzle, already connected, so nothing has to
        // restart it later; any other app just opens.
        const a = app();
        if (this.installed.get(a)?.enabled && this.installed.get(a)?.status === 'closed' && !this.installed.get(a)?.native) { this.send({ type: 'enable-app', app: a }); return; }
        await this.adapter.focus(a); return;
      }
      case 'undo': case 'reset': {
        const a = appOrWeb();
        if (a === WEB) { if (body.type === 'reset') throw fail('Undo changes on a website one at a time.'); this.send({ type: 'undo-browser' }); return; }
        if (body.type === 'undo') this.undoing.set(a, Date.now());
        else this.edit(a, m => m.role === 'change' && !m.undone ? { ...m, undone: true } : null);
        this.send({ type: body.type, target: targetOf(a) }); return;
      }
      case 'ask': return this.ask(body.app, body.text, body.uploads, body.chat, body.page, body.from);
      // A saved change switched on or off, or removed, from the home page or an app's Changes.
      case 'toggle-mod': case 'delete-mod': {
        const a = app(), mod = this.installed.get(a)?.mods.find(m => m.id === body.id);
        if (!mod) throw fail('This change was already deleted.');
        if (body.type === 'delete-mod' && (this.asking.has(a) || this.state.runs.some(r => r.app === a))) throw fail('Wait for the request working on this app to finish.');
        await this.submit({ type: 'mod', target: targetOf(a), name: body.type === 'toggle-mod' ? 'toggle_mod' : 'delete_mod', id: mod.id, ...(body.type === 'toggle-mod' ? { enabled: body.on === true } : {}) });
        return;
      }
      case 'window': {
        if (!['minimize', 'maximize', 'close'].includes(body.op)) throw fail('Unknown window action.');
        if (this.onWindow) this.onWindow(body.op); return;
      }
      // "Show the floating bee", kept with the window's other choices (also the bee's own hide, the tray and a
      // second launch: host.mjs).
      case 'side-bee': {
        this.prefs = { ...this.prefs, sideBee: body.on === true };
        await this.writeJson(this.prefsFile, this.prefs).catch(() => {});
        this.analytics.track('setting_changed', { setting: 'side bee' });
        this.publish();
        await this.onBee?.({ op: 'setting', on: body.on === true }); return;
      }
      // The floating bee's box: the bee clicked (toggle), its X and Escape (close), an app or websites chosen in
      // it (pick), and its app's name, which goes back to the list to choose from (choose).
      case 'bee': {
        if (!this.onBee) throw fail('The bee isn’t available here.');
        if (!['toggle', 'close', 'pick', 'choose'].includes(body.op)) throw fail('Unknown bee action.');
        await this.onBee({ op: body.op, ...(body.op === 'pick' ? { app: appOrWeb() } : {}) }); return;
      }
      // In-app updates: check now, update now (or once the agent working is done), stop waiting for it,
      // "Update BeeDazzle by itself" (kept with the window's other choices), and "Updated to …" seen.
      case 'update-check': case 'update-install': case 'update-cancel': case 'update-seen': {
        if (!this.onUpdate) throw fail('Updates aren’t available here.');
        await this.onUpdate({ op: body.type.slice(7) }); return;
      }
      case 'update-auto': {
        this.prefs = { ...this.prefs, autoUpdate: body.on === true };
        await this.writeJson(this.prefsFile, this.prefs).catch(() => {});
        this.analytics.track('setting_changed', { setting: 'automatic updates' });
        await this.onUpdate?.({ op: 'auto', on: body.on === true }); this.publish(); return;
      }
      // "Open in BeeDazzle" in the box: the main window opens that app's chat.
      case 'show-chat': {
        const a = appOrWeb(), chat = body.chat == null ? null : this.chatIn(a, body.chat);
        if (body.chat != null && !chat) throw fail('This chat was deleted.');
        this.show = { app: a, ...(chat ? { chat: chat.id } : {}), nonce: randomUUID(), at: Date.now() };
        if (chat) this.focusChat.set(a, chat.id);
        this.publish();
        await this.openWindow?.(); return;
      }
      // Chats: start one (an empty one is reused), open one, or delete one.
      case 'new-chat': { const a = chatApp(), chat = this.newChat(a); this.look(a, chat.id, body.page); this.publish(); return { chat: chat.id }; }
      case 'view-chat': {
        const a = chatApp(), chat = this.chatIn(a, body.chat);
        if (!chat) throw fail('This chat was deleted.');
        this.look(a, chat.id, body.page); this.publish(); return;
      }
      case 'delete-chat': {
        const a = chatApp(), chat = this.chatIn(a, body.chat);
        if (!chat) return;
        if (this.asking.get(a)?.chat === chat.id) throw fail('This chat is still working. Stop it or wait for it to finish.');
        this.chats = { ...this.chats, [a]: this.chatsOf(a).filter(c => c !== chat) };
        if (this.focusChat.get(a) === chat.id) this.focusChat.delete(a);
        for (const [page, v] of [...this.viewing]) if (v.chat === chat.id) this.viewing.delete(page);
        this.saveChats(); this.publish(); return;
      }
      // The window removed an attached file before sending it.
      case 'drop-upload': {
        if (typeof body.id !== 'string' || !UPLOAD_ID.test(body.id)) throw fail('Unknown item.');
        if (!this.sending.has(body.id)) await this.dropUpload(body.id); return;
      }
      case 'autostart': {
        await this.adapter.autostart.set(!!body.on, this.launcher);
        this.analytics.track('setting_changed', { setting: 'open at login' });
        this.change({ autostart: await this.adapter.autostart.enabled() }); return;
      }
      // "Share usage analytics", kept in analytics.json (the companion reads it too). It sends nothing itself.
      case 'analytics': this.analytics.setEnabled(body.on === true); this.publish(); return;
      case 'open-extension-store': await this.adapter.openInChrome(CHROME_STORE); return;
      case 'open-link': {
        const url = LINKS[body.link] || (APPS.includes(body.link) ? this.adapter.downloads?.[body.link] : null);
        if (!url) throw fail('Unknown link.'); await this.adapter.openExternal(url); return;
      }
      case 'dismiss-error': this.change({ error: '' }); return;
      case 'restart-companion': if (this.child) throw fail('BeeDazzle is already running.'); this.restarts = []; await this.startCompanion(); return;
      case 'account-link': await this.account.link(); return;
      case 'account-open': await this.account.open(); return;
      case 'account-cancel': this.account.cancel(); return;
      case 'account-signout': this.dictation.closeAll(); await this.account.signOut(); return;
      // The mod hub: share a change (a draft to publish on beedazzle.app), say yes or no to a mod waiting here,
      // ask for an author's newer version, open the hub filtered to an app, or a mod's own page.
      case 'minecraft-rule': await this.minecraft.change(body); return;
      case 'minecraft-preset': await this.minecraft.update(body.world, { gold: true, bees: true }); return;
      case 'featured-install': {
        if (Object.keys(body).some(k => !['type', 'app', 'key'].includes(k))) throw fail('Choose only an app and a built-in mod.');
        return this.installFeatured(appOrWeb(), body.key);
      }
      case 'hub-share': {
        const a = app(), change = id();
        if (this.installed.get(a)?.mods.some(m => m.id === change && m.featuredKey)) throw fail('Built-in mods already come with BeeDazzle.');
        await this.hub.share(a, change); return;
      }
      case 'hub-accept': return this.hub.accept(offer());
      case 'hub-decline': await this.hub.decline(offer()); return;
      case 'hub-update': await this.hub.update(app(), id()); return;
      case 'hub-browse': await this.hub.browse(body.app ? appOrWeb() : null); return;
      case 'hub-open': await this.hub.openMod(app(), id()); return;
      case 'hub-open-url': await this.hub.openOffer(offer()); return;
      case 'dictation-start': return this.dictation.start({ page: typeof body.page === 'string' ? body.page : null }).catch(e => { this.analytics.track('error', { type: 'dictation', message: e.message }); throw e; });
      case 'dictation-stop': this.dictation.stop(String(body.id || '')); return;
      case 'quit': setTimeout(() => this.quit(), 50); return;
      default: throw fail('Unknown command.');
    }
  }
  // A beedazzle:// link (host.mjs: the app's start, a second start, or another copy's /api/link).
  openLink(url) { return this.hub.openLink(url); }
  // BeeDazzle took a mod down from the hub: the change installed from it goes off here, and its chat says why.
  async hubRemoved(app, id) {
    const info = this.installed.get(app), mod = info?.mods.find(m => m.id === id);
    if (!mod) return;
    if (!info.native && mod.enabled) await this.submit({ type: 'mod', target: targetOf(app), name: 'toggle_mod', id, enabled: false });
    this.push(app, null, { role: 'note', text: info.native ? `BeeDazzle took “${mod.name}” down from the mod hub. Delete it here unless you trust it.` : `BeeDazzle took “${mod.name}” down from the mod hub, so it was turned off here.` });
  }
  dictationAudio(id, seq, body) { return this.dictation.audio(id, seq, body); }
  // A picture a chat shows (a screenshot the agent took, an image that was sent).
  media(name) { return readMedia(this.mediaDir, name); }
  dictationEvents(id, write) { return this.dictation.events(id, write); }

  // "Another app": the app is named in the request. Found and connected, the request goes to it and
  // the window follows; otherwise the answer says what to do.
  findApp(text) {
    const words = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const aliases = { 'app:code': ['vs code', 'vscode', 'visual studio code'] };
    const candidates = this.apps().filter(a => a.id !== WEB).sort((a, b) => b.name.length - a.name.length);
    return candidates.find(a => [a.name, ...(aliases[a.id] || [])].some(n => { const w = n.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return w && words.includes(` ${w} `); }));
  }
  // The request goes to the chat the window has open (chatId), or the app's newest one. Answers
  // { app, chat } so a window that had none open follows the one it started. from: 'side bee' (the floating bee's box)
  // or the window, for usage analytics.
  async ask(appId, text, uploads = [], chatId = null, page = null, from = 'window') {
    const ids = Array.isArray(uploads) ? [...new Set(uploads.slice(0, UPLOAD_SLOTS).filter(u => typeof u === 'string' && this.uploads.has(u) && !this.sending.has(u)))] : [];
    const pick = app => {
      if (chatId == null) return this.chatFor(app);
      const chat = this.chatIn(app, chatId);
      if (!chat) throw fail('This chat was deleted. Start a new one.');
      return chat;
    };
    try {
      if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw fail('Write a request up to 8,000 characters.');
      let chat;
      if (appId === ANOTHER) {
        const hit = this.findApp(text);
        const answer = !hit ? 'BeeDazzle couldn’t find that app on this computer. Name it as it appears in your apps menu, or pick it from the list.'
          : hit.group === 'other' ? `${hit.name} isn’t built on web technology, so BeeDazzle can’t change it yet.` : null;
        if (answer) { const here = this.push(ANOTHER, pick(ANOTHER).id, { role: 'you', text: text.trim() }, { role: 'bee', text: answer }); return { app: ANOTHER, chat: here.id }; }
        // The request starts a new chat in the app it names, and the window follows it there.
        chat = this.newChat(hit.id);
        this.focusChat.set(hit.id, chat.id);
        this.focus = { app: hit.id, chat: chat.id, nonce: randomUUID() };
        if (hit.state !== 'ready') { this.push(hit.id, chat.id, { role: 'you', text: text.trim() }, { role: 'bee', text: hit.state === 'closed' ? `Open ${hit.name}, then send this again.` : `To change ${hit.name}, BeeDazzle has to restart it. Click Restart ${hit.name}, then send this again.` }); return { app: hit.id, chat: chat.id }; }
        appId = hit.id;
      }
      if (appId !== WEB && !this.isAppId(appId)) throw fail('Choose an app from the list.');
      if (!Array.isArray(uploads) || uploads.length > UPLOAD_COUNT) throw fail(`Attach up to ${UPLOAD_COUNT} files.`);
      const files = uploads.map(u => { const f = this.uploads.get(u); if (!f) throw fail('Attach the file again.'); return f; });
      if (this.adding.has(appId) || this.asking.has(appId) || this.state.runs.some(r => r.app === appId && !r.panel)) throw fail('This one is still working. Stop it or wait for it to finish.');
      chat ||= pick(appId);
      this.look(appId, chat.id, page);
      const history = historyOf(chat);
      for (const u of ids) this.sending.add(u);
      const agent = this.state.selectedAgent, model = this.modelOf(agent), effort = this.effortOf(agent);
      // Pictures keep a copy for the chat to show; other files only their names.
      const shown = [];
      for (const f of files) {
        let media = null;
        try { const bytes = await fs.readFile(f.path); const type = pictureType(bytes); if (type && bytes.length <= 10 * 1024 * 1024) media = await saveMedia(this.mediaDir, bytes, type); } catch {}
        shown.push(media ? { name: f.name, media } : f.name);
      }
      this.push(appId, chat.id, { role: 'you', text: text.trim(), ...(files.length ? { files: shown } : {}) });
      const chosen = this.modelsOf(agent).find(m => m.id === model);
      const handoff = { agent: AGENTS[agent]?.label || 'your agent', ...(model && chosen ? { model: chosen.label } : {}), ...(effort ? { effort: EFFORT_LABELS[effort] } : {}), ...(files.length ? { files: files.length } : {}) };
      this.asking.set(appId, { since: Date.now(), handoff, chat: chat.id });
      this.change({ runs: this.runsFrom(this.lastRuns), error: '' });
      try {
        // The chat's id and its last few requests and answers: the agent remembers this chat only.
        const message = { text: text.trim(), files: files.map(f => f.path), agent, ...(model ? { model } : {}), ...(effort ? { effort } : {}), chat: chat.id, history, from: from === 'side bee' ? 'side bee' : 'window' };
        if (appId === WEB) await this.submit({ type: 'ask-browser', ...message });
        else { await this.adapter.focus(appId).catch(() => {}); await this.submit({ type: 'ask', target: targetOf(appId), ...message }); }
      } catch (e) {
        // Refused after it showed in the conversation: the refusal shows there too, not as a banner.
        if (!this.asking.has(appId)) throw e;
        this.reply(appId, e.message, true);
      }
      return { app: appId, chat: chat.id };
    } finally {
      // Sent or refused, the files attached to a request are removed (the window clears them either
      // way); the companion has read them into memory once it acknowledges the request.
      await this.releaseIds(ids);
    }
  }
  async releaseIds(ids) { for (const u of Array.isArray(ids) ? ids : []) { if (typeof u !== 'string') continue; this.sending.delete(u); await this.dropUpload(u); } }
  async upload(name, body, owner = null) {
    if (this.uploads.size >= UPLOAD_SLOTS) throw fail('Send or remove the files you attached first.');
    if (!Buffer.isBuffer(body) || !body.length || body.length > UPLOAD_LIMIT) throw fail('Attach files up to 10 MB.');
    const clean = uploadName(name);
    const id = randomUUID(), dir = path.join(this.uploadsDir, id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, clean);
    await fs.writeFile(file, body, { mode: 0o600, flag: 'wx' });
    this.uploads.set(id, { path: file, name: clean, bytes: body.length, owner });
    return { id, name: clean, bytes: body.length };
  }
  // The window page that attached these files is gone (ui-server.mjs): free them, except any a
  // request is sending right now.
  async releaseUploads(owner) {
    if (!owner) return;
    if (this.viewing.delete(owner)) this.publish();
    for (const [id, f] of [...this.uploads]) if (f.owner === owner && !this.sending.has(id)) await this.dropUpload(id);
  }
  async dropUpload(id) {
    const f = this.uploads.get(id); if (!f) return;
    this.uploads.delete(id);
    // A file Windows still holds open is retried, then left for the cleanup at the next start.
    await fs.rm(path.dirname(f.path), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }

  async quit() {
    if (this.stopping) return;
    this.stopping = true;
    // Its windows close themselves; the next start (an update, or the person) opens a new one.
    for (const write of this.subscribers) { try { write(QUIT); } catch {} }
    this.dictation.closeAll(); this.account.cancel(); this.hub.stop(); this.minecraft.stop();
    clearTimeout(this.chatTimer); await this.writeChats().catch(() => {});
    const child = this.child;
    if (child) {
      // Closing stdin is the companion's signal to clean up its renderer hooks and exit.
      await new Promise(resolve => {
        const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 4000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        try { child.stdin.end(); } catch { clearTimeout(timer); resolve(); }
      });
    }
    await fs.rm(this.uploadsDir, { recursive: true, force: true }).catch(() => {});
    await this.analytics.close();
    await this.onQuit();
  }
}
