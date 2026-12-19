// Test the production picker, extension actions and paired-app commands together.
// Resolve the package as Chrome would. All reads are local, even for photos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { runInNewContext } from 'node:vm';
import { localFeatured } from '../desktop/featured-files.mjs';

const root = new URL('../extension/', import.meta.url);
const url = 'chrome-extension://' + 'a'.repeat(32) + '/featured/index.mjs';
// register, not registerHooks: the Mac app's tests run on Node 22.13, which doesn't have the newer one.
register('data:text/javascript,' + encodeURIComponent(`
const url = ${JSON.stringify(url)};
const source = ${JSON.stringify(readFileSync(new URL('featured/index.mjs', root), 'utf8'))};
export const resolve = (specifier, context, next) => specifier === './featured/index.mjs' ? { url, shortCircuit: true } : next(specifier, context);
export const load = (href, context, next) => href === url ? { format: 'module', source, shortCircuit: true } : next(href, context);
`));

let state, tab, css, scripts, registered, rejectRegistration, failStyle, reloads;
const event = { addListener() {} };
const queue = new Map();
Object.defineProperty(globalThis, 'navigator', { value: {
  locks: { request(name, work) {
    const running = (queue.get(name) || Promise.resolve()).then(work);
    queue.set(name, running.catch(() => {}));
    return running;
  } },
}, configurable: true });
globalThis.fetch = async (target, opts) => {
  assert.equal(target.protocol, 'chrome-extension:');
  assert.equal(target.host, 'a'.repeat(32));
  assert.match(target.pathname, /^\/featured\/[a-z]+\/(style\.css|script\.js|photo\.avif|room\.min\.js)$/);
  assert.equal(opts.redirect, 'error');
  assert.equal(opts.credentials, 'omit');
  return new Response(readFileSync(new URL('.' + target.pathname, root)));
};
const userScripts = {
  async configureWorld() {},
  async getScripts() { return [...registered.values()]; },
  async register(items) {
    if (rejectRegistration) throw Error('Registration rejected');
    for (const item of items) {
      assert(!registered.has(item.id));
      registered.set(item.id, item);
    }
  },
  async unregister({ ids }) { for (const id of ids) registered.delete(id); },
  async execute(item) { scripts.push(item); return [{ result: { ok: true } }]; },
};
globalThis.chrome = {
  debugger: { onDetach: event, onEvent: event },
  storage: { local: {
    async get(keys) { return Object.fromEntries([].concat(keys).map((k) => [k, structuredClone(state[k])])); },
    async set(update) { Object.assign(state, structuredClone(update)); },
  } },
  tabs: {
    onRemoved: event,
    async get(id) { assert.equal(id, tab.id); return { ...tab }; },
    async query({ url }) { return !url || url.includes(new URL(tab.url).origin + '/*') ? [{ ...tab }] : []; },
    async reload(id) { reloads.push(id); },
  },
  scripting: { async executeScript(item) {
    if (failStyle) throw Error('Style rejected');
    css.push(item);
    return [{ result: { ok: true } }];
  } },
};
const { availableChanges, forTab } = await import('../extension/featured-mods.js');
const { addFeatured, saveMod, setEnabled, deleteMod, undoLatest } = await import('../extension/actions.js');
const { scopedBrowserCall } = await import('../extension/companion.js');
const { startHub } = await import('../extension/hub.js');

function open(host) { return { id: 2, url: 'https://' + host + '/path?a=1#test' }; }
function show() { return availableChanges(tab, Object.values(state.mods)); }
function relay(name, input) {
  const target = { kind: 'browser', tabId: tab.id, origin: new URL(tab.url).origin };
  return scopedBrowserCall({ name, input, target });
}
test.beforeEach(() => {
  state = { mods: {}, analytics: false };
  tab = open('open.spotify.com');
  chrome.userScripts = userScripts;
  css = []; scripts = []; reloads = []; registered = new Map();
  rejectRegistration = failStyle = false;
});

test('only matching HTTPS origins are offered, and opening a menu never installs anything', async () => {
  assert.deepEqual((await show()).available.map(x => x.key), ['needle']);
  assert.deepEqual(forTab(open('x.com')).map(x => x.key).sort(), ['orbit', 'pollinate']);
  for (const url of ['https://x.com.example/', 'http://x.com/', 'https://x.com:444/', 'https://user@x.com/', 'chrome://extensions', 'https://spotify.com/', 'bad']) {
    assert.deepEqual(forTab({ ...tab, url }), []);
  }
  assert.deepEqual(state.mods, {});
  assert.equal(css.length + scripts.length + registered.size, 0);
  await assert.rejects(addFeatured('orbit', tab), /unavailable/);
  await assert.rejects(addFeatured('../needle', tab), /unavailable/);
});

