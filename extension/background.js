// BeeDazzle background worker. It keeps Chrome's user scripts in step with the saved mods, opens
// the side panel and the keybind menu, and carries out what agents ask for. Agents reach it
// through BeeDazzle Cloud (a WebSocket to api.beedazzle.app, the default) or the local MCP
// bridge (development). It runs here so it keeps working with the panel closed.
import { registerAll, editLog, getMods, userScriptsOn, siteOf, startRun, chatFor } from './shared.js';
import { activeTab, editable, execTool, browserTool, describeTool, describeResult, modSummary, modsFor, readPage } from './actions.js';
import { PROVIDERS, API_SETTING_KEYS, apiSettings, runChat, providerErrorText, errorAction } from './providers.js';
import { loadBalance } from './credits.js';
import Anthropic from './lib/anthropic.mjs';
import { companionLoop, earlier, companionChat, companionFetch, startApp, appRunning, shareAccount } from './companion.js';
import { track, flushAnalytics, refreshAccount, identify } from './analytics.js';
import { startHub } from './hub.js';
import { syncChanges, syncIfStale, syncSoon } from './sync.js';
import { isPackaged } from './featured-mods.js';
import { isRecordRoomRequest, readRecordRoom } from './featured/needle/asset.js';

const VERSION = chrome.runtime.getManifest().version;
const LOCAL_BRIDGE = 'http://127.0.0.1:8799';
const BRIDGE_HEADERS = { 'x-beedazzle-panel': '1' };
const DEFAULT_CLOUD = 'https://api.beedazzle.app';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
const syncScripts = () => registerAll().catch((e) => console.warn('BeeDazzle: registering mods failed', e));
chrome.runtime.onInstalled.addListener(syncScripts);
chrome.runtime.onStartup.addListener(syncScripts);

// 'cloud' | 'local' | 'api'
async function settings() {
  const s = await chrome.storage.local.get(['brain', 'cloudToken', 'cloudApi']);
  return { mode: ['cloud', 'local', 'api', 'companion'].includes(s.brain) ? s.brain : 'companion', token: s.cloudToken ?? null, api: (s.cloudApi || DEFAULT_CLOUD).replace(/\/$/, '') };
}

function browserName() {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'unknown';
  const brand = navigator.userAgentData?.brands?.find((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand))?.brand ?? 'Chrome';
  return `${brand} on ${os}`;
}

// ---------- status shown in the panel and the keybind menu ----------

let status = {};
async function setStatus(patch) {
  const next = { ...status, ...patch };
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  await chrome.storage.session.set({ bridgeStatus: status });
  badge();
}

// ---------- the toolbar icon: working, and replies that came with the panel closed ----------
// An open panel holds a port named 'panel'. Requests run here and in the app, not in the panel, so
// closing it stops nothing: the icon shows "…" while a request works, then how many replies came in
// since the panel was last open.
const panels = new Set();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'panel') return;
  panels.add(port);
  port.onDisconnect.addListener(() => panels.delete(port));
  chrome.storage.session.set({ unread: 0 }).then(badge, () => {});
  syncIfStale();
});
async function badge() {
  try {
    const { unread = 0 } = await chrome.storage.session.get('unread');
    const working = Array.isArray(status.runs) ? status.runs.length > 0 : !!status.busy;
    const text = unread ? String(Math.min(unread, 99)) : working ? '…' : '';
    await chrome.action.setBadgeText({ text });
    if (!text) return;
    await chrome.action.setBadgeBackgroundColor({ color: '#FFD739' });
    await chrome.action.setBadgeTextColor?.({ color: '#1C1C12' });
  } catch {}
}

// ---------- running agent tools ----------

async function describeWindows() {
  const wins = await chrome.windows.getAll({ populate: true }).catch(() => []);
  return `Chrome windows:\n${wins.map((w) => `- window ${w.id} (${w.type}${w.focused ? ', focused' : ''}): ${w.tabs?.find((t) => t.active)?.url ?? 'no active tab'}`).join('\n') || '- none'}`;
}

