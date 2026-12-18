// The extension's side of the mod hub (extension/hub.js) without Chrome: the real background worker
// against a fake `chrome` and a fake `fetch` that serves the hub's endpoints. beedazzle.app's
// messages come in through onMessageExternal; the install window's buttons are simulated as the
// runtime messages hub-install.js sends. The last part runs the real API server (in-process) and
// installs a mod published there with the real fetch.   node test/hub-extension.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const API = 'https://api.hub.example.com';
const PORT = 19500 + Math.floor(Math.random() * 100);
const REAL = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5197';
process.env.BD_DEV = '1';
process.env.API_URL = REAL;
process.env.WEB_URL = WEB;
const realFetch = globalThis.fetch;
const SITE = 'https://beedazzle.app';
const step = (label) => console.log(`ok - ${label}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (pred, ms = 2000) => {
  for (let i = 0; i < ms / 20 && !pred(); i++) await wait(20);
  return pred();
};

// ---------- the hub, as fetch sees it ----------
const sha = (files) => createHash('sha256').update(JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]]))).digest('hex');
const modJson = (o) => JSON.stringify({ kind: 'site', license: 'MIT', ...o });
const calm = (n) => ({
  'mod.json': modJson({ name: 'Calm Example', matches: ['https://www.example.com/*'] }),
  'style.css': `#related { display: none; } /* v${n} */`,
  'script.js': `console.log('calm v${n}');`,
  'README.md': '# Calm Example',
});
const repo = (id, slug, extra = {}) => ({ id, handle: 'maya', slug, url: `${SITE}/mods/maya/${slug}`, kind: 'site', name: 'Calm Example', summary: 'Hides the sidebar.', sites: ['www.example.com'], matches: ['https://www.example.com/*'], license: 'MIT', runs_code: true, head: 3, sha: sha(calm(3)), ...extra });
const version = (n, files, extra = {}) => ({ n, message: `v${n}`, sha: sha(files), commit: 'c0ffee', author: { handle: 'maya' }, created_at: 1, files, ...extra });
const HUB = {
  'calm-example': { repo: repo('rep_calm', 'calm-example'), versions: { 2: version(2, calm(2)), 3: version(3, calm(3)) } },
  'bad-sha': { repo: repo('rep_bad', 'bad-sha', { head: 1 }), versions: { 1: version(1, calm(1), { sha: 'f'.repeat(64) }) } },
  'player-app': { repo: repo('rep_app', 'player-app', { kind: 'app', matches: [] }), versions: { 1: version(1, { 'mod.json': JSON.stringify({ kind: 'app', name: 'Player', app: 'player', app_name: 'Player', license: 'MIT' }), 'style.css': 'body{}' }) } },
};
let checkAnswer = {};
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const call = { method: init.method ?? 'GET', path: u.pathname + u.search, auth: init.headers?.authorization ?? null, body: init.body ? JSON.parse(init.body) : null };
  calls.push(call);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (u.origin === REAL) return realFetch(url, init);
  if (u.origin !== API) return json(404, { error: 'Not here.', code: 'not_found' });
  let m;
  if ((m = /^\/v1\/hub\/mods\/maya\/([a-z0-9-]+)$/.exec(u.pathname)) && call.method === 'GET') {
    const r = HUB[m[1]];
    return r ? json(200, { repo: r.repo, version: r.versions[r.repo.head], viewer: { signed_in: false } }) : json(404, { error: 'No such mod.', code: 'not_found' });
  }
  if ((m = /^\/v1\/hub\/mods\/maya\/([a-z0-9-]+)\/versions\/(\d+)$/.exec(u.pathname))) {
    const v = HUB[m[1]]?.versions[m[2]];
    return v ? json(200, { version: v }) : json(404, { error: 'No such version.', code: 'not_found' });
  }
  if ((m = /^\/v1\/hub\/mods\/maya\/([a-z0-9-]+)\/installs$/.exec(u.pathname)) && call.method === 'POST') return json(200, { installs: 1 });
  if (u.pathname === '/v1/hub/check') {
    const ids = u.searchParams.get('ids').split(',');
    return json(200, { mods: Object.fromEntries(ids.filter((id) => checkAnswer[id]).map((id) => [id, checkAnswer[id]])) });
  }
  if (u.pathname === '/v1/hub/drafts' && call.method === 'POST') return json(200, { draft: 'dft_1', url: `${SITE}/mods/new?draft=dft_1`, expires_at: Date.now() + 3600e3 });
  return json(404, { error: 'Not here.', code: 'not_found' });
};