test('all six match desktop assets and use persistent site saves plus normal switches, delete and undo', async () => {
  for (const key of ['needle', 'orbit', 'pollinate', 'alpine', 'liftoff', 'shuffle']) {
    const expected = localFeatured(key);
    tab = open(new URL(expected.matches[0]).host);
    const { id, saved, ranOnCurrentTab } = await addFeatured(key, tab);
    assert(saved && ranOnCurrentTab);
    const mod = state.mods[id];
    assert.equal(mod.featuredKey, key);
    assert.equal(mod.source, undefined);
    assert.deepEqual(mod.matches, expected.matches);
    assert.equal(mod.css, expected.css);
    assert.equal(mod.js, expected.js);
    assert.equal((await show()).installed.get(id), key);
    assert.equal(css.at(-1).target.tabId, tab.id);
    assert.equal(css.at(-1).args[2], new URL(tab.url).origin);
    assert.equal(registered.size, expected.js ? 1 : 0);
    if (expected.js) {
      const item = registered.get(id + '--js');
      assert.deepEqual(item.matches, expected.matches);
      assert.equal(item.world, 'USER_SCRIPT');
      assert(item.js[0].code.includes(expected.js));
      assert.equal(scripts.at(-1).target.tabId, tab.id);
    }
    assert.equal((await setEnabled(id, false, tab)).enabled, false);
    assert.equal(registered.size, 0);
    assert.equal((await show()).installed.get(id), key);
    assert.equal((await setEnabled(id, true, tab)).enabled, true);
    assert(!(await deleteMod(id)).isError);
    assert.equal(registered.size, 0);
    assert((await show()).available.some(item => item.key === key));
    assert(!(await undoLatest(tab)).isError);
    assert.equal(state.mods[id].featuredKey, key);
    await deleteMod(id);
  }
});

test('a changed site or different active tab cannot install a packaged change', async () => {
  const old = tab;
  tab = open('x.com');
  await assert.rejects(addFeatured('needle', old), /selected tab changed/);
  tab = { ...old, id: old.id + 1 };
  await assert.rejects(addFeatured('needle', old), /selected tab changed/);
  assert.equal(css.length + scripts.length + registered.size, 0);
  assert.deepEqual(state.mods, {});
});

test('Spotify installed from the paired desktop and picker at once is saved exactly once', async () => {
  const { matches, ...item } = localFeatured('needle');
  const [one, two] = await Promise.all([relay('save_mod', item), addFeatured('needle', tab)]);
  const saved = JSON.parse(one.content);
  assert.equal(saved.id, two.id);
  assert.equal(two.alreadyInstalled, true);
  assert.equal(state.mods[saved.id].featuredKey, 'needle');
  assert.deepEqual(state.mods[saved.id].matches, matches);
  assert.equal(Object.keys(state.mods).length, 1);
  assert.equal(registered.size, 1);
  assert.equal(state.modHistory.length, 1);
  assert.equal((await show()).available.length, 0);
  assert.equal(JSON.parse((await relay('list_mods', {})).content)[0].id, two.id);
});

test('local edits persist and a second install cannot replace them', async () => {
  const { id } = await addFeatured('needle', tab);
  const edit = { ...localFeatured('needle'), id, name: 'My listening room', js: '/* preserved */' };
  assert(!(await saveMod(edit, tab)).isError);
  const before = structuredClone(state.mods[id]);
  await assert.rejects(addFeatured('needle', tab), /already exists/);
  assert.deepEqual(state.mods[id], before);
  assert.equal((await show()).available.length, 0);
  await setEnabled(id, false, tab);
  assert.deepEqual(reloads, [tab.id], 'unknown user code keeps the normal reload behavior');
});

test('pre-existing Hub and untagged copies are recognized by code regardless of title or switch', async () => {
  const item = localFeatured('needle');
  for (const source of [undefined, { repo_id: 'rep_featured', version: 2 }, { repo_id: 'rep_removed', removed: true }]) {
    state.mods.m = { id: 'm', ...item, name: 'Other name', enabled: false, source };
    const info = await show();
    assert.equal(info.available.length, 0);
    assert.equal(info.installed.get('m'), 'needle');
    await assert.rejects(addFeatured('needle', tab), /already exists/);
    assert.equal(state.mods.m.enabled, false);
    assert.equal(registered.size, 0);
  }
  state.mods.m = { ...item, id: 'm', js: '/* personal */' };
  assert.equal((await show()).installed.size, 0);
  await assert.rejects(addFeatured('needle', tab), /different change/);
  assert.equal(Object.keys(state.mods).length, 1);
  assert.equal(state.mods.m.js, '/* personal */');
});

