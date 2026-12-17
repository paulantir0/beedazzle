// Games, game launchers and anti-cheat (desktop/games.mjs) on the DevTools-port path, on every OS:
// an Electron, Chromium or CEF app that is one is listed as refused, never restarted with a
// debugging port, attached to or given a kept launcher, and one enabled before is turned off.
// Linux runs on a fake system in a temp folder; no real process is listed, signalled or started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { gameRefusal, gameIn, gameEngineIn } from '../desktop/games.mjs';
import { refusal } from '../desktop/windows-native/engine/policy.mjs';
import { InstalledApps } from '../desktop/installed.mjs';
import { createAdapter, desktopExec } from '../desktop/host/linux.mjs';

const LAUNCHER = who => `${who} is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.`;
const GAME = (name, product) => `${name} is a game from ${product}. Changing it could get your account banned, so BeeDazzle doesn’t change games.`;

// ---- the rules ----------------------------------------------------------------------------------

test('the same rules and words on macOS and Linux: bundles, bundle IDs, flatpaks, snaps and paths with /', () => {
  const said = (name, exe, identity = '', extra = {}) => gameRefusal({ name, exe, identity, ...extra })?.message ?? null;
  // macOS: by bundle ID, and by the bundle's path.
  assert.equal(said('Steam', '/Applications/Steam.app', 'com.valvesoftware.steam'), LAUNCHER('Steam'));
  assert.equal(said('Steam', '/Applications/Steam.app'), LAUNCHER('Steam'));
  assert.equal(said('Battle.net', '/Applications/Battle.net.app'), LAUNCHER('Battle.net'));
  assert.equal(said('Epic Games Launcher', '/Applications/Epic Games Launcher.app', 'com.epicgames.EpicGamesLauncher'), LAUNCHER('Epic Games Launcher'));
  assert.equal(said('Riot Client', '/Users/Shared/Riot Games/Riot Client.app'), LAUNCHER('Riot Client (Riot Games)'));
  assert.equal(said('Example Game', '/Applications/Example Game.app', 'com.riotgames.Example.Game'), GAME('Example Game', 'Riot Games'));
  assert.equal(said('Example Game', '/Users/Shared/Epic Games/ExampleGame/ExampleGame.app'), GAME('Example Game', 'Epic Games'));
  assert.equal(said('Example Game', '/Users/example/Library/Application Support/Steam/steamapps/common/Example Game/Example Game.app'), GAME('Example Game', 'Steam'));
  // Linux: the program's path, a flatpak ID or a snap name.
  assert.equal(said('Steam', '/home/example/.local/share/Steam/ubuntu12_32/steam'), LAUNCHER('Steam'));
  assert.equal(said('Steam', '/var/lib/flatpak/app/com.valvesoftware.Steam', 'com.valvesoftware.Steam'), LAUNCHER('Steam'));
  assert.equal(said('Steam', '/snap/bin/steam', 'steam'), LAUNCHER('Steam'));
  assert.equal(said('Heroic Games Launcher', '/opt/Heroic/heroic'), LAUNCHER('Heroic Games Launcher'));
  assert.equal(said('Heroic Games Launcher', '/var/lib/flatpak/app/com.heroicgameslauncher.hgl', 'com.heroicgameslauncher.hgl'), LAUNCHER('Heroic Games Launcher'));
  assert.equal(said('itch', '/home/example/.itch/itch'), LAUNCHER('itch'));
  // Anti-cheat and a game engine's own library beside the program, whatever its path.
  assert.match(said('Example Online', '/opt/Example Online/online', '', { files: ['libcef.so', 'easyanticheat_x64.so'] }), /uses anti-cheat \(EasyAntiCheat\)/);
  assert.equal(gameEngineIn(['libcef.so', 'UnityPlayer.so']), 'unityplayer.so');
  assert.equal(gameEngineIn(['libsteam_api.so']), 'libsteam_api.so');
  // Chromium's and Electron's own files are never game signals.
  assert.equal(gameEngineIn(['vulkan-1.dll', 'vk_swiftshader.dll', 'd3dcompiler_47.dll', 'libEGL.dll', 'libGLESv2.dll', 'ffmpeg.dll', 'dxcompiler.dll', 'libvulkan.so.1', 'libcef.so']), null);
  // Not games: ordinary apps whose names only look like it.
  for (const [exe, identity] of [['/Applications/Example Chat.app', 'com.example.chat'], ['/opt/Example Steamworks Tools/tool', ''], ['/usr/bin/steamroller', ''], ['/Applications/Example Origin Labs.app', 'com.example.origin'], ['/opt/Example/itch-notes', '']]) {
    assert.equal(said('Example', exe, identity), null, exe);
  }
  // The native engine says exactly the same (policy.mjs uses these rules).
  const native = refusal({ app: { name: 'Steam', exe: 'C:\\Program Files (x86)\\Steam\\steam.exe', arch: 'x86', framework: 'win32' }, place: {}, seen: {}, probe: null });
  assert.deepEqual(native, gameRefusal({ name: 'Steam', exe: 'C:\\Program Files (x86)\\Steam\\steam.exe' }));
  assert.deepEqual(gameIn({ exe: 'D:/SteamLibrary/steamapps/common/Example Game/Example Game.exe' }), { kind: 'game', product: 'Steam' }, 'forward slashes on Windows too');
});

