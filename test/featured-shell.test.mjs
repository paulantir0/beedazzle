import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shell } from '../desktop/host/shell.mjs';
import { MacShell } from '../desktop/host/mac.mjs';
import { CHROME_APP } from '../desktop/browser.mjs';
import { featured } from '../extension/featured/index.mjs';

const spotify = 'app:spotify_spotify';
async function fixture(t, Mac = false) {
  const dataDir = await mkdtemp(join(tmpdir(), 'bd-featured-shell-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const shell = new (Mac ? MacShell : Shell)({
    adapter: { label: Mac ? 'macOS' : 'Linux' }, bundleDir: dataDir, desktopDir: dataDir, dataDir,
    env: { HOME: dataDir }, fetch: async () => { throw Error('No network'); },
  });
  shell.state.companion = 'running';
  shell.listed = [
    { id: spotify, name: 'Spotify', engine: 'chromium' },
    { id: 'discord', name: 'Discord', engine: 'electron' },
    { id: 'app:linear', name: 'Linear', engine: 'electron' },
    { id: 'app:unrelated', name: 'Player', engine: 'electron' },
  ];
  const status = (app, status, extra = {}) => shell.installedStatus([{ app, status, enabled: true, installed: true, ...extra }]);
  const calls = [];
  shell.submit = async m => {
    calls.push(m);
    return { name: featured.find(f => f.key === m.key)?.name, status: 'added' };
  };
  return { shell, calls, status, add: (app, key, extra) => shell.command({ type: 'featured-install', app, key, ...extra }) };
}

test('The production shell shows names only and adds one chosen mod to the exact desktop target', async t => {
  const { shell, status, calls, add } = await fixture(t);
  const cards = shell.view().featured;
  assert.deepEqual(cards.filter(f => f.targets.length).map(f => [f.key, f.targets]),
    [['needle', [spotify]], ['liftoff', ['discord']], ['shuffle', ['app:linear']]]);
  for (const card of cards) assert.deepEqual(Object.keys(card).sort(), ['app', 'description', 'host', 'key', 'name', 'targets']);
  assert.deepEqual(calls, []);
  await assert.rejects(add(spotify, 'needle'), /Set up Spotify/);
  status(spotify, 'ready');
  status('discord', 'closed');
  status('app:linear', 'ready');
  assert.equal((await add(spotify, 'needle')).status, 'added');
  await add('discord', 'liftoff');
  await add('app:linear', 'shuffle');
  assert.deepEqual(calls, [
    { type: 'featured-install', target: spotify, key: 'needle' },
    { type: 'featured-install', target: 'discord:installed', key: 'liftoff' },
    { type: 'featured-install', target: 'app:linear', key: 'shuffle' },
  ]);
});

test('The website option requires the paired browser and only submits a preset key', async t => {
  const { shell, calls, add } = await fixture(t);
  await assert.rejects(add('web', 'needle'), /Connect/);
  shell.state.browserConnected = true;
  for (const change of featured) await add('web', change.key);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls, featured.map(f => ({ type: 'featured-install', target: CHROME_APP, key: f.key })));
  shell.state.runs = [{ app: 'web', panel: true }];
  await assert.rejects(add('web', 'orbit'), /finish/);
  assert.equal(calls.length, 6);
});

test('A stale destination, native-only app, wrong mod, or supplied website or code never reaches the companion', async t => {
  const { shell, calls, status, add } = await fixture(t);
  shell.state.browserConnected = true;
  status(spotify, 'ready');
  for (const extra of [{ matches: ['*://*/*'] }, { css: 'x' }, { js: 'x' }, { target: 'discord' }]) {
    await assert.rejects(add('web', 'needle', extra), /Choose only/);
  }
  for (const key of ['../needle', '__proto__', 'unknown', 45, {}, null]) await assert.rejects(add('web', key), /built-in/);
  for (const app of ['app:unrelated', 'discord', 'app:linear', 'app:nothing']) await assert.rejects(add(app, 'needle'), /Choose/);
  await assert.rejects(add(spotify, 'pollinate'), /Choose/);
  status(spotify, 'connecting');
  await assert.rejects(add(spotify, 'needle'), /connect/);
  status(spotify, 'missing');
  await assert.rejects(add(spotify, 'needle'), /Choose/);
  status(spotify, 'ready', { native: true });
  await assert.rejects(add(spotify, 'needle'), /Choose/);
  status(spotify, 'ready');
  shell.listed[0].refused = 'Unavailable';
  await assert.rejects(add(spotify, 'needle'), /Choose/);
  shell.state.companion = 'stopped';
  await assert.rejects(add('web', 'pollinate'), /starting/);
  assert.deepEqual(calls, []);
});

test('The Mac window requires an installed web frontend, even if Accessibility reports the app as open', async t => {
  const { shell, calls, status, add } = await fixture(t, true);
  const app = 'mac:com.spotify.client';
  shell.macApps = [{ app, name: 'Spotify' }];
  shell.mac.running = [{ id: 'com.spotify.client', name: 'Spotify' }];
  await assert.rejects(add(app, 'needle'), /Choose/);
  status(app, 'ready', { name: 'Spotify' });
  await add(app, 'needle');
  assert.deepEqual(calls, [{ type: 'featured-install', target: app, key: 'needle' }]);
});

test('A second window cannot install over a busy app. Failure releases the destination', async t => {
  const { shell, calls, status, add } = await fixture(t);
  status(spotify, 'ready');
  shell.asking.set(spotify, {});
  await assert.rejects(add(spotify, 'needle'), /finish/);
  shell.asking.clear();
  const submit = shell.submit;
  let release;
  shell.submit = () => new Promise((_, reject) => { release = reject; });
  const first = add(spotify, 'needle');
  assert.deepEqual(shell.view().adding, [spotify]);
  await assert.rejects(add(spotify, 'needle'), /finish/);
  release(Error('App closed'));
  await assert.rejects(first, /App closed/);
  assert.deepEqual(shell.view().adding, []);
  shell.submit = submit;
  await add(spotify, 'needle');
  assert.equal(calls.length, 1);
});

test('A saved stock change uses normal switches and deletion and cannot be re-published from the window', async t => {
  const { shell, calls, status } = await fixture(t);
  status(spotify, 'ready', { mods: [{ id: 's1', name: 'Record room', featuredKey: 'needle', js: 'omitted' }] });
  const [change] = shell.view().mods[spotify];
  assert.equal(change.featuredKey, 'needle');
  assert.equal(change.js, undefined);
  await assert.rejects(shell.command({ type: 'hub-share', app: spotify, id: change.id }), /Built-in/);
  for (const on of [false, true]) await shell.command({ type: 'toggle-mod', app: spotify, id: change.id, on });
  await shell.command({ type: 'delete-mod', app: spotify, id: change.id });
  assert.deepEqual(calls, [
    { type: 'mod', target: spotify, name: 'toggle_mod', id: 's1', enabled: false },
    { type: 'mod', target: spotify, name: 'toggle_mod', id: 's1', enabled: true },
    { type: 'mod', target: spotify, name: 'delete_mod', id: 's1' },
  ]);
});