async function runCommand(name, input) {
  if (name === 'reply') {
    runFinished(currentRun(), { ok: true });
    await showReply(input.text);
    return { content: 'Shown to the user.' };
  }
  const browser = await browserTool(name, input);
  if (browser) return browser;
  const tab = input.tab_id != null ? await chrome.tabs.get(input.tab_id).catch(() => null) : await activeTab('focused');
  if (!tab) return { content: input.tab_id != null ? `No tab has id ${input.tab_id}. Use list_tabs.` : `No current tab.\n${await describeWindows()}`, isError: true };
  if (!editable(tab)) return { content: `Tab ${tab.id} is "${tab.title}" (${tab.url ?? 'a browser page'}), which extensions can't read or change. Pick another tab (list_tabs) or ask the user to switch.`, isError: true };
  const out = await execTool(name, input, tab);
  return { ...out, meta: { tab_url: tab.url } };
}

// Runs one call, logs it for the panel, and returns { content, isError, image, meta }. `chat`: the chat of
// an API mode request, which may not be the last one started.
async function handleCall(id, name, input = {}, chat) {
  if (name === 'reply') return runCommand(name, input);
  await editLog((log) => log.push({ id, type: 'tool', text: describeTool(name, input), state: 'working' }), chat);
  let outcome;
  try {
    outcome = await Promise.race([
      runCommand(name, input),
      new Promise((_, reject) => setTimeout(() => reject(new Error('it took longer than 40 seconds in the browser')), 40000)),
    ]);
  } catch (e) {
    outcome = { content: `Tool failed: ${e?.message || e}`, isError: true };
    track('error', { type: 'tool', message: name });
  }
  runStep(chat ? 'api' : currentRun());
  await editLog((log) => {
    const entry = log.find((e) => e.id === id);
    if (!entry) return;
    entry.text = describeResult(name, input, outcome.content, outcome.isError);
    entry.state = outcome.isError ? 'error' : 'done';
  }, chat);
  return outcome;
}

// Replies go to the panel's log and to the keybind menu, if it's open where the question came from.
let lastAskTab = null;
// An error (a stopped request, say) is a quiet note rather than a reply. `action`: what the panel offers
// beside it (providers.js errorAction).
async function showReply(text, error = false, chat, action) {
  await editLog((log) => log.push({ id: `reply-${Date.now()}`, type: error ? 'notice' : 'reply', text: error && text === 'Request cancelled.' ? 'Stopped.' : text, ...(action ? { action } : {}) }), chat);
  if (!panels.size) {
    const { unread = 0 } = await chrome.storage.session.get('unread');
    await chrome.storage.session.set({ unread: unread + 1 });
    badge();
  }
  if (lastAskTab != null) chrome.tabs.sendMessage(lastAskTab, { type: 'beedazzle-reply', text }).catch(() => {});
}

// ---------- BeeDazzle Cloud ----------

let ws = null;
let backoff = 1000;
let reconnectTimer = null;

async function cloudConnect() {
  const s = await settings();
  if (s.mode !== 'cloud') {
    ws?.close();
    return;
  }
  if (!s.token) return setStatus({ mode: 'cloud', linked: false, connected: false, agentListening: false });
  if (ws && ws.readyState <= 1) return;
  clearTimeout(reconnectTimer);
  const url = `${s.api.replace(/^http/, 'ws')}/v1/browser`;
  const socket = new WebSocket(url);
  ws = socket;
  socket.onopen = () => {
    scriptsState = userScriptsOn();
    socket.send(JSON.stringify({ type: 'hello', token: s.token, version: VERSION, browser_name: browserName(), user_scripts: scriptsState }));
  };
  socket.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    onCloudMessage(socket, msg);
  };
  socket.onclose = async (e) => {
    if (ws === socket) ws = null;
    if (e.code === 4004 || e.code === 4006) {
      // The token was revoked, or the browser was unlinked from the dashboard.
      await chrome.storage.local.remove('cloudToken');
      await setStatus({ mode: 'cloud', linked: false, connected: false, agentListening: false, email: null, notice: e.code === 4006 ? 'This browser was unlinked from your account.' : 'This browser\'s link expired. Link it again.' });
      return;
    }
    await setStatus({ connected: false, agentListening: false });
    reconnectTimer = setTimeout(cloudConnect, backoff);
    backoff = Math.min(backoff * 2, 30000);
  };
  socket.onerror = () => {};
}