// ---- installed.mjs, on every OS -----------------------------------------------------------------

// InstalledApps with a fake host: `items` is what the adapter's inventory says for each app.
function installedOver(platform, items, state = { installed: {} }) {
  const calls = [];
  const apps = new InstalledApps({ state, persist: async () => {}, runtime: '', patches: () => [], platform, emit: () => {}, allocate: async () => 40000, free: async () => true, owns: async () => false,
    stat: async () => ({ isFile: () => false, isDirectory: () => true }),
    host: async (name, input) => {
      calls.push([name, input.app ?? null]);
      if (name === 'inventory') return { apps: input.apps.map(app => items[app] || { app, installed: false, path: '', pid: 0 }) };
      if (name === 'launch-installed') return { pid: 500, path: items[input.app].path, resources: items[input.app].path + (platform === 'win32' ? '\\resources\\' : '/resources/') };
      return {};
    },
    endpoint: (app, binding) => ({ app, binding, sync: async () => {}, close: async () => {}, invoke: async () => ({ content: 'ok' }) }) });
  return { apps, calls, state, sent: name => calls.filter(c => c[0] === name).map(c => c[1]) };
}

test('Windows and Linux: enabling a refused app says why, and nothing is quit, relaunched or kept', async () => {
  for (const platform of ['win32', 'linux']) {
    const message = LAUNCHER('Riot Client (Riot Games)'), at = platform === 'win32' ? 'C:\\Program Files\\' : '/opt/';
    const f = installedOver(platform, { 'app:riot-client': { app: 'app:riot-client', installed: true, path: at + 'riot', pid: 77, refused: message }, 'app:example-chat': { app: 'app:example-chat', installed: true, path: at + 'chat', pid: 0 } });
    await assert.rejects(f.apps.enable('app:riot-client'), new RegExp(message.replace(/[.()]/g, '\\$&')));
    assert.deepEqual([f.sent('launch-installed'), f.sent('keep-launcher'), f.state.installed['app:riot-client']?.enabled ?? false], [[], [], false]);
    // An ordinary app still restarts with its port.
    await f.apps.enable('app:example-chat');
    assert.deepEqual(f.sent('launch-installed'), ['app:example-chat']);
  }
});

