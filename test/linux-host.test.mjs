// The Linux/Windows shell (desktop/host) and the Linux adapter, on fakes: no real process is
// signalled or started, and nothing outside a temp folder is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createAdapter, desktopExec, pngSize } from '../desktop/host/linux.mjs';
import { Shell, initialState, uploadName, codexModels, CHROME_STORE } from '../desktop/host/shell.mjs';
import { launchSpec } from '../desktop/agents.mjs';
import { createUiServer } from '../desktop/host/ui-server.mjs';
import { parseListeners, verifyProcListeners, decodeAddress, parsePeerUid, procPeerUid } from '../desktop/listeners.mjs';
import { defaultDataDir } from '../desktop/paths.mjs';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'bd-linux-test-'));

test('data folders follow each platform and BEEDAZZLE_DATA_DIR', () => {
  assert.equal(defaultDataDir({ platform: 'linux', env: {}, home: '/home/a' }), '/home/a/.local/share/beedazzle');
  assert.equal(defaultDataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/x' }, home: '/home/a' }), '/x/beedazzle');
  assert.equal(defaultDataDir({ platform: 'linux', env: { XDG_DATA_HOME: 'relative' }, home: '/home/a' }), '/home/a/.local/share/beedazzle');
  assert.equal(defaultDataDir({ platform: 'darwin', env: {}, home: '/Users/a' }), '/Users/a/Library/Application Support/BeeDazzle');
  assert.equal(defaultDataDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, home: 'C:\\Users\\a' }), 'C:\\Users\\a\\AppData\\Roaming\\BeeDazzle');
  assert.equal(defaultDataDir({ platform: 'linux', env: { BEEDAZZLE_DATA_DIR: '/d' }, home: '/h' }), '/d');
});

test('the Linux listener check accepts only loopback sockets that the app owns', () => {
  assert.equal(decodeAddress('0100007F'), '127.0.0.1');
  assert.equal(decodeAddress('00000000000000000000000001000000'), '::1');
  assert.equal(decodeAddress('0000000000000000FFFF00000100007F'), '::ffff:127.0.0.1');
  const head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
  const v4 = head + '   0: 0100007F:23C3 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0000000000000000 100 0 0 10 0\n'
    + '   1: 0100007F:23C3 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 999 1 0000000000000000 100 0 0 10 0\n';
  const listeners = parseListeners([v4, ''], 9155);
  assert.deepEqual(listeners, [{ address: '127.0.0.1', inode: '111' }]);
  assert.equal(verifyProcListeners(listeners, new Set(['111'])), true);
  assert.equal(verifyProcListeners(listeners, new Set(['222'])), false, 'someone else’s socket');
  const any = parseListeners([head + '   0: 00000000:23C3 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1\n'], 9155);
  assert.equal(verifyProcListeners(any, new Set(['111'])), false, 'all-interfaces bind');
  assert.equal(verifyProcListeners([], new Set()), false);
});

test('desktop entries quote Exec arguments by the spec', () => {
  assert.equal(desktopExec(['/opt/Bee Dazzle/BeeDazzle', '--background']), '"/opt/Bee Dazzle/BeeDazzle" "--background"');
  assert.equal(desktopExec(['/a/$x`y"z\\w%']), '"/a/\\\\$x\\\\`y\\\\"z\\\\\\\\w%%"');
  assert.throws(() => desktopExec(['/a\nb']));
});

test('png size comes from the IHDR chunk', () => {
  const png = Buffer.alloc(33); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png); png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'ascii');
  png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20);
  assert.deepEqual(pngSize(png), { width: 640, height: 480 });
  assert.equal(pngSize(Buffer.from('not a png')), null);
});

// A fake /proc and a fake Discord install around it.
function fakeSystem() {
  const procs = new Map(); let clock = 0; const signals = []; const spawned = [];
  const add = (pid, exe, cmdline, start = 100) => procs.set(pid, { exe, cmdline, start });
  const fs = {
    readdir: async dir => { if (dir === '/proc') return ['self', ...[...procs.keys()].map(String)]; throw Object.assign(new Error('no'), { code: 'ENOENT' }); },
    readFile: async file => {
      if (file === '/proc/stat') return 'cpu 1\nbtime 1700000000\n';
      const m = /^\/proc\/(\d+)\/(cmdline|stat)$/.exec(file);
      const p = m && procs.get(Number(m[1]));
      if (!p) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return m[2] === 'cmdline' ? p.cmdline : `${m[1]} (Discord) S ${'0 '.repeat(18)}${p.start} 0 0`;
    },
    readlink: async file => { const p = procs.get(Number(/^\/proc\/(\d+)\/exe$/.exec(file)?.[1])); if (!p) throw new Error('gone'); return p.exe; },
    access: async () => { throw new Error('no'); },
  };
  const install = { kind: 'snap', id: '/snap/bin/discord', command: ['/snap/bin/discord'], resources: '/nope', owns: async exe => /^\/snap\/discord\/[^/]+\/usr\/share\/discord\/Discord$/.test(exe) };
  return { procs, add, signals, spawned, fs, install, now: () => clock, sleep: async ms => { clock += ms; },
    spawn: (file, args) => { spawned.push([file, ...args]); const child = new EventEmitter(); child.unref = () => {}; return child; },
    kill: (pid, signal) => { signals.push([pid, signal]); } };
}
const EXE = '/snap/discord/320/usr/share/discord/Discord';

test('the main Discord process is found even with a rewritten, space-joined process title', async () => {
  const sys = fakeSystem();
  sys.add(500, EXE, `${EXE} --use-tray-icon --no-sandbox --url --\0`);
  sys.add(501, EXE, `${EXE} --type=zygote --no-sandbox\0`);
  sys.add(502, '/usr/bin/vim', 'vim\0Discord-notes.md\0');
  const a = createAdapter({ fs: sys.fs, kill: sys.kill, spawn: sys.spawn, now: sys.now, sleep: sys.sleep, installs: async app => app === 'discord' ? [sys.install] : [] });
  assert.deepEqual(await a.inventory(['mac:com.example']), [
    { app: 'discord', installed: true, path: '/snap/bin/discord', pid: 500 },
    { app: 'mac:com.example', installed: false, path: '', pid: 0 },
    { app: 'notion', installed: false, path: '', pid: 0 },
  ]);
  const meta = await a.metadata('discord');
  assert.equal(meta.pid, 500); assert.equal(meta.runtime, 'electron'); assert.equal(meta.accessibility, false);
  assert.equal(meta.startedAt, 1700000000 * 1000 + 1000);
  await assert.rejects(a.metadata('slack'), /Unknown app/);
});