async function onCloudMessage(socket, msg) {
  switch (msg.type) {
    case 'ready':
      backoff = 1000;
      await setStatus({ mode: 'cloud', linked: true, connected: true, email: msg.user_email, browserId: msg.browser_id, notice: null });
      if (msg.user_id) identify(msg.user_id).catch(() => {});
      return;
    case 'call': {
      const out = await handleCall(msg.id, msg.tool, msg.input);
      if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'result', id: msg.id, content: out.content, isError: !!out.isError, image: out.image, meta: out.meta }));
      return;
    }
    case 'agent':
      await setStatus({ agentListening: !!msg.listening });
      return;
    case 'ping':
      if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'pong' }));
      return;
    case 'bye':
      return;
  }
}

// "Allow User Scripts" (chrome://extensions, Details) gates saved mods. Chrome doesn't announce the
// switch, so check every few seconds: register the mods as soon as it's on, and tell the server so
// the dashboard's setup checklist and the agent's status tool know.
let scriptsState = null;
function checkScripts() {
  const on = userScriptsOn();
  if (on === scriptsState) return;
  const was = scriptsState;
  scriptsState = on;
  if (on && was === false) syncScripts();
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'state', user_scripts: on }));
}
setInterval(checkScripts, 3000);

// Linking: ask the server for a code, open the approval page, and poll until it's approved.
let linking = false;
async function linkStart() {
  if (linking) return { ok: true };
  const s = await settings();
  const res = await fetch(`${s.api}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ browser_name: browserName() }) });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error ?? `BeeDazzle answered ${res.status}`);
  linking = true;
  await setStatus({ mode: 'cloud', linking: { user_code: d.user_code, verification_uri: d.verification_uri, expires_at: Date.now() + d.expires_in * 1000 }, notice: null });
  chrome.tabs.create({ url: d.verification_uri });
  (async () => {
    try {
      const until = Date.now() + d.expires_in * 1000;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, (d.interval ?? 3) * 1000));
        await chrome.storage.session.get('bridgeStatus'); // any extension call keeps the worker awake
        const p = await fetch(`${s.api}/v1/device/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: d.device_code }) }).then((r) => r.json()).catch(() => ({ status: 'pending' }));
        if (p.status === 'pending') continue;
        if (p.status === 'approved') {
          await chrome.storage.local.set({ cloudToken: p.token, brain: 'cloud' });
          await setStatus({ linking: null, linked: true });
          cloudConnect();
        } else {
          await setStatus({ linking: null, notice: p.status === 'denied' ? 'Linking was denied.' : 'The link code expired. Try again.' });
        }
        return;
      }
      await setStatus({ linking: null, notice: 'The link code expired. Try again.' });
    } finally {
      linking = false;
    }
  })();
  return { ok: true, user_code: d.user_code };
}

async function unlink() {
  await chrome.storage.local.remove('cloudToken');
  ws?.close(1000, 'unlinked');
  await setStatus({ mode: 'cloud', linked: false, connected: false, agentListening: false, email: null });
}

