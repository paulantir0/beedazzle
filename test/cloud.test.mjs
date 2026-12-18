// End to end without Chrome: the real API server (in-process) and the real extension background
// worker (against a fake `chrome`), connected over a real WebSocket, driven by a real MCP client
// the way Claude Code or ChatGPT would.   node test/cloud.test.mjs
import assert from 'node:assert/strict';

const PORT = 19300 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
process.env.BD_DEV = '1';
process.env.POSTHOG_KEY = ''; // never send this test's events to PostHog
process.env.API_URL = BASE;
process.env.WEB_URL = 'http://localhost:5197';

const { createApp } = await import('../server/src/main.js');
const { config: serverConfig } = await import('../server/src/config.js');
const { startFakeAi } = await import('../server/test/fake-ai.js');
const { sentForTests } = await import('../server/src/email.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const step = (label) => console.log(`ok - ${label}`);

// ---------- the website side: sign in, make a token, approve a browser link ----------
let cookie = '';
async function web(method, path, body) {
  const res = await fetch(BASE + path, {
    method, headers: { 'content-type': 'application/json', origin: 'http://localhost:5197', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, body: await res.json() };
}
await web('POST', '/api/auth/start', { email: 'owner@example.com' });
const code = /code is (\d{6})/.exec(sentForTests.at(-1).text)[1];
assert.equal((await web('POST', '/api/auth/verify', { email: 'owner@example.com', code })).status, 200);
const agentSecret = (await web('POST', '/api/tokens', { name: 'Test agent' })).body.secret;
const link = await (await fetch(`${BASE}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"browser_name":"Test Chrome"}' })).json();
await web('POST', '/api/device/approve', { user_code: link.user_code });
const linked = await (await fetch(`${BASE}/v1/device/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: link.device_code }) })).json();
assert.equal(linked.status, 'approved');
step('signed in, created an agent token, linked a browser');

// ---------- a stand-in for PostHog (beedazzle.app/ph), so usage analytics can be checked ----------
const { createServer } = await import('node:http');
const posthog = { bodies: [], events: () => posthog.bodies.flatMap((b) => b.batch) };
const capture = createServer((req, res) => {
  let data = '';
  req.on('data', (d) => (data += d));
  req.on('end', () => {
    if (req.url === '/ph/batch/' && req.method === 'POST') posthog.bodies.push({ raw: data, ...JSON.parse(data) });
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":1}');
  });
});
await new Promise((r) => capture.listen(0, '127.0.0.1', r));