// ---------- a fake chrome ----------
const event = () => {
  const fns = [];
  return { addListener: (f) => fns.push(f), removeListener: (f) => fns.splice(fns.indexOf(f), 1), fns };
};
const store = { local: { brain: 'api', cloudApi: API, mods: {} }, session: {} };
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
const tab = { id: 7, windowId: 1, active: true, url: 'https://www.example.com/watch', title: 'Example', lastAccessed: Date.now() };
const registered = new Map();
const windows = [];
const opened = [];
const alarms = [];
const onMessage = event();
const onMessageExternal = event();
const onRemoved = event();
let nextWindow = 100;
globalThis.chrome = {
  runtime: { id: 'test', getURL: (p) => `chrome-extension://test/${p}`, getManifest: () => ({ version: '0.10.0' }), onInstalled: event(), onStartup: event(), onConnect: event(), onMessage, onMessageExternal, onUserScriptMessage: event(), getPlatformInfo: async () => ({}), reload() {} },
  sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
  storage: { local: area('local'), session: area('session'), onChanged },
  alarms: { create: (name, info) => alarms.push({ name, ...info }), get: async () => undefined, onAlarm: event() },
  commands: { onCommand: event() },
  windows: {
    getAll: async () => [{ id: 1, type: 'normal', focused: true, tabs: [{ ...tab }] }],
    update: async () => ({}),
    create: async (info) => {
      const win = { id: nextWindow++, ...info };
      windows.push(win);
      return win;
    },
    remove: async (id) => onRemoved.fns.forEach((f) => f(id)),
    onRemoved,
  },
  tabs: {
    query: async (q) => (q.url ? ([].concat(q.url).some((p) => p.includes('example.com')) ? [tab] : []) : [tab]),
    get: async (id) => (id === tab.id ? tab : Promise.reject(new Error(`No tab with id: ${id}`))),
    create: async ({ url }) => (opened.push(url), { id: 8, windowId: 1, url }),
    update: async (id, props) => ({ ...tab, id, ...props }),
    reload: async () => {},
    remove: async () => {},
    sendMessage: async () => {},
    onUpdated: event(), onRemoved: event(), onActivated: event(),
  },
  scripting: { executeScript: async () => [{ result: { ok: true } }] },
  userScripts: {
    getScripts: async () => [...registered.values()],
    register: async (scripts) => scripts.forEach((s) => registered.set(s.id, s)),
    unregister: async ({ ids } = {}) => (ids ?? [...registered.keys()]).forEach((id) => registered.delete(id)),
    configureWorld: async () => {},
    execute: async () => [{ result: { ok: true } }],
  },
  debugger: { attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}), onEvent: event(), onDetach: event() },
  cookies: { getAll: async () => [] },
};
if (!globalThis.navigator?.locks) {
  const chains = new Map();
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request: (n, fn) => { const r = (chains.get(n) ?? Promise.resolve()).then(fn); chains.set(n, r.catch(() => {})); return r; } } });
}

await import('../extension/background.js');