// ---------- the BeeDazzle account ----------
// The panel signs in like the desktop app does (device flow, client 'desktop'): that token syncs changes
// (sync.js), dictates and uses BeeDazzle AI. It is kept apart from the browser token above, whatever mode the extension runs in.
let accountLinking = null;
const DESKTOP_TOKEN = /^bd_desktop_[A-Za-z0-9]+$/;
const setAccount = (account) => chrome.storage.session.set({ account });
async function accountLink() {
  if (accountLinking) {
    chrome.tabs.create({ url: accountLinking.url });
    return { ok: true };
  }
  // Signed in to the BeeDazzle app already? Then that is this sign-in too, with no code to approve.
  await chrome.storage.local.remove('accountSignedOut');
  if (await shareAccount().catch(() => null)) { await setAccount({}); return { ok: true, shared: true }; }
  const s = await settings();
  const res = await fetch(`${s.api}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: 'desktop', name: `BeeDazzle extension in ${browserName()}` }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? `BeeDazzle answered ${res.status}`);
  const run = (accountLinking = { url: d.verification_uri });
  await setAccount({ linking: { code: d.user_code }, notice: null });
  chrome.tabs.create({ url: d.verification_uri });
  (async () => {
    try {
      const until = Date.now() + d.expires_in * 1000;
      while (Date.now() < until && accountLinking === run) {
        await new Promise((r) => setTimeout(r, (d.interval ?? 3) * 1000));
        await chrome.storage.session.get('account'); // keeps the worker awake
        const p = await fetch(`${s.api}/v1/device/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: d.device_code }) }).then((r) => r.json()).catch(() => ({ status: 'pending' }));
        if (p.status === 'pending' || accountLinking !== run) continue;
        if (p.status === 'approved' && DESKTOP_TOKEN.test(p.token ?? '')) {
          await chrome.storage.local.set({ accountToken: p.token });
          shareAccount().catch(() => {}); // and the app, if it isn't signed in yet
          return setAccount({});
        }
        // A server from before dictation sign-ins ignores `client` and links a browser instead. That
        // token can't dictate and isn't kept, so say what happened rather than "expired".
        if (p.status === 'approved') return setAccount({ notice: 'BeeDazzle linked this browser instead of signing in for dictation. Try again later; unlink the extra browser under Security on beedazzle.app.' });
        return setAccount({ notice: p.status === 'denied' ? 'Sign-in was denied.' : 'The sign-in code expired. Try again.' });
      }
      if (accountLinking === run) await setAccount({ notice: 'The sign-in code expired. Try again.' });
    } finally {
      if (accountLinking === run) accountLinking = null;
    }
  })();
  return { ok: true };
}
async function accountSignOut() {
  accountLinking = null;
  await chrome.storage.local.remove('accountToken');
  await chrome.storage.local.set({ accountSignedOut: true });
  await setAccount({});
}

// ---------- the local MCP bridge (development) ----------

let polling = false;
async function localLoop() {
  if (polling) return;
  polling = true;
  try {
    while ((await settings()).mode === 'local') {
      let reply;
      try {
        const res = await fetch(`${LOCAL_BRIDGE}/ext/poll`, { cache: 'no-store', headers: BRIDGE_HEADERS });
        if (!res.ok) throw new Error(`bridge answered ${res.status}`);
        reply = await res.json();
      } catch {
        if ((await settings()).mode === 'local') await setStatus({ mode: 'local', connected: false, agentListening: false });
        return;
      }
      // Another mode was picked while this poll waited: its status is the one that counts now.
      if ((await settings()).mode !== 'local') return;
      await setStatus({ mode: 'local', connected: true, agentListening: !!reply.agentListening });
      for (const cmd of reply.commands ?? []) {
        (async () => {
          if (cmd.kind === 'reload') return chrome.runtime.reload();
          const out = cmd.kind === 'reply' ? await runCommand('reply', { text: cmd.text }) : await handleCall(cmd.id, cmd.name, cmd.input);
          await fetch(`${LOCAL_BRIDGE}/ext/result`, { method: 'POST', headers: BRIDGE_HEADERS, body: JSON.stringify({ id: cmd.id, content: out.content, isError: !!out.isError, image: out.image }) }).catch(() => {});
        })().catch((e) => console.error('BeeDazzle: command failed', e));
      }
    }
  } finally {
    polling = false;
  }
}

// ---------- usage analytics (analytics.js, docs/ANALYTICS.md) ----------
// A request is counted when it is sent and again when its answer comes, under its chat (with the app)
// or its mode; never what was asked or answered. The app adds its own count of steps and tokens.
const runs = new Map();
const currentRun = () => status.mode || 'companion';
function runStarted(key, props) {
  track('request_sent', props);
  runs.set(key, { ...props, started: Date.now(), steps: 0 });
}
function runStep(key) {
  const run = runs.get(key);
  if (run) run.steps += 1;
}
function runFinished(key, { ok, stopped = false, stats } = {}) {
  const run = runs.get(key);
  if (!run) return;
  runs.delete(key);
  const { started, steps, ...props } = run;
  track('request_finished', { ...props, ok, stopped: !!(stopped || stats?.stopped), seconds: stats?.seconds ?? (Date.now() - started) / 1000, steps: stats?.steps ?? steps, tokens: stats?.tokens, cost_usd: stats?.cost_usd });
}

