import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { Minecraft, readPreset, gameFolder, GAME_KEY } from '../desktop/host/minecraft.mjs';
import { Hub, hubSha } from '../desktop/host/hub.mjs';

const id = '09af'.repeat(8),
  alt = '485e'.repeat(8),
  now = 150000;
const rules = { 'minecraft.json': '{"format":1,"touch":"gold","arrows":"bees"}' };
const ordinary = { 'mod.json': JSON.stringify({ kind: 'app', app: GAME_KEY }), ...rules };
async function make(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-test-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  let changed = 0;
  const game = new Minecraft({ home, now: () => now, changed: () => ++changed });
  const dir = path.join(game.root, 'worlds', id);
  const file = path.join(dir, 'switches.txt');
  const active = path.join(game.root, 'active.json');
  await fs.mkdir(dir, { recursive: true });
  const beat = (overrides = {}) =>
    fs.writeFile(
      active,
      JSON.stringify({ v: 1, world: id, at: now, blocks: 0, gold: false, bees: false, restoring: false, ...overrides }),
    );
  await beat();
  const read = () => fs.readFile(file, 'utf8');
  return { game, home, file, dir, beat, read, active, changed: () => changed };
}

test('the launcher directory is local to the player on all three systems', () => {
  assert.equal(gameFolder({ platform: 'linux', env: {}, home: '/home/orchard' }), '/home/orchard/.minecraft');
  assert.equal(
    gameFolder({ platform: 'darwin', env: {}, home: '/Users/O' }),
    '/Users/O/Library/Application Support/minecraft',
  );
  assert.equal(gameFolder({ platform: 'win32', env: { APPDATA: 'D:\\Roam' } }), 'D:\\Roam\\.minecraft');
  assert.equal(
    gameFolder({ platform: 'win32', env: {}, home: 'C:\\Users\\O' }),
    'C:\\Users\\O\\AppData\\Roaming\\.minecraft',
  );
  assert.equal(gameFolder({ env: { BEEDAZZLE_MINECRAFT_HOME: os.tmpdir() } }), path.resolve(os.tmpdir()));
});
test('no stale, malformed or path-like world ids reach a write', async (t) => {
  const { game, beat, read, active, changed } = await make(t);
  await game.poll();
  await game.poll();
  assert.equal(changed(), 1);
  for (const bad of [
    { v: 2 },
    { at: now - 4501 },
    { at: now + 4501 },
    { world: '../../my-save' },
    { world: id + 'x' },
    { world: null },
    { world: 'a'.repeat(32) + '\n' },
    { gold: 'true' },
    { blocks: 4097 },
  ]) {
    await beat(bad);
    await assert.rejects(game.target(), /Open a private/);
  }
  await fs.writeFile(active, 'x'.repeat(790));
  await game.poll();
  assert.equal(changed(), 2);
  assert.equal(game.status, null);
  await beat({ world: alt });
  await assert.rejects(game.change({ world: id, rule: 'gold', on: true }), /active world changed/);
  await assert.rejects(read(), { code: 'ENOENT' });
});
test('an interrupted write, folder link or invalid preferred file cannot target another save', async (t) => {
  const { game, dir, file, home, read } = await make(t);
  const go = () => game.change({ world: id, rule: 'gold', on: true });
  await fs.writeFile(file, 'discarded');
  await assert.rejects(go(), /could not be read/);
  assert.equal(await read(), 'discarded');
  await fs.rm(file);
  const outside = path.join(home, 'outside');
  await fs.mkdir(outside);
  if (process.platform !== 'win32') {
    const other = path.join(outside, 's');
    await fs.writeFile(other, 'safe');
    await fs.symlink(other, file);
    await assert.rejects(go(), /invalid/);
    assert.equal(await read(), 'safe');
    await fs.unlink(file);
  }
  await fs.rmdir(dir);
  await fs.symlink(outside, dir, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(go(), /regular Minecraft/);
  await assert.rejects(read(), { code: 'ENOENT' });
});
test('rapid changes survive heartbeat lag, restore disables new gold, and malformed commands are rejected', async (t) => {
  const { game, dir, read } = await make(t);
  const change = (rule, on = true) => game.change({ world: id, rule, on });
  await Promise.all([change('gold'), change('bees')]);
  assert.equal(await read(), 'beedazzle/1\ngold=1\nbees=1\nrestore=0\n');
  await change('restore');
  assert.equal(await read(), 'beedazzle/1\ngold=0\nbees=1\nrestore=1\n');
  await change('gold');
  await change('bees', false);
  assert.equal(await read(), 'beedazzle/1\ngold=1\nbees=0\nrestore=0\n');
  assert.throws(() => change('restore', false));
  assert.throws(() => change('gold', 1));
  assert.throws(() => change('exec'));
  await assert.rejects(game.update(id, { path: true }), /Unknown/);
  assert.deepEqual(await fs.readdir(dir), ['switches.txt']);
});
test('game presets accept only supported switches', () => {
  assert.deepEqual(readPreset(rules), { gold: true, bees: true });
  const turn = (touch, arrows, more = {}) => ({
    'minecraft.json': JSON.stringify({ format: 1, touch, arrows, ...more }),
  });
  assert.deepEqual(readPreset(turn('off', 'bees')), { gold: false, bees: true });
  for (const files of [
    null,
    {},
    turn('off', 'off'),
    turn('gold', 'birds'),
    turn('gold', 'off', { url: '/payload' }),
    { ...rules, 'script.js': 'ignored' },
    { ...ordinary, 'custom.jar': 'extra' },
    { 'minecraft.json': 'x'.repeat(513) },
  ])
    assert.throws(() => readPreset(files));
});
function delivery(game, files = ordinary, sha = hubSha(files)) {
  const hub = new Hub({
    api: 'https://example.invalid',
    account: { token: () => null },
    minecraft: game,
    submit: () => assert.fail('no general installer'),
    fetch: () => assert.fail('no remote server'),
  });
  const repo = {
    id: 'rep_one',
    handle: 'demo',
    slug: 'gold-and-honey',
    app: GAME_KEY,
    kind: 'app',
    name: 'Gold & honey',
  };
  hub.call = async (method, route) => {
    assert.equal(method, 'GET');
    return route.endsWith('/versions/1') ? { version: { n: 1, sha, files } } : { repo };
  };
  const offer = (pin = sha) =>
    hub.offer({ handle: repo.handle, slug: repo.slug, version: 1, sha: pin, source: 'link' });
  return { hub, offer };
}
test('Hub confirmation pins both the exact preset and the world before enabling anything', async (t) => {
  const { game, read, beat } = await make(t);
  const { hub, offer } = delivery(game);
  const o = await offer();
  assert.equal(o.problem, '');
  assert.equal(o.app.id, GAME_KEY);
  await assert.rejects(offer('0'.repeat(64)), /match/);
  await assert.rejects(read(), { code: 'ENOENT' });
  await beat({ world: alt });
  await assert.rejects(hub.accept(o.key), /world changed/);
  await assert.rejects(read(), { code: 'ENOENT' });
  await beat();
  await hub.decline(o.key);
  await assert.rejects(read(), { code: 'ENOENT' });
  const fresh = await offer();
  assert.deepEqual(await hub.accept(fresh.key), { app: GAME_KEY, id: GAME_KEY });
  assert.equal(await read(), 'beedazzle/1\ngold=1\nbees=1\nrestore=0\n');
});
test('Hub fails closed for stale, altered, executable and misrouted offers', async (t) => {
  const { game, read } = await make(t);
  for (const instance of [
    delivery(game, ordinary, '0'.repeat(64)),
    delivery(null),
    delivery(game, { ...ordinary, 'native.js': 'extra' }),
    delivery(game, { ...ordinary, 'mod.json': '{"kind":"app","app":"discord"}' }),
  ]) {
    const o = await instance.offer();
    assert.ok(o.problem);
    await assert.rejects(instance.hub.accept(o.key));
  }
  await assert.rejects(read(), { code: 'ENOENT' });
});