// beedazzle.app (or another site) sending to the extension: what the listeners returned, and the answer.
function fromSite(msg, origin = SITE) {
  let answered = false;
  const response = new Promise((resolve) => {
    const sender = { origin, url: `${origin}/mods/maya/calm-example` };
    const returned = onMessageExternal.fns.map((f) => f(msg, sender, (v) => { answered = true; resolve(v); }));
    if (!returned.includes(true)) resolve(undefined);
  });
  return { response, answered: () => answered };
}
// An extension page (or a content script, with a web page's address) sending to the background.
function fromPage(msg, page) {
  return new Promise((resolve) => {
    const url = page.startsWith('http') ? page : `chrome-extension://test/${page}`;
    const sender = { id: 'test', url, origin: new URL(url).origin, ...(page.startsWith('http') ? { tab } : {}) };
    const returned = onMessage.fns.map((f) => f(msg, sender, resolve));
    if (!returned.includes(true)) resolve(undefined);
  });
}
// An install from the site, up to the moment its window is open; returns the window's request id.
async function startInstall(slug, n) {
  const before = windows.length;
  const pending = fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug, version: n });
  assert.ok(await until(() => windows.length > before), 'the install window opened');
  const win = windows.at(-1);
  const req = new URL(win.url, 'chrome-extension://test/').searchParams.get('req');
  return { ...pending, win, req, page: `hub-install.html?req=${req}` };
}