// ---------- messages typed by the user (panel or keybind menu) ----------

// `interrupt`: the panel sent this while the agent works on its chat's request, which stops first.
// `from`: where it was typed (the panel, Advanced settings or the keybind menu), for analytics.
async function sendChat(text, tab, interrupt = false, from = 'panel') {
  const mods = (await modsFor(tab)).map(modSummary);
  const { pageErrors = [] } = await chrome.storage.session.get('pageErrors');
  await chrome.storage.session.set({ pageErrors: [] });
  const errors = pageErrors.map((e) => `${e.modName} on ${e.url}: ${e.message}`);
  const host = siteOf(tab.url);
  const s = await settings();
  // With the app, each site's chat runs on its own, beside the others; a message sent into a chat that
  // is working stops it first. A closed app is started first.
  if (s.mode === 'companion') {
    if (!status.connected) await openApp();
    const chat = await chatFor(host);
    if (interrupt) await stopRun(chat);
    await editLog((log) => log.push({ id: `user-${Date.now()}`, type: 'user', text, ...(host ? { host } : {}) }), chat);
    lastAskTab = tab.id;
    const a = (status.agents || []).find((x) => x.name === status.agent);
    const sent = await companionChat(text, tab, chat);
    runStarted(chat, { via: 'app', from, agent: status.agent, model: a?.model || a?.models?.[0]?.id, effort: a?.effort, attachments: 0, interrupted: interrupt });
    return sent;
  }
  const chat = await startRun(host);
  if (interrupt) await stopRun(chat);
  await editLog((log) => log.push({ id: `user-${Date.now()}`, type: 'user', text, ...(host ? { host } : {}) }));
  lastAskTab = tab.id;
  if (s.mode === 'cloud') {
    if (!ws || ws.readyState !== 1) throw new Error(status.linked ? 'Not connected to BeeDazzle right now. It reconnects on its own; try again in a moment.' : 'Link this browser to your BeeDazzle account in Advanced settings first.');
    ws.send(JSON.stringify({ type: 'chat', text, url: tab.url, title: tab.title, mods, errors }));
    runStarted('cloud', { via: 'cloud', from, attachments: 0 });
    return { ok: true, agentListening: !!status.agentListening };
  }
  if (s.mode === 'local') {
    const res = await fetch(`${LOCAL_BRIDGE}/ext/chat`, { method: 'POST', headers: BRIDGE_HEADERS, body: JSON.stringify({ text, url: tab.url, title: tab.title, mods, errors }) });
    if (!res.ok) throw new Error('The local bridge is not running (npm run bridge).');
    runStarted('local', { via: 'local', from, attachments: 0 });
    return { ok: true, agentListening: !!(await res.json()).agentListening };
  }
  apiAsk(text, tab, chat, from).catch((e) => {
    runFinished('api', { ok: false });
    if (e?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError) return showReply('Request cancelled.', true, chat);
    track('error', { type: 'provider', message: providerErrorText(e) ?? 'API error' });
    const action = errorAction(e);
    return showReply(providerErrorText(e) ?? `API error: ${e?.message || e}`, !!action, chat, action);
  });
  return { ok: true, agentListening: true };
}

// Starts the BeeDazzle app (paired with this browser) and waits until it reports in with its agents.
let opening = null;
function openApp() {
  opening ||= (async () => {
    // Already running (the worker had just woken): only the poll needs starting.
    if (!(await appRunning())) await setStatus({ opening: true });
    try {
      await startApp();
      startCompanion();
      const until = async (ok, tries) => { for (let i = 0; i < tries && !ok(); i++) await new Promise((r) => setTimeout(r, 500)); };
      await until(() => status.connected, 40);
      if (!status.connected) throw new Error('The BeeDazzle app started but hasn’t connected yet. Try again in a moment.');
      // A freshly started app looks for Claude Code and Codex before it takes requests.
      await until(() => status.agentListening, 16);
    } finally {
      opening = null;
      await setStatus({ opening: false });
    }
  })();
  return opening;
}