test('enabling asks Discord to quit with SIGTERM, never SIGKILL, and finds the relaunched process by its port', async () => {
  const sys = fakeSystem();
  sys.add(500, EXE, `${EXE} --use-tray-icon\0`);
  sys.kill = (pid, signal) => { sys.signals.push([pid, signal]); sys.procs.delete(pid); };
  sys.spawn = (file, args) => { sys.spawned.push([file, ...args]); sys.add(777, EXE, `${EXE} --use-tray-icon ${args.join(' ')}\0`, 300); const c = new EventEmitter(); c.unref = () => {}; return c; };
  const a = createAdapter({ fs: sys.fs, kill: (...x) => sys.kill(...x), spawn: (...x) => sys.spawn(...x), now: sys.now, sleep: sys.sleep, installs: async () => [sys.install] });
  await assert.rejects(a.launch({ app: 'discord', expectedPID: 499, port: 9555 }), /restarted while connecting/);
  assert.deepEqual(sys.signals, []);
  const result = await a.launch({ app: 'discord', expectedPID: 500, port: 9555 });
  assert.deepEqual(result, { pid: 777, path: '/snap/bin/discord' });
  assert.deepEqual(sys.signals, [[500, 'SIGTERM']]);
  assert.deepEqual(sys.spawned, [['/snap/bin/discord', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9555']]);
});

test('an app that stays open is reported, not force-quit', async () => {
  const sys = fakeSystem();
  sys.add(500, EXE, `${EXE}\0`);
  const a = createAdapter({ fs: sys.fs, kill: sys.kill, spawn: sys.spawn, now: sys.now, sleep: sys.sleep, installs: async () => [sys.install] });
  await assert.rejects(a.launch({ app: 'discord', expectedPID: 500, port: 9555 }), /still open.*never force-quits/);
  assert.deepEqual(sys.signals, [[500, 'SIGTERM']]);
  assert.deepEqual(sys.spawned, []);
});

test('a relaunch that never shows its port times out without matching a process started without the flag', async () => {
  const sys = fakeSystem();
  const a = createAdapter({ fs: sys.fs, kill: sys.kill, spawn: (...x) => { sys.add(800, EXE, `${EXE} --remote-debugging-port=95550\0`); return sys.spawn(...x); }, now: sys.now, sleep: sys.sleep, installs: async app => app === 'discord' ? [sys.install] : [] });
  await assert.rejects(a.launch({ app: 'discord', expectedPID: 0, port: 9555 }), /did not start/);
  await assert.rejects(a.launch({ app: 'notion', expectedPID: 0, port: 9555 }), /no official Linux app/);
  await assert.rejects(a.launch({ app: 'discord', expectedPID: 0, port: 80 }), /Install the app first/);
});

test('autostart writes and removes an XDG autostart entry', async () => {
  const home = await tmp();
  try {
    const a = createAdapter({ home, env: {} });
    assert.equal(await a.autostart.enabled(), false);
    await a.autostart.set(true, { command: '/opt/Bee Dazzle/BeeDazzle', args: ['--background'], icon: '/opt/Bee Dazzle/beedazzle.png' });
    const entry = await fs.readFile(path.join(home, '.config/autostart/beedazzle.desktop'), 'utf8');
    assert.match(entry, /^Exec="\/opt\/Bee Dazzle\/BeeDazzle" "--background"$/m);
    assert.match(entry, /^Type=Application$/m);
    assert.equal(await a.autostart.enabled(), true);
    await assert.rejects(a.autostart.set(true, { command: 'relative/path' }));
    await a.autostart.set(false);
    assert.equal(await a.autostart.enabled(), false);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test('previews pass small PNGs through and clean their temp folder', async () => {
  const dir = await tmp();
  try {
    const png = Buffer.alloc(33); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png); png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(10, 16); png.writeUInt32BE(20, 20);
    const a = createAdapter({ tmp: dir, env: { PATH: '' } });
    assert.deepEqual(await a.preview({ data: png.toString('base64'), mime: 'image/png' }), { image: png.toString('base64'), width: 10, height: 20 });
    await assert.rejects(a.preview({ data: Buffer.from('%PDF-1.4').toString('base64'), mime: 'application/pdf' }), /pdftotext/);
    await assert.rejects(a.preview({ data: 'AAAA', mime: 'application/zip' }), /unavailable/);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ---- the shell and its window server ----
function fakeAdapter(calls = []) {
  return { os: 'linux', label: 'Linux', downloads: { discord: 'https://discord.com/download', notion: null }, agentPath: async () => ['/extra/bin'],
    inventory: async apps => { calls.push(['inventory', apps]); return [{ app: 'discord', installed: true, path: '/d', pid: 1 }]; },
    metadata: async app => { calls.push(['metadata', app]); return { bundleID: app }; },
    launch: async input => { calls.push(['launch', input]); return { pid: 2, path: '/d' }; },
    focus: async app => { calls.push(['focus', app]); }, preview: async () => ({ image: 'x', width: 1, height: 1 }),
    autostart: { on: false, async enabled() { return this.on; }, async set(on, launcher) { calls.push(['autostart', on, launcher]); this.on = on; } },
    openWindow: async url => calls.push(['openWindow', url]), openExternal: async url => calls.push(['openExternal', url]), reveal: async dir => calls.push(['reveal', dir]), openInChrome: async url => calls.push(['openInChrome', url]) };
}
function fakeCompanion() {
  const sent = [];
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.stdin.on('data', b => { for (const line of String(b).split('\n').filter(Boolean)) sent.push(JSON.parse(line)); });
  child.kill = () => child.emit('exit', 0);
  child.stdin.on('finish', () => setImmediate(() => child.emit('exit', 0)));
  return { child, sent, emit: m => child.stdout.write(JSON.stringify(m) + '\n') };
}
const tick = () => new Promise(r => setTimeout(r, 20));

// The messages of an app's newest chat.
const said = (shell, app) => shell.newestChat(app)?.messages || [];
async function shellFixture(extra = {}, dir = null, env = {}) {
  const dataDir = dir || await tmp(), calls = [], companion = fakeCompanion();
  let spawnArgs;
  const shell = new Shell({ adapter: { ...fakeAdapter(calls), ...extra }, desktopDir: '/b/desktop', bundleDir: '/b', dataDir, env: { PATH: '/usr/bin', ...env }, launcher: { command: '/b/BeeDazzle', args: ['--background'] },
    spawn: (...a) => { spawnArgs = a; return companion.child; }, onQuit: async () => calls.push(['quit']) });
  await shell.start();
  return { shell, calls, companion, dataDir, spawnArgs: () => spawnArgs };
}

test('the shell starts the companion with agent folders on PATH and answers host requests through the adapter', async () => {
  const { shell, calls, companion, dataDir, spawnArgs } = await shellFixture();
  try {
    const [node, argv, opts] = spawnArgs();
    assert.equal(node, process.execPath); assert.deepEqual(argv, ['/b/desktop/companion.mjs']);
    assert.equal(opts.env.PATH, ['/usr/bin', '/extra/bin'].join(path.delimiter));
    companion.emit({ type: 'host', id: 'h1', name: 'inventory', input: { apps: ['discord', 'notion'] } });
    companion.emit({ type: 'host', id: 'h2', name: 'launch-installed', input: { app: 'discord', expectedPID: 1, port: 9333 } });
    companion.emit({ type: 'host', id: 'h3', name: 'mac-panel', input: {} });
    companion.emit({ type: 'host', id: 'h4', name: 'mac-sync', input: {} });
    companion.emit({ type: 'native', id: 'n1', target: 'discord:demo', name: 'x', input: {} });
    await tick();
    const reply = id => companion.sent.find(m => m.id === id);
    assert.deepEqual(reply('h1').result.apps[0].app, 'discord');
    assert.deepEqual(reply('h2').result, { pid: 2, path: '/d' });
    assert.match(reply('h3').error, /Mac app only/);
    assert.deepEqual(reply('h4').result, { ok: true });
    assert.equal(reply('n1').result.isError, true);
    assert.deepEqual(calls.find(c => c[0] === 'launch'), ['launch', { app: 'discord', expectedPID: 1, port: 9333 }]);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('the shell validates everything the window asks for', async () => {
  const { shell, calls, companion, dataDir } = await shellFixture();
  try {
    await assert.rejects(shell.command({ type: 'enable-app', app: 'mac:com.apple.Notes' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'enable-app', app: 'app:never-listed' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'undo', app: 'discord:demo' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'select-agent', name: 'gpt' }), /Unknown agent/);
    await assert.rejects(shell.command({ type: 'select-agent', name: 'claude', model: 'gpt-4o' }), /Unknown model/);
    await assert.rejects(shell.command({ type: 'ask', app: 'mac:com.apple.Notes', text: 'x' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'dictation-start' }), /Sign in/);
    await assert.rejects(shell.command({ type: 'approve-pair', id: 'p1' }), /ended/);
    await assert.rejects(shell.command({ type: 'open-link', link: 'https://evil.example' }), /Unknown link/);
    await assert.rejects(shell.command({ type: 'create-connection', name: ' ' }), /Name the agent/);
    await assert.rejects(shell.command({ type: 'export-connection', id: '../x' }), /Unknown item/);
    await assert.rejects(shell.command({ type: 'ask', app: 'discord', text: 'x', uploads: ['missing'] }), /Attach the file again/);
    await assert.rejects(shell.command({ type: 'shell', cmd: 'rm' }), /Unknown command/);
    companion.emit({ type: 'pair', id: 'p1', code: '123456', origin: 'chrome-extension://abc' }); await tick();
    await shell.command({ type: 'approve-pair', id: 'p1' });
    await shell.command({ type: 'create-connection', name: 'Cursor' });
    await shell.command({ type: 'open-link', link: 'discord' });
    await shell.command({ type: 'open-extension-store' });
    assert.deepEqual(calls.find(c => c[0] === 'openInChrome'), ['openInChrome', CHROME_STORE], 'the window opens the store listing in Chrome');
    assert.match(CHROME_STORE, /^https:\/\/chromewebstore\.google\.com\/detail\/beedazzle\/[a-p]{32}$/);
    await shell.command({ type: 'autostart', on: true });
    assert.equal(shell.state.autostart, true);
    assert.deepEqual(companion.sent.filter(m => m.type !== 'host-result').map(m => m.type), ['approve-pair', 'create-connection']);
    assert.equal(companion.sent.find(m => m.type === 'create-connection').macos, false);
    assert.equal(companion.sent.find(m => m.type === 'create-connection').apps, true);
    assert.deepEqual(calls.find(c => c[0] === 'openExternal'), ['openExternal', 'https://discord.com/download']);
    assert.deepEqual(calls.find(c => c[0] === 'autostart'), ['autostart', true, { command: '/b/BeeDazzle', args: ['--background'] }]);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('requests carry uploaded files by path and the files are removed once the companion answers', async () => {
  const { shell, companion, dataDir } = await shellFixture();
  try {
    const file = await shell.upload('../../secret.png', Buffer.from('png'));
    assert.equal(file.name, 'secret.png');
    const pending = shell.command({ type: 'ask', app: 'discord', text: 'Make it blue', uploads: [file.id] });
    await tick();
    const ask = companion.sent.find(m => m.type === 'ask');
    assert.equal(ask.target, 'discord:installed'); assert.equal(ask.text, 'Make it blue');
    assert.equal(ask.files.length, 1); assert.ok(ask.files[0].startsWith(path.join(dataDir, 'uploads')));
    assert.equal(await fs.readFile(ask.files[0], 'utf8'), 'png');
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
    await assert.rejects(fs.access(ask.files[0]));
    assert.deepEqual(said(shell, 'discord').at(-1).files, ['secret.png']);
    companion.emit({ type: 'reply', target: 'discord:installed', text: 'Blue now.' }); await tick();
    // A refusal after the request shows in the conversation, where it was asked.
    const failing = shell.command({ type: 'ask', app: 'discord', text: 'again' }); await tick();
    companion.emit({ type: 'request-result', id: companion.sent.filter(m => m.type === 'ask')[1].requestID, error: 'Sign in to Claude Code or Codex' });
    await failing;
    assert.deepEqual(said(shell, 'discord').slice(-2).map(m => [m.role, m.text]), [['you', 'again'], ['error', 'Sign in to Claude Code or Codex']]);
    assert.deepEqual(shell.view().runs, []);
    await assert.rejects(shell.upload('big', Buffer.alloc(10 * 1024 * 1024 + 1)), /10 MB/);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('upload names are safe on Windows too: no device names, no trailing dots or spaces', () => {
  const cases = { 'CON.txt': '_CON.txt', nul: '_nul', 'com1': '_com1', 'LPT9.log': '_LPT9.log', 'aux .tar.gz': '_aux .tar.gz', 'COM¹': '_COM¹', 'conout$': '_conout$',
    'console.txt': 'console.txt', 'COM10.txt': 'COM10.txt', 'connect': 'connect', 'report. ': 'report', 'notes...': 'notes', '  .hidden': 'hidden',
    '../../secret.png': 'secret.png', 'a:b*c?.png': 'abc.png', '...': 'Attachment', '': 'Attachment', ['x'.repeat(300)]: 'x'.repeat(150), ['x'.repeat(300) + '.png']: 'x'.repeat(146) + '.png' };
  for (const [input, output] of Object.entries(cases)) assert.equal(uploadName(input), output, JSON.stringify(input));
  assert.equal(uploadName(undefined), 'Attachment');
  // Linux counts bytes: long names in other scripts or with emoji are cut between whole characters.
  for (const long of ['\u65e5\u672c\u8a9e'.repeat(40) + '.png', '\u{1F600}'.repeat(60), 'a\uD800b'.repeat(80)]) {
    const name = uploadName(long);
    assert.ok(Buffer.byteLength(name) <= 150 && name.isWellFormed(), JSON.stringify(name));
    if (long.endsWith('.png')) assert.ok(name.endsWith('.png'));
  }
});

test('attached files are freed when removed, when a request is refused, and never while one is being sent', async () => {
  const { shell, companion, dataDir } = await shellFixture();
  const exists = p => fs.access(p).then(() => true, () => false);
  try {
    // Removing a chip frees the slot and the file.
    const a = await shell.upload('a.txt', Buffer.from('a'));
    const aPath = shell.uploads.get(a.id).path;
    await shell.command({ type: 'drop-upload', id: a.id });
    assert.equal(shell.uploads.size, 0); assert.equal(await exists(aPath), false);
    await shell.command({ type: 'drop-upload', id: a.id }); // already gone: nothing to do
    for (const id of ['../x', 'a'.repeat(36), 42, undefined]) await assert.rejects(shell.command({ type: 'drop-upload', id }), /Unknown item/);
    // 24 slots, and removing one makes room again.
    const many = []; for (let i = 0; i < 24; i++) many.push(await shell.upload(`f${i}`, Buffer.from('x')));
    await assert.rejects(shell.upload('one more', Buffer.from('x')), /Send or remove/);
    await shell.command({ type: 'drop-upload', id: many[0].id });
    many.push(await shell.upload('one more', Buffer.from('x')));
    for (const f of many.slice(1)) await shell.command({ type: 'drop-upload', id: f.id });
    assert.equal(shell.uploads.size, 0);
    // A refused request (the window clears its chips) frees its files too.
    const b = await shell.upload('b.txt', Buffer.from('b'));
    await assert.rejects(shell.command({ type: 'ask', app: 'discord', text: '   ', uploads: [b.id] }), /Write a request/);
    const c = await shell.upload('c.txt', Buffer.from('c'));
    await assert.rejects(shell.command({ type: 'ask', app: 'mac:com.example', text: 'x', uploads: [c.id] }), /Choose an app/);
    assert.equal(shell.uploads.size, 0);
    // While a request is being sent, neither a second ask with the same file nor a removal frees it.
    const d = await shell.upload('d.txt', Buffer.from('d'));
    const dPath = shell.uploads.get(d.id).path;
    const pending = shell.command({ type: 'ask', app: 'notion', text: 'first', uploads: [d.id] });
    await tick();
    await assert.rejects(shell.command({ type: 'ask', app: 'notion', text: 'twice', uploads: [d.id] }), /still working/);
    await shell.command({ type: 'drop-upload', id: d.id });
    assert.equal(await exists(dPath), true, 'the companion can still read it');
    const ask = companion.sent.find(m => m.type === 'ask' && m.text === 'first');
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
    assert.equal(await exists(dPath), false); assert.equal(shell.uploads.size, 0); assert.equal(shell.sending.size, 0);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('a window page that is gone (closed or reloaded) frees the files it attached', async () => {
  const { shell, companion, dataDir } = await shellFixture();
  try {
    const mine = await shell.upload('a.txt', Buffer.from('a'), 'page-1');
    const other = await shell.upload('b.txt', Buffer.from('b'), 'page-2');
    const sending = await shell.upload('c.txt', Buffer.from('c'), 'page-1');
    const pending = shell.command({ type: 'ask', app: 'discord', text: 'go', uploads: [sending.id] });
    await tick();
    await shell.releaseUploads('page-1');
    assert.deepEqual([...shell.uploads.keys()].sort(), [other.id, sending.id].sort(), 'only page-1, and not what it is sending');
    assert.ok(!shell.uploads.has(mine.id));
    await shell.releaseUploads(null); assert.equal(shell.uploads.size, 2);
    companion.emit({ type: 'request-result', id: companion.sent.find(m => m.type === 'ask').requestID }); await pending;
    assert.deepEqual([...shell.uploads.keys()], [other.id]);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('the window server frees a page\'s files once its last stream has been gone for a while', async () => {
  const released = [], uploads = [];
  const shell = { subscribe: write => { write('{}\n'); return () => {}; }, command: async () => {}, upload: async (name, b, owner) => { uploads.push(owner); return { id: 'u' }; }, releaseUploads: async id => { released.push(id); }, openWindow: async () => {}, quit: () => {} };
  const ui = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: {}, releaseDelay: 40 });
  await ui.listen();
  const base = `http://127.0.0.1:${ui.port}`;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    const { session } = await (await fetch(base + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(ui.link()).hash.slice(1) }) })).json();
    const auth = { 'x-beedazzle-session': session };
    const A = '0b9e5e0e-4c4f-4f0a-9f43-2a6c3c1d2e01', B = '7d1f2c3a-5b6e-4a7d-8c9e-0f1a2b3c4d5e';
    const open = async id => { const controller = new AbortController(); const r = await fetch(`${base}/api/events?page=${id}`, { headers: auth, signal: controller.signal }); const reader = r.body.getReader(); await reader.read(); return () => controller.abort(); };
    const upload = id => fetch(`${base}/api/upload?page=${id}&name=a.txt`, { method: 'POST', headers: { ...auth, 'content-type': 'application/octet-stream' }, body: 'x' });
    // Two streams for page A (a quick reconnect overlaps): released only after both are gone, once.
    const closeA1 = await open(A), closeA2 = await open(A);
    assert.equal((await upload(A)).status, 200); assert.deepEqual(uploads, [A]);
    closeA1(); await wait(80); assert.deepEqual(released, []);
    closeA2(); await wait(10); assert.deepEqual(released, [], 'not at once');
    const closeA3 = await open(A); await wait(80); assert.deepEqual(released, [], 'a reconnect within the delay keeps them');
    closeA3(); await wait(100); assert.deepEqual(released, [A]);
    // A page that uploads but never opens its stream is released too; a bad page id is just not tracked.
    assert.equal((await upload(B)).status, 200); await wait(100); assert.deepEqual(released, [A, B]);
    assert.equal((await fetch(`${base}/api/upload?page=../x&name=a.txt`, { method: 'POST', headers: { ...auth, 'content-type': 'application/octet-stream' }, body: 'x' })).status, 200);
    assert.equal(uploads.at(-1), null);
  } finally { await ui.close(); }
});

test('companion state reaches the window without secrets it should not show', async () => {
  const { shell, companion, dataDir } = await shellFixture();
  try {
    const lines = []; shell.subscribe(l => lines.push(JSON.parse(l)));
    companion.emit({ type: 'status', agents: [{ name: 'claude', binary: '/home/a/.local/bin/claude', launcher: ['x'], installed: true, ready: true, plan: 'max' }], selectedAgent: 'claude', busy: false, browserConnected: true });
    companion.emit({ type: 'installed-status', apps: [{ app: 'discord', status: 'ready', message: 'Connected', installed: true, enabled: true, changes: 2 }, { app: 'mac:com.apple.Notes', status: 'ready' }] });
    companion.emit({ type: 'reply', target: 'discord:installed', text: '<img src=x onerror=alert(1)>' });
    companion.emit({ type: 'pair', id: 'p1', code: '123456', origin: 'chrome-extension://abc' });
    await tick();
    const last = lines.at(-1);
    assert.deepEqual(last.agents.map(({ models, ...a }) => a), [{ name: 'claude', installed: true, ready: true, label: 'Claude Code' }]);
    assert.deepEqual(last.agents[0].models.map(m => m.id), ['opus', 'sonnet', 'haiku']);
    assert.equal(last.selectedModel.claude, 'opus');
    assert.deepEqual(last.apps.filter(a => a.group === 'ready').map(a => [a.id, a.state, a.changes]), [['discord', 'ready', 2]]);
    assert.ok(!last.apps.some(a => a.id.startsWith('mac:')));
    assert.deepEqual(last.messages[last.chats.discord[0].id].map(m => [m.role, m.text]), [['note', '<img src=x onerror=alert(1)>']]);
    assert.deepEqual(last.pairing, { id: 'p1', code: '123456' });
    assert.ok(!JSON.stringify(last).includes('.local/bin/claude'));
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

const LISTED = [
  { id: 'discord', name: 'Discord', icon: 'data:image/png;base64,AAAA', engine: 'electron', path: '/d', running: true },
  { id: 'app:slack', name: 'Slack', icon: 'javascript:alert(1)', engine: 'electron', path: '/s', running: false },
  { id: 'app:gimp', name: 'GIMP', icon: null, engine: null, path: '/g', running: false },
  { id: 'app:google-chrome', name: 'Google Chrome', icon: null, engine: 'chromium', path: '/c', running: true },
  { id: 'not an id', name: 'Bad' },
];
test('every app on the computer is listed: web-built ones can be changed, browsers go through the extension', async () => {
  // A game launcher built on CEF: refused by the adapter (desktop/games.mjs), so listed with why.
  const steam = { id: 'app:steam', name: 'Steam', icon: null, engine: 'chromium', path: '/st', running: false, refused: 'Steam is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.' };
  const { shell, companion, dataDir } = await shellFixture({ listApps: async () => [...LISTED, steam] });
  try {
    companion.emit({ type: 'status', agents: [], busy: false, browserConnected: false });
    companion.emit({ type: 'installed-status', apps: [{ app: 'discord', status: 'ready', installed: true, enabled: true, changes: 1, mods: [] }, { app: 'app:old', name: 'Old App', status: 'missing', enabled: true, changes: 3, mods: [] }] });
    await tick();
    const apps = shell.view().apps;
    assert.deepEqual(apps.map(a => [a.id, a.group, a.state]), [
      ['discord', 'ready', 'ready'], ['app:old', 'ready', 'missing'], ['app:slack', 'ready', 'enable'], ['web', 'web', 'enable'],
      ['app:gimp', 'other', 'unsupported'], ['app:google-chrome', 'other', 'unsupported'], ['app:steam', 'other', 'unsupported']]);
    assert.equal(apps.find(a => a.id === 'app:steam').note, steam.refused);
    assert.equal(apps[0].icon, 'data:image/png;base64,AAAA');
    assert.equal(apps.find(a => a.id === 'app:slack').icon, null, 'only image data URLs are passed on');
    assert.equal(apps.find(a => a.id === 'app:google-chrome').note, 'Use Websites in Chrome');
    await shell.command({ type: 'enable-app', app: 'app:slack' });
    assert.deepEqual(companion.sent.find(m => m.type === 'enable-app'), { type: 'enable-app', app: 'app:slack', name: 'Slack' });
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('a request: the chosen model goes along, progress shows as working, the answer and its changes join the conversation', async () => {
  const { shell, companion, dataDir } = await shellFixture({ listApps: async () => LISTED });
  try {
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    companion.emit({ type: 'installed-status', apps: [{ app: 'app:slack', status: 'ready', enabled: true, changes: 0, mods: [{ id: 'm0', name: 'Old', updatedAt: 1 }] }] });
    await tick();
    await shell.command({ type: 'select-agent', name: 'claude', model: 'opus' });
    assert.equal(shell.view().selectedModel.claude, 'opus');
    const pending = shell.command({ type: 'ask', app: 'app:slack', text: 'Hide huddles' }); await tick();
    const ask = companion.sent.find(m => m.type === 'ask');
    // Thinking defaults to High when nothing was picked.
    assert.deepEqual([ask.target, ask.agent, ask.model, ask.effort], ['app:slack', 'claude', 'opus', 'high']);
    assert.deepEqual(shell.view().runs.map(r => [r.app, r.text]), [['app:slack', 'Starting Claude Code']]);
    assert.deepEqual(shell.view().runs[0].handoff, { agent: 'Claude Code', model: 'Opus 5.5', effort: 'High' });
    // Another app's request can go at the same time; the same app's can't.
    await assert.rejects(shell.command({ type: 'ask', app: 'app:slack', text: 'And this' }), /still working/);
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
    // The companion's own clock is dropped from the text; its steps come through, kept to plain fields.
    const step = { what: 'Looked for things on Slack’s screen', detail: '.huddle', ok: true, ms: 40, secret: 'x' };
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: true, runs: [{ id: 'run-1', kind: 'native', target: 'app:slack', started: 1000, progress: { target: 'app:slack', text: 'Reading the page · 2s', elapsed_seconds: 2, steps: [step, { what: 'Looked inside Slack', ok: null, ms: 0 }] } }, { id: 'run-2', kind: 'browser', target: 'browser:7:https://www.example.com', chat: 'chat-x', origin: 'https://www.example.com', started: 2000, progress: { text: 'Thinking' } }] });
    await tick();
    // Every request working now is listed: this window's, and a Chrome panel chat's on its own site.
    assert.deepEqual(shell.view().runs.map(r => [r.id, r.app, r.text, r.since, r.site, r.panel]), [['run-1', 'app:slack', 'Reading the page', 1000, undefined, undefined], ['run-2', 'web', 'Thinking', 2000, 'example.com', true]]);
    assert.deepEqual(shell.view().runs[0].handoff, { agent: 'Claude Code', model: 'Opus 5.5', effort: 'High' });
    assert.equal(shell.view().runs[1].handoff, undefined);
    assert.deepEqual(shell.view().runs[0].steps, [{ what: 'Looked for things on Slack’s screen', detail: '.huddle', ok: true, ms: 40 }, { what: 'Looked inside Slack', ok: null, ms: 0 }]);
    // The saved change can land before the answer; it still shows after it.
    companion.emit({ type: 'installed-status', apps: [{ app: 'app:slack', status: 'ready', enabled: true, changes: 1, mods: [{ id: 'm0', name: 'Old', updatedAt: 1 }, { id: 'm1', name: 'Hide Huddles', description: 'The headphones button', updatedAt: 5 }] }] });
    companion.emit({ type: 'reply', target: 'app:slack', text: 'Hidden.', steps: [step, { what: 'Looked inside Slack', ok: false, error: 'Window reloading', ms: 9 }] });
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    await tick();
    // What the agent did is kept above its answer.
    assert.deepEqual(said(shell, 'app:slack').map(m => [m.role, m.text || m.title]), [['you', 'Hide huddles'], ['work', undefined], ['bee', 'Hidden.'], ['change', 'Hide Huddles']]);
    const work = said(shell, 'app:slack')[1];
    assert.deepEqual([work.handoff.agent, work.steps.map(s => [s.what, s.ok, s.error])], ['Claude Code', [['Looked for things on Slack’s screen', true, undefined], ['Looked inside Slack', false, 'Window reloading']]]);
    assert.deepEqual(shell.view().runs, []);
    // Undo marks the newest card undone, and the companion's reply is a note.
    await shell.command({ type: 'undo', app: 'app:slack' });
    assert.deepEqual(companion.sent.at(-1), { type: 'undo', target: 'app:slack' });
    companion.emit({ type: 'installed-status', apps: [{ app: 'app:slack', status: 'ready', enabled: true, changes: 0, mods: [{ id: 'm0', name: 'Old', updatedAt: 1 }] }] });
    companion.emit({ type: 'reply', target: 'app:slack', text: 'Undid the last change.' });
    await tick();
    assert.deepEqual(said(shell, 'app:slack').slice(-2).map(m => [m.role, m.undone || m.text]), [['change', true], ['note', 'Undid the last change.']]);
    // Conversations and the model choice survive a restart.
    await shell.quit();
    const again = await shellFixture({ listApps: async () => LISTED }, dataDir);
    assert.equal(said(again.shell, 'app:slack').length, 5);
    assert.equal(again.shell.view().selectedModel.claude, 'opus');
    await again.shell.quit();
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('each app keeps several chats: a request goes to the open one with only its history, and old chats.json moves into a first chat', async () => {
  const dataDir = await tmp();
  // An older version's chats.json: one list of messages per app.
  await fs.writeFile(path.join(dataDir, 'chats.json'), JSON.stringify({ discord: [{ id: 'a', at: 10, role: 'you', text: 'Hide the\n member list' }, { id: 'b', at: 11, role: 'bee', text: 'Hidden.' }] }));
  const { shell, companion } = await shellFixture({}, dataDir);
  try {
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    companion.emit({ type: 'installed-status', apps: [{ app: 'discord', status: 'ready', enabled: true, mods: [] }] });
    await tick();
    const [first] = shell.view().chats.discord;
    assert.equal(first.title, 'Hide the member list');
    assert.equal(shell.view().messages[first.id].length, 2);
    const page = '00000000-0000-4000-8000-000000000001';
    // A new chat is listed while a window has it open; asking for another reuses the empty one.
    const { chat } = await shell.command({ type: 'new-chat', app: 'discord', page });
    assert.deepEqual(shell.view().chats.discord.map(c => c.id), [chat, first.id]);
    assert.equal((await shell.command({ type: 'new-chat', app: 'discord', page })).chat, chat);
    const pending = shell.command({ type: 'ask', app: 'discord', chat, page, text: 'Bigger text' }); await tick();
    const ask = companion.sent.find(m => m.type === 'ask');
    assert.deepEqual([ask.chat, ask.history], [chat, []]);
    assert.equal(shell.view().runs[0].chat, chat);
    await assert.rejects(shell.command({ type: 'delete-chat', app: 'discord', chat }), /still working/);
    companion.emit({ type: 'request-result', id: ask.requestID });
    assert.deepEqual(await pending, { app: 'discord', chat });
    companion.emit({ type: 'reply', target: 'discord:installed', text: 'Bigger.' }); await tick();
    assert.deepEqual(shell.chatIn('discord', chat).messages.map(m => m.text || m.role), ['Bigger text', 'work', 'Bigger.']);
    // Back in the first chat, the agent is told that chat's requests and answers.
    await shell.command({ type: 'view-chat', app: 'discord', chat: first.id, page });
    const again = shell.command({ type: 'ask', app: 'discord', chat: first.id, page, text: 'And the server list' }); await tick();
    const second = companion.sent.filter(m => m.type === 'ask')[1];
    assert.deepEqual(second.history, [{ request: 'Hide the\n member list', reply: 'Hidden.' }]);
    companion.emit({ type: 'request-result', id: second.requestID }); await again;
    companion.emit({ type: 'reply', target: 'discord:installed', text: 'Done.' });
    // An answer nobody asked for lands in the chat last opened.
    companion.emit({ type: 'reply', target: 'discord:installed', text: 'Undid the last change.' }); await tick();
    assert.equal(shell.chatIn('discord', first.id).messages.at(-1).text, 'Undid the last change.');
    // The window gets the messages of the chats it can be showing, not every chat's.
    await shell.releaseUploads(page);
    assert.deepEqual(Object.keys(shell.view().messages), [first.id]);
    await shell.command({ type: 'delete-chat', app: 'discord', chat });
    assert.deepEqual(shell.view().chats.discord.map(c => c.id), [first.id]);
    await assert.rejects(shell.command({ type: 'ask', app: 'discord', chat, text: 'x' }), /deleted/);
    await assert.rejects(shell.command({ type: 'view-chat', app: 'discord', chat }), /deleted/);
    await shell.command({ type: 'new-chat', app: 'discord', page });
    await shell.quit();
    // Saved as chats, without the empty one.
    const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'chats.json'), 'utf8'));
    assert.deepEqual(saved.discord.map(c => [c.id, c.messages.length]), [[first.id, 6]]);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('Another app: a request naming an app goes to it, and one naming no app gets an answer', async () => {
  const { shell, companion, dataDir } = await shellFixture({ listApps: async () => LISTED });
  try {
    companion.emit({ type: 'status', agents: [{ name: 'codex', installed: true, ready: true }], selectedAgent: 'codex', busy: false });
    companion.emit({ type: 'installed-status', apps: [{ app: 'discord', status: 'ready', enabled: true, mods: [] }] });
    await tick();
    await shell.command({ type: 'ask', app: '__another', text: 'In my Photoshop make the panels darker' });
    assert.match(said(shell, '__another').at(-1).text, /couldn’t find/);
    await shell.command({ type: 'ask', app: '__another', text: 'gimp: bigger icons' });
    assert.match(said(shell, '__another').at(-1).text, /isn’t built on web technology/);
    await shell.command({ type: 'ask', app: '__another', text: 'Slack, hide the sidebar' });
    assert.equal(shell.view().focus.app, 'app:slack');
    assert.match(said(shell, 'app:slack').at(-1).text, /Click Restart Slack/);
    const pending = shell.command({ type: 'ask', app: '__another', text: 'Make discord calmer' }); await tick();
    assert.equal(shell.view().focus.app, 'discord');
    const ask = companion.sent.find(m => m.type === 'ask');
    assert.deepEqual([ask.target, ask.agent, 'model' in ask], ['discord:installed', 'codex', false]);
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('quitting tells every open window, and one that connects while it quits, to close', async () => {
  const { shell, calls, dataDir } = await shellFixture();
  try {
    const open = [], late = [];
    shell.subscribe(l => open.push(JSON.parse(l)));
    assert.equal(open[0].os, 'Linux');
    const quitting = shell.quit();
    assert.deepEqual(open.at(-1), { type: 'quit' }, 'sent before the companion is stopped');
    shell.subscribe(l => late.push(JSON.parse(l)));
    assert.deepEqual(late, [{ type: 'quit' }]);
    await quitting;
    assert.deepEqual(calls.at(-1), ['quit']);
    assert.equal(open.filter(m => m.type === 'quit').length, 1);
  } finally { await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('the window server: Host pinned, one-time links, session header, no cross-origin calls', async () => {
  let t = 0;
  const shell = { subscribe: write => { write('{"a":1}\n'); return () => {}; }, command: async body => { shell.last = body; }, upload: async (name, b) => ({ id: 'u', name, bytes: b.length }), openWindow: async () => { shell.opened = true; }, quit: () => { shell.quitted = true; } };
  const ui = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: { icon: path.resolve('desktop/assets/BeeDazzle.png') }, now: () => t });
  await ui.listen();
  const base = `http://127.0.0.1:${ui.port}`;
  const post = (route, body, headers = {}) => fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200); assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal((await fetch(base + '/../package.json')).status, 404);
    const code = new URL(ui.link()).hash.slice(1);
    assert.equal((await post('/api/session', { code }, { origin: 'https://evil.example' })).status, 403);
    const { session } = await (await post('/api/session', { code })).json();
    assert.match(session, /^[a-f0-9]{64}$/);
    assert.equal((await post('/api/session', { code })).status, 401, 'codes work once');
    const late = new URL(ui.link()).hash.slice(1); t += 121000;
    assert.equal((await post('/api/session', { code: late })).status, 401, 'codes expire');
    assert.equal((await post('/api/command', { type: 'agents' })).status, 401);
    assert.equal((await post('/api/command', { type: 'agents' }, { 'x-beedazzle-session': session, origin: 'https://evil.example' })).status, 403);
    assert.equal((await fetch(base + '/api/command', { method: 'POST', headers: { 'x-beedazzle-session': session, 'content-type': 'text/plain' }, body: '{"type":"agents"}' })).status, 415);
    assert.equal((await post('/api/command', { type: 'agents' }, { 'x-beedazzle-session': session, origin: base })).status, 200);
    assert.deepEqual(shell.last, { type: 'agents' });
    const upload = await fetch(base + '/api/upload?name=a.txt', { method: 'POST', headers: { 'x-beedazzle-session': session, 'content-type': 'application/octet-stream' }, body: 'hi' });
    assert.deepEqual(await upload.json(), { id: 'u', name: 'a.txt', bytes: 2 });
    assert.equal((await fetch(base + '/api/ping', { headers: { 'x-beedazzle-master': 'wrong' } })).status, 403);
    assert.equal((await fetch(base + '/api/open', { method: 'POST', headers: { 'x-beedazzle-master': ui.master, origin: base } })).status, 403, 'master calls come from the command line only');
    assert.equal((await fetch(base + '/api/open', { method: 'POST', headers: { 'x-beedazzle-master': ui.master } })).status, 200);
    assert.equal(shell.opened, true);
    const events = await fetch(base + '/api/events', { headers: { 'x-beedazzle-session': session } });
    // [mac] Each line may be followed by an empty one (ui-server.mjs: WebKit holds back a stream's last chunk).
    const reader = events.body.getReader(); assert.match(new TextDecoder().decode((await reader.read()).value), /^\{"a":1\}\n+$/); await reader.cancel();
    // A spoofed Host (DNS rebinding) never reaches the API.
    const http = await import('node:http');
    const status = await new Promise(resolve => http.get({ host: '127.0.0.1', port: ui.port, path: '/', headers: { host: `evil.example:${ui.port}` } }, res => { res.resume(); resolve(res.statusCode); }));
    assert.equal(status, 421);
  } finally { await ui.close(); }
});

// A stand-in shell for the window server: it writes down the links and window openings it gets, and
// refuses links that say so.
const linkShell = () => {
  const shell = { links: [], opened: 0, subscribe: () => () => {}, quit: () => {}, openWindow: async () => { shell.opened++; },
    openLink: async url => { if (/refuse/.test(url)) throw new Error('That isn’t a link BeeDazzle can open.'); shell.links.push(url); } };
  return shell;
};
const LINK = 'beedazzle://install?mod=example/dark-mode&version=3&install=ins_1';

test('the window server hands a beedazzle:// link from a second launch to the shell: master token, no Origin', async () => {
  const shell = linkShell();
  const ui = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: {} });
  await ui.listen();
  const base = `http://127.0.0.1:${ui.port}`;
  const send = (body, headers = {}) => fetch(base + '/api/link', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const master = { 'x-beedazzle-master': ui.master };
  try {
    assert.equal((await send({ url: LINK })).status, 403, 'no master token');
    assert.equal((await send({ url: LINK }, { 'x-beedazzle-master': 'wrong' })).status, 403);
    assert.equal((await send({ url: LINK }, { ...master, origin: base })).status, 403, 'never from a page, not even the window');
    assert.equal((await fetch(base + '/api/link', { headers: master })).status, 405);
    assert.equal((await fetch(base + '/api/link', { method: 'POST', headers: { ...master, 'content-type': 'text/plain' }, body: JSON.stringify({ url: LINK }) })).status, 415);
    for (const url of [undefined, 42, 'https://example.com/install?mod=a', 'beedazzle:' + 'x'.repeat(2000)]) {
      assert.equal((await send({ url }, master)).status, 400, String(url).slice(0, 40));
    }
    assert.equal((await send(null, master)).status, 400);
    assert.deepEqual(shell.links, []);
    const ok = await send({ url: LINK }, master);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
    assert.equal((await send({ url: 'BEEDAZZLE://install/?mod=example/tool.js&version=1' }, master)).status, 200, 'any case, Chrome’s trailing slash, a .js name');
    assert.deepEqual(shell.links, [LINK, 'BEEDAZZLE://install/?mod=example/tool.js&version=1'], 'exactly as given: the shell checks them');
    const refused = await send({ url: 'beedazzle://refuse' }, master);
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /isn’t a link BeeDazzle can open/);
    assert.equal(shell.opened, 0, 'the shell opens its window itself');
    // A shell without openLink still opens its window.
    delete shell.openLink;
    assert.equal((await send({ url: LINK }, master)).status, 200);
    assert.equal(shell.opened, 1);
  } finally { await ui.close(); }
});

test('host.mjs started with a beedazzle:// link hands it to the copy that is running (ui.json)', { skip: process.platform !== 'linux' && 'runs host.mjs on Linux', timeout: 120000 }, async () => {
  const dir = await tmp();
  const dataDir = path.join(dir, 'data'), bin = path.join(dir, 'bin');
  await fs.mkdir(dataDir); await fs.mkdir(bin);
  const shell = linkShell();
  const ui = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: {} });
  await ui.listen();
  await fs.writeFile(path.join(dataDir, 'ui.json'), JSON.stringify({ port: ui.port, master: ui.master, pid: process.pid }), { mode: 0o600 });
  // Should host.mjs miss the running copy it would start one: a temp data folder, a spare companion
  // port, no display and an empty PATH keep that away from anything real, and it is stopped.
  const spare = net.createServer(); await new Promise(r => spare.listen(0, '127.0.0.1', r));
  const port = spare.address().port; await new Promise(r => spare.close(r));
  const env = { PATH: bin, HOME: dir, BEEDAZZLE_DATA_DIR: dataDir, BEEDAZZLE_PORT: String(port), BEEDAZZLE_NO_DETACH: '1', LANG: 'C' };
  const launch = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve('desktop/host/host.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`host.mjs ${args.join(' ')} did not hand over to the running copy: ${out}`)); }, 20000);
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out }); });
  });
  try {
    assert.equal((await launch(LINK)).code, 0);
    assert.deepEqual(shell.links, [LINK]);
    assert.equal((await launch('--background', 'BEEDAZZLE://install/?mod=example/tool.js')).code, 0, 'a link wins over --background; a .js name is no script');
    assert.deepEqual(shell.links, [LINK, 'BEEDAZZLE://install/?mod=example/tool.js']);
    assert.equal(shell.opened, 0, 'the link opens the window, through the shell');
    // Too long to be a link: an ordinary start, which opens the window.
    assert.equal((await launch('beedazzle://install?mod=' + 'x'.repeat(2000))).code, 0);
    assert.equal(shell.opened, 1);
    // A link the running copy refuses (or one from before links, which has no /api/link) still opens its window.
    assert.equal((await launch('beedazzle://refuse')).code, 0);
    assert.equal(shell.opened, 2);
    assert.equal((await launch()).code, 0);
    assert.equal(shell.opened, 3);
    assert.equal((await launch('--background')).code, 0);
    assert.equal(shell.opened, 3, 'no link, no window');
    assert.equal(shell.links.length, 2);
  } finally { await ui.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('peer uid: the client end of the connection names its account, matched by address and port', () => {
  const head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
  // Server 127.0.0.1:0xA000 (40960), client 127.0.0.1:0xB000 (45056).
  const server = { address: '127.0.0.1', port: 0xA000 }, client = { address: '127.0.0.1', port: 0xB000 };
  const table = head +
    '   0: 0100007F:A000 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 101 1\n' + // the listener
    '   1: 0100007F:A000 0100007F:B000 01 00000000:00000000 00:00000000 00000000  1000        0 102 1\n' + // our end
    '   2: 0100007F:B000 0100007F:A000 01 00000000:00000000 00:00000000 00000000  1001        0 103 1\n' + // the client's end
    '   3: 0100007F:B001 0100007F:A000 06 00000000:00000000 00:00000000 00000000  1002        0 0 1\n';     // TIME_WAIT, ignored
  assert.equal(parsePeerUid([table, ''], client, server), 1001);
  assert.equal(parsePeerUid([table, ''], { ...client, port: 0xB001 }, server), null, 'only established connections');
  assert.equal(parsePeerUid([table, ''], { ...client, port: 0xB002 }, server), null);
  assert.equal(parsePeerUid([table, ''], client, null), null);
  // Another account binds 127.0.0.2 with the same port number as the window's connection: its own
  // row decides, never the window's.
  const borrowed = table + '   4: 0200007F:B000 0100007F:A000 01 00000000:00000000 00:00000000 00000000  1005        0 106 1\n';
  assert.equal(parsePeerUid([borrowed, ''], { address: '127.0.0.2', port: 0xB000 }, server), 1005);
  assert.equal(parsePeerUid([borrowed, ''], client, server), 1001);
  assert.equal(parsePeerUid([head + '   0: 0200007F:B000 0100007F:A000 01 00000000:00000000 00:00000000 00000000  1005        0 106 1\n'], client, server), null, 'no row for this exact pair');
  // Two rows for one pair is not an answer.
  const twice = table + '   5: 0100007F:B000 0100007F:A000 01 00000000:00000000 00:00000000 00000000  1006        0 107 1\n';
  assert.equal(parsePeerUid([twice], client, server), null);
  // A dual-stack client shows up in tcp6 with a v4-mapped address.
  const v6 = head + '   0: 0000000000000000FFFF00000100007F:B000 0000000000000000FFFF00000100007F:A000 01 00000000:00000000 00:00000000 00000000  1003        0 104 1\n';
  assert.equal(parsePeerUid([head, v6], client, server), 1003);
  assert.equal(parsePeerUid([head, v6], { address: '::ffff:127.0.0.1', port: 0xB000 }, server), 1003);
  // Another address entirely.
  const remote = head + '   0: 0A0200C0:B000 0100007F:A000 01 00000000:00000000 00:00000000 00000000  1004        0 105 1\n';
  assert.equal(parsePeerUid([remote], client, server), null);
  assert.equal(parsePeerUid([remote], { address: '192.0.2.10', port: 0xB000 }, server), 1004);
});

test('peer uid: a real loopback connection is this account', { skip: process.platform !== 'linux' && 'reads /proc/net/tcp' }, async () => {
  const net = await import('node:net');
  const server = net.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const accepted = new Promise(r => server.once('connection', r));
  const client = net.connect(server.address().port, '127.0.0.1');
  const socket = await accepted;
  try {
    assert.equal(await procPeerUid({ address: socket.remoteAddress, port: socket.remotePort }, { address: socket.localAddress, port: socket.localPort }), process.getuid());
    assert.equal(await procPeerUid({ address: '127.0.0.2', port: socket.remotePort }, { address: socket.localAddress, port: socket.localPort }), null, 'the address is part of the match');
  }
  finally { client.destroy(); socket.destroy(); await new Promise(r => server.close(r)); }
});

test('the window server refuses every API call from another account, once per connection', async () => {
  const shell = { subscribe: () => () => {}, command: async () => {}, upload: async () => ({}), openWindow: async () => {}, quit: () => {} };
  let allow = false, calls = 0;
  const ui = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: {}, peerCheck: async socket => { calls++; assert.ok(socket.remotePort > 0); return allow; } });
  await ui.listen();
  const base = `http://127.0.0.1:${ui.port}`;
  const http = await import('node:http');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const request = (route, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: ui.port, path: route, method: 'POST', agent, headers: { 'content-type': 'application/json', ...(route === '/api/ping' ? { 'x-beedazzle-master': ui.master } : {}) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  try {
    const code = new URL(ui.link()).hash.slice(1);
    assert.equal(await request('/api/session', { code }), 403, 'the code is refused to another account');
    assert.equal(await request('/api/ping', {}), 403, 'so is the master token');
    assert.equal((await fetch(base + '/')).status, 200, 'the page itself has no secrets');
    assert.equal(calls, 1, 'checked once for the kept-alive connection');
    agent.destroy(); allow = true;
    assert.equal(await request('/api/session', { code }), 200, 'the refused code is still unused');
    const failing = createUiServer({ shell, uiDir: path.resolve('desktop/host/ui'), assets: {}, peerCheck: async () => { throw new Error('no /proc'); } });
    await failing.listen();
    try {
      const status = (await fetch(`http://127.0.0.1:${failing.port}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(failing.link()).hash.slice(1) }) })).status;
      assert.equal(status, 403, 'an unanswerable check fails closed');
    } finally { await failing.close(); }
  } finally { agent.destroy(); await ui.close(); }
});

test('every platform adapter exposes the same members', async () => {
  const expected = ['os', 'label', 'dataDir', 'agentPath', 'inventory', 'launch', 'focus', 'metadata', 'preview', 'autostart', 'openWindow', 'openExternal', 'reveal', 'openInChrome', 'downloads'];
  for (const file of ['linux.mjs', 'windows.mjs']) {
    let mod;
    try { mod = await import(`../desktop/host/${file}`); } catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND' && file === 'windows.mjs') continue; throw e; }
    const adapter = mod.createAdapter({ env: {}, home: '/nowhere' });
    for (const key of expected) assert.ok(key in adapter, `${file} has ${key}`);
    assert.equal(typeof adapter.autostart.enabled, 'function'); assert.equal(typeof adapter.autostart.set, 'function');
  }
});

test('initial state carries the adapter label and downloads', () => {
  assert.equal(initialState(fakeAdapter()).os, 'Linux');
});

test('thinking levels: Codex’s own model list, a level per agent that goes along with the request, dropped where the model has none', async () => {
  const home = await tmp();
  await fs.mkdir(path.join(home, '.codex'));
  await fs.writeFile(path.join(home, '.codex/models_cache.json'), JSON.stringify({ models: [
    { slug: 'gpt-example-fast', display_name: 'Example Fast', description: 'Quick everyday model.', visibility: 'list', priority: 2, default_reasoning_level: 'low', supported_reasoning_levels: [{ effort: 'low', description: 'Lighter' }, { effort: 'high', description: 'Deeper' }, { effort: 'bogus' }] },
    { slug: 'gpt-example-large', display_name: 'Example Large', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'medium' }, { effort: 'xhigh' }] },
    { slug: 'hidden-model', visibility: 'hide', supported_reasoning_levels: [] },
    { slug: '--yolo', visibility: 'list' },
  ] }));
  assert.deepEqual((await codexModels({ env: { HOME: home } })).map(m => [m.id, m.efforts]), [['gpt-example-large', ['medium', 'xhigh']], ['gpt-example-fast', ['low', 'high']]]);
  assert.deepEqual(await codexModels({ env: {} }), []);
  const { shell, companion, dataDir } = await shellFixture({ listApps: async () => LISTED }, null, { HOME: home });
  try {
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }, { name: 'codex', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    companion.emit({ type: 'installed-status', apps: [{ app: 'app:slack', status: 'ready', enabled: true, changes: 0, mods: [] }] });
    await tick();
    const codex = shell.view().agents.find(a => a.name === 'codex');
    assert.deepEqual(codex.models.map(m => m.id), ['gpt-example-large', 'gpt-example-fast']);
    assert.deepEqual(codex.models[1], { id: 'gpt-example-fast', label: 'Example Fast', efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] });
    // No "Default": Codex starts on the first model it lists here (no Astra or Sol), Claude on Opus.
    assert.deepEqual([shell.view().selectedModel.codex, shell.view().selectedModel.claude], ['gpt-example-large', 'opus']);
    // A Pro plan (from `claude auth status`) starts Claude Code on Sonnet instead.
    companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true, plan: 'pro' }, { name: 'codex', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    await tick(); await tick();
    assert.equal(shell.view().selectedModel.claude, 'sonnet');
    await assert.rejects(shell.command({ type: 'select-agent', name: 'claude', effort: 'turbo' }), /Unknown thinking level/);
    await shell.command({ type: 'select-agent', name: 'claude', model: 'opus' });
    await shell.command({ type: 'select-agent', name: 'claude', effort: 'max' });
    assert.deepEqual([shell.view().selectedModel.claude, shell.view().selectedEffort.claude], ['opus', 'max']);
    let pending = shell.command({ type: 'ask', app: 'app:slack', text: 'Hide huddles' }); await tick();
    let ask = companion.sent.filter(m => m.type === 'ask').at(-1);
    assert.deepEqual([ask.model, ask.effort], ['opus', 'max']);
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
    companion.emit({ type: 'reply', target: 'app:slack', text: 'Done.' }); await tick();
    // Haiku offers no levels: none is sent, and the choice comes back with a model that has it.
    await shell.command({ type: 'select-agent', name: 'claude', model: 'haiku' });
    assert.equal(shell.view().selectedEffort.claude, '');
    pending = shell.command({ type: 'ask', app: 'app:slack', text: 'Smaller icons' }); await tick();
    ask = companion.sent.filter(m => m.type === 'ask').at(-1);
    assert.deepEqual([ask.model, 'effort' in ask], ['haiku', false]);
    companion.emit({ type: 'request-result', id: ask.requestID }); await pending;
    await shell.command({ type: 'select-agent', name: 'claude', model: 'sonnet' });
    assert.equal(shell.view().selectedEffort.claude, 'max');
    const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'window.json'), 'utf8'));
    assert.deepEqual([saved.models.claude, saved.efforts.claude], ['sonnet', 'max']);
  } finally { await shell.quit().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }); await fs.rm(home, { recursive: true, force: true }); }
});

test('the agent CLIs get the thinking level their own way, and nothing for a level they don’t know', () => {
  const config = { url: 'http://127.0.0.1:8798/mcp', token: 'a'.repeat(64), dir: '/tmp/job', prompt: 'p' };
  const claude = launchSpec({ name: 'claude', binary: '/bin/claude' }, { ...config, effort: 'xhigh' }).args;
  assert.deepEqual(claude.slice(claude.indexOf('--effort'), claude.indexOf('--effort') + 2), ['--effort', 'xhigh']);
  const codex = launchSpec({ name: 'codex', binary: '/bin/codex' }, { ...config, effort: 'high' }).args;
  assert.ok(codex.includes('model_reasoning_effort="high"'));
  for (const effort of ['turbo', '--yolo', '', undefined]) {
    assert.ok(!launchSpec({ name: 'claude', binary: '/bin/claude' }, { ...config, effort }).args.includes('--effort'));
    assert.ok(!launchSpec({ name: 'codex', binary: '/bin/codex' }, { ...config, effort }).args.some(a => String(a).startsWith('model_reasoning_effort')));
  }
});

test('the window buttons come after the app in the page, so the header drag area does not swallow their clicks', async () => {
  // Electron adds drag and no-drag areas in page order and a later drag area wins: buttons placed
  // before #app sat under the header's drag area, and a click on them moved the window instead.
  const html = await fs.readFile(new URL('../desktop/host/ui/index.html', import.meta.url), 'utf8');
  const app = html.indexOf('<div id="app"'), controls = html.indexOf('<div id="window-controls"');
  assert.ok(app > 0 && controls > app, 'window-controls must follow #app');
  const css = await fs.readFile(new URL('../desktop/host/ui/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.window-controls[^{]*\{[^}]*app-region: no-drag/);
});
