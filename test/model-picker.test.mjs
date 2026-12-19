// Picking a local or a cloud model in the panel (extension/background.js): the real background against a
// fake `chrome`, with a fake BeeDazzle app and a fake BeeDazzle AI on a spare port. Neither the app on
// 127.0.0.1:8798 nor beedazzle.app is touched. What has to hold: a switch counts at once, stops nothing
// that runs, and the next model knows what was said.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const step = (t) => console.log(`✔ ${t}`);
const until = async (ok, what) => {
  for (let i = 0; i < 160; i++) { const v = await ok(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`Never happened: ${what}`);
};

// ---------- the fake app and the fake BeeDazzle AI ----------
const agents = [{ name: 'claude', label: 'Claude Code', installed: true, ready: true, models: [{ id: '', label: 'Opus', efforts: [] }], model: '', effort: null }];
const app = { up: true, polls: 0, runs: [], commands: [], chats: [], cancelled: [], results: [] };
const ai = { asked: [], answers: [] };
const server = http.createServer(async (req, res) => {
  let text = '';
  for await (const part of req) text += part;
  const body = text ? JSON.parse(text) : {}, url = req.url.split('?')[0];
  const json = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (url === '/v1/ai/balance') return json({ available: true, credits: { granted: true, left_usd: 5, grant_usd: 10, spots_left: 1 }, models: [] });
  if (url === '/v1/ai/openai/v1/chat/completions') {
    ai.asked.push(body);
    req.socket.on('error', () => {});
    const answer = await new Promise((r) => { ai.answers.push(r); res.on('close', () => r(null)); });
    if (answer == null) return;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }
  if (url.startsWith('/health') || url.startsWith('/ext/')) {
    if (!app.up) return req.socket.destroy();
    if (url === '/health') return json({ name: 'BeeDazzle' });
    if (url === '/ext/poll') { app.polls += 1; return json({ commands: app.commands.splice(0), busy: app.runs.length > 0, browserBusy: app.runs.length > 0, runs: app.runs, agentReady: true, agent: 'claude', agents }); }
    if (url === '/ext/chat') { app.chats.push(body); app.runs.push({ chat: body.chat, started: Date.now() }); return json({ ok: true }); }
    if (url === '/ext/cancel') { app.cancelled.push(body.chat); app.runs = app.runs.filter((r) => r.chat !== body.chat); app.commands.push({ kind: 'reply', text: 'Request cancelled.', error: true, chat: body.chat }); return json({ ok: true }); }
    if (url === '/ext/result') { app.results.push(body); return json({ ok: true }); }
    return json({ ok: true });
  }
  return json({ error: 'not here' }, 404);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// The extension's scripts, pointed at them.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beedazzle-picker-'));
fs.cpSync(path.join(root, 'extension'), dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('http://127.0.0.1:8798', base));

// ---------- the fake chrome ----------
const event = () => { const fns = []; return { addListener: (f) => fns.push(f), removeListener() {}, fns }; };
const store = { local: { brain: 'companion', companionToken: 'token', accountToken: 'bd_desktop_test', cloudApi: base, analyticsEndpoint: `${base}/analytics`, provider: 'beedazzle', models: { beedazzle: 'gpt-6.2-sol' }, mods: {} }, session: {} };
const onChanged = event(), onMessage = event();
const area = (name) => ({
  get: async (keys) => Object.fromEntries([].concat(keys ?? Object.keys(store[name])).filter((k) => k in store[name]).map((k) => [k, structuredClone(store[name][k])])),
  set: async (o) => {
    const changes = {};
    for (const [k, v] of Object.entries(o)) { if (JSON.stringify(store[name][k]) === JSON.stringify(v)) continue; changes[k] = { oldValue: store[name][k], newValue: v }; store[name][k] = structuredClone(v); }
    if (Object.keys(changes).length) for (const f of onChanged.fns) f(changes, name);
  },
  remove: async (keys) => { for (const k of [].concat(keys)) delete store[name][k]; },
});
const tabs = [{ id: 7, windowId: 1, active: true, url: 'https://news.example.com/', title: 'News' }, { id: 8, windowId: 1, active: false, url: 'https://shop.example.com/', title: 'Shop' }];
globalThis.chrome = {
  sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  runtime: { id: 'a'.repeat(32), getManifest: () => ({ version: '0.0.1' }), getURL: (p) => p, onInstalled: event(), onStartup: event(), onConnect: event(), onMessage, onMessageExternal: event(), onUserScriptMessage: event(), getPlatformInfo: async () => ({}), sendMessage: async () => {}, sendNativeMessage: async () => { app.up = true; } },
  commands: { onCommand: event() },
  debugger: { attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}), onEvent: event(), onDetach: event() },
  storage: { local: area('local'), session: area('session'), onChanged },
  alarms: { create() {}, onAlarm: event() },
  windows: { WINDOW_ID_NONE: -1, onRemoved: event(), getLastFocused: async () => ({ id: 1, type: 'normal' }), getAll: async () => [{ id: 1, type: 'normal', focused: true, tabs }] },
  tabs: { query: async () => tabs, get: async (id) => tabs.find((t) => t.id === id), onUpdated: event(), onRemoved: event(), sendMessage: async () => {}, create: async () => ({}), reload() {} },
  scripting: { executeScript: async () => [{ result: { url: tabs[0].url, title: 'News', outline: '<body>', truncated: false } }] },
  userScripts: { getScripts: async () => [], register: async () => {}, unregister: async () => {}, configureWorld: async () => {}, execute: async () => [{ result: { ok: true } }] },
};
if (!globalThis.navigator?.locks) {
  const chains = new Map();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', locks: { request(name, fn) { const run = (chains.get(name) ?? Promise.resolve()).then(fn); chains.set(name, run.catch(() => {})); return run; } } } });
}

const send = (msg) => new Promise((resolve) => { for (const f of onMessage.fns) if (f(msg, { id: chrome.runtime.id }, resolve) === true) return; resolve(undefined); });
const ask = async (text, tabId = 7, interrupt = false) => { const r = await send({ type: 'beedazzle-chat', text, tabId, interrupt }); assert.equal(r.ok, true, JSON.stringify(r)); };
const status = () => store.session.bridgeStatus ?? {};
const logOf = (id) => store.local.chats?.find((c) => c.id === id)?.log ?? [];
const said = (id) => logOf(id).map((e) => `${e.type}: ${e.text}`);
const running = () => (status().runs || []).map((r) => `${r.via} ${r.chat}`).sort();

let failed = false;
try {
  await import(pathToFileURL(path.join(dir, 'background.js')).href);
  await until(() => status().connected && status().agentListening, 'the app connects');
  assert.deepEqual(store.local.appAgents, { agent: 'claude', agents });
  step('the app’s models are kept, for a picker opened while the app is closed');

  // A local request is working when a cloud model is picked.
  await ask('hide the sidebar');
  const news = app.chats[0].chat;
  await until(() => running().join() === `app ${news}`, 'the app’s request shows');
  await chrome.storage.local.set({ brain: 'api' });
  await until(() => status().mode === 'api' && status().connected, 'the cloud model answers now');
  assert.deepEqual(running(), [`app ${news}`], 'the local request still shows as working');
  const polls = app.polls;
  await until(() => app.polls > polls + 1, 'the app is still listened to');
  assert.equal(status().mode, 'api');
  app.commands.push({ kind: 'tool', id: 'c1', name: 'list_mods', input: {}, target: { kind: 'browser', tabId: 7, origin: 'https://news.example.com', memory: `chat:${news}` } });
  await until(() => app.results.length, 'its tools still run');
  assert.equal(app.results[0].result.isError, undefined, JSON.stringify(app.results[0]));
  step('picking a cloud model leaves a local request working');

  // Beside it, a cloud request on another site.
  await ask('bigger prices', 8);
  await until(() => ai.asked.length === 1, 'the cloud model is asked');
  const shop = store.local.siteChats['shop.example.com'];
  await until(() => running().length === 2, 'both show');
  assert.deepEqual(running(), [`api ${shop}`, `app ${news}`].sort());
  app.runs = [];
  app.commands.push({ kind: 'reply', text: 'The sidebar is hidden.', chat: news });
  await until(() => said(news).at(-1) === 'reply: The sidebar is hidden.', 'the local answer lands in its chat');
  await until(() => running().join() === `api ${shop}`, 'only the cloud request is left');
  let quiet = app.polls;
  await until(async () => { const before = app.polls; await new Promise((r) => setTimeout(r, 1500)); quiet = app.polls; return quiet === before; }, 'the app is left alone once its work is done');
  step('its answer lands in its own chat, and then the app is no longer asked');

  // Back to a local model while the cloud request works.
  await chrome.storage.local.set({ brain: 'companion' });
  await until(() => status().mode === 'companion' && status().connected, 'the app answers again');
  assert.deepEqual(status().agents, agents);
  await until(() => app.polls > quiet, 'the app is asked again');
  assert.deepEqual(running(), [`api ${shop}`], 'the cloud request still works');
  ai.answers[0]('Prices are bigger.');
  await until(() => said(shop).at(-1) === 'reply: Prices are bigger.', 'the cloud answer lands in its chat');
  await until(() => !running().length, 'nothing is left running');
  step('picking a local model leaves a cloud request working');

  // What was said goes with the chat, both ways.
  await ask('now move them up', 8);
  assert.deepEqual(app.chats[1].earlier, [{ request: 'bigger prices', reply: 'Prices are bigger.' }]);
  app.runs = [];
  app.commands.push({ kind: 'reply', text: 'Moved up.', chat: shop });
  await until(() => said(shop).at(-1) === 'reply: Moved up.', 'the local answer');
  await chrome.storage.local.set({ brain: 'api' });
  await until(() => status().mode === 'api', 'cloud again');
  await ask('and red', 8);
  await until(() => ai.asked.length === 2, 'the cloud model is asked again');
  const prompt = JSON.stringify(ai.asked[1].messages);
  assert.ok(prompt.includes('Prices are bigger.') && prompt.includes('now move them up') && prompt.includes('Moved up.'), prompt);
  assert.equal(JSON.stringify(ai.asked[0].messages).includes('earlier_in_this_chat'), false, 'a new chat sends nothing earlier');
  step('the next model knows what was asked and answered before, whoever answered');

  // A message sent into a chat the other kind is working on stops that one first.
  await chrome.storage.local.set({ brain: 'companion' });
  await until(() => status().mode === 'companion' && status().connected, 'local again');
  await ask('no, blue', 8, true);
  assert.deepEqual(said(shop).slice(-3), ['user: and red', 'notice: Stopped.', 'user: no, blue']);
  await until(() => running().join() === `app ${shop}`, 'the local request took over');
  await chrome.storage.local.set({ brain: 'api' });
  await until(() => status().mode === 'api' && status().connected, 'cloud again');
  await ask('actually green', 8, true);
  assert.deepEqual(app.cancelled, [shop]);
  assert.deepEqual(said(shop).slice(-3), ['user: no, blue', 'notice: Stopped.', 'user: actually green']);
  await until(() => running().join() === `api ${shop}`, 'the cloud request took over');
  send({ type: 'beedazzle-stop', chat: shop });
  await until(() => !running().length && said(shop).at(-1) === 'notice: Stopped.', 'and it stops');
  step('a new message stops the request in its chat, whichever model works on it');

  // The app was closed meanwhile: that shows at once, and sending starts it.
  app.up = false;
  await chrome.storage.local.set({ brain: 'companion' });
  await until(() => status().mode === 'companion', 'local with the app closed');
  assert.equal(status().connected, false, 'a closed app never shows as connected');
  assert.deepEqual(store.local.appAgents.agents, agents);
  await ask('start over', 7);
  assert.equal(app.chats.at(-1).text, 'start over');
  step('a closed app shows as closed, and is started when a message is sent');

  // Two picks in a row: the last one counts.
  chrome.storage.local.set({ brain: 'api' });
  chrome.storage.local.set({ brain: 'companion' });
  chrome.storage.local.set({ brain: 'api' });
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual([status().mode, status().connected], ['api', true]);
  step('after quick changes the last pick counts');
  console.log('all passed');
} catch (e) {
  failed = true;
  console.error('FAILED:', e?.stack || e);
} finally {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0); // the background's loops would otherwise keep running