let failed = false;
try {
  let r = await fromSite({ type: 'beedazzle-hub-hello' }).response;
  assert.deepEqual(r, { ok: true, version: '0.10.0', user_scripts: true, installed: {} });
  assert.ok(alarms.some((a) => a.name === 'beedazzle-hub-check' && a.periodInMinutes === 60), 'the hourly check is scheduled');
  step('hello answers with the version, the user-scripts switch and no installed mods');

  const evil = fromSite({ type: 'beedazzle-hub-hello' }, 'https://evil.example.net');
  assert.equal(await evil.response, undefined);
  const evilInstall = fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'calm-example', version: 3 }, 'https://beedazzle.app.evil.example.net');
  assert.equal(await evilInstall.response, undefined);
  await wait(50);
  assert.equal(windows.length, 0, 'no window for another site');
  assert.ok(!calls.length, 'nothing fetched for another site');
  step('messages from any other site are ignored');

  // First install: the answer waits for the person.
  let inst = await startInstall('calm-example', 2);
  assert.deepEqual([inst.win.type, inst.win.width, inst.win.height], ['popup', 520, 720]);
  r = await fromPage({ type: 'beedazzle-hub-request', req: inst.req }, inst.page);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.request.name, 'Calm Example');
  assert.equal(r.request.handle, 'maya');
  assert.equal(r.request.version, 2);
  assert.equal(r.request.previous, null);
  assert.deepEqual(r.request.matches, ['https://www.example.com/*']);
  assert.equal(r.request.css, calm(2)['style.css']);
  assert.equal(r.request.js, calm(2)['script.js']);
  assert.equal(r.user_scripts, true);
  assert.equal(await fromPage({ type: 'beedazzle-hub-request', req: 'someone-else' }, inst.page).then((x) => x.ok), false, 'a wrong request id gets nothing');
  assert.equal(await fromPage({ type: 'beedazzle-hub-decide', req: inst.req, install: true }, 'quickpanel.html'), undefined, 'only the install window can answer');
  assert.equal(await fromPage({ type: 'beedazzle-hub-decide', req: inst.req, install: true }, 'https://www.example.com/hub-install.html'), undefined, 'a content script can\'t answer');
  await wait(30);
  assert.equal(inst.answered(), false, 'the site waits for the person');
  assert.equal(store.local.mods['hub-rep_calm'], undefined, 'nothing saved before Install');
  r = await fromPage({ type: 'beedazzle-hub-decide', req: inst.req, install: true }, inst.page);
  assert.ok(r.ok, JSON.stringify(r));
  r = await inst.response;
  assert.deepEqual(r, { ok: true, installed: true, version: 2, sha: sha(calm(2)), repo_id: 'rep_calm' });
  let mod = store.local.mods['hub-rep_calm'];
  assert.equal(mod.enabled, true);
  assert.equal(mod.name, 'Calm Example');
  assert.equal(mod.description, 'Hides the sidebar.');
  assert.deepEqual(mod.matches, ['https://www.example.com/*']);
  assert.equal(mod.js, calm(2)['script.js']);
  assert.deepEqual(mod.source, { repo_id: 'rep_calm', handle: 'maya', slug: 'calm-example', version: 2, sha: sha(calm(2)), url: `${SITE}/mods/maya/calm-example` });
  assert.ok(registered.has('hub-rep_calm--js'), 'its JavaScript is registered as a user script');
  assert.equal(store.local.hubStatus.rep_calm.head, 3);
  assert.ok(!calls.some((c) => c.path.endsWith('/installs')), 'no install count without a sign-in');
  assert.equal(store.session.hubRequest, undefined, 'the request is gone once answered');
  step('install fetches and checks the version, opens the window, and saves the mod with its source only after Install');

  r = await fromSite({ type: 'beedazzle-hub-hello' }).response;
  assert.deepEqual(r.installed, { rep_calm: { version: 2, sha: sha(calm(2)), enabled: true } });
  step('hello lists the installed hub mod');

  // The site may send the fingerprint the visitor saw: it has to match.
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'calm-example', version: 3, sha: sha(calm(2)) }).response;
  assert.equal(r.code, 'sha_mismatch', JSON.stringify(r));
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'calm-example', version: 3, sha: 'not-a-sha' }).response;
  assert.equal(r.code, 'sha_mismatch', JSON.stringify(r));
  assert.equal(windows.length, 1, 'no window for either');
  step('a fingerprint from the site that doesn\'t match the fetched version is refused');

  // One at a time; closing the window cancels.
  inst = await startInstall('calm-example', 3);
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'bad-sha', version: 1 }).response;
  assert.equal(r.code, 'busy', JSON.stringify(r));
  await chrome.windows.remove(inst.win.id);
  r = await inst.response;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'cancelled');
  assert.match(r.error, /closed/);
  assert.equal(store.local.mods['hub-rep_calm'].source.version, 2, 'nothing changed');
  step('a second install while one waits is busy; closing the window cancels');

  // Cancel button.
  store.local.mods['hub-rep_calm'].enabled = false;
  inst = await startInstall('calm-example', 3);
  r = await fromPage({ type: 'beedazzle-hub-request', req: inst.req }, inst.page);
  assert.equal(r.request.previous, 2, 'the window knows it is an update');
  await fromPage({ type: 'beedazzle-hub-decide', req: inst.req, install: false }, inst.page);
  r = await inst.response;
  assert.equal(r.code, 'cancelled');
  assert.equal(store.local.mods['hub-rep_calm'].source.version, 2);
  step('Cancel answers cancelled and changes nothing');

  // An update keeps the switch, and is counted for a signed-in browser.
  store.local.accountToken = `bd_desktop_${'a'.repeat(40)}`;
  const created = store.local.mods['hub-rep_calm'].createdAt;
  const before = windows.length;
  inst = fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'calm-example', version: 3, sha: sha(calm(3)) });
  assert.ok(await until(() => windows.length > before));
  const req = new URL(windows.at(-1).url, 'chrome-extension://test/').searchParams.get('req');
  await fromPage({ type: 'beedazzle-hub-decide', req, install: true }, `hub-install.html?req=${req}`);
  r = await inst.response;
  assert.deepEqual(r, { ok: true, installed: true, version: 3, sha: sha(calm(3)), repo_id: 'rep_calm' });
  mod = store.local.mods['hub-rep_calm'];
  assert.equal(mod.source.version, 3);
  assert.equal(mod.css, calm(3)['style.css']);
  assert.equal(mod.enabled, false, 'an update keeps the mod off');
  assert.equal(mod.createdAt, created);
  assert.ok(await until(() => calls.some((c) => c.path === '/v1/hub/mods/maya/calm-example/installs')));
  const count = calls.find((c) => c.path === '/v1/hub/mods/maya/calm-example/installs');
  assert.deepEqual([count.method, count.auth, count.body], ['POST', `Bearer bd_desktop_${'a'.repeat(40)}`, { version: 3 }]);
  step('an update keeps the switch and createdAt, and the install is counted with the token');

  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'bad-sha', version: 1 }).response;
  assert.equal(r.code, 'sha_mismatch', JSON.stringify(r));
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'player-app', version: 1 }).response;
  assert.equal(r.code, 'not_site', JSON.stringify(r));
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'nope', version: 1 }).response;
  assert.equal(r.code, 'not_found', JSON.stringify(r));
  r = await fromSite({ type: 'beedazzle-hub-install', handle: 'maya', slug: 'calm-example', version: 9 }).response;
  assert.equal(r.code, 'not_found', JSON.stringify(r));
  for (const bad of [{ handle: 'Maya', slug: 'x', version: 1 }, { handle: 'maya', slug: '../x', version: 1 }, { handle: 'maya', slug: 'x', version: 0 }, { handle: 'maya', slug: 'x', version: '2' }]) {
    r = await fromSite({ type: 'beedazzle-hub-install', ...bad }).response;
    assert.equal(r.code, 'failed', JSON.stringify(bad));
    assert.match(r.error, /^[A-Z].+\.$/, 'a plain sentence');
  }
  assert.equal(windows.length, 4, 'no window opened for any of these');
  step('a wrong fingerprint, an app mod, a missing mod or version, and a bad address are refused without a window');

  // Update checks: report new versions, never apply them; switch off what BeeDazzle took down.
  store.local.mods['hub-rep_calm'].enabled = true;
  store.local.mods['hub-rep_gone'] = { id: 'hub-rep_gone', name: 'Gone', description: '', matches: ['https://www.example.com/*'], css: 'a{}', js: 'console.log(1)', enabled: true, createdAt: 1, updatedAt: 1, source: { repo_id: 'rep_gone', handle: 'ivan', slug: 'gone', version: 1, sha: 'x', url: `${SITE}/mods/ivan/gone` } };
  checkAnswer = {
    rep_calm: { handle: 'maya', slug: 'calm-example', url: `${SITE}/mods/maya/calm-example`, head: 4, sha: 'abc', status: 'public' },
    rep_gone: { handle: 'ivan', slug: 'gone', url: `${SITE}/mods/ivan/gone`, head: 1, sha: 'x', status: 'removed', reason: 'It sent what people typed to another site.' },
  };
  r = await fromPage({ type: 'beedazzle-hub-check' }, 'quickpanel.html');
  assert.ok(r.ok, JSON.stringify(r));
  const asked = calls.filter((c) => c.path.startsWith('/v1/hub/check'));
  assert.equal(asked.length, 1);
  assert.deepEqual(new URL(API + asked[0].path).searchParams.get('ids').split(',').sort(), ['rep_calm', 'rep_gone']);
  const st = store.local.hubStatus;
  assert.deepEqual([st.rep_calm.head, st.rep_calm.status, st.rep_calm.sha], [4, 'public', 'abc']);
  assert.equal(st.rep_gone.status, 'removed');
  assert.equal(st.rep_gone.reason, 'It sent what people typed to another site.');
  assert.ok(st.rep_calm.checked_at > 0);
  assert.equal(store.local.mods['hub-rep_calm'].source.version, 3, 'updates are never applied');
  assert.equal(store.local.mods['hub-rep_calm'].enabled, true);
  const gone = store.local.mods['hub-rep_gone'];
  assert.equal(gone.enabled, false);
  assert.equal(gone.source.removed, 'It sent what people typed to another site.');
  assert.ok(!registered.has('hub-rep_gone--js'), 'its script is unregistered');
  r = await fromPage({ type: 'beedazzle-hub-check' }, 'quickpanel.html');
  assert.ok(r.skipped, 'the panel checks at most every 5 minutes');
  r = await fromPage({ type: 'beedazzle-toggle-mod', id: 'hub-rep_gone', enabled: true }, 'quickpanel.html');
  assert.equal(r.ok, false);
  assert.match(r.error, /took this mod down/);
  assert.equal(store.local.mods['hub-rep_gone'].enabled, false, 'it stays off');
  step('the update check stores hubStatus, never applies updates, and turns off (and keeps off) a removed mod');

  // An agent changing an installed hub mod keeps where it came from; a taken-down one can't be saved.
  const { saveMod } = await import('../extension/actions.js');
  r = await saveMod({ id: 'hub-rep_calm', name: 'Calm Example', matches: ['https://www.example.com/*'], css: '#related { opacity: 0; }' }, tab);
  assert.ok(!r.isError, r.content);
  assert.deepEqual([store.local.mods['hub-rep_calm'].source.repo_id, store.local.mods['hub-rep_calm'].source.version, store.local.mods['hub-rep_calm'].source.edited], ['rep_calm', 3, true]);
  inst = await startInstall('calm-example', 3);
  r = await fromPage({ type: 'beedazzle-hub-request', req: inst.req }, inst.page);
  assert.equal(r.request.edited, true, 'the window can say the update replaces local changes');
  await fromPage({ type: 'beedazzle-hub-decide', req: inst.req, install: false }, inst.page);
  await inst.response;
  r = await saveMod({ id: 'hub-rep_gone', name: 'Gone', matches: ['https://www.example.com/*'], css: 'a{}' }, tab);
  assert.ok(r.isError && /took this mod down/.test(r.content), r.content);
  assert.equal(store.local.mods['hub-rep_gone'].enabled, false);
  step('an agent\'s edit keeps a hub mod\'s source (marked edited), and a taken-down mod can\'t be saved back on');

  calls.length = 0;
  const hubFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes('/check') ? Promise.reject(new TypeError('Failed to fetch')) : hubFetch(url, init));
  r = await fromPage({ type: 'beedazzle-hub-check', force: true }, 'quickpanel.html');
  assert.deepEqual(r, { ok: false });
  assert.equal(store.local.hubStatus.rep_calm.head, 4, 'a failed check keeps what was known');
  globalThis.fetch = hubFetch;
  step('network errors are silent');

  // Share publicly.
  store.local.mods['mod-local'] = { id: 'mod-local', name: 'Bigger buttons', description: 'Makes buttons bigger.', matches: ['https://www.example.com/*'], css: 'button { font-size: 18px; }', js: '', enabled: true, createdAt: 2, updatedAt: 2 };
  opened.length = 0;
  r = await fromPage({ type: 'beedazzle-hub-share', id: 'mod-local' }, 'https://www.example.com/');
  assert.equal(r, undefined, 'a content script can\'t share');
  r = await fromPage({ type: 'beedazzle-hub-share', id: 'mod-local' }, 'quickpanel.html');
  assert.deepEqual(r, { ok: true, url: `${SITE}/mods/new?draft=dft_1` });
  const draft = calls.find((c) => c.path === '/v1/hub/drafts');
  assert.equal(draft.method, 'POST');
  assert.equal(draft.auth, `Bearer bd_desktop_${'a'.repeat(40)}`);
  assert.deepEqual(draft.body, { kind: 'site', name: 'Bigger buttons', description: 'Makes buttons bigger.', matches: ['https://www.example.com/*'], files: { 'style.css': 'button { font-size: 18px; }' }, source_id: 'mod-local' });
  assert.deepEqual(opened, [`${SITE}/mods/new?draft=dft_1`]);
  store.local.mods['mod-local'].js = 'console.log(2)';
  delete store.local.accountToken;
  store.local.cloudToken = `bd_browser_${'b'.repeat(40)}`;
  await fromPage({ type: 'beedazzle-hub-share', id: 'mod-local' }, 'quickpanel.html');
  const second = calls.filter((c) => c.path === '/v1/hub/drafts').at(-1);
  assert.deepEqual(Object.keys(second.body.files), ['style.css', 'script.js']);
  assert.equal(second.auth, `Bearer bd_browser_${'b'.repeat(40)}`);
  r = await fromPage({ type: 'beedazzle-hub-share', id: 'mod-nope' }, 'quickpanel.html');
  assert.equal(r.ok, false);
  step('Share publicly posts a draft with the mod\'s files and opens it on beedazzle.app');

  // ---------- against the real server ----------
  const { createApp } = await import('../server/src/main.js');
  const { sentForTests } = await import('../server/src/email.js');
  const app = createApp({ dbFile: ':memory:' });
  await new Promise((res) => app.server.listen(PORT, '127.0.0.1', res));
  let cookie = '';
  const web = async (method, path, body) => {
    const res = await realFetch(REAL + path, { method, headers: { 'content-type': 'application/json', origin: WEB, ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, body: await res.json() };
  };
  await web('POST', '/api/auth/start', { email: 'maker@example.com' });
  const code = /code is (\d{6})/.exec(sentForTests.at(-1).text)[1];
  assert.equal((await web('POST', '/api/auth/verify', { email: 'maker@example.com', code })).status, 200);
  const files = { 'style.css': 'h1 { color: rebeccapurple !important; }\n', 'script.js': "document.body.dataset.purple = '1';\n" };
  const pub = await web('POST', '/api/hub/mods', { kind: 'site', name: 'Purple headings', description: 'Purple **headings**.', license: 'MIT', matches: ['https://www.example.com/*'], files, message: 'First' });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const real = pub.body.repo;
  await chrome.storage.local.set({ cloudApi: REAL });
  delete store.local.cloudToken;
  const start = windows.length;
  inst = fromSite({ type: 'beedazzle-hub-install', handle: real.handle, slug: real.slug, version: 1, sha: real.sha });
  assert.ok(await until(() => windows.length > start, 5000), 'the install window opened for the real mod');
  const realReq = new URL(windows.at(-1).url, 'chrome-extension://test/').searchParams.get('req');
  r = await fromPage({ type: 'beedazzle-hub-request', req: realReq }, `hub-install.html?req=${realReq}`);
  assert.deepEqual([r.request.name, r.request.css, r.request.js, r.request.url], ['Purple headings', files['style.css'], files['script.js'], `${WEB}/mods/${real.handle}/${real.slug}`]);
  await fromPage({ type: 'beedazzle-hub-decide', req: realReq, install: true }, `hub-install.html?req=${realReq}`);
  r = await inst.response;
  assert.deepEqual(r, { ok: true, installed: true, version: 1, sha: real.sha, repo_id: real.id });
  assert.deepEqual(store.local.mods[`hub-${real.id}`].source, { repo_id: real.id, handle: real.handle, slug: real.slug, version: 1, sha: real.sha, url: real.url });
  r = await fromPage({ type: 'beedazzle-hub-check', force: true }, 'quickpanel.html');
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([store.local.hubStatus[real.id].status, store.local.hubStatus[real.id].head], ['public', 1]);
  r = await fromPage({ type: 'beedazzle-hub-share', id: 'mod-local' }, 'quickpanel.html');
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.url.startsWith(`${WEB}/mods/new?draft=dft_`), r.url);
  app.server.close();
  step('against the real server: a published mod installs with its pinned fingerprint, checks as public, and a share makes a draft');

  console.log('all passed');
} catch (e) {
  failed = true;
  console.error('FAILED:', e?.stack || e);
}
process.exit(failed ? 1 : 0); // the background's timers would otherwise keep running