// ---------- a fake chrome ----------
const event = () => {
  const fns = [];
  return { addListener: (f) => fns.push(f), removeListener: (f) => fns.splice(fns.indexOf(f), 1), fns };
};
const store = { local: { brain: 'cloud', cloudToken: linked.token, cloudApi: BASE, mods: {}, analyticsEndpoint: `http://127.0.0.1:${capture.address().port}/ph` }, session: {} };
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
  async remove(keys) {
    const changes = {};
    for (const k of [].concat(keys)) {
      changes[k] = { oldValue: store[name][k] };
      delete store[name][k];
    }
    for (const f of onChanged.fns) f(changes, name);
  },
});
const tab = { id: 7, windowId: 1, active: true, url: 'https://example.com/page', title: 'Example', lastAccessed: Date.now() };
const registered = new Map();
const cdpCalls = [];
const opened = [];
const onUpdated = event();
const debuggerEvent = event();
const runtimeMessage = event();
const PAGE = {
  pageOutline: () => ({ url: tab.url, title: tab.title, outline: '<body>\n <h1>\n  Example Domain\n', truncated: false }),
  pageText: () => ({ url: tab.url, title: tab.title, text: 'Example Domain. This domain is for use in examples.', truncated: false }),
  queryPage: () => ({ count: 1, elements: ['<h1>Example Domain</h1>'] }),
  findText: () => ({ count: 1, matches: [{ selector: '#go', tag: 'button', text: 'Subscribe', interactive: true, x: 100, y: 200 }] }),
  locate: () => ({ x: 100, y: 200, width: 80, height: 30, tag: 'button', disabled: false, checked: null, dpr: 1 }),
  pageStep: () => ({ ok: true, found: true }),
};
globalThis.chrome = {
  runtime: { id: 'test', getURL: (p) => 'chrome-extension://test/' + p, getManifest: () => ({ version: '0.4.0' }), onInstalled: event(), onStartup: event(), onConnect: event(), onMessage: runtimeMessage, onUserScriptMessage: event(), getPlatformInfo: async () => ({}), reload() {} },
  sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
  storage: { local: area('local'), session: area('session'), onChanged },
  alarms: { create() {}, onAlarm: event() },
  commands: { onCommand: event() },
  windows: { getAll: async () => [{ id: 1, type: 'normal', focused: true, tabs: [{ ...tab }] }], update: async () => ({}), getLastFocused: async () => ({ id: 1 }) },
  tabs: {
    query: async (q) => (q.url ? ([].concat(q.url).some((p) => p.includes('example.com')) ? [tab] : []) : [tab]),
    get: async (id) => (id === tab.id ? tab : Promise.reject(new Error(`No tab with id: ${id}`))),
    create: async ({ url }) => (opened.push(url), { id: 8, windowId: 1, active: true, url, title: '' }),
    update: async (id, props) => {
      setTimeout(() => onUpdated.fns.forEach((f) => f(id, { status: 'complete' })), 10);
      return { ...tab, id, ...props };
    },
    remove: async () => {},
    reload: async (id) => setTimeout(() => onUpdated.fns.forEach((f) => f(id, { status: 'complete' })), 10),
    goBack: async () => {},
    goForward: async () => {},
    captureVisibleTab: async () => 'data:image/jpeg;base64,/9j/VISIBLE',
    onUpdated, onRemoved: event(), onActivated: event(),
    sendMessage: async () => {},
  },
  scripting: { executeScript: async ({ func }) => [{ result: PAGE[func?.name]?.() ?? null }] },
  userScripts: {
    getScripts: async () => [...registered.values()],
    register: async (scripts) => scripts.forEach((s) => registered.set(s.id, s)),
    unregister: async ({ ids } = {}) => (ids ?? [...registered.keys()]).forEach((id) => registered.delete(id)),
    configureWorld: async () => {},
    execute: async () => [{ result: { ok: true } }],
  },
  debugger: {
    attach: async () => {},
    detach: async () => {},
    sendCommand: async (_t, method, params) => {
      cdpCalls.push({ method, params });
      if (method === 'Page.getLayoutMetrics') return { cssContentSize: { width: 1280, height: 3000 }, cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 1280, clientHeight: 800 } };
      if (method === 'Page.captureScreenshot') return { data: '/9j/FULLPAGE' };
      if (method === 'Performance.getMetrics') return { metrics: [{ name: 'Nodes', value: 42 }] };
      return {};
    },
    onEvent: debuggerEvent, onDetach: event(),
  },
  cookies: { getAll: async () => [{ name: 'sid', domain: 'example.com', path: '/', secure: true, httpOnly: true, sameSite: 'lax', value: 'secret' }] },
};
if (!globalThis.navigator?.locks) {
  const chains = new Map();
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request: (n, fn) => { const r = (chains.get(n) ?? Promise.resolve()).then(fn); chains.set(n, r.catch(() => {})); return r; } } });
}

await import('../extension/background.js');