// What a tool call was given, in a few lines: its code, selector, text, address or steps.
function toolDetail(input = {}) {
  const steps = Array.isArray(input.steps) ? input.steps.map((st) => [st?.action, st?.selector || st?.text || st?.key].filter(Boolean).join(' ')).join('\n') : '';
  return String([input.css, input.js].filter(Boolean).join('\n\n') || input.code || input.selector || input.text || input.url || steps || '').slice(0, 800);
}

// Stops the request the agent is working on and waits until it has: the note that it stopped lands
// in its chat before the next message does. The request may be another model's than the one picked now.
async function stopRun(chat) {
  const run = (status.runs || []).find((r) => r.chat === chat);
  if (!run) return;
  if (run.via === 'api') apiRuns.get(chat)?.stop.abort();
  else await companionFetch('/ext/cancel', { chat });
  for (let i = 0; i < 75 && (status.runs || []).some((r) => r.chat === chat); i++) await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 300));
}

// API mode from the panel and the keybind menu: one self-contained turn with the chosen provider. While it
// works, its chat shows as a run (as the app's do), which the panel can stop.
const apiRuns = new Map(); // chat -> { stop, started }
// Picking another model stops nothing, so requests here and in the app can run side by side: the panel gets
// both, with who runs each. (undefined: an app from before chats ran on their own.)
let appRuns = [];
const allRuns = () => (appRuns || apiRuns.size ? [...(appRuns || []).map((r) => ({ ...r, via: 'app' })), ...[...apiRuns].map(([chat, r]) => ({ chat, started: r.started, via: 'api' }))] : undefined);
const showRuns = () => setStatus({ runs: allRuns() });
async function apiAsk(text, tab, chat, from) {
  const { provider, key, model, api } = apiSettings(await chrome.storage.local.get(API_SETTING_KEYS));
  if (!key) return showReply(provider === 'beedazzle' ? 'Sign in to BeeDazzle in the panel to use BeeDazzle AI.' : `Add your ${PROVIDERS[provider].name} API key in Advanced settings first.`, false, chat);
  const run = { stop: new AbortController(), started: Date.now() };
  apiRuns.set(chat, run);
  await showRuns();
  try {
    await apiTurn(text, tab, chat, { provider, key, model, api, from, signal: run.stop.signal });
  } finally {
    if (apiRuns.get(chat) === run) apiRuns.delete(chat);
    await showRuns();
    // What it cost: the panels show the credits left.
    if (provider === 'beedazzle') loadBalance({ force: true }).catch(() => {});
  }
}

