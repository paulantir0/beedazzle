import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createAdapter, parseTasklist, parseProcesses, pickMain, quoteWindowsArg, compareVersions, pngSize } from '../desktop/host/windows.mjs';
import { defaultDataDir } from '../desktop/paths.mjs';

// Everything here runs against fakes: no process is listed, started, focused or closed.
const win = path.win32;
const HOME = 'C:\\Users\\Example User';
const LOCAL = HOME + '\\AppData\\Local', ROAMING = HOME + '\\AppData\\Roaming';
const DISCORD = LOCAL + '\\Discord';
const ENV = { USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING, SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', NODE_OPTIONS: '--inspect' };
const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const TASKLIST = 'C:\\Windows\\System32\\tasklist.exe', TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';
const EXPLORER = 'C:\\Windows\\explorer.exe';
// Links go through url.dll: explorer.exe opens Documents for a link with a query string.
const LINK = ['C:\\Windows\\System32\\rundll32.exe', 'url.dll,FileProtocolHandler'];
const SCRIPTS = 'C:\\BeeDazzle\\desktop\\host';
// The real shipped scripts, as the adapter would read them from its scriptDir.
const shippedScript = name => readFileSync(new URL(`../desktop/host/${name}`, import.meta.url), 'utf8');

function png(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return b;
}

// A tiny in-memory node:fs/promises with case-insensitive Windows paths.
function fakeFs(files = []) {
  const entries = new Map(), dirs = new Set();
  const key = p => win.resolve(p).toLowerCase();
  const addDirs = p => { for (let d = win.dirname(p); !dirs.has(key(d)); d = win.dirname(d)) { dirs.add(key(d)); if (win.dirname(d) === d) break; } };
  const fs = {
    entries, dirs, removed: [],
    add(p, data = Buffer.alloc(0)) { entries.set(key(p), { name: win.resolve(p), data }); addDirs(p); },
    addDir(p) { dirs.add(key(p)); addDirs(p); },
    async stat(p) { if (entries.has(key(p)) || dirs.has(key(p))) return { isDirectory: () => dirs.has(key(p)) }; throw Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' }); },
    async readdir(p) {
      if (!dirs.has(key(p))) throw Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' });
      const names = new Set();
      for (const k of [...dirs, ...[...entries.values()].map(e => e.name.toLowerCase())]) if (win.dirname(k) === key(p) && k !== key(p)) names.add(win.basename(k));
      for (const e of entries.values()) if (key(win.dirname(e.name)) === key(p)) { names.delete(win.basename(e.name).toLowerCase()); names.add(win.basename(e.name)); }
      return [...names];
    },
    async readFile(p) { const e = entries.get(key(p)); if (!e) throw Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' }); return e.data; },
    async writeFile(p, data, opts) { if (opts?.flag === 'wx' && entries.has(key(p))) throw new Error('EEXIST'); fs.writes.push({ path: p, opts }); fs.add(p, Buffer.from(data)); },
    async mkdtemp(prefix) { const d = prefix + 'X1y2Z3'; fs.addDir(d); return d; },
    async rm(p, opts) { fs.removed.push({ path: p, opts }); const k = key(p); for (const e of [...entries.keys()]) if (e === k || e.startsWith(k + '\\')) entries.delete(e); for (const d of [...dirs]) if (d === k || d.startsWith(k + '\\')) dirs.delete(d); },
    writes: [],
  };
  for (const f of files) fs.add(f);
  return fs;
}

const csv = (image, pids) => pids.map(pid => `"${image}","${pid}","Console","1","123,456 K"`).join('\r\n') + '\r\n';
const NO_TASKS = 'INFO: No tasks are running which match the specified criteria.\r\n';
const decode = args => Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
const proc = (pid, exe, commandLine, extra = {}) => ({ ProcessId: pid, ParentProcessId: 1, ExecutablePath: exe, CommandLine: commandLine, CreationDate: 1700000000000 + pid, ...extra });

// A world of processes the fakes report. `procs` is what CIM sees; tasklist lists their pids.
function world({ files = [], procs = [], onTaskkill, onSpawn, onPreview, onShortcut, activate = 'True', version = '', scriptDir = SCRIPTS } = {}) {
  const read = [];
  const fs = fakeFs(files);
  const calls = [], spawned = [];
  let clock = 0;
  const state = { procs };
  const run = async (file, args, opts) => {
    calls.push({ file, args, opts });
    if (file === TASKLIST) {
      const filter = args[args.indexOf('/FI') + 1];
      let m;
      if ((m = /^IMAGENAME eq (.+)$/.exec(filter))) { const list = state.procs.filter(p => win.basename(p.ExecutablePath || '').toLowerCase() === m[1].toLowerCase()); return { stdout: list.length ? csv(m[1], list.map(p => p.ProcessId)) : NO_TASKS, stderr: '' }; }
      if ((m = /^PID eq (\d+)$/.exec(filter))) { const p = state.procs.find(x => x.ProcessId === Number(m[1])); return { stdout: p ? csv(win.basename(p.ExecutablePath), [p.ProcessId]) : NO_TASKS, stderr: '' }; }
    }
    if (file === TASKKILL) { onTaskkill?.(args, state); return { stdout: '', stderr: '' }; }
    if (file === PS && args.includes('-EncodedCommand')) {
      const script = decode(args);
      if (script.includes('Win32_Process')) {
        const list = state.procs.filter(p => win.basename(p.ExecutablePath || '').toLowerCase() === opts.env.BEEDAZZLE_IMAGE.toLowerCase());
        return { stdout: list.length === 0 ? '' : JSON.stringify(list.length === 1 ? list[0] : list), stderr: '' };
      }
      if (script.includes('AppActivate')) return { stdout: activate + '\r\n', stderr: '' };
      if (script.includes('VersionInfo')) return { stdout: version + '\r\n', stderr: '' };
      if (script === shippedScript('windows-preview.ps1')) return onPreview(opts.env, fs);
      if (script === shippedScript('windows-shortcut.ps1')) { onShortcut?.(opts.env, fs); return { stdout: '', stderr: '' }; }
    }
    throw new Error('unexpected command ' + file + ' ' + args.join(' '));
  };
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.pid = 9000 + spawned.length; child.unref = () => { child.unrefed = true; };
    spawned.push({ file, args, opts, child });
    setImmediate(() => { onSpawn?.(file, args, state); child.emit('spawn'); });
    return child;
  };
  const readScript = async name => { read.push(name); return shippedScript(name); };
  const adapter = createAdapter({ env: ENV, home: HOME, fs, run, spawn, now: () => clock, sleep: async ms => { clock += ms; }, tmpdir: () => LOCAL + '\\Temp', scriptDir, readScript });
  return { adapter, fs, calls, spawned, state, read, time: () => clock, cim: () => calls.filter(c => c.file === PS && c.args.includes('-EncodedCommand') && decode(c.args).includes('Win32_Process')).length };
}

const discordFiles = [DISCORD + '\\Update.exe', DISCORD + '\\app-1.0.9\\Discord.exe', DISCORD + '\\app-1.0.10\\Discord.exe', DISCORD + '\\app-0.9.99\\Discord.exe', DISCORD + '\\app-1.0.11\\resources\\app.asar', DISCORD + '\\packages\\RELEASES'];
const NEW_EXE = DISCORD + '\\app-1.0.10\\Discord.exe';
const NOTION_EXE = LOCAL + '\\Programs\\Notion\\Notion.exe';

test('version strings compare numerically', () => {
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
  assert.ok(compareVersions('1.0.9', '1.0.10') < 0);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('discovery picks the newest Discord app folder that has Discord.exe, and Notion per user before Program Files', async () => {
  const { adapter } = world({ files: [...discordFiles, NOTION_EXE, 'C:\\Program Files\\Notion\\Notion.exe'] });
  assert.deepEqual(await adapter.inventory(['discord', 'notion', 'slack']), [
    { app: 'discord', installed: true, path: DISCORD, pid: 0 },
    { app: 'notion', installed: true, path: LOCAL + '\\Programs\\Notion', pid: 0 },
    { app: 'slack', installed: false, path: '', pid: 0 },
  ]);
  const meta = await adapter.metadata('discord');
  assert.equal(meta.executable, NEW_EXE);
  assert.equal(meta.version, '1.0.10');

  const machine = world({ files: ['C:\\Program Files\\Notion\\Notion.exe'] });
  assert.deepEqual(await machine.adapter.inventory(['notion']), [{ app: 'notion', installed: true, path: 'C:\\Program Files\\Notion', pid: 0 }]);
});

test('missing installs and unknown ids', async () => {
  const empty = world();
  assert.deepEqual(await empty.adapter.inventory(['discord', 'notion', '__proto__', 'constructor']), [
    { app: 'discord', installed: false, path: '', pid: 0 },
    { app: 'notion', installed: false, path: '', pid: 0 },
    { app: '__proto__', installed: false, path: '', pid: 0 },
    { app: 'constructor', installed: false, path: '', pid: 0 },
  ]);
  // A Discord folder with only Update.exe (mid-install) is not an install.
  const half = world({ files: [DISCORD + '\\Update.exe', DISCORD + '\\app-1.0.9\\resources\\app.asar'] });
  assert.equal((await half.adapter.inventory(['discord']))[0].installed, false);
  for (const call of [a => a.launch({ app: 'slack', expectedPID: 0, port: 9222 }), a => a.focus('constructor'), a => a.metadata('toString')])
    await assert.rejects(call(empty.adapter), /Unknown app identifier/);
  await assert.rejects(empty.adapter.launch({ app: 'discord', expectedPID: 0, port: 9222 }), /Install the app first/);
  await assert.rejects(empty.adapter.focus('notion'), /Install the app first/);
  await assert.rejects(empty.adapter.metadata('notion'), /Install the app first/);
  assert.equal(empty.calls.length, 0);
  assert.equal(empty.spawned.length, 0);
});

test('tasklist parsing reads image and pid only and ignores the localized no-tasks line', () => {
  assert.deepEqual(parseTasklist('"Discord.exe","4242","Console","1","180,000 K"\r\n"discord.exe","17","Console","1","9.000 K"\r\n"Other.exe","5","Console","1","1 K"\r\n', 'Discord.exe'), [17, 4242]);
  assert.deepEqual(parseTasklist(NO_TASKS, 'Discord.exe'), []);
  assert.deepEqual(parseTasklist('INFORMATION: Es werden keine Aufgaben mit den angegebenen Kriterien ausgeführt.\r\n', 'Discord.exe'), []);
  assert.deepEqual(parseTasklist('', 'Discord.exe'), []);
});

test('main process selection from CIM JSON', () => {
  const main = proc(10, NEW_EXE, `"${NEW_EXE}"`, { ParentProcessId: 3 });
  const gpu = proc(11, NEW_EXE, `"${NEW_EXE}" --type=gpu-process --field-trial-handle=1`, { ParentProcessId: 10 });
  const crash = proc(12, NEW_EXE, `"${NEW_EXE}" --type=crashpad-handler`, { ParentProcessId: 10 });
  const outside = proc(13, 'C:\\Temp\\Discord\\app-1.0.10\\Discord.exe', 'Discord.exe');
  const sibling = proc(14, 'C:\\Users\\Example User\\AppData\\Local\\DiscordCanary\\app-1.0.50\\Discord.exe', 'Discord.exe');
  // One object (a single process) and an array both parse.
  assert.deepEqual(parseProcesses(JSON.stringify(main)), [main]);
  assert.deepEqual(parseProcesses('\uFEFF' + JSON.stringify([main, gpu])), [main, gpu]);
  assert.deepEqual(parseProcesses(''), []);
  assert.equal(pickMain(parseProcesses(JSON.stringify([gpu, crash, main, outside, sibling])), DISCORD).ProcessId, 10);
  assert.equal(pickMain([gpu, crash, outside, sibling], DISCORD), null);
  // Path case differs from the environment's spelling: still inside.
  assert.equal(pickMain([proc(20, NEW_EXE.toUpperCase(), 'x')], DISCORD).ProcessId, 20);
  // Unreadable command line or executable: never guessed.
  assert.equal(pickMain([proc(21, null, 'x'), proc(22, NEW_EXE, null)], DISCORD), null);
  // With a port, only an exact port match counts (1234 is not 12345).
  const debug = proc(30, NEW_EXE, `"${NEW_EXE}" --remote-debugging-address=127.0.0.1 --remote-debugging-port=12345`);
  assert.equal(pickMain([debug], DISCORD, 1234), null);
  assert.equal(pickMain([debug, main], DISCORD, 12345).ProcessId, 30);
});

test('inventory asks CIM only when the pid set changes', async () => {
  const main = proc(4242, NEW_EXE, `"${NEW_EXE}"`);
  const child = proc(4243, NEW_EXE, `"${NEW_EXE}" --type=renderer`, { ParentProcessId: 4242 });
  const w = world({ files: discordFiles, procs: [] });
  assert.equal((await w.adapter.inventory(['discord']))[0].pid, 0);
  assert.equal(w.cim(), 0, 'nothing running: tasklist alone answers');
  w.state.procs = [main, child];
  assert.equal((await w.adapter.inventory(['discord']))[0].pid, 4242);
  assert.equal(w.cim(), 1);
  for (let i = 0; i < 5; i++) assert.equal((await w.adapter.inventory(['discord']))[0].pid, 4242);
  assert.equal(w.cim(), 1, 'unchanged pid set reuses the cache');
  w.state.procs = [main, child, proc(4244, NEW_EXE, `"${NEW_EXE}" --type=gpu-process`)];
  await w.adapter.inventory(['discord']);
  assert.equal(w.cim(), 2);
  for (const c of w.calls.filter(c => c.file === TASKLIST)) {
    assert.deepEqual(c.args, ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Discord.exe']);
    assert.equal(c.opts.windowsHide, true);
  }
  for (const c of w.calls.filter(c => c.file === PS)) {
    assert.equal(c.opts.env.BEEDAZZLE_IMAGE, 'Discord.exe');
    assert.ok(!c.args.some(a => a.includes('Discord')), 'values reach PowerShell only through the environment');
  }
});

test('launch refuses when the expected pid is not the running main process', async () => {
  const w = world({ files: discordFiles, procs: [proc(4242, NEW_EXE, `"${NEW_EXE}"`)] });
  await assert.rejects(w.adapter.launch({ app: 'discord', expectedPID: 4000, port: 9333 }), /The app restarted while connecting\. Click Reconnect\./);
  await assert.rejects(w.adapter.launch({ app: 'discord', expectedPID: 0, port: 9333 }), /restarted while connecting/);
  await assert.rejects(w.adapter.launch({ app: 'discord', expectedPID: 4242, port: 80 }), /Invalid debugging port/);
  assert.equal(w.calls.filter(c => c.file === TASKKILL).length, 0);
  assert.equal(w.spawned.length, 0);
});

test('launch never force-quits: an app hiding in the tray gets an actionable error', async () => {
  const w = world({ files: discordFiles, procs: [proc(4242, NEW_EXE, `"${NEW_EXE}"`)] });
  await assert.rejects(w.adapter.launch({ app: 'discord', expectedPID: 4242, port: 9333 }),
    { message: 'Discord is still running, probably in the system tray. Right-click its tray icon and choose Quit, then click Reconnect. BeeDazzle never force-quits apps.' });
  const kills = w.calls.filter(c => c.file === TASKKILL);
  assert.equal(kills.length, 1);
  assert.deepEqual(kills[0].args, ['/PID', '4242']);
  assert.ok(w.calls.every(c => !c.args.some(a => /^\/[FT]$/i.test(a))));
  assert.ok(w.time() >= 10000 && w.time() < 11000, 'waited about 10 s');
  assert.equal(w.spawned.length, 0);
});

test('launch quits gracefully, starts the real exe with exactly the two flags and finds the new main pid', async () => {
  const port = 9333;
  const w = world({
    files: [...discordFiles, NOTION_EXE],
    procs: [proc(4242, NEW_EXE, `"${NEW_EXE}"`), proc(4243, NEW_EXE, `"${NEW_EXE}" --type=renderer`, { ParentProcessId: 4242 })],
    onTaskkill: (args, state) => { state.procs = []; },
    onSpawn: (file, args, state) => {
      state.procs = [proc(5000, file, `"${file}" ${args.join(' ')} --type=renderer`), proc(5001, file, `"${file}" ${args.join(' ')}`)];
    },
  });
  assert.equal((await w.adapter.inventory(['discord']))[0].pid, 4242);
  const result = await w.adapter.launch({ app: 'discord', expectedPID: 4242, port });
  assert.deepEqual(result, { pid: 5001, path: DISCORD, resources: DISCORD + '\\app-1.0.10\\resources\\' });
  assert.equal(result.path, (await w.adapter.inventory(['discord']))[0].path, 'same install id as inventory');
  assert.equal(w.spawned.length, 1);
  const { file, args, opts, child } = w.spawned[0];
  assert.equal(file, NEW_EXE);
  assert.deepEqual(args, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9333']);
  assert.equal(opts.detached, true); assert.equal(opts.stdio, 'ignore'); assert.equal(opts.windowsHide, false);
  assert.equal(opts.cwd, DISCORD + '\\app-1.0.10');
  assert.equal(opts.env.NODE_OPTIONS, undefined, 'the app gets its normal environment');
  assert.ok(child.unrefed);
  assert.equal((await w.adapter.inventory(['discord']))[0].pid, 5001);
});

test('launch gives up after 15 s when no main process with that port appears', async () => {
  const w = world({ files: [NOTION_EXE], onSpawn: (file, args, state) => { state.procs = [proc(6000, file, `"${file}" --remote-debugging-port=1`)]; } });
  await assert.rejects(w.adapter.launch({ app: 'notion', expectedPID: 0, port: 9444 }), /Notion did not start with the connection enabled/);
  assert.ok(w.time() >= 15000 && w.time() < 16000);
  assert.deepEqual(w.spawned[0].args, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9444']);
  assert.equal(w.calls.filter(c => c.file === TASKKILL).length, 0);
});

test('focus passes the pid in the environment and starts a closed app without flags', async () => {
  const w = world({ files: discordFiles, procs: [proc(4242, NEW_EXE, `"${NEW_EXE}"`)] });
  await w.adapter.focus('discord');
  const activate = w.calls.find(c => c.file === PS && decode(c.args).includes('AppActivate'));
  assert.equal(activate.opts.env.BEEDAZZLE_PID, '4242');
  assert.ok(!decode(activate.args).includes('4242'));
  assert.equal(w.spawned.length, 0);

  const tray = world({ files: discordFiles, procs: [proc(4242, NEW_EXE, `"${NEW_EXE}"`)], activate: 'False' });
  await tray.adapter.focus('discord');
  assert.deepEqual(tray.spawned.map(s => [s.file, s.args]), [[NEW_EXE, []]]);

  const closed = world({ files: [NOTION_EXE] });
  await closed.adapter.focus('notion');
  assert.deepEqual(closed.spawned.map(s => [s.file, s.args]), [[NOTION_EXE, []]]);
});

test('metadata', async () => {
  const w = world({ files: [...discordFiles, NOTION_EXE], procs: [proc(4242, DISCORD + '\\app-1.0.9\\Discord.exe', 'Discord.exe', { CreationDate: 1733400000123 })], version: '4.2.0' });
  assert.deepEqual(await w.adapter.metadata('discord'), {
    bundleID: 'discord', name: 'Discord', path: DISCORD, executable: DISCORD + '\\app-1.0.9\\Discord.exe', version: '1.0.9', build: '1.0.9', runtime: 'electron',
    pid: 4242, startedAt: 1733400000123, accessibility: false,
    accessibilityClient: { granted: false, message: 'Accessibility mappings are only available on macOS. Use the app’s web frontend engine on Windows.' },
  });
  const notion = await w.adapter.metadata('notion');
  assert.equal(notion.version, '4.2.0'); assert.equal(notion.pid, 0); assert.equal(notion.startedAt, 0); assert.equal(notion.executable, NOTION_EXE);
  const versionCall = w.calls.find(c => c.file === PS && decode(c.args).includes('VersionInfo'));
  assert.equal(versionCall.opts.env.BEEDAZZLE_EXE, NOTION_EXE);
  await w.adapter.metadata('notion');
  assert.equal(w.calls.filter(c => c.file === PS && decode(c.args).includes('VersionInfo')).length, 1, 'version is cached');
});

test('preview: small PNGs pass through; other images go through the shipped script and the temp folder is removed', async () => {
  const small = png(800, 600);
  const w = world({ onPreview: async (env, fs) => { await fs.writeFile(env.BEEDAZZLE_OUTPUT, png(1536, 1024)); return { stdout: '', stderr: '' }; } });
  assert.deepEqual(await w.adapter.preview({ data: small.toString('base64'), mime: 'image/png' }), { image: small.toString('base64'), width: 800, height: 600 });
  assert.equal(w.calls.length, 0);

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const result = await w.adapter.preview({ data: jpeg.toString('base64'), mime: 'image/jpeg' });
  assert.equal(result.width, 1536); assert.equal(result.height, 1024);
  assert.deepEqual(Buffer.from(result.image, 'base64'), png(1536, 1024));
  const call = w.calls[0];
  const folder = LOCAL + '\\Temp\\beedazzle-preview-X1y2Z3';
  assert.equal(call.file, PS);
  // The shipped script's text as a command (execution policy applies to script files only).
  assert.deepEqual(call.args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(decode(call.args), shippedScript('windows-preview.ps1'));
  assert.ok(!call.args.includes('-File') && !call.args.includes('-ExecutionPolicy'));
  assert.deepEqual([call.opts.env.BEEDAZZLE_INPUT, call.opts.env.BEEDAZZLE_OUTPUT, call.opts.env.BEEDAZZLE_MAX], [folder + '\\input', folder + '\\preview.png', '1536']);
  assert.equal(call.opts.timeout, 30000);
  assert.deepEqual(w.fs.writes[0], { path: folder + '\\input', opts: { mode: 0o600, flag: 'wx' } });
  assert.deepEqual(w.fs.removed, [{ path: folder, opts: { recursive: true, force: true } }]);
  assert.equal(w.fs.entries.size, 0, 'nothing left behind');

  // A big PNG is resized too.
  await w.adapter.preview({ data: png(4000, 3000).toString('base64'), mime: 'image/png' });
  assert.equal(w.calls.length, 2);
  assert.deepEqual(w.read, ['windows-preview.ps1'], 'read once');
});

test('preview errors still clean up, and say what to do', async () => {
  const fail = code => world({ onPreview: async () => { throw Object.assign(new Error('Command failed'), { code }); } });
  const heic = fail(3);
  await assert.rejects(heic.adapter.preview({ data: Buffer.from('ftypheic').toString('base64'), mime: 'image/heic' }), /HEIF Image Extensions/);
  assert.equal(heic.fs.removed.length, 1); assert.equal(heic.fs.entries.size, 0);
  const broken = fail(1);
  await assert.rejects(broken.adapter.preview({ data: Buffer.from('nope').toString('base64'), mime: 'image/webp' }), /This image could not be previewed/);
  assert.equal(broken.fs.entries.size, 0);
  // A script that "succeeds" but writes an oversized image is rejected.
  const big = world({ onPreview: async (env, fs) => { await fs.writeFile(env.BEEDAZZLE_OUTPUT, png(3000, 10)); return { stdout: '' }; } });
  await assert.rejects(big.adapter.preview({ data: 'AAAA', mime: 'image/gif' }), /could not be created/);
  assert.equal(big.fs.entries.size, 0);
  const none = world();
  await assert.rejects(none.adapter.preview({ data: 'JVBERi0=', mime: 'application/pdf' }), { message: 'PDF text preview is not available on Windows yet. Attach the text or an image of the page.' });
  await assert.rejects(none.adapter.preview({ data: 42, mime: 'image/png' }), /Invalid attachment data/);
  await assert.rejects(none.adapter.preview({ data: '', mime: 'image/png' }), /Invalid attachment data/);
  await assert.rejects(none.adapter.preview({ data: 'AAAA', mime: 'text/plain' }), /could not be previewed/);
  assert.equal(none.calls.length, 0);
});

test('Windows argument quoting round-trips the CommandLineToArgvW rules', () => {
  assert.equal(quoteWindowsArg('--background'), '--background');
  assert.equal(quoteWindowsArg('C:\\Program Files\\BeeDazzle\\desktop\\host\\host.mjs'), '"C:\\Program Files\\BeeDazzle\\desktop\\host\\host.mjs"');
  assert.equal(quoteWindowsArg('C:\\a b\\'), '"C:\\a b\\\\"');
  assert.equal(quoteWindowsArg('say "hi"'), '"say \\"hi\\""');
  assert.equal(quoteWindowsArg('a\\"b'), '"a\\\\\\"b"');
  assert.equal(quoteWindowsArg('C:\\no\\spaces\\'), 'C:\\no\\spaces\\');
  assert.equal(quoteWindowsArg(''), '""');
  assert.throws(() => quoteWindowsArg('a\nb'), /Invalid startup argument/);
  // Parse back with the MSVC runtime's rules (what node.exe uses for argv).
  const parse = line => {
    const out = []; let i = 0;
    while (i < line.length) {
      while (line[i] === ' ' || line[i] === '\t') i++;
      if (i >= line.length) break;
      let arg = '', quoted = false;
      for (; i < line.length && (quoted || (line[i] !== ' ' && line[i] !== '\t')); i++) {
        let n = 0; while (line[i] === '\\') { n++; i++; }
        if (line[i] === '"') { arg += '\\'.repeat(n >> 1); if (n % 2) arg += '"'; else quoted = !quoted; }
        else { arg += '\\'.repeat(n); if (i < line.length) arg += line[i]; else break; }
      }
      out.push(arg);
    }
    return out;
  };
  const args = ['C:\\Program Files\\Bee Dazzle\\', 'say "hi"', 'a\\\\"b', '', 'tab\there', '--background', 'C:\\x\\'];
  assert.deepEqual(parse(args.map(quoteWindowsArg).join(' ')), args);
});

test('autostart writes a minimized Startup shortcut with quoted arguments and removes it', async () => {
  const bundle = 'C:\\Users\\Example User\\AppData\\Local\\Programs\\BeeDazzle';
  const link = ROAMING + '\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\BeeDazzle.lnk';
  let seen;
  const w = world({ files: [bundle + '\\beedazzle.ico'], scriptDir: bundle + '\\desktop\\host', onShortcut: (env, fs) => { seen = env; fs.add(env.BEEDAZZLE_LINK); } });
  const { adapter } = w;
  assert.equal(await adapter.autostart.enabled(), false);
  await adapter.autostart.set(true, { command: bundle + '\\node.exe', args: [bundle + '\\desktop\\host\\host.mjs', '--background'] });
  const call = w.calls.at(-1);
  assert.equal(call.file, PS);
  assert.deepEqual(call.args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(decode(call.args), shippedScript('windows-shortcut.ps1'));
  assert.ok(!call.args.includes('-File') && !call.args.includes('-ExecutionPolicy'));
  assert.equal(seen.BEEDAZZLE_LINK, link);
  assert.equal(seen.BEEDAZZLE_TARGET, bundle + '\\node.exe');
  assert.equal(seen.BEEDAZZLE_ARGUMENTS, '"C:\\Users\\Example User\\AppData\\Local\\Programs\\BeeDazzle\\desktop\\host\\host.mjs" --background');
  assert.equal(seen.BEEDAZZLE_DIRECTORY, bundle);
  assert.equal(seen.BEEDAZZLE_ICON, bundle + '\\beedazzle.ico');
  assert.equal(call.opts.windowsHide, true);
  assert.equal(await adapter.autostart.enabled(), true);
  await adapter.autostart.set(false);
  assert.equal(await adapter.autostart.enabled(), false);
  await assert.rejects(adapter.autostart.set(true, { command: 'node.exe', args: [] }), /Invalid startup command/);

  // No icon in the bundle: none is set.
  const plain = world({ scriptDir: 'C:\\BD\\desktop\\host', onShortcut: env => { seen = env; } });
  const other = plain.adapter;
  await other.autostart.set(true, { command: 'C:\\BD\\node.exe', args: ['C:\\BD\\desktop\\host\\host.mjs', '--background'] });
  assert.equal(seen.BEEDAZZLE_ICON, '');
  assert.equal(seen.BEEDAZZLE_ARGUMENTS, 'C:\\BD\\desktop\\host\\host.mjs --background');
});

test('links: https only for openExternal, app windows prefer Chrome then Edge then the default browser', async () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const w = world({ files: [chrome, edge] });
  for (const url of ['http://example.com/', 'javascript:alert(1)', 'file:///C:/Windows/', 'not a url', 'ms-settings:privacy'])
    await assert.rejects(w.adapter.openExternal(url), /Only https links/);
  assert.equal(w.spawned.length, 0);
  await w.adapter.openExternal('https://example.com/docs?a=1&b=2');
  assert.deepEqual([w.spawned[0].file, w.spawned[0].args], [LINK[0], [LINK[1], 'https://example.com/docs?a=1&b=2']]);

  await w.adapter.openWindow('http://127.0.0.1:50123/?token=abc');
  assert.deepEqual([w.spawned[1].file, w.spawned[1].args], [chrome, ['--app=http://127.0.0.1:50123/?token=abc']]);
  await w.adapter.openInChrome('https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba');
  assert.deepEqual([w.spawned[2].file, w.spawned[2].args], [chrome, ['https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba']]);
  await w.adapter.reveal('C:\\Users\\Example User\\AppData\\Roaming\\BeeDazzle');
  assert.deepEqual([w.spawned[3].file, w.spawned[3].args], [EXPLORER, ['C:\\Users\\Example User\\AppData\\Roaming\\BeeDazzle']]);
  await assert.rejects(w.adapter.reveal('relative\\dir'), /Invalid folder/);

  const edgeOnly = world({ files: [edge] });
  await edgeOnly.adapter.openWindow('http://127.0.0.1:50123/?token=abc');
  assert.equal(edgeOnly.spawned[0].file, edge);
  await assert.rejects(edgeOnly.adapter.openInChrome('https://chromewebstore.google.com/'), { message: 'Install Google Chrome to add the BeeDazzle extension, then try again.' });
  for (const url of ['chrome://extensions', 'http://example.com/', 'not a url']) await assert.rejects(w.adapter.openInChrome(url), /Only https links/);

  const perUser = world({ files: [LOCAL + '\\Google\\Chrome\\Application\\chrome.exe'] });
  await perUser.adapter.openInChrome('https://chromewebstore.google.com/');
  assert.equal(perUser.spawned[0].file, LOCAL + '\\Google\\Chrome\\Application\\chrome.exe');

  const bare = world();
  await bare.adapter.openWindow('http://127.0.0.1:50123/?token=abc');
  assert.deepEqual([bare.spawned[0].file, bare.spawned[0].args], [LINK[0], [LINK[1], 'http://127.0.0.1:50123/?token=abc']]);
  await assert.rejects(bare.adapter.openWindow('file:///C:/x'), /Invalid window address/);
});

test('a start failure is reported, not thrown as an unhandled error', async () => {
  const fs = fakeFs(['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']);
  const spawn = () => { const c = new EventEmitter(); setImmediate(() => c.emit('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))); return c; };
  const adapter = createAdapter({ env: ENV, home: HOME, fs, spawn, run: async () => { throw new Error('no'); } });
  await assert.rejects(adapter.openInChrome('https://chromewebstore.google.com/'), /EACCES/);
});

test('identity, data folder, downloads and agent PATH', async () => {
  const w = world({ files: [HOME + '\\.local\\bin\\claude.exe', ROAMING + '\\npm\\codex.cmd'] });
  w.fs.addDir('C:\\Program Files\\nodejs');
  assert.equal(w.adapter.os, 'windows');
  assert.equal(w.adapter.label, 'Windows');
  assert.equal(w.adapter.dataDir(), defaultDataDir({ platform: 'win32', env: ENV, home: HOME }));
  assert.equal(w.adapter.dataDir(), ROAMING + '\\BeeDazzle');
  assert.deepEqual(w.adapter.downloads, { discord: 'https://discord.com/download', notion: 'https://www.notion.com/desktop' });
  assert.deepEqual(await w.adapter.agentPath(), [HOME + '\\.local\\bin', ROAMING + '\\npm', 'C:\\Program Files\\nodejs']);
  assert.deepEqual(pngSize(png(3, 4)), { width: 3, height: 4 });
  assert.equal(pngSize(Buffer.from('GIF89a')), null);
});
