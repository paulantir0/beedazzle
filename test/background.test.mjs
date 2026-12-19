// End-to-end test of local-agent mode without Chrome: starts a real bridge on a spare port, runs
// the extension's background worker in Node against a fake `chrome`, and drives it over MCP the
// way a coding agent would.   npm test
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8800 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;

// ---------- a real bridge on a test port ----------
const bridge = spawn(process.execPath, [path.join(root, 'bridge/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve) => bridge.stdout.once('data', resolve));

// ---------- the extension's scripts, pointed at that port ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beedazzle-test-'));
fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
fs.cpSync(path.join(root, 'extension', 'lib'), path.join(dir, 'lib'), { recursive: true });
fs.cpSync(path.join(root, 'extension', 'featured'), path.join(dir, 'featured'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'extension')).filter((f) => f.endsWith('.js'))) {
  fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(root, 'extension', f), 'utf8').replaceAll('127.0.0.1:8799', `127.0.0.1:${PORT}`));
}

// ---------- a fake chrome ----------
const event = () => {
  const fns = [];
  return { addListener: (f) => fns.push(f), fns };
};
const store = { local: { brain: 'local', mods: {} }, session: {} };
const onChanged = event();
const area = (name) => ({
  async get(keys) {
    const all = store[name];
    const list = keys == null ? Object.keys(all) : [].concat(keys);
    return Object.fromEntries(list.filter((k) => k in all).map((k) => [k, structuredClone(all[k])]));
  },
  async set(obj) {
    const changes = {};
    for (const [k, v] of Object.entries(obj)) {
      changes[k] = { oldValue: store[name][k], newValue: structuredClone(v) };
      store[name][k] = structuredClone(v);
    }
    for (const f of onChanged.fns) f(changes, name);
  },
});
const tab = { id: 7, windowId: 1, active: true, url: 'https://example.com/page', title: 'Example' };
const registered = new Map();
let reloaded = false;
const executed = [];
globalThis.chrome = {
  sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
  runtime: { id: 'test', getManifest: () => ({ version: '0.4.0' }), onInstalled: event(), onStartup: event(), onConnect: event(), onMessage: event(), onUserScriptMessage: event(), getPlatformInfo: async () => ({}), reload: () => { reloaded = true; } },
  commands: { onCommand: event() },
  debugger: { attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}), onEvent: event(), onDetach: event() },
  cookies: { getAll: async () => [] },
  storage: { local: area('local'), session: area('session'), onChanged },
  alarms: { create() {}, onAlarm: event() },
  windows: {
    getLastFocused: async () => ({ id: 1, type: 'normal' }),
    getAll: async () => [{ id: 1, type: 'normal', focused: true, tabs: [{ ...tab, active: true }] }],
    update: async () => ({}),
  },
  tabs: {
    query: async (q) => (q.url ? ([].concat(q.url).some((p) => p.includes('example.com')) ? [tab] : []) : [tab]),
    reload() {},
    onUpdated: { addListener() {}, removeListener() {} },
    onRemoved: event(),
    sendMessage: async () => {},
    get: async (id) => {
      if (id !== tab.id) throw new Error(`No tab with id: ${id}`);
      return tab;
    },
    create: async ({ url }) => ({ id: 8, windowId: 1, active: true, url, title: '' }),
    update: async (id, props) => ({ ...tab, id, ...props }),
    remove: async () => {},
    captureVisibleTab: async () => 'data:image/jpeg;base64,/9j/AAAA',
  },
  scripting: {
    executeScript: async ({ func, args = [] }) => {
      if (func.name === 'updateCSS') { executed.push(args[1] || ''); return [{ result: { ok: true } }]; }
      return [{ result: func.name === 'pageOutline' ? { url: tab.url, title: tab.title, outline: '<body> Example Domain', truncated: false } : { count: 1, elements: ['<h1>Example Domain</h1>'] } }];
    },
  },
  userScripts: {
    getScripts: async () => [...registered.values()],
    register: async (scripts) => scripts.forEach((s) => registered.set(s.id, s)),
    unregister: async ({ ids } = {}) => (ids ?? [...registered.keys()]).forEach((id) => registered.delete(id)),
    configureWorld: async () => {},
    execute: async ({ js }) => {
      executed.push(js[0].code);
      if (js[0].code.includes('JSON.parse(JSON.stringify(v))')) return [{ result: { ok: true, value: { title: 'Example', links: 3 } } }];
      return [{ result: { ok: true } }];
    },
  },
};
if (!globalThis.navigator?.locks) {
  const chains = new Map();
  const locks = {
    request(name, fn) {
      const run = (chains.get(name) ?? Promise.resolve()).then(fn);
      chains.set(name, run.catch(() => {}));
      return run;
    },
  };
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true });
}

await import(pathToFileURL(path.join(dir, 'background.js')).href);

function J(x) {
  return JSON.stringify(x);
}

