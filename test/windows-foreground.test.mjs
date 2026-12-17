import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createAdapter, parseForegroundLine, foregroundHidden, matchWindowApp } from '../desktop/host/windows.mjs';

// The side bee's foreground watch on Windows (desktop/host/windows.mjs, watchForeground) against
// fakes: the helper (windows-foreground.cs) is a fake child that prints the lines the real one does.
// test/windows-foreground.windows.test.mjs runs the real helper on Windows.
const win = path.win32;
const HOME = 'C:\\Users\\Example User';
const LOCAL = HOME + '\\AppData\\Local', ROAMING = HOME + '\\AppData\\Roaming';
const ENV = { USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING, SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', PSModulePath: 'C:\\pwsh\\Modules' };
const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const shipped = name => readFileSync(new URL(`../desktop/host/${name}`, import.meta.url), 'utf8');
const decode = args => Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');

const START = ROAMING + '\\Microsoft\\Windows\\Start Menu\\Programs';
const DISCORD = LOCAL + '\\Discord';
const CHAT = 'C:\\Program Files\\Example Chat', CHAT_EXE = CHAT + '\\Example Chat.exe';
const GAME = 'C:\\Program Files\\Example Game', GAME_EXE = GAME + '\\Example Game.exe';
const NOTES_EXE = 'C:\\Program Files\\Example Notes\\notes.exe';
const GUARD_EXE = 'C:\\Program Files\\Example Guard\\guard.exe';
const CALC = 'C:\\Program Files\\WindowsApps\\Example.Calculator_1.0.0.0_x64__8wekyb3d8bbwe', CALC_EXE = CALC + '\\Calculator.exe';
const USER = 'S-1-5-21-1000-2000-3000-1001';
const READY = { type: 'ready', pid: 7000, integrity: 0x2000, elevated: false, user: USER, session: 1 };
const SELF = 4242;

const window = (extra = {}) => ({ type: 'window', focus: '1001', hwnd: '1001', class: 'Chrome_WidgetWin_1', title: 'Example Chat', pid: 500, windowPid: 500, frame: false,
  exe: CHAT_EXE, started: 1700000000000, parent: 400, parentExe: 'C:\\Windows\\explorer.exe', integrity: 0x2000, elevated: false, user: USER, session: 1,
  x: 300, y: 150, width: 1200, height: 900, monitor: { x: 0, y: 0, width: 2560, height: 1440 }, work: { x: 0, y: 0, width: 2560, height: 1392 }, dpi: 144,
  visible: true, minimized: false, maximized: false, fullscreen: false, cloaked: false, moving: false, ...extra });

function fakeFs(files) {
  const entries = new Set(), dirs = new Set();
  const key = p => win.resolve(p).toLowerCase();
  for (const f of files) { entries.add(key(f)); for (let d = win.dirname(f); !dirs.has(key(d)) && win.dirname(d) !== d; d = win.dirname(d)) dirs.add(key(d)); }
  const fail = p => Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' });
  return {
    async stat(p) { if (entries.has(key(p)) || dirs.has(key(p))) return { isDirectory: () => dirs.has(key(p)), size: 1, mtimeMs: 1 }; throw fail(p); },
    async readdir(p) {
      if (!dirs.has(key(p))) throw fail(p);
      return [...new Set([...entries, ...dirs].filter(k => win.dirname(k) === key(p) && k !== key(p)).map(k => win.basename(k)))];
    },
    async readFile(p) { throw fail(p); },
  };
}

function setup({ inspector: overrides = {}, scan = true, toDip } = {}) {
  const files = [DISCORD + '\\Update.exe', DISCORD + '\\app-1.0.9\\Discord.exe', CHAT_EXE, CHAT + '\\resources\\app.asar', GAME_EXE, GAME + '\\resources\\app.asar', NOTES_EXE, GUARD_EXE, CALC_EXE];
  const shortcuts = [
    { Link: START + '\\Discord.lnk', Name: 'Discord', Target: DISCORD + '\\Update.exe', Arguments: '--processStart Discord.exe' },
    { Link: START + '\\Example Chat.lnk', Name: 'Example Chat', Target: CHAT_EXE },
    { Link: START + '\\Example Game.lnk', Name: 'Example Game', Target: GAME_EXE },
    { Link: START + '\\Example Notes.lnk', Name: 'Example Notes', Target: NOTES_EXE },
    { Link: START + '\\Example Guard.lnk', Name: 'Example Guard', Target: GUARD_EXE },
  ];
  const packaged = [{ AppId: 'Example.Calculator_8wekyb3d8bbwe!App', Name: 'Example Calculator', Root: CALC, Executable: 'Calculator.exe', Version: '1.0.0.0', Stub: false }];
  const scans = [], spawned = [], errors = [];
  const run = async (file, args) => {
    const script = decode(args);
    scans.push(script);
    if (!scan) throw new Error('no scan');
    if (script === '#apps') return { stdout: JSON.stringify(shortcuts), stderr: '' };
    if (script === '#packaged') return { stdout: JSON.stringify(packaged), stderr: '' };
    throw new Error('unexpected PowerShell: ' + script.slice(0, 60));
  };
  const readScript = name => name === 'windows-apps.ps1' ? '#apps' : name === 'windows-packaged.ps1' ? '#packaged' : shipped(name);
  const inspector = {
    available: async () => true,
    game: async ({ exe }) => exe === GAME_EXE ? { code: 'game', message: 'Example Game is a game.' } : null,
    describe: async ({ exe }) => exe === GUARD_EXE ? { native: { available: false, refusal: { code: 'security', message: 'security software' } } } : { framework: 'win32', arch: 'x64', native: { available: true, note: 'Windows app' } },
    ...overrides,
  };
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    child.ended = false;
    child.stdin.on('finish', () => { child.ended = true; });
    child.send = row => child.stdout.write(JSON.stringify(row) + '\r\n');
    child.exit = code => child.emit('exit', code);
    spawned.push({ file, args, opts, child });
    return child;
  };
  const adapter = createAdapter({ env: ENV, home: HOME, fs: fakeFs(files), run, spawn, inspector, readScript, sleep: ms => ms > 1e6 ? new Promise(() => {}) : Promise.resolve(), pid: SELF, logError: text => errors.push(text) });
  const calls = [];
  const watch = (opts = { toDip }) => adapter.watchForeground((target, why) => calls.push({ target, why }), opts);
  return { adapter, spawned, calls, errors, scans, watch, child: () => spawned.at(-1).child };
}