test('Windows and Linux: an app enabled before it was refused is turned off, its launchers put back, and never restarted', async () => {
  for (const platform of ['win32', 'linux']) {
    const state = { installed: { 'app:steam': { enabled: true, name: 'Steam', binding: { pid: 90, port: 45000, path: '/opt/Steam/steam' } } } };
    const f = installedOver(platform, { 'app:steam': { app: 'app:steam', installed: true, path: '/opt/Steam/steam', pid: 90, refused: LAUNCHER('Steam') } }, state);
    await f.apps.refresh(); await f.apps.refresh();
    assert.equal(state.installed['app:steam'].enabled, false);
    assert.deepEqual([f.sent('forget-launcher'), f.sent('launch-installed'), f.sent('keep-launcher')], [['app:steam'], [], []]);
    assert.deepEqual([f.apps.info['app:steam'].status, f.apps.info['app:steam'].message], ['blocked', LAUNCHER('Steam')]);
    await assert.rejects(f.apps.invoke('app:steam:installed', 'get_page', {}), /Enable the installed app/);
  }
});

test('macOS: a game launcher’s bundle is refused when its engine is enabled, and one enabled before is never relaunched', async () => {
  const STEAM = 'mac:com.valvesoftware.steam', CHAT = 'mac:com.example.chat';
  const items = { [STEAM]: { app: STEAM, installed: true, path: '/Applications/Steam.app', pid: 61 }, [CHAT]: { app: CHAT, installed: true, path: '/Applications/Example Chat.app', pid: 62 } };
  const f = installedOver('darwin', items, { installed: {}, macApps: { [STEAM]: { name: 'Steam', enabled: true }, [CHAT]: { name: 'Example Chat', enabled: true } } });
  await assert.rejects(f.apps.enable(STEAM), /^Error: Steam is a game launcher\./);
  assert.deepEqual(f.sent('launch-installed'), []);
  await f.apps.enable(CHAT);
  assert.deepEqual(f.sent('launch-installed'), [CHAT]);
  // Enabled by an earlier BeeDazzle: the Mac would quit and reopen it with the port on every look.
  const g = installedOver('darwin', items, { installed: { [STEAM]: { enabled: true, binding: { pid: 1, port: 45001, path: '/Applications/Steam.app' } } }, macApps: { [STEAM]: { name: 'Steam', enabled: true } } });
  await g.apps.refresh(); await g.apps.refresh();
  assert.deepEqual([g.sent('launch-installed'), g.sent('forget-launcher'), g.state.installed[STEAM].enabled, g.apps.info[STEAM].message], [[], [], false, LAUNCHER('Steam')]);
});

test('Discord and Notion are never judged as games', async () => {
  const f = installedOver('darwin', { discord: { app: 'discord', installed: true, path: '/Applications/Discord.app', pid: 5 } });
  await f.apps.enable('discord');
  assert.deepEqual(f.sent('launch-installed'), ['discord']);
});

// ---- the Linux adapter --------------------------------------------------------------------------

