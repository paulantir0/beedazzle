// Changes follow the account: the real server, and two (then three) browsers signed in to it, each the
// real extension/sync.js and actions.js in a worker thread of its own with a fake `chrome`.
import assert from 'node:assert/strict';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

if (!isMainThread) await browser();
else await main();

// ---------- one browser ----------
async function browser() {
  const store = { local: { cloudApi: workerData.api, ...workerData.local }, session: {} };
  const area = (name) => ({
    async get(keys) {
      const all = store[name];
      return Object.fromEntries((keys == null ? Object.keys(all) : [].concat(keys)).filter((k) => k in all).map((k) => [k, structuredClone(all[k])]));
    },
    async set(obj) { for (const [k, v] of Object.entries(obj)) store[name][k] = structuredClone(v); },
    async remove(keys) { for (const k of [].concat(keys)) delete store[name][k]; },
  });
  let tabs = [{ id: 7, url: 'https://docs.google.com/document/d/1', active: true, windowId: 1 }];
  const did = [], scripts = new Map();
  const hit = (p, url) => new RegExp(`^${p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(url);
  globalThis.chrome = {
    storage: { local: area('local'), session: area('session') },
    runtime: { getManifest: () => ({ version: '0.12.0' }), id: 'test', getURL: (p) => `chrome-extension://test/${p}` },
    tabs: {
      query: async (q) => tabs.filter((t) => !q.url || [].concat(q.url).some((p) => hit(p, t.url))),
      reload: (id) => did.push(`reload ${id}`), get: async (id) => tabs.find((t) => t.id === id), onUpdated: { addListener() {}, removeListener() {} }, onRemoved: { addListener() {} },
    },
    scripting: { executeScript: async ({ target, args }) => { if (args?.length === 3) did.push(`css ${target.tabId} ${args[0]} ${args[1] ? 'on' : 'off'}`); return [{ result: { ok: true } }]; } },
    userScripts: {
      configureWorld: async () => {}, getScripts: async () => [...scripts.values()],
      register: async (list) => { for (const s of list) scripts.set(s.id, s); },
      unregister: async ({ ids }) => { for (const id of ids) scripts.delete(id); },
      execute: async ({ target, js }) => { did.push(`${/onCleanup/.test(js[0].code) ? 'run' : 'undo'} ${target.tabId}`); return [{ result: { ok: true } }]; },
    },
    debugger: { onEvent: { addListener() {} }, onDetach: { addListener() {} } },
  };
  if (!globalThis.navigator?.locks) {
    const chains = new Map();
    const locks = { request: (name, fn) => { const p = (chains.get(name) ?? Promise.resolve()).then(fn); chains.set(name, p.catch(() => {})); return p; } };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', locks } });
  }
  const realFetch = globalThis.fetch;
  let offline = false, hold = null, requests = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/v1/mods/sync')) return new Response('{}', { status: 200 });
    if (offline) throw new TypeError('Failed to fetch');
    requests++;
    const res = await realFetch(url, init);
    if (hold) { const h = hold; hold = null; await h(); }
    return res;
  };
  const { syncChanges } = await import('../extension/sync.js');
  const actions = await import('../extension/actions.js');
  const commands = {
    sync: async () => { requests = 0; await syncChanges(); return { state: store.session.syncState, requests }; },
    save: async (input) => JSON.parse((await actions.saveMod(input, tabs[0])).content),
    toggle: async ({ id, on }) => (await actions.setEnabled(id, on, tabs[0])).enabled,
    remove: async (id) => JSON.parse((await actions.deleteMod(id)).content),
    undo: async () => (await actions.undoLatest(tabs[0])).content,
    mods: async () => store.local.mods ?? {},
    put: async (mods) => { store.local.mods = mods; },
    kept: async () => store.local.modSync,
    did: async () => did.splice(0),
    scripts: async () => [...scripts.keys()],
    offline: async (v) => { offline = v; },
    clock: async (ms) => { const real = Date.now.bind(Date); Date.now = () => real() + ms; },
    token: async (t) => { if (t) store.local.accountToken = t; else delete store.local.accountToken; },
    // Edits a change after the server has answered and before the answer is saved.
    race: async (input) => { hold = () => actions.saveMod(input, tabs[0]); },
  };
  parentPort.on('message', async ({ n, name, arg }) => {
    try { parentPort.postMessage({ n, value: await commands[name](arg) }); } catch (e) { parentPort.postMessage({ n, error: String(e?.stack || e) }); }
  });
  parentPort.postMessage({ ready: true });
}