// ---------- drive it like an agent ----------
const client = new Client({ name: 'cloud-test', version: '0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${agentSecret}` } } }));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 30000 });
  return { text: r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), images: r.content.filter((c) => c.type === 'image'), isError: !!r.isError };
};
const json = (r) => JSON.parse(r.text);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = false;
try {
  let status;
  for (let i = 0; i < 40 && !status?.ready; i++) {
    status = json(await call('status'));
    if (!status.ready) await wait(100);
  }
  assert.ok(status.ready, 'the extension connects to the cloud');
  assert.equal(store.session.bridgeStatus.email, 'owner@example.com');
  step('the extension connected over WebSocket and knows its account');

  assert.match(status.hint, /^Ready/);
  assert.equal(status.browsers[0].user_scripts, true, 'the extension reports Allow User Scripts');
  const setup = (await web('GET', '/api/setup')).body;
  assert.deepEqual([setup.extension.linked, setup.extension.connected, setup.extension.user_scripts, setup.agent.used], [true, true, true, true]);
  step('the setup checklist sees the linked browser, its user-scripts switch and the agent');

  assert.equal(json(await call('list_tabs')).currentTabId, 7);
  assert.match((await call('get_page', { mode: 'text' })).text, /This domain is for use in examples/);
  assert.equal(json(await call('find', { text: 'Subscribe' })).matches[0].selector, '#go');
  step('list_tabs, get_page (text) and find');

  const saved = json(await call('save_mod', { name: 'Calm headings', description: 'Makes headings smaller and grey.', matches: ['https://example.com/*'], css: 'h1 { color: #666 !important; }' }));
  assert.ok(saved.saved && saved.ranOnCurrentTab);
  await wait(700);
  const sites = (await web('GET', '/api/sites')).body.sites;
  assert.equal(sites[0].domain, 'example.com');
  assert.equal(sites[0].mods[0].description, 'Makes headings smaller and grey.');
  step('save_mod applies the change and the dashboard shows it with its description');

  cdpCalls.length = 0;
  const acted = await call('act', { steps: [{ action: 'click', selector: '#go' }, { action: 'type', text: 'hello' }, { action: 'press', key: 'Enter' }, { action: 'wait_for', text: 'Example' }] });
  assert.ok(!acted.isError, acted.text);
  const methods = cdpCalls.map((c) => c.method);
  assert.ok(methods.includes('Input.dispatchMouseEvent') && methods.includes('Input.insertText') && methods.includes('Input.dispatchKeyEvent'));
  assert.equal(cdpCalls.find((c) => c.params?.type === 'mousePressed').params.x, 100);
  step('act clicks, types and presses keys with real input events');

  const shot = await call('screenshot');
  assert.equal(shot.images[0].data, '/9j/VISIBLE');
  const full = await call('screenshot', { full_page: true });
  assert.equal(full.images[0].data, '/9j/FULLPAGE');
  step('screenshots: the visible tab, and the full page through DevTools');

  assert.match((await call('network_log')).text, /capture started/);
  const emit = (method, params) => debuggerEvent.fns.forEach((f) => f({ tabId: 7 }, method, params));
  emit('Network.requestWillBeSent', { requestId: 'r1', request: { url: 'https://example.com/api/data', method: 'GET', headers: {} }, type: 'Fetch', wallTime: Date.now() / 1000, timestamp: 1 });
  emit('Network.responseReceived', { requestId: 'r1', response: { status: 500, mimeType: 'application/json', headers: {} } });
  emit('Network.loadingFinished', { requestId: 'r1', encodedDataLength: 120, timestamp: 1.25 });
  const net = json(await call('network_log', { status_min: 400 }));
  assert.equal(net.requests[0].status, 500);
  assert.equal(net.requests[0].ms, 250);
  assert.match((await call('console_log')).text, /capture started/);
  emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'x', exception: { description: 'TypeError: boom' }, url: 'https://example.com/app.js', lineNumber: 9, columnNumber: 4 } });
  const cons = json(await call('console_log', { level: 'error' }));
  assert.match(cons.messages[0].text, /TypeError: boom/);
  assert.equal(json(await call('cdp', { method: 'Performance.getMetrics' })).metrics[0].value, 42);
  step('network_log, console_log and raw cdp');

  const cookies = json(await call('cookies', { url: 'https://example.com/' }));
  assert.equal(cookies[0].name, 'sid');
  assert.equal(cookies[0].value, undefined, 'values only on request');
  step('cookies (names and flags; values only when asked)');

  const b = await call('batch', { calls: [{ tool: 'list_tabs' }, { tool: 'get_page', args: { mode: 'text' } }, { tool: 'reply', args: { text: 'Done!' } }] });
  assert.equal((b.text.match(/^### /gm) ?? []).length, 3);
  assert.ok(store.session.agentLog.some((e) => e.type === 'reply' && e.text === 'Done!'));
  step('batch, and reply lands in the panel\'s log');

  const waiting = call('wait_for_message', { timeout_seconds: 5 });
  await wait(200);
  const sent = await new Promise((resolve) => runtimeMessage.fns[0]({ type: 'beedazzle-chat', text: 'make it dark', tabId: 7 }, {}, resolve));
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.match((await waiting).text, /make it dark/);
  step('a message from the panel or keybind menu reaches wait_for_message');

  // The launcher: nobody has an agent session open, a message comes in, and an agent is started for
  // it (a stand-in here), works through BeeDazzle and its answer lands in the chat.
  {
    const { spawn } = await import('node:child_process');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-launcher-'));
    const file = (rel) => new URL(rel, import.meta.url).pathname;
    const launcher = spawn(process.execPath, [file('../launcher/beedazzle-launcher.mjs'), '--once', '--command', `"${process.execPath}" "${file('./fake-agent.mjs')}" {prompt}`], {
      env: { ...process.env, HOME: home, BEEDAZZLE_TOKEN: agentSecret, BEEDAZZLE_MCP_URL: `${BASE}/mcp` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    launcher.stdout.on('data', (d) => (out += d));
    launcher.stderr.on('data', (d) => (out += d));
    const exited = new Promise((resolve) => launcher.on('close', resolve));
    for (let i = 0; i < 50 && !/answers your messages/.test(out); i++) await wait(100);
    assert.match(out, /answers your messages/, out);
    await wait(300);
    const asked = await new Promise((resolve) => runtimeMessage.fns[0]({ type: 'beedazzle-chat', text: 'what does this page say?', tabId: 7 }, {}, resolve));
    assert.ok(asked.ok && asked.agentListening, `the extension sees the launcher listening: ${JSON.stringify(asked)}`);
    const answered = () => store.session.agentLog.find((e) => e.type === 'reply' && /^You asked "what does this page say\?"/.test(e.text));
    for (let i = 0; i < 100 && !answered(); i++) await wait(100);
    assert.ok(answered(), `the answer reaches the chat (launcher said: ${out})`);
    assert.match(answered().text, /This domain is for use in examples/);
    assert.equal(await exited, 0, out);
    fs.rmSync(home, { recursive: true, force: true });
  }
  step('with nobody listening, the launcher starts an agent for a message and its answer lands in the chat');

  assert.equal(json(await call('toggle_mod', { id: saved.id, enabled: false })).enabled, false);
  await wait(700);
  assert.equal((await web('GET', '/api/sites')).body.sites[0].mods[0].enabled, false);
  assert.ok(!json(await call('delete_mod', { id: saved.id })).error);
  await wait(700);
  assert.equal((await web('GET', '/api/sites')).body.sites.length, 0);
  step('toggle_mod and delete_mod sync to the dashboard');

  const hubSource = { repo_id: 'rep_AAAAAAAAAAAAAAAA', handle: 'maya', slug: 'calm-example', version: 2 };
  await chrome.storage.local.set({ mods: { 'hub-rep_AAAAAAAAAAAAAAAA': { id: 'hub-rep_AAAAAAAAAAAAAAAA', name: 'Calm Example', description: '', matches: ['https://example.com/*'], css: 'a{}', js: '', enabled: true, createdAt: 1, updatedAt: 1, source: { ...hubSource, sha: 'f'.repeat(64), url: 'https://beedazzle.app/mods/maya/calm-example' } } } });
  await wait(700);
  assert.deepEqual((await web('GET', '/api/sites')).body.sites[0]?.mods[0]?.source, hubSource);
  await chrome.storage.local.set({ mods: {} });
  await wait(700);
  step('a mod installed from the hub syncs with where it came from');

  const acts = (await web('GET', '/api/activity?kind=agents&limit=200')).body.events;
  assert.ok(acts.some((e) => e.action === 'tool_call' && e.detail.tool === 'act' && e.detail.tab_domain === 'example.com'));
  step('every tool call is in the activity log with its site');

  const browsers = (await web('GET', '/api/browsers')).body.browsers;
  assert.equal((await web('DELETE', `/api/browsers/${browsers[0].id}`)).status, 200);
  for (let i = 0; i < 20 && store.local.cloudToken; i++) await wait(50);
  assert.equal(store.local.cloudToken, undefined, 'the extension forgets its token');
  assert.equal(store.session.bridgeStatus.linked, false);
  step('unlinking from the dashboard disconnects the browser and it forgets its token');

  for (const f of chrome.runtime.onInstalled.fns) f({ reason: 'install' });
  for (let i = 0; i < 40 && !opened.some((u) => u.endsWith('/welcome.html')); i++) await wait(50);
  assert.ok(opened.some((u) => u.endsWith('/welcome.html')), `a fresh install opens local setup help (opened: ${opened.join(', ')})`);
  step('a fresh install opens simple setup without requiring a cloud account');

  // The panel's "Sign in" (dictation): a device flow as client 'desktop', approved on the website, and a
  // dictation-only token kept as accountToken, apart from any browser token.
  {
    const ask = (type) => new Promise((resolve) => runtimeMessage.fns[0]({ type }, {}, resolve));
    const until = async (pred, ms) => {
      for (let i = 0; i < ms / 50 && !pred(); i++) await wait(50);
      return pred();
    };
    opened.length = 0;
    assert.ok((await ask('beedazzle-account-link')).ok);
    const code = store.session.account?.linking?.code;
    assert.ok(code && opened.some((u) => u.endsWith(`/link?code=${code}`)), `the approval page opens (${opened.join(', ')})`);
    const asked = (await web('GET', `/api/device/${code}`)).body;
    assert.equal(asked.client, 'desktop', 'the website is told this is a dictation sign-in, not a browser link');
    assert.match(asked.name, /^BeeDazzle extension in /);
    assert.equal((await web('POST', '/api/device/approve', { user_code: code })).status, 200);
    assert.ok(await until(() => store.local.accountToken, 8000), `signed in (panel says: ${JSON.stringify(store.session.account)})`);
    assert.match(store.local.accountToken, /^bd_desktop_/);
    assert.deepEqual(store.session.account, {}, 'no notice, no pending code');
    assert.equal(store.local.cloudToken, undefined, 'no browser token was taken for it');
    const ticket = await fetch(`${BASE}/v1/dictation/ticket`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${store.local.accountToken}` }, body: '{}' });
    assert.notEqual(ticket.status, 401, 'the server accepts the panel\'s token for dictation');
    assert.ok((await ask('beedazzle-account-signout')).ok);
    assert.equal(store.local.accountToken, undefined);
    step('the panel signs in for dictation through the website and keeps a dictation-only token');

    // api.beedazzle.app hands out bd_ tokens. Before it knew dictation sign-ins it ignored `client`,
    // linked a browser ("Browser linked" on the website) and the panel said the code had expired.
    const http = await import('node:http');
    let answer = 'browser';
    const starts = [];
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/v1/device/start') {
          starts.push(JSON.parse(body));
          return res.end(JSON.stringify({ device_code: 'bd_device_test', user_code: 'BCDF-GHJK', verification_uri: 'https://beedazzle.example.com/link?code=BCDF-GHJK', interval: 0.05, expires_in: 60 }));
        }
        if (req.url === '/v1/device/poll') {
          return res.end(JSON.stringify(answer === 'browser'
            ? { status: 'approved', token: `bd_browser_${'a'.repeat(40)}`, browser_id: 'brw_test' }
            : { status: 'approved', token: `bd_desktop_${'b'.repeat(40)}`, desktop_id: 'dsk_test' }));
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    await chrome.storage.local.set({ cloudApi: `http://127.0.0.1:${fake.address().port}` });
    try {
      assert.ok((await ask('beedazzle-account-link')).ok);
      assert.ok(await until(() => store.session.account?.notice, 3000));
      assert.deepEqual(starts.at(-1).client, 'desktop');
      assert.equal(store.local.accountToken, undefined, 'a browser token is never kept as the account');
      assert.match(store.session.account.notice, /linked this browser instead/);
      assert.doesNotMatch(store.session.account.notice, /expired/);

      answer = 'desktop';
      assert.ok((await ask('beedazzle-account-link')).ok);
      assert.ok(await until(() => store.local.accountToken, 3000), `signed in (panel says: ${JSON.stringify(store.session.account)})`);
      assert.equal(store.local.accountToken, `bd_desktop_${'b'.repeat(40)}`);
      assert.deepEqual(store.session.account, {});
      await ask('beedazzle-account-signout');
    } finally {
      fake.close();
      await chrome.storage.local.set({ cloudApi: BASE });
    }
    step('the panel keeps api.beedazzle.app\'s bd_desktop_ token, and says so plainly when a server links a browser instead');
  }

  // Usage analytics: what the run above sent to PostHog, and what it never sent.
  {
    const flush = async (until) => {
      for (let i = 0; i < 60 && !until(); i++) { chrome.alarms.onAlarm.fns.forEach((f) => f({ name: 'beedazzle-keepalive' })); await wait(100); }
    };
    const named = (name) => posthog.events().filter((e) => e.event === name);
    await flush(() => named('mod_deleted').length && named('request_finished').length);
    const id = store.local.analyticsId;
    assert.match(id, /^[0-9a-f-]{36}$/, 'an anonymous install id');
    assert.ok(posthog.bodies.every((b) => b.api_key === 'phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3'));
    // Before GET /v1/me answers, an anonymous install id; once it names the linked browser's account, that account.
    for (const e of posthog.events()) {
      assert.ok(e.distinct_id === id || /^usr_[A-Za-z0-9_-]+$/.test(e.distinct_id), `distinct id ${e.distinct_id}`);
      assert.ok(e.uuid && e.timestamp);
      if (e.event === '$identify') continue;
      assert.deepEqual([e.properties.surface, e.properties.version, e.properties.$lib], ['extension', '0.4.0', 'beedazzle-extension']);
    }
    assert.deepEqual(named('mod_saved').map((e) => [e.properties.domain, e.properties.kind, e.properties.new]), [['example.com', 'css', true]]);
    assert.deepEqual(named('mod_toggled').map((e) => [e.properties.domain, e.properties.on]), [['example.com', false]]);
    assert.equal(named('mod_deleted')[0].properties.domain, 'example.com');
    assert.deepEqual(named('request_sent').map((e) => [e.properties.via, e.properties.from]), [['cloud', 'panel'], ['cloud', 'panel']]);
    const finished = named('request_finished').at(-1).properties;
    assert.equal(finished.via, 'cloud');
    assert.equal(finished.ok, true);
    assert.ok(finished.seconds >= 0 && finished.steps >= 0, JSON.stringify(finished));
    const raw = posthog.bodies.map((b) => b.raw).join('\n');
    for (const secret of ['make it dark', 'what does this page say', 'https://example.com/page', 'Example Domain', 'Calm headings', 'owner@example.com', linked.token, agentSecret, '"Example"'])
      assert.ok(!raw.includes(secret), `analytics never carries ${secret}`);
    step('analytics: changes by domain, requests by mode and timing, from an install id or the account, and no prompt, page, name, email or token');

    // A sign-in names the account (GET /v1/me), and its events join the website's person.
    const me = createServer((req, res) => {
      const ok = req.url === '/v1/me' && req.headers.authorization === `Bearer bd_desktop_${'c'.repeat(40)}`;
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { user_id: 'usr_ExampleUser12345', share_analytics: true } : { code: 'unauthorized' }));
    });
    await new Promise((r) => me.listen(0, '127.0.0.1', r));
    try {
      await chrome.storage.local.set({ cloudApi: `http://127.0.0.1:${me.address().port}`, accountToken: `bd_desktop_${'c'.repeat(40)}` });
      const example = () => named('$identify').find((e) => e.distinct_id === 'usr_ExampleUser12345');
      await flush(example);
      const identified = example();
      assert.equal(identified.distinct_id, 'usr_ExampleUser12345');
      assert.equal(identified.properties.$anon_distinct_id, id);
      assert.equal(store.local.analyticsUser, 'usr_ExampleUser12345');
      runtimeMessage.fns[0]({ type: 'beedazzle-track', event: 'panel_opened', props: { view: 'chat', url: 'https://example.com/secret' } }, { id: 'test' }, () => {});
      await flush(() => named('panel_opened').length);
      assert.equal(named('panel_opened')[0].distinct_id, 'usr_ExampleUser12345');
      assert.deepEqual(Object.keys(named('panel_opened')[0].properties).filter((k) => !['surface', 'version', 'os', 'browser', '$lib', '$lib_version'].includes(k)), ['view']);
      await chrome.storage.local.remove('accountToken');
      await chrome.storage.local.remove('cloudToken');
      await wait(100);
      assert.equal(store.local.analyticsUser, undefined, 'signed out: back to the install id');
    } finally {
      me.close();
      await chrome.storage.local.set({ cloudApi: BASE, cloudToken: linked.token });
    }
    step('analytics: a sign-in identifies the account, so web and extension events meet in one person');

    // "Share usage analytics" off: nothing queued, nothing sent.
    await chrome.storage.local.set({ analytics: false });
    const before = posthog.events().length;
    runtimeMessage.fns[0]({ type: 'beedazzle-track', event: 'palette_opened' }, { id: 'test' }, () => {});
    await flush(() => false);
    assert.equal(posthog.events().length, before);
    assert.equal(store.local.analyticsQueue?.length ?? 0, 0);
    step('analytics: switched off, nothing is sent');
  }

  // BeeDazzle AI from the panel: signed in (the panel's token), API mode with no provider picked and no
  // key of its own, so BeeDazzle's AI answers, through the real server and a fake Bedrock.
  {
    const bedrock = await startFakeAi({ accessKeyId: 'AKIDCLOUDTEST', secretAccessKey: 'cloud-test-secret' });
    Object.assign(serverConfig.ai, { accessKeyId: 'AKIDCLOUDTEST', secretAccessKey: 'cloud-test-secret', region: 'us-east-1', bedrockUrl: bedrock.url });
    const ask = (msg) => new Promise((resolve) => runtimeMessage.fns[0](msg, {}, resolve));
    const until = async (pred, ms) => {
      for (let i = 0; i < ms / 50 && !pred(); i++) await wait(50);
      return pred();
    };
    const logged = () => (store.local.chats ?? []).flatMap((c) => c.log ?? []);
    try {
      assert.ok((await ask({ type: 'beedazzle-account-link' })).ok);
      assert.equal((await web('POST', '/api/device/approve', { user_code: store.session.account?.linking?.code })).status, 200);
      assert.ok(await until(() => store.local.accountToken, 8000), 'signed in');
      await chrome.storage.local.set({ brain: 'api' });
      assert.ok(await until(() => store.session.bridgeStatus?.provider === 'BeeDazzle' && store.session.bridgeStatus?.connected, 5000), `BeeDazzle answers (${JSON.stringify(store.session.bridgeStatus)})`);

      bedrock.claudeQueue.push(
        { text: '', tool: { name: 'save_mod', input: { name: 'Hide heading', description: 'Hides the heading.', matches: ['https://example.com/*'], css: 'h1{display:none!important}' } } },
        { text: 'Done: the heading is hidden.', tool: null },
      );
      assert.ok((await ask({ type: 'beedazzle-chat', text: 'Hide the heading' })).ok);
      assert.ok(await until(() => logged().some((e) => e.type === 'reply' && /heading is hidden/.test(e.text)), 10000), `Claude's answer lands in the chat (${JSON.stringify(logged().slice(-3))})`);
      assert.ok(Object.values(store.local.mods).some((m) => m.name === 'Hide heading'), 'its save_mod ran in the browser');
      const turns = bedrock.requests.filter((r) => r.path === '/model/us.anthropic.claude-opus-5-5/invoke-with-response-stream');
      assert.equal(turns.length, 2, 'the tool call, then the answer after it');
      assert.ok(turns.every((t) => t.body.fallbacks === undefined && t.body.anthropic_version === 'bedrock-2023-05-31'));
      assert.ok(JSON.stringify(turns[1].body.messages).includes('tool_result'), 'the tool\'s result went back to Claude');
      const owner = app.h.get("SELECT id FROM users WHERE email = 'owner@example.com'").id;
      const rows = app.h.all('SELECT * FROM ai_usage WHERE user_id = ?', owner);
      assert.deepEqual(rows.map((r) => [r.model, r.via, r.ok]), [['claude-opus-5-5', 'credits', 1], ['claude-opus-5-5', 'credits', 1]]);
      assert.ok(await until(() => store.session.aiBalance?.balance?.credits?.granted && store.session.aiBalance.balance.requests === 2, 5000), 'the panel knows the credits left');
      step('BeeDazzle AI answers in the panel with Claude: the free credits pay through Bedrock, and the change is saved');

      await chrome.storage.local.set({ models: { beedazzle: 'gpt-6.2-sol' } });
      bedrock.gptQueue.push({ text: '', tool: { name: 'query_page', input: { selector: 'h1' } } }, { text: 'GPT checked the heading.', tool: null });
      assert.ok((await ask({ type: 'beedazzle-chat', text: 'Is the heading there?' })).ok);
      assert.ok(await until(() => logged().some((e) => e.type === 'reply' && /GPT checked/.test(e.text)), 10000), `GPT's answer lands in the chat (${JSON.stringify(logged().slice(-3))})`);
      assert.equal(bedrock.requests.filter((r) => r.path === '/model/us.openai.gpt-6.2-sol/converse-stream').length, 2);
      step('and with GPT, through the Chat Completions endpoint and Bedrock\'s Converse');

      app.h.run('UPDATE ai_grants SET used_micros = micros WHERE user_id = ?', owner);
      const calls = bedrock.requests.length;
      assert.ok((await ask({ type: 'beedazzle-chat', text: 'One more?' })).ok);
      assert.ok(await until(() => logged().some((e) => e.action === 'add-key' && /used up/.test(e.text)), 10000), `out of credits says so, with Add your own key (${JSON.stringify(logged().slice(-2))})`);
      assert.equal(bedrock.requests.length, calls, 'nothing reached Bedrock');
      step('with the credits used up the panel says so and offers "Add your own key"');
    } finally {
      await bedrock.close();
      await ask({ type: 'beedazzle-account-signout' });
    }
  }
  console.log('all passed');
} catch (e) {
  failed = true;
  console.error('FAILED:', e?.stack || e);
} finally {
  await client.close().catch(() => {});
  app.server.close();
  capture.close();
}
process.exit(failed ? 1 : 0);