const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0]);
async function linuxWorld() {
  const R = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bd-games-test-')));
  const p = (...x) => path.join(R, ...x);
  const put = async (file, data = '', mode) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); if (mode) await fs.chmod(file, mode); };
  const app = async (id, name, exe, beside = {}) => {
    await put(exe, ELF, 0o755);
    for (const [file, data] of Object.entries(beside)) await put(path.join(path.dirname(exe), file), data);
    await put(p('usr/share/applications', id + '.desktop'), `[Desktop Entry]\nType=Application\nName=${name}\nExec=${desktopExec([exe])} %U\n`);
  };
  await fs.mkdir(p('bin'), { recursive: true });
  await app('steam', 'Steam', p('opt/Steam/steam'), { 'libcef.so': ELF });
  await app('heroic', 'Heroic Games Launcher', p('opt/Heroic/heroic'), { 'resources/app.asar': 'asar' });
  await app('example-game', 'Example Game', p('home/.local/share/Steam/steamapps/common/Example Game/game'), { 'resources/app.asar': 'asar' });
  await app('example-unity', 'Example Unity', p('opt/Example Unity/unity'), { 'libcef.so': ELF, 'UnityPlayer.so': ELF });
  await app('example-online', 'Example Online', p('opt/Example Online/online'), { 'libcef.so': ELF, 'easyanticheat_x64.so': ELF });
  await app('example-chat', 'Example Chat', p('opt/Example Chat/chat'), { 'resources/app.asar': 'asar', 'libvulkan.so.1': ELF });
  // /proc, with Steam running.
  const PROC = p('proc');
  await put(path.join(PROC, 'stat'), 'cpu 1\nbtime 1700000000\n');
  await put(path.join(PROC, 'net/tcp'), '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n');
  await put(path.join(PROC, '4100/cmdline'), p('opt/Steam/steam') + '\0');
  await put(path.join(PROC, '4100/stat'), `4100 (x) S 1 ${'0 '.repeat(17)}100 0 0`);
  await fs.symlink(p('opt/Steam/steam'), path.join(PROC, '4100/exe'));
  const signals = [], spawned = [];
  let clock = 0; // a launch that went ahead would time out here instead of waiting forever
  const adapter = createAdapter({
    env: { PATH: p('bin'), HOME: p('home'), XDG_DATA_HOME: p('home/.local/share'), XDG_DATA_DIRS: p('usr/share'), XDG_CURRENT_DESKTOP: 'GNOME' }, home: p('home'), proc: PROC, tmp: R,
    snapRoot: p('snap'), flatpakRoots: [p('home/.local/share/flatpak'), p('var/lib/flatpak')], snapdDesktop: p('var/lib/snapd/desktop'), installs: async () => [],
    now: () => clock, sleep: async ms => { clock += ms; }, kill: (pid, signal) => { signals.push([pid, signal]); },
    spawn: (file, args) => { spawned.push([file, ...args]); const child = new EventEmitter(); child.unref = () => {}; return child; },
    run: async file => { throw new Error('unexpected ' + file); },
  });
  return { adapter, p, signals, spawned, done: () => fs.rm(R, { recursive: true, force: true }) };
}

test('Linux: game launchers, games and anti-cheat built on Electron or CEF are listed as refused, never started with a port or kept', async () => {
  const w = await linuxWorld();
  try {
    const apps = await w.adapter.listApps();
    assert.deepEqual(apps.map(a => [a.id, a.engine, a.refused ?? null]), [
      ['app:example-chat', 'electron', null],
      ['app:example-game', 'electron', GAME('Example Game', 'Steam')],
      ['app:example-online', 'chromium', 'Example Online uses anti-cheat (EasyAntiCheat). Changing it could get your account banned, so BeeDazzle doesn’t change games with anti-cheat.'],
      ['app:example-unity', 'chromium', 'Example Unity looks like a game. Changing it could get your account banned, so BeeDazzle doesn’t change games.'],
      ['app:heroic', 'electron', LAUNCHER('Heroic Games Launcher')],
      ['app:steam', 'chromium', LAUNCHER('Steam')],
    ]);
    const inventory = await w.adapter.inventory(['app:steam', 'app:example-chat']);
    assert.deepEqual(inventory.filter(i => i.app.startsWith('app:')).map(i => [i.app, i.pid, i.refused ?? null]), [['app:example-chat', 0, null], ['app:steam', 4100, LAUNCHER('Steam')]]);
    // Steam is running: launch refuses before it is asked to quit, and its launchers are left alone.
    await assert.rejects(w.adapter.launch({ app: 'app:steam', expectedPID: 4100, port: 9555 }), /^Error: Steam is a game launcher\./);
    await assert.rejects(w.adapter.launcher.keep({ app: 'app:steam', port: 9555 }), /game launcher/);
    assert.deepEqual([w.signals, w.spawned], [[], []]);
    await assert.rejects(fs.access(w.p('home/.local/share/applications/steam.desktop')), /ENOENT/, 'no kept copy of its menu entry');
    // Opening a refused app never adds the debugging flags, even with a kept port.
    await w.adapter.focus('app:example-game', { port: 9555 });
    assert.equal(w.spawned.at(-1).some(a => /remote-debugging/.test(a)), false);
    await w.adapter.focus('app:example-chat', { port: 9556 });
    assert.ok(w.spawned.at(-1).includes('--remote-debugging-port=9556'), 'an ordinary app still opens with its port');
  } finally { await w.done(); }
});