async function apiTurn(text, tab, chat, { provider, key, model, api, from, signal }) {
  let tokens = 0;
  runStarted('api', { via: 'api', from, agent: provider, model, attachments: 0 });
  const mods = (await modsFor(tab)).map(modSummary);
  let page;
  try {
    page = await readPage(tab);
  } catch (e) {
    page = `<page url=${JSON.stringify(tab.url)}>(could not read it: ${e.message})</page>`;
  }
  // Each request is one turn of its own: what was asked and answered before goes along, whoever answered.
  const { chats = [] } = await chrome.storage.local.get('chats');
  const before = earlier(chats.find((c) => c.id === chat)?.log || []);
  const messages = [{ role: 'user', content: `${page}${before.length ? `\n\n<earlier_in_this_chat>\n${before.map((p) => JSON.stringify(p)).join('\n')}\n</earlier_in_this_chat>` : ''}\n\n<saved_mods_for_this_page>\n${mods.map((m) => JSON.stringify(m)).join('\n') || 'none'}\n</saved_mods_for_this_page>\n\n<request>\n${text}\n</request>` }];
  let reply = '';
  await runChat({
    provider,
    Anthropic,
    apiKey: key,
    model,
    api,
    messages,
    signal,
    execTool: (name, input) => handleCall(`api-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, { ...input, tab_id: tab.id }, chat),
    onEvent: (ev) => {
      if (ev.type === 'text') reply += ev.delta;
      if (ev.type === 'tool') reply = '';
      if (ev.type === 'usage') tokens += ev.tokens;
    },
  });
  runFinished('api', { ok: true, stats: tokens ? { tokens } : undefined });
  if (reply.trim()) await showReply(reply.trim(), false, chat);
}

// ---------- the keybind menu ----------

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-palette') return;
  const tab = await activeTab('focused');
  if (!editable(tab)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['palette.js'] });
  } catch (e) {
    console.warn('BeeDazzle: could not open the menu here', e?.message);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabFor = async () => (msg.tabId != null ? chrome.tabs.get(msg.tabId) : sender.tab ? sender.tab : activeTab('focused'));
  const answer = (p) => {
    p.then((v) => reply(v ?? { ok: true }), (e) => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  };
  switch (msg?.type) {
    case 'beedazzle-kick':
      cloudConnect();
      localLoop();
      startCompanion();
      return false;
    case 'beedazzle-link':
      return answer(linkStart());
    case 'beedazzle-unlink':
      return answer(unlink());
    case 'beedazzle-account-link':
      return answer(accountLink());
    case 'beedazzle-account-signout':
      return answer(accountSignOut());
    case 'beedazzle-chat':
      return answer(tabFor().then((tab) => sendChat(String(msg.text ?? '').slice(0, 8000), tab, msg.interrupt === true, sender.tab ? 'palette' : msg.from === 'advanced settings' ? msg.from : 'panel')).catch((e) => {
        track('error', { type: 'request', message: e?.message || String(e) });
        throw e;
      }));
    case 'beedazzle-stop':
      apiRuns.get(msg.chat)?.stop.abort();
      return false;
    case 'beedazzle-track':
      if (sender.id === chrome.runtime.id && /^[a-z][a-z_]{2,40}$/.test(msg.event ?? '')) track(msg.event, msg.props);
      return false;
    case 'beedazzle-palette-state':
      return answer((async () => {
        const tab = await tabFor();
        const s = await settings();
        return { mode: s.mode, status, mods: (await modsFor(tab)).map((m) => ({ id: m.id, name: m.name, description: m.description ?? '', enabled: m.enabled !== false })) };
      })());
    case 'beedazzle-toggle-mod':
      return answer(tabFor().then((tab) => browserTool('toggle_mod', { id: msg.id, enabled: !!msg.enabled }).then(() => ({ ok: true, tab: tab.id }))));
    case 'beedazzle-open-app':
      // `start`: only start it (to pair); otherwise also wait for it to connect.
      return answer(msg.start ? startApp() : openApp());
    case 'beedazzle-open-panel':
      return answer(tabFor().then((tab) => chrome.sidePanel.open({ windowId: tab.windowId })));
  }
  return false;
});

// Send one fixed, data-only 3D asset to the opt-in Spotify user script.
// An extension-relative URL never comes from a request or website.
chrome.runtime.onUserScriptMessage?.addListener((msg, sender, reply) => {
  if (msg?.beedazzle === 'error') {
    recordError(msg, sender).catch(() => {});
    return;
  }
  if (!isRecordRoomRequest(msg, sender)) return;
  (async () => {
    const mods = Object.values(await getMods());
    const active = mods.filter(m => m.enabled !== false && m.name === 'Record room' &&
      m.matches?.length === 1 && m.matches[0] === 'https://open.spotify.com/*');
    if (!(await Promise.all(active.map(m => isPackaged(m, 'needle')))).some(Boolean)) return null;
    return readRecordRoom();
  })().then(reply, () => reply(null));
  return true;
});

// Errors that mods throw on page loads, kept for the next message to the agent.
async function recordError(msg, sender) {
  const mod = (await getMods())[msg.mod];
  const { pageErrors = [] } = await chrome.storage.session.get('pageErrors');
  pageErrors.push({ modName: mod?.name ?? msg.mod, url: msg.url ?? sender.url, message: String(msg.message).slice(0, 1000) });
  await chrome.storage.session.set({ pageErrors: pageErrors.slice(-20) });
}

// ---------- wiring ----------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.mods) syncSoon();
  if (area === 'local' && (changes.accountToken || changes.cloudToken || changes.cloudApi)) syncSoon(0);
  if (area === 'local' && (changes.accountToken || changes.cloudToken)) refreshAccount().catch(() => {});
  if (area === 'local' && (changes.brain || changes.cloudToken || changes.cloudApi)) start();
  else if (area === 'local' && (changes.provider || changes.apiKeys || changes.apiKey || changes.accountToken)) settings().then(async (s) => s.mode === 'api' && setStatus(await apiReady()));
});

// What the app reports. Its agents are kept for the panel's picker, which offers them whatever answers now
// and before the app is open. While another model is picked, only the requests it still runs count.
let keptAgents = '';
async function appStatus({ runs, ...patch }) {
  appRuns = patch.connected ? runs : [];
  if (patch.agents?.length) {
    const appAgents = { agent: patch.agent, agents: patch.agents }, json = JSON.stringify(appAgents);
    if (json !== keptAgents) { keptAgents = json; await chrome.storage.local.set({ appAgents }); }
  }
  const { mode } = await settings();
  await setStatus({ ...(mode === 'companion' ? patch : {}), runs: allRuns() });
}

function startCompanion() {
  // Each tool call goes to its request's chat, with what it was given and, if it failed, why.
  const reply = (text, error, chat, stats) => {
    runFinished(chat, { ok: !error, stopped: text === 'Request cancelled.', stats });
    return showReply(text, error, chat);
  };
  return companionLoop({ status: appStatus, reply, tool: (c, r) => (runStep(String(c.target?.memory || '').replace(/^chat:/, '')), editLog((log) => log.push({
    id: c.id, type: 'tool', text: describeTool(c.name, c.input), state: r.isError ? 'error' : 'done',
    ...(toolDetail(c.input) ? { detail: toolDetail(c.input) } : {}), ...(r.isError ? { error: String(r.content ?? '').slice(0, 400) } : {}),
  }), String(c.target?.memory || '').replace(/^chat:/, '') || undefined)) });
}

async function start() {
  flushAnalytics();
  syncChanges();
  refreshAccount().catch(() => {});
  const s = await settings();
  // Something else was picked to answer: what is known about the last one goes at once. (The app says
  // right away whether it's running; the others report in by themselves.)
  const changed = !!status.mode && status.mode !== s.mode;
  const ready = s.mode === 'api' ? await apiReady() : changed && s.mode === 'companion' ? await appReady() : {};
  if ((await settings()).mode !== s.mode) return; // picked again meanwhile, which starts this again
  await setStatus({ mode: s.mode, linked: !!s.token, ...(changed ? { connected: false, agentListening: false, busy: false, notice: null, runs: allRuns() } : {}), ...ready });
  if (s.mode === 'cloud') return cloudConnect();
  ws?.close(1000, 'mode changed');
  if (s.mode === 'companion') startCompanion();
  else if (s.mode === 'local') localLoop();
}

async function appReady() {
  const { companionToken, appAgents } = await chrome.storage.local.get(['companionToken', 'appAgents']);
  const connected = !!companionToken && (await appRunning());
  return { ...appAgents, connected, agentListening: connected && !!appAgents?.agents?.some((a) => a.ready) };
}

// Own-key mode is ready once the chosen provider has a key (BeeDazzle's AI: once signed in); the panel
// says which provider it uses.
async function apiReady() {
  const { provider, key } = apiSettings(await chrome.storage.local.get(API_SETTING_KEYS));
  return { connected: !!key, agentListening: !!key, provider: PROVIDERS[provider].name };
}

chrome.alarms.create('beedazzle-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.windows.onFocusChanged?.addListener((id) => { if (id !== chrome.windows.WINDOW_ID_NONE) syncIfStale(); });
chrome.runtime.onInstalled.addListener(start);
// First install: open the setup checklist (welcome.html), which finds the app and pairs with it by itself.
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  if (reason === 'update' && previousVersion !== VERSION) track('extension_updated', { reason, previous_version: previousVersion });
  if (reason !== 'install') return;
  track('extension_installed', { reason });
  chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
});
// The mod hub (hub.js): installs asked for by beedazzle.app, update checks, "Share publicly". Started
// last, so its message listener comes after the one above.
startHub();
start();