const settle = async (done) => { for (let i = 0; i < 500 && !done(); i++) await new Promise(r => setImmediate(r)); };
async function send(w, row, count = w.calls.length + 1) {
  w.child().send(row);
  await settle(() => w.calls.length >= count);
  return w.calls.at(-1);
}

test('helper lines are JSON objects with a type; anything else is ignored', () => {
  assert.deepEqual(parseForegroundLine('{"type":"none","reason":"secure"}\r'), { type: 'none', reason: 'secure' });
  assert.equal(parseForegroundLine('Add-Type : warning'), null);
  assert.equal(parseForegroundLine('[1,2]'), null);
  assert.equal(parseForegroundLine('{"pid":1}'), null);
});

test('the bee hides for the secure desktop, the desktop, Windows itself, BeeDazzle and apps above it', () => {
  const ctx = { self: READY, pid: SELF };
  const hidden = extra => foregroundHidden(window(extra), ctx);
  assert.equal(foregroundHidden({ type: 'none', reason: 'secure' }, ctx), 'secure');
  assert.equal(foregroundHidden({ type: 'none', reason: 'none' }, ctx), 'none');
  assert.equal(foregroundHidden({ type: 'error', message: 'x' }, ctx), 'none');
  assert.equal(hidden({}), null);
  // BeeDazzle: its own process, or any BeeDazzle.exe. The apps it starts (its children) are apps.
  assert.equal(hidden({ pid: SELF, windowPid: SELF }), 'self');
  assert.equal(hidden({ exe: LOCAL + '\\Programs\\BeeDazzle\\BeeDazzle.exe' }), 'self');
  assert.equal(hidden({ parent: SELF }), null);
  // The desktop, the taskbar, Start, Alt+Tab, notifications, and Windows' own programs.
  const explorer = 'C:\\Windows\\explorer.exe';
  assert.equal(hidden({ class: 'Progman', exe: explorer }), 'none');
  assert.equal(hidden({ class: 'WorkerW', exe: explorer }), 'none');
  for (const cls of ['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'XamlExplorerHostIslandWindow', 'MultitaskingViewFrame', 'Windows.UI.Core.CoreWindow', 'TopLevelWindowForOverflowXamlIsland']) assert.equal(hidden({ class: cls }), 'system', cls);
  for (const exe of ['C:\\Windows\\SystemApps\\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\\StartMenuExperienceHost.exe', 'C:\\Windows\\SystemApps\\MicrosoftWindows.Client.CBS_cw5n1h2txyewy\\SearchHost.exe', 'C:\\Windows\\System32\\ApplicationFrameHost.exe', explorer, 'C:\\Windows\\System32\\Taskmgr.exe']) assert.equal(hidden({ class: 'X', exe }), 'system', exe);
  assert.equal(hidden({ class: 'Windows.UI.Core.CoreWindow', exe: 'C:\\Windows\\SystemApps\\Microsoft.LockApp_cw5n1h2txyewy\\LockApp.exe' }), 'secure');
  assert.equal(hidden({ exe: 'C:\\Windows\\System32\\consent.exe', integrity: 0x4000 }), 'secure');
  // Hidden or cloaked (another virtual desktop), minimized.
  assert.equal(hidden({ visible: false }), 'none');
  assert.equal(hidden({ cloaked: true }), 'none');
  assert.equal(hidden({ minimized: true }), 'minimized');
  // Above BeeDazzle: a higher integrity level, or a token it may not read. Not when BeeDazzle is as high.
  assert.equal(hidden({ integrity: 0x3000, elevated: true }), 'elevated');
  assert.equal(hidden({ integrity: -1, elevated: null }), 'elevated');
  assert.equal(foregroundHidden(window({ integrity: 0x3000, elevated: true }), { self: { ...READY, integrity: 0x3000, elevated: true }, pid: SELF }), null);
  assert.equal(foregroundHidden(window({ integrity: 0x2000, elevated: true }), { self: { elevated: false }, pid: SELF }), 'elevated');
  // An AppContainer app (low integrity) is below BeeDazzle: fine.
  assert.equal(hidden({ integrity: 0x1000 }), null);
  // Another account's or another session's window.
  assert.equal(hidden({ user: 'S-1-5-21-1000-2000-3000-1002' }), 'refused');
  assert.equal(hidden({ session: 2 }), 'refused');
  assert.equal(hidden({ exe: '' }), 'unknown');
});

test('a window\'s program maps to the listed app: its exe, or the app\'s own folder, never a shared one', () => {
  const list = [
    { id: 'discord', root: DISCORD, exe: DISCORD + '\\app-1.0.9\\Discord.exe', engine: 'electron' },
    { id: 'app:example-chat', root: CHAT, exe: CHAT_EXE, engine: 'electron' },
    { id: 'app:example-chat-tools', root: CHAT + '\\tools', exe: CHAT + '\\tools\\tool.exe', engine: 'electron' },
    { id: 'app:notepad', root: 'C:\\Windows\\System32', exe: 'C:\\Windows\\System32\\notepad.exe', engine: null },
    { id: 'app:example-notes', root: 'C:\\Program Files\\Example Notes', exe: NOTES_EXE, engine: null },
    { id: 'app:example-calculator', root: CALC, exe: CALC_EXE, engine: null, packaged: true },
  ];
  const id = exe => matchWindowApp(exe, list)?.id || null;
  assert.equal(id('c:\\program files\\example chat\\EXAMPLE CHAT.EXE'), 'app:example-chat');
  assert.equal(id(DISCORD + '\\app-1.0.8\\Discord.exe'), 'discord'); // an older Squirrel folder still running
  assert.equal(id(CHAT + '\\resources\\helper.exe'), 'app:example-chat');
  assert.equal(id(CHAT + '\\tools\\other.exe'), 'app:example-chat-tools'); // the deepest folder
  assert.equal(id('C:\\Windows\\System32\\notepad.exe'), 'app:notepad');
  assert.equal(id('C:\\Windows\\System32\\cmd.exe'), null); // the Windows folder is nobody's own
  assert.equal(id('C:\\Program Files\\Example Notes\\updater.exe'), null); // a native app is its exe alone
  assert.equal(id(CALC + '\\Plugins\\Calc.Helper.exe'), 'app:example-calculator');
  assert.equal(id('relative.exe'), null);
  assert.equal(id(''), null);
});

test('watchForeground runs the shipped helper with Windows PowerShell, its C# in the environment', async () => {
  const w = setup();
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  const { file, args, opts } = w.spawned[0];
  assert.equal(file, PS);
  assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(decode(args), shipped('windows-foreground.ps1').replace(/^\uFEFF/, ''));
  assert.equal(opts.env.BEEDAZZLE_SOURCE, shipped('windows-foreground.cs').replace(/^\uFEFF/, ''));
  assert.ok(!Object.keys(opts.env).some(k => k.toLowerCase() === 'psmodulepath'));
  assert.equal(opts.windowsHide, true);
  assert.deepEqual(opts.stdio, ['pipe', 'pipe', 'pipe']);
  stop();
  await settle(() => w.spawned[0].child.ended);
  assert.equal(w.spawned[0].child.ended, true, 'stop ends its input; it is never killed');
  w.spawned[0].child.exit(0);
  await settle(() => false);
  assert.equal(w.spawned.length, 1, 'not started again after stop');
  assert.deepEqual(w.calls, []);
  stop(); // twice is fine
});

test('a listed app in front gives a target; the same line again gives nothing; a move gives new bounds', async () => {
  const w = setup();
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  const first = await send(w, window());
  assert.deepEqual(first, { why: null, target: { app: 'app:example-chat', name: 'Example Chat', pid: 500, window: '1001', title: 'Example Chat', bounds: { x: 300, y: 150, width: 1200, height: 900 }, fullscreen: false, minimized: false } });
  w.child().send(window());
  await settle(() => false);
  assert.equal(w.calls.length, 1, 'nothing changed');
  // The same window moved and resized: same app, new bounds. Fields the bee doesn't use change nothing.
  w.child().send(window({ moving: true }));
  await settle(() => false);
  assert.equal(w.calls.length, 1);
  const moved = await send(w, window({ x: 340, width: 1000 }));
  assert.deepEqual(moved.target.bounds, { x: 340, y: 150, width: 1000, height: 900 });
  const full = await send(w, window({ x: 0, y: 0, width: 2560, height: 1440, fullscreen: true }));
  assert.equal(full.target.fullscreen, true);
  assert.equal((await send(w, window({ minimized: true }))).why, 'minimized');
  assert.equal((await send(w, window({ title: 'x'.repeat(300) }))).target.title.length, 200);
  stop();
});

test('bounds go through toDip when the shell gives it (physical pixels to Electron DIPs)', async () => {
  const w = setup({ toDip: r => ({ x: r.x / 1.5, y: r.y / 1.5, width: r.width / 1.5, height: r.height / 1.5 }) });
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  const { target } = await send(w, window({ x: 301, y: 150, width: 1200, height: 899 }));
  assert.deepEqual(target.bounds, { x: 201, y: 100, width: 800, height: 599 });
  stop();
});

test('which app owns the window in front, and which ones the bee stays away from', async () => {
  const w = setup();
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  const seen = async (extra) => { const c = await send(w, window({ hwnd: String(2000 + w.calls.length), ...extra })); return c.target ? c.target.app : c.why; };
  assert.equal(await seen({ exe: DISCORD + '\\app-1.0.9\\Discord.exe', title: 'Discord' }), 'discord');
  assert.equal(await seen({ exe: NOTES_EXE }), 'app:example-notes'); // native, changed while it runs
  assert.equal(await seen({ exe: GUARD_EXE }), 'refused'); // native, refused (security software)
  assert.equal(await seen({ exe: GAME_EXE }), 'refused'); // a game on Electron
  assert.equal(await seen({ exe: 'C:\\Tools\\portable.exe' }), 'unknown'); // not in the list
  // A window of a child process of an Electron app, its program elsewhere.
  assert.equal(await seen({ exe: LOCAL + '\\Temp\\chat-updater.exe', parentExe: CHAT_EXE }), 'app:example-chat');
  // …but a native app's child is not the app.
  assert.equal(await seen({ exe: LOCAL + '\\Temp\\notes-helper.exe', parentExe: NOTES_EXE }), 'unknown');
  // A UWP app: ApplicationFrameHost's frame holding the app's CoreWindow (the helper reports the app's pid).
  const uwp = await send(w, window({ hwnd: '3000', class: 'ApplicationFrameWindow', windowPid: 900, pid: 901, frame: true, exe: CALC_EXE, title: 'Calculator' }));
  assert.equal(uwp.target.app, 'app:example-calculator');
  assert.equal(uwp.target.pid, 901);
  // The same frame before its CoreWindow is inside: ApplicationFrameHost's own.
  assert.equal(await seen({ class: 'ApplicationFrameWindow', pid: 900, windowPid: 900, exe: 'C:\\Windows\\System32\\ApplicationFrameHost.exe' }), 'system');
  assert.equal(await seen({ pid: SELF, windowPid: SELF, exe: 'C:\\BeeDazzle\\BeeDazzle.exe' }), 'self');
  assert.equal((await send(w, { type: 'none', reason: 'secure' })).why, 'secure');
  // The list is scanned once (without icons) for all of that.
  assert.equal(w.scans.filter(s => s === '#apps').length, 1);
  stop();
});

test('a helper that stops is started again; one PowerShell may not compile makes the bee unavailable, once', async () => {
  const w = setup();
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  await send(w, window());
  w.child().exit(1);
  await settle(() => w.spawned.length === 2);
  assert.equal(w.calls.at(-1).why, 'restarting');
  w.child().send(READY);
  assert.equal((await send(w, window())).target.app, 'app:example-chat');
  stop();

  // Constrained language mode: the helper says why and exits 3.
  const locked = setup();
  locked.watch();
  await settle(() => locked.spawned.length === 1);
  locked.child().send({ type: 'error', code: 'language', message: 'This computer runs PowerShell in constrained language mode, so BeeDazzle can\'t follow the window in front.' });
  await settle(() => false);
  locked.child().exit(3);
  await settle(() => locked.calls.length === 1);
  assert.deepEqual(locked.calls, [{ target: null, why: 'unavailable' }]);
  assert.equal(locked.errors.length, 1);
  assert.match(locked.errors[0], /constrained language mode/);
  await settle(() => false);
  assert.equal(locked.spawned.length, 1);

  // Crashing over and over: given up after five starts in two minutes.
  const crashing = setup();
  crashing.watch();
  for (let i = 1; i <= 5; i++) { await settle(() => crashing.spawned.length === i); crashing.child().exit(255); }
  await settle(() => crashing.calls.at(-1)?.why === 'unavailable');
  assert.equal(crashing.calls.filter(c => c.why === 'unavailable').length, 1);
  assert.equal(crashing.spawned.length, 5);
  assert.equal(crashing.errors.length, 1);
});

test('when the app list can\'t be read, windows are unknown and the bee stays hidden', async () => {
  const w = setup({ scan: false });
  const stop = w.watch();
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  assert.equal((await send(w, window())).why, 'unknown');
  stop();
});

test('foreground() is one look with a helper of its own, which it ends', async () => {
  const w = setup();
  const look = w.adapter.foreground({ timeout: 1e9 });
  await settle(() => w.spawned.length === 1);
  w.child().send(READY);
  w.child().send(window());
  const target = await look;
  assert.equal(target.app, 'app:example-chat');
  await settle(() => w.spawned[0].child.ended);
  assert.equal(w.spawned[0].child.ended, true);
});

test('the helper fits Windows PowerShell 5.1: C# 5, and the command line and environment limits', () => {
  const source = shipped('windows-foreground.cs');
  const code = source.replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"/g, '""');
  // Add-Type in Windows PowerShell 5.1 compiles C# 5: none of these.
  for (const [what, re] of [['interpolated strings', /\$"/], ['null-conditional', /\?\.|\?\[/], ['out var', /\bout var\b/], ['nameof', /\bnameof\s*\(/], ['expression-bodied members', /\)\s*=>\s*[^{(;]*;\s*$/m]]) assert.doesNotMatch(code, re, what);
  // Every window it reports is read, never changed.
  for (const call of ['SetWindowPos', 'MoveWindow', 'ShowWindow', 'SetForegroundWindow', 'PostMessage', 'SendMessage', 'TerminateProcess', 'WriteProcessMemory']) assert.ok(!code.includes(call), call);
  assert.ok(source.length < 32767, 'the C# fits in one environment variable');
  const encoded = Buffer.from(shipped('windows-foreground.ps1'), 'utf16le').toString('base64');
  assert.ok(PS.length + encoded.length + 60 < 32767, 'the bootstrap fits in a command line');
});