// ---------- the server and the story ----------
async function main() {
  const PORT = 19800 + Math.floor(Math.random() * 150);
  const BASE = `http://127.0.0.1:${PORT}`;
  Object.assign(process.env, { BD_DEV: '1', POSTHOG_KEY: '', API_URL: BASE, WEB_URL: 'http://localhost:5197' });
  const { createApp } = await import('../server/src/main.js');
  const { sentForTests } = await import('../server/src/email.js');
  const app = createApp({ dbFile: ':memory:' });
  await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));

  async function account(email) {
    let cookie = '';
    const web = async (method, path, body) => {
      const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost:5197', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return res.json();
    };
    await web('POST', '/api/auth/start', { email });
    await web('POST', '/api/auth/verify', { email, code: /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1] });
    const signIn = async (name) => {
      const post = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
      const d = await post('/v1/device/start', { client: 'desktop', name });
      await web('POST', '/api/device/approve', { user_code: d.user_code });
      return (await post('/v1/device/poll', { device_code: d.device_code })).token;
    };
    return { web, signIn };
  }
  const workers = [];
  async function open(local) {
    const w = new Worker(new URL(import.meta.url), { workerData: { api: BASE, local } });
    workers.push(w);
    const waiting = new Map();
    let n = 0;
    await new Promise((resolve, reject) => {
      w.on('error', reject);
      w.on('message', (m) => {
        if (m.ready) return resolve();
        const p = waiting.get(m.n);
        waiting.delete(m.n);
        if (m.error) p.reject(new Error(m.error)); else p.resolve(m.value);
      });
    });
    return new Proxy({}, { get: (_, name) => name === 'then' ? undefined : (arg) => new Promise((resolve, reject) => { waiting.set(++n, { resolve, reject }); w.postMessage({ n, name, arg }); }) });
  }
  const step = (label) => console.log(`ok - ${label}`);
  const names = async (b) => Object.values(await b.mods()).map((m) => m.name).sort();
  const DOCS = ['https://docs.google.com/*'];

  const owner = await account('owner@example.com');
  const desk = await open({ accountToken: await owner.signIn('Desk') });
  const laptop = await open({ accountToken: await owner.signIn('Laptop') });

  const { id } = await desk.save({ name: 'Docs dark mode', description: 'Dark pages.', matches: DOCS, css: 'body{background:#111}', js: 'document.title += "*"' });
  assert.deepEqual((await desk.sync()).state, { on: true, skipped: 0 });
  await laptop.sync();
  assert.deepEqual(await laptop.mods(), await desk.mods());
  assert.deepEqual(await laptop.scripts(), [`${id}--js`]);
  assert.deepEqual(await laptop.did(), ['undo 7', `css 7 ${id} on`, 'run 7'], 'the open page changes at once');
  step('a change made on one computer is on the other, running, with its pages updated');

  assert.deepEqual(await Promise.all([desk.sync(), laptop.sync()]).then((r) => r.map((x) => x.requests)), [1, 1]);
  step('with nothing new, a check is one small request');

  await laptop.save({ id, name: 'Docs dark mode', matches: DOCS, css: 'body{background:#222}' });
  await laptop.sync(); await desk.did(); await desk.sync();
  assert.equal((await desk.mods())[id].css, 'body{background:#222}');
  assert.deepEqual(await desk.scripts(), [], 'its JavaScript is gone here too');
  await desk.toggle({ id, on: false });
  await desk.sync(); await laptop.did(); await laptop.sync();
  assert.equal((await laptop.mods())[id].enabled, false);
  assert.ok(!(await laptop.did()).some((x) => x.startsWith('reload')), 'a page being used elsewhere is never reloaded');
  await desk.undo();
  await desk.sync(); await laptop.sync();
  assert.equal((await laptop.mods())[id].enabled, true);
  step('edits, the switch and undo go both ways, and never reload a page on the other computer');

  // Clocks an hour apart: an edit of the version both have wins whichever clock made it.
  await laptop.clock(-3600_000);
  await laptop.save({ id, name: 'Docs dark mode', matches: DOCS, css: 'body{background:#333}' });
  await laptop.sync(); await desk.sync();
  assert.equal((await desk.mods())[id].css, 'body{background:#333}');
  await laptop.remove(id);
  await laptop.sync(); await desk.sync();
  assert.deepEqual([await names(desk), await names(laptop)], [[], []]);
  await laptop.undo();
  await laptop.sync(); await desk.sync();
  assert.deepEqual(await names(desk), ['Docs dark mode'], 'undoing a delete brings it back everywhere');
  await laptop.clock(3600_000);
  step('a computer whose clock is wrong can still edit, delete and undo');

  // Apart: both edit the same version; then one deletes what the other edits afterwards.
  await laptop.offline(true); await desk.offline(true);
  await desk.save({ id, name: 'Docs dark mode', matches: DOCS, css: 'body{background:#444}' });
  await new Promise((r) => setTimeout(r, 5));
  await laptop.save({ id, name: 'Docs dark mode', matches: DOCS, css: 'body{background:#555}' });
  assert.match((await laptop.sync()).state.error, /fetch/);
  await laptop.offline(false); await desk.offline(false);
  await laptop.sync(); await desk.sync(); await laptop.sync();
  assert.deepEqual([(await desk.mods())[id].css, (await laptop.mods())[id].css], ['body{background:#555}', 'body{background:#555}']);
  await desk.remove(id); // and the laptop doesn't hear of it yet
  await new Promise((r) => setTimeout(r, 5));
  await desk.sync();
  await laptop.save({ id, name: 'Docs dark mode', matches: DOCS, css: 'body{background:#666}' });
  await laptop.sync(); await desk.sync();
  assert.equal((await desk.mods())[id].css, 'body{background:#666}', 'the later edit outlives the delete');
  step('two computers that were offline end up the same: the later one wins');

  await laptop.remove(id);
  const desks = await desk.mods();
  await laptop.sync();
  assert.ok(desks[id]);
  await desk.sync();
  assert.deepEqual(await names(desk), [], 'and a delete isn’t brought back by the computer that still had it');
  step('a deleted change stays deleted');

  // An edit made here while the server's answer is on its way isn't overwritten by it.
  const { id: second } = await desk.save({ name: 'Wide page', matches: DOCS, css: 'main{width:100%}' });
  await desk.sync(); await laptop.sync();
  await laptop.save({ id: second, name: 'Wide page', matches: DOCS, css: 'main{width:90%}' });
  await laptop.sync();
  await desk.race({ id: second, name: 'Wide page', matches: DOCS, css: 'main{width:80%}' });
  await desk.sync(); await desk.sync(); await laptop.sync();
  assert.deepEqual([(await desk.mods())[second].css, (await laptop.mods())[second].css], ['main{width:80%}', 'main{width:80%}']);
  step('an edit made during a sync is kept and sent next');

  // A third browser with changes of its own, one of them the same as the account's.
  const third = await open({ accountToken: await owner.signIn('Third'), mods: {
    'mod-own': { id: 'mod-own', name: 'Own', description: '', matches: DOCS, css: 'a{}', js: '', enabled: true, createdAt: 5, updatedAt: 5 },
    'mod-twin': { id: 'mod-twin', name: 'Wide page', description: '', matches: DOCS, css: 'main{width:80%}', js: '', enabled: true, createdAt: 5, updatedAt: 5 },
  } });
  await third.sync(); await desk.sync(); await laptop.sync();
  for (const b of [third, desk, laptop]) assert.deepEqual(await names(b), ['Own', 'Wide page']);
  step('a browser that already had changes shares them, and the same change isn’t kept twice');

  // Many and big: more than fits one request or one answer, and one too big to keep.
  const big = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`mod-big${i}`, { id: `mod-big${i}`, name: `Big ${i}`, description: '', matches: DOCS, css: String(i % 10).repeat(700_000), js: '', enabled: false, createdAt: 9, updatedAt: 9 }]));
  await third.put({ ...(await third.mods()), ...big, 'mod-huge': { ...big['mod-big0'], id: 'mod-huge', name: 'Huge', css: 'x'.repeat(1_000_001) } });
  assert.deepEqual((await third.sync()).state, { on: true, skipped: 1 });
  assert.equal((await third.sync()).requests, 1, 'the one too big isn’t sent again and again');
  await desk.sync();
  assert.equal((await names(desk)).length, 14);
  assert.equal((await desk.mods())['mod-big11'].css.length, 700_000);
  assert.ok((await third.mods())['mod-huge'], 'and stays where it was made');
  await third.put({});
  await third.sync(); await desk.sync(); await laptop.sync();
  assert.deepEqual(await names(desk), []);
  step('large changes go in parts; one past the limit stays on its computer and is said to');

  // Another account in the same browser gets nothing deleted or mixed up by what was synced before.
  const other = await account('other@example.com');
  await desk.save({ name: 'Mine', matches: DOCS, css: 'p{}' });
  await desk.sync(); await laptop.sync();
  const shared = await open({ accountToken: await other.signIn('Shared') });
  await shared.save({ name: 'Theirs', matches: DOCS, css: 'q{}' });
  await shared.sync();
  assert.deepEqual(await names(shared), ['Theirs'], 'accounts never see each other’s');
  await laptop.token(await other.signIn('Laptop'));
  await laptop.sync(); await desk.sync();
  assert.deepEqual(await names(laptop), ['Mine', 'Theirs']);
  assert.deepEqual(await names(desk), ['Mine']);
  await laptop.token(null);
  assert.deepEqual((await laptop.sync()).state, {});
  assert.deepEqual(await names(laptop), ['Mine', 'Theirs'], 'signing out leaves the changes here');
  step('accounts are kept apart, and signing out deletes nothing');

  const sites = (await owner.web('GET', '/api/sites')).sites;
  assert.deepEqual(sites.map((s) => [s.domain, s.mods.map((m) => [m.name, m.browser.name])]), [['docs.google.com', [['Mine', 'Desk']]]]);
  step('the dashboard lists each change with the browser it came from');

  const signIns = (await owner.web('GET', '/api/desktops')).desktops;
  await owner.web('DELETE', `/api/desktops/${signIns.find((d) => d.name === 'Desk').id}`);
  assert.deepEqual((await desk.sync()).state, { error: 'signin' });
  assert.deepEqual(await names(desk), ['Mine']);
  step('signing a computer out on the dashboard stops its syncing and leaves its changes');

  console.log('all passed');
  process.exit(0);
}