// ---------- drive it like an agent ----------
const client = new Client({ name: 'beedazzle-test', version: '0' });
let failed = false;
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`)));
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 40000 });
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
  const step = (label) => console.log(`ok - ${label}`);

  let status;
  for (let i = 0; i < 20 && !status?.panelConnected; i++) {
    status = JSON.parse((await call('status')).text);
    if (!status.panelConnected) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(status.panelConnected, 'background worker connects to the bridge');
  step('background worker connects to the bridge');

  let r = await call('get_page');
  assert.ok(!r.isError && r.text.includes('Example Domain'), r.text);
  step('get_page returns the outline');

  r = await call('query_page', { selector: 'h1' });
  assert.equal(JSON.parse(r.text).count, 1);
  step('query_page returns matches');

  r = await call('save_mod', { name: 'Red heading', matches: ['https://example.com/*'], css: 'h1 { color: red !important; }' });
  const saved = JSON.parse(r.text);
  assert.ok(saved.saved && saved.ranOnCurrentTab && !r.isError, r.text);
  assert.ok(!registered.has(`${saved.id}--css`), 'CSS uses the bundled content runtime, not User Scripts');
  assert.ok(executed.some((code) => code.includes('color: red')), 'applied to the current tab');
  step('save_mod persists CSS and applies it through the bundled runtime');

  r = await call('list_mods');
  assert.equal(JSON.parse(r.text).length, 1);
  step('list_mods lists it');

  r = await call('reply', { text: 'Made the heading red.' });
  assert.equal(r.text, 'Shown to the user.');
  step('reply reaches the extension');

  const chat = await fetch(`${BASE}/ext/chat`, { method: 'POST', headers: { 'x-beedazzle-panel': '1' }, body: JSON.stringify({ text: 'make it blue', url: tab.url, title: tab.title, mods: [], errors: [] }) });
  assert.equal(chat.status, 200);
  r = await call('wait_for_message', { timeout_seconds: 5 });
  assert.ok(r.text.includes('make it blue'), r.text);
  step('a chat message reaches wait_for_message');

  r = await call('delete_mod', { id: saved.id });
  assert.ok(!r.isError && registered.size === 0, r.text);
  step('delete_mod removes it');

  r = await call('list_tabs');
  const tabs = JSON.parse(r.text);
  assert.equal(tabs.currentTabId, 7);
  assert.equal(tabs.windows[0].tabs[0].url, tab.url);
  step('list_tabs lists every tab and the current one');

  r = await call('run_js', { code: 'return { title: document.title, links: document.links.length }', tab_id: 7 });
  assert.deepEqual(JSON.parse(r.text), { title: 'Example', links: 3 });
  step('run_js returns the script result for a chosen tab');

  const shot = await client.callTool({ name: 'screenshot', arguments: {} }, undefined, { timeout: 40000 });
  assert.ok(shot.content.some((c) => c.type === 'image' && c.mimeType === 'image/jpeg' && c.data), JSON.stringify(shot.content).slice(0, 300));
  step('screenshot comes back as an image');

  r = await call('get_page', { tab_id: 999 });
  assert.ok(r.isError && r.text.includes('No tab has id 999'), r.text);
  step('a bad tab_id gives a clear error');

  r = await call('open_tab', { url: 'https://example.org/' });
  assert.equal(JSON.parse(r.text).url, 'https://example.org/');
  r = await call('activate_tab', { tab_id: 7 });
  assert.ok(!r.isError, r.text);
  step('open_tab and activate_tab work');

  r = await call('reload_extension');
  assert.ok(!r.isError, r.text);
  for (let i = 0; i < 20 && !reloaded; i++) await new Promise((res) => setTimeout(res, 100));
  assert.ok(reloaded, 'the extension was asked to reload');
  step('reload_extension reloads the extension');

  const log = store.session.agentLog ?? [];
  assert.ok(log.some((e) => e.type === 'reply' && e.text === 'Made the heading red.'), 'reply is in the panel log');
  assert.ok(log.filter((e) => e.type === 'tool').every((e) => e.state !== 'working'), J(log)); // every tool call finished
  assert.equal(log.filter((e) => e.state === 'error').length, 1, J(log)); // only the deliberate bad tab_id
  assert.deepEqual(store.session.bridgeStatus?.connected, true);
  step('the panel log and status are written to session storage');
  console.log(log.map((e) => `   ${e.type}${e.state ? `/${e.state}` : ''}: ${e.text}`).join('\n'));

  // Own-key mode: the side panel lets a message through once the chosen provider has a key.
  const statusUntil = async (ok) => { for (let i = 0; i < 50 && !ok(store.session.bridgeStatus ?? {}); i++) await new Promise((res) => setTimeout(res, 50)); return store.session.bridgeStatus ?? {}; };
  await chrome.storage.local.set({ brain: 'api' });
  let st = await statusUntil((s) => s.mode === 'api' && s.provider);
  assert.equal(st.mode, 'api', J(st));
  assert.equal(st.connected, false, J(st));
  await chrome.storage.local.set({ apiKeys: { anthropic: 'sk-ant-test' } });
  st = await statusUntil((s) => s.connected);
  assert.deepEqual([st.mode, st.connected, st.agentListening, st.provider], ['api', true, true, 'Anthropic'], J(st));
  await new Promise((res) => setTimeout(res, 300)); // a bridge poll still in flight must not take the status back
  assert.equal(store.session.bridgeStatus.mode, 'api', J(store.session.bridgeStatus));
  step('own-key mode reports ready once its provider has a key');


  console.log('all passed');
} catch (e) {
  failed = true;
  console.error('FAILED:', e?.message || e);
} finally {
  await client.close().catch(() => {});
  bridge.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0); // the background loop would otherwise keep running