test('switching off the packaged Spotify room invokes cleanup without reloading the player', async () => {
  const { id } = await addFeatured('needle', tab);
  scripts = [];
  await relay('toggle_mod', { id, enabled: false });
  assert.deepEqual(reloads, []);
  assert.equal(registered.size, 0);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].target.tabId, tab.id);
  let stopped = false;
  runInNewContext(scripts[0].js[0].code, {
    document: { querySelectorAll: () => [] },
    __beedazzle: { [id]: [() => { stopped = true; }] },
  });
  assert(stopped);
});

test('a stale Share button cannot create a draft for a bundled change', async () => {
  const { id } = await addFeatured('needle', tab);
  let receive;
  chrome.runtime = { id: 'a'.repeat(32), onMessage: { addListener(fn) { receive = fn; } } };
  chrome.windows = {};
  chrome.alarms = { onAlarm: event, get: async () => ({}) };
  startHub();
  const sender = { id: chrome.runtime.id, origin: 'chrome-extension://' + chrome.runtime.id };
  const reply = await new Promise(resolve => assert(receive({ type: 'beedazzle-hub-share', id }, sender, resolve)));
  assert.equal(reply.ok, false);
  assert.match(reply.error, /comes with BeeDazzle/);
});

test('scripts require Chrome permission, a CSS-only photo does not, and failure leaves no half-install', async () => {
  delete chrome.userScripts;
  await assert.rejects(addFeatured('needle', tab), /Allow User Scripts/);
  assert.deepEqual(state.mods, {});
  tab = open('discord.com');
  await addFeatured('liftoff', tab);
  assert.match(css.at(-1).args[1], /data:image\/avif;base64,/);
  tab = open('x.com');
  chrome.userScripts = userScripts;
  rejectRegistration = true;
  await assert.rejects(addFeatured('pollinate', tab), /Registration rejected/);
  rejectRegistration = false;
  failStyle = true;
  await assert.rejects(addFeatured('orbit', tab), /Style rejected/);
  assert.equal(registered.size, 0);
  assert.deepEqual(Object.values(state.mods).map(m => m.featuredKey), ['liftoff']);
  assert.equal(state.modHistory.length, 1);
});

test('a page that navigates between selection and injection cannot receive another site’s executable code', async () => {
  await addFeatured('needle', tab);
  const result = await runInNewContext([...registered.values()][0].js[0].code, {
    location: { origin: 'https://x.com' }, console: { error() {} },
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /tab changed sites/);
});

test('Garden updates a pristine release in place, respects edits and Hub ownership, and supports undo', async t => {
  tab = open('x.com');
  const { id } = await addFeatured('orbit', tab);
  const old = { ...state.mods[id], js: '// previous', css: '/* previous */' };
  // Exercise the release allowlist without shipping the entire previous Garden twice.
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', async (alg, bytes) => {
    if (alg === 'SHA-256' && new TextDecoder().decode(bytes) === JSON.stringify([old.js, old.css]))
      return Uint8Array.from(Buffer.from('8c6332f45150836149741f4be73f34dec482a1395d3a3931bd83e0983a9e985d', 'hex')).buffer;
    return digest(alg, bytes);
  });
  const update = async () => (await show()).available.find(x => x.key === 'orbit')?.updateId;
  for (const change of [{ enabled: false }, { source: { repo_id: 'rep_garden', version: 2 } }]) {
    state.mods[id] = { ...old, featuredKey: undefined, ...change };
    const info = await show();
    assert.equal(info.installed.get(id), 'orbit');
    assert.equal(info.available.some(x => x.key === 'orbit'), false);
  }
  state.mods[id] = old;
  assert.equal(await update(), id);
  for (const change of [{ js: old.js + ' ' }, { css: '' }, { enabled: false }, { name: 'My Garden' },
    { source: { repo_id: 'rep_garden', version: 2 } }, { matches: ['https://example.com/*'] }]) {
    state.mods[id] = { ...old, ...change };
    assert.equal(await update(), undefined);
    await assert.rejects(addFeatured('orbit', tab, id), /saved copy changed/);
    assert.deepEqual(state.mods[id], { ...old, ...change });
  }
  state.mods[id] = old;
  state.mods.other = { ...old, id: 'other' };
  assert.equal(await update(), undefined);
  await assert.rejects(addFeatured('orbit', tab, id), /saved copy changed/);
  delete state.mods.other;
  assert.equal((await addFeatured('orbit', tab, id)).id, id);
  assert.equal(await update(), undefined);
  assert.equal(Object.keys(state.mods).length, 1);
  assert.equal(state.mods[id].js, localFeatured('orbit').js);
  await undoLatest(tab);
  assert.equal(state.mods[id].js, old.js);
  assert.equal(await update(), id);
});
