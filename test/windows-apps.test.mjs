// The Windows app list (desktop/host/windows-apps.ps1 + windows.mjs) and the adapter's
// app:<slug> support. The PowerShell output is a fixture; every process, file and command is a
// fake: nothing is listed, started, focused or closed for real.
import test from 'node:test';
import { allowedAppURL, captureRendererScope } from '../desktop/cdp.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createAdapter, parseWindowsArgs, quoteWindowsArg, squirrelTarget, parseShortcuts, tasklistImages } from '../desktop/host/windows.mjs';

const win = path.win32;
const HOME = 'C:\\Users\\Example User';
const LOCAL = HOME + '\\AppData\\Local', ROAMING = HOME + '\\AppData\\Roaming';
const ENV = { USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING, ProgramData: 'C:\\ProgramData', SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', NODE_OPTIONS: '--inspect', ELECTRON_RUN_AS_NODE: '1' };
const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const TASKLIST = 'C:\\Windows\\System32\\tasklist.exe', TASKKILL = 'C:\\Windows\\System32\\taskkill.exe', NETSTAT = 'C:\\Windows\\System32\\netstat.exe';
const USER_MENU = ROAMING + '\\Microsoft\\Windows\\Start Menu\\Programs';
const COMMON_MENU = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs';
const shippedScript = name => readFileSync(new URL(`../desktop/host/${name}`, import.meta.url), 'utf8');
const FLAGS = port => ['--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`];

function png(size, pad = 0) {
  const b = Buffer.alloc(33 + pad);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(size, 16); b.writeUInt32BE(size, 20);
  return b;
}
const b64 = data => Buffer.from(data).toString('base64');

// A small in-memory node:fs/promises with case-insensitive Windows paths.
function fakeFs(files = []) {
  const entries = new Map(), dirs = new Set();
  const key = p => win.resolve(p).toLowerCase();
  const addDirs = p => { for (let d = win.dirname(p); !dirs.has(key(d)); d = win.dirname(d)) { dirs.add(key(d)); if (win.dirname(d) === d) break; } };
  const enoent = p => Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' });
  const fs = {
    add(p, data = Buffer.alloc(0)) { entries.set(key(p), { name: win.resolve(p), data }); addDirs(p); },
    async stat(p) { if (entries.has(key(p)) || dirs.has(key(p))) return { isDirectory: () => dirs.has(key(p)) }; throw enoent(p); },
    async readdir(p) {
      if (!dirs.has(key(p))) throw enoent(p);
      const names = new Set();
      for (const d of dirs) if (win.dirname(d) === key(p) && d !== key(p)) names.add(win.basename(d));
      for (const e of entries.values()) if (key(win.dirname(e.name)) === key(p)) names.add(win.basename(e.name));
      return [...names];
    },
    async readFile(p) { const e = entries.get(key(p)); if (!e) throw enoent(p); return e.data; },
  };
  for (const f of files) fs.add(f);
  return fs;
}

const P = {
  discordRoot: LOCAL + '\\Discord',
  chatRoot: LOCAL + '\\ExampleChat',
  chatExe: LOCAL + '\\ExampleChat\\app-2.1.0\\ExampleChat.exe',
  notesExe: 'C:\\Program Files\\Example Notes\\Example Notes.exe',
  browserExe: 'C:\\Program Files\\Example\\Browser\\Application\\browser.exe',
  playerExe: 'C:\\Program Files (x86)\\Example Player\\player.exe',
  editorExe: 'C:\\Program Files\\Example Editor\\editor.exe',
  studioLauncher: 'C:\\Program Files\\Example Studio\\launcher.exe',
  studioMain: 'C:\\Program Files\\Example Studio\\app\\studio.exe',
  notionExe: LOCAL + '\\Programs\\Notion\\Notion.exe',
};
const FILES = [
  P.discordRoot + '\\Update.exe', P.discordRoot + '\\app-1.0.9\\Discord.exe', P.discordRoot + '\\app-1.0.10\\Discord.exe',
  P.chatRoot + '\\Update.exe', P.chatRoot + '\\app-2.0.0\\ExampleChat.exe', P.chatExe, P.chatRoot + '\\app-2.1.0\\resources\\app.asar', P.chatRoot + '\\app-2.2.0\\resources\\app.asar',
  P.notesExe, 'C:\\Program Files\\Example Notes\\resources\\app.asar',
  P.browserExe, 'C:\\Program Files\\Example\\Browser\\Application\\119.0.0.1\\setup.exe', 'C:\\Program Files\\Example\\Browser\\Application\\120.0.1.2\\chrome.dll',
  P.playerExe, 'C:\\Program Files (x86)\\Example Player\\libcef.dll',
  P.editorExe, 'C:\\Program Files\\Example Editor\\unins000.exe', 'C:\\Program Files\\Example Editor\\reference.chm',
  P.studioLauncher, 'C:\\Program Files\\Example Studio\\resources\\app.asar', P.studioMain,
  'C:\\Tools\\tool-a.exe', 'C:\\Tools\\tool-b.exe', 'C:\\Tools\\tool3.exe', 'C:\\Program Files\\BeeDazzle\\BeeDazzle.exe',
  P.notionExe, 'C:\\Windows\\explorer.exe', 'C:\\Windows\\hh.exe',
];
const row = (folder, link, target, args = '', icon = '', extra = {}) => ({ Link: `${folder}\\${link}.lnk`, Name: win.basename(link), Target: target, Arguments: args, WorkingDirectory: '', Icon: icon, ...extra });
// What windows-apps.ps1 prints for the fake Start menus (common folder first: the adapter sorts).
const SHORTCUTS = [
  row(COMMON_MENU, 'Example Notes', P.notesExe, '', b64(png(64, 3)), { WorkingDirectory: 'C:\\Program Files\\Example Notes' }),
  row(COMMON_MENU, 'Example Browser', P.browserExe, '--new-window -- https://example.com/', b64(png(64, 50000))),
  row(COMMON_MENU, 'Example Player\\Example Player', P.playerExe, '', b64('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
  row(COMMON_MENU, 'Example Editor\\Example Editor', P.editorExe, '', b64('not an image')),
  row(COMMON_MENU, 'Example Editor\\Uninstall Example Editor', 'C:\\Program Files\\Example Editor\\unins000.exe'),
  row(COMMON_MENU, 'Example Editor\\Example Editor Website', P.editorExe, '--open https://example.com/'),
  row(COMMON_MENU, 'Example Editor\\Example Reference', 'C:\\Program Files\\Example Editor\\reference.chm'),
  row(COMMON_MENU, 'Example Editor\\Example Topics', 'C:\\Windows\\hh.exe', 'C:\\Program Files\\Example Editor\\topics.chm'),
  row(COMMON_MENU, 'Example Studio', P.studioLauncher),
  row(COMMON_MENU, 'Example B\\Example Tool', 'C:\\Tools\\tool-b.exe'),
  row(COMMON_MENU, 'Example A\\Example Tool', 'C:\\Tools\\tool-a.exe'),
  row(COMMON_MENU, 'Tools\\工具', 'C:\\Tools\\tool3.exe'),
  row(COMMON_MENU, 'File Explorer', 'C:\\Windows\\explorer.exe'),
  row(COMMON_MENU, 'BeeDazzle', 'C:\\Program Files\\BeeDazzle\\BeeDazzle.exe'),
  row(COMMON_MENU, 'Gone App', 'C:\\Program Files\\Gone\\gone.exe'),
  row(COMMON_MENU, 'Control Panel Thing', ''),
  row(USER_MENU, 'Discord Inc\\Discord', P.discordRoot + '\\Update.exe', '--processStart Discord.exe', b64(png(64))),
  row(USER_MENU, 'Example Chat', P.chatRoot + '\\Update.exe', '--processStart "ExampleChat.exe" --process-start-args "--profile work"', b64(png(64, 1))),
  row(USER_MENU, 'Notes', P.notesExe, '', b64(png(64, 2))),
  row(USER_MENU, 'Example Web App', P.browserExe, '--profile-directory=Default --app-id=abcdefghijklmnop'),
];

const proc = (pid, exe, commandLine, extra = {}) => ({ ProcessId: pid, ParentProcessId: 1, ExecutablePath: exe, CommandLine: commandLine, CreationDate: 1700000000000 + pid, ...extra });
const csv = list => list.map(p => `"${win.basename(p.ExecutablePath)}","${p.ProcessId}","Console","1","123,456 K"`).join('\r\n') + '\r\n';
const NO_TASKS = 'INFO: No tasks are running which match the specified criteria.\r\n';
const decode = args => Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');

function world({ procs = [], shortcuts = SHORTCUTS, onSpawn, onTaskkill = (args, state) => { state.procs = state.procs.filter(p => p.ProcessId !== Number(args[1])); } } = {}) {
  const fs = fakeFs(FILES);
  const calls = [], spawned = [], scans = [], read = [];
  const state = { procs, netstat: { TCP: '', TCPv6: '' }, scanError: null };
  let clock = 0;
  const run = async (file, args, opts) => {
    calls.push({ file, args, opts });
    if (file === TASKLIST) {
      const filter = args.includes('/FI') ? args[args.indexOf('/FI') + 1] : null;
      let m, list = state.procs;
      if (filter && (m = /^IMAGENAME eq (.+)$/.exec(filter))) list = list.filter(p => win.basename(p.ExecutablePath).toLowerCase() === m[1].toLowerCase());
      else if (filter && (m = /^PID eq (\d+)$/.exec(filter))) list = list.filter(p => p.ProcessId === Number(m[1]));
      else if (filter) throw new Error('unexpected filter ' + filter);
      return { stdout: list.length ? csv(list) : NO_TASKS, stderr: '' };
    }
    if (file === TASKKILL) { onTaskkill(args, state); return { stdout: '', stderr: '' }; }
    if (file === NETSTAT) return { stdout: state.netstat[args[args.indexOf('-p') + 1]], stderr: '' };
    if (file === PS && args.includes('-EncodedCommand')) {
      const script = decode(args);
      if (script === shippedScript('windows-apps.ps1')) {
        scans.push({ args, opts });
        if (state.scanError) throw state.scanError;
        return { stdout: '\uFEFF' + JSON.stringify(shortcuts) + '\r\n', stderr: '' };
      }
      if (script.includes('Win32_Process')) {
        const list = script.includes('ProcessId=') ? state.procs.filter(p => p.ProcessId === Number(opts.env.BEEDAZZLE_PID))
          : state.procs.filter(p => win.basename(p.ExecutablePath).toLowerCase() === opts.env.BEEDAZZLE_IMAGE.toLowerCase());
        return { stdout: list.length ? JSON.stringify(list.length === 1 ? list[0] : list) : '', stderr: '' };
      }
      if (script.includes('AppActivate')) return { stdout: 'True\r\n', stderr: '' };
      if (script.includes('VersionInfo')) return { stdout: '3.4.5\r\n', stderr: '' };
    }
    throw new Error('unexpected command ' + file + ' ' + args.join(' '));
  };
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.unref = () => {};
    spawned.push({ file, args, opts });
    setImmediate(() => { onSpawn?.(file, args, state); child.emit('spawn'); });
    return child;
  };
  const readScript = async name => { read.push(name); return shippedScript(name); };
  const adapter = createAdapter({ env: ENV, home: HOME, fs, run, spawn, now: () => clock, sleep: async ms => { clock += ms; }, tmpdir: () => LOCAL + '\\Temp', scriptDir: 'C:\\BeeDazzle\\desktop\\host', readScript });
  return { adapter, calls, spawned, scans, read, state, time: () => clock, tick: ms => { clock += ms; }, taskkills: () => calls.filter(c => c.file === TASKKILL).map(c => c.args) };
}

test('Windows command lines split the way CommandLineToArgvW does, the inverse of quoteWindowsArg', () => {
  const argv = ['C:\\Program Files\\Example\\app.exe', 'a "quoted" word', 'trailing\\', 'C:\\dir with space\\', 'back\\\\"slash', '', 'plain', 'tab\there', '--flag=a b'];
  assert.deepEqual(parseWindowsArgs(argv.map(quoteWindowsArg).join(' ')), argv);
  assert.deepEqual(parseWindowsArgs('"a""b" c\\\\d  "e f'), ['a"b', 'c\\\\d', 'e f']);
  assert.deepEqual(parseWindowsArgs('  \t '), []);
  assert.deepEqual(parseWindowsArgs(null), []);
});

test('Squirrel shortcuts lead to the app exe and its start arguments', () => {
  assert.deepEqual(squirrelTarget('C:\\Users\\E\\AppData\\Local\\Chat\\Update.exe', '--processStart "Example Chat.exe" --process-start-args "--a \\"b c\\""'),
    { root: 'C:\\Users\\E\\AppData\\Local\\Chat', image: 'Example Chat.exe', args: ['--a', 'b c'] });
  assert.deepEqual(squirrelTarget('C:\\x\\UPDATE.EXE', '--processStart=App.exe'), { root: 'C:\\x', image: 'App.exe', args: [] });
  assert.equal(squirrelTarget('C:\\x\\Setup.exe', '--processStart App.exe'), null);
  assert.equal(squirrelTarget('Update.exe', '--processStart App.exe'), null, 'relative');
  assert.equal(squirrelTarget('C:\\x\\Update.exe', '--processStart ..\\evil.exe'), null);
  assert.equal(squirrelTarget('C:\\x\\Update.exe', "--processStart it's.exe"), null, 'not safe inside a WQL string');
  assert.equal(squirrelTarget('C:\\x\\Update.exe', '--update https://example.com/'), null);
});

test('the scanner output and tasklist are parsed defensively', () => {
  const one = { Link: 'C:\\a.lnk', Name: 'A', Target: 'C:\\a.exe', Arguments: null, WorkingDirectory: 5, Icon: '' };
  assert.deepEqual(parseShortcuts(JSON.stringify(one)), [{ link: 'C:\\a.lnk', name: 'A', target: 'C:\\a.exe', arguments: '', workingDirectory: '', icon: '' }]);
  assert.equal(parseShortcuts('\uFEFF' + JSON.stringify([one, { Link: 'C:\\b.lnk', Name: 'B' }, null, 7])).length, 1);
  assert.deepEqual(parseShortcuts(''), []);
  assert.deepEqual(parseShortcuts(' \r\n'), []);
  assert.throws(() => parseShortcuts('not json'));
  assert.deepEqual([...tasklistImages('"Example Notes.exe","12","Console","1","1 K"\r\n"svchost.exe","4","Services","0","2 K"\r\n' + NO_TASKS)], ['example notes.exe', 'svchost.exe']);
});

test('the shipped windows-apps.ps1 only reads shortcuts and icons, in Windows PowerShell 5.1 syntax', () => {
  const script = shippedScript('windows-apps.ps1');
  assert.match(script, /^[\x09\x0a\x0d\x20-\x7e]*$/, 'ASCII only: -EncodedCommand text and 5.1 read it the same way');
  assert.match(script, /\$env:BEEDAZZLE_FOLDERS/); assert.match(script, /\$env:BEEDAZZLE_ICONS/);
  assert.match(script, /CreateShortcut\(/); assert.match(script, /ConvertTo-Json -InputObject/);
  for (const banned of [/Start-Process/i, /Stop-Process/i, /Invoke-Item/i, /\.Kill\(/i, /\.Run\(/, /\.Exec\(/, /\.Save\(\s*\)/, /Remove-Item/i, /Set-Content/i, /Out-File/i, /Invoke-Expression|\biex\b/i, /\?\?/, /\?\./, /&&/, /\|\|/, /-Parallel/i, /\bparam\s*\(/i])
    assert.doesNotMatch(script, banned);
});

test('listApps: Start menu apps with ids, names, icons, engines, paths and running state', async () => {
  const w = world({ procs: [
    proc(5100, P.notesExe, `"${P.notesExe}"`), proc(5101, P.notesExe, `"${P.notesExe}" --type=renderer`, { ParentProcessId: 5100 }),
    proc(5200, P.chatExe, `"${P.chatExe}" --profile work`), proc(5300, P.editorExe, `"${P.editorExe}"`),
  ] });
  const apps = await w.adapter.listApps();
  assert.deepEqual(apps.map(({ icon, ...x }) => x), [
    { id: 'discord', name: 'Discord', engine: 'electron', path: P.discordRoot, running: false },
    { id: 'app:example-browser', name: 'Example Browser', engine: 'chromium', path: win.dirname(P.browserExe), running: false },
    { id: 'app:example-chat', name: 'Example Chat', engine: 'electron', path: P.chatRoot, running: true },
    { id: 'app:example-editor', name: 'Example Editor', engine: null, path: win.dirname(P.editorExe), running: true },
    { id: 'app:example-player', name: 'Example Player', engine: 'chromium', path: win.dirname(P.playerExe), running: false },
    { id: 'app:example-studio', name: 'Example Studio', engine: 'electron', path: win.dirname(P.studioLauncher), running: false },
    { id: 'app:example-tool', name: 'Example Tool', engine: null, path: 'C:\\Tools', running: false },
    { id: 'app:example-tool-2', name: 'Example Tool', engine: null, path: 'C:\\Tools', running: false },
    { id: 'app:notes', name: 'Notes', engine: 'electron', path: win.dirname(P.notesExe), running: true },
    { id: 'notion', name: 'Notion', engine: 'electron', path: win.dirname(P.notionExe), running: false },
    { id: 'app:tool3', name: '工具', engine: null, path: 'C:\\Tools', running: false },
  ]);
  const icon = id => apps.find(x => x.id === id).icon;
  assert.equal(icon('discord'), 'data:image/png;base64,' + b64(png(64)));
  assert.equal(icon('app:example-chat'), 'data:image/png;base64,' + b64(png(64, 1)));
  assert.equal(icon('app:notes'), 'data:image/png;base64,' + b64(png(64, 2)), "the user's Start menu before the common one");
  for (const id of ['app:example-browser', 'app:example-player', 'app:example-editor', 'notion', 'app:example-tool']) assert.equal(icon(id), null, id);
  // Each tool exe is its own app, in link order.
  assert.deepEqual((await w.adapter.inventory(['app:example-tool', 'app:example-tool-2'])).map(x => x.app), ['app:example-tool', 'app:example-tool-2']);
  assert.deepEqual(w.spawned, []); assert.deepEqual(w.taskkills(), []);
});

test('the scan runs the shipped script as -EncodedCommand with BEEDAZZLE_* values, once, until a refresh', async () => {
  const w = world();
  // The 2 s inventory poll builds the list without icons; listApps then asks for them once.
  assert.deepEqual(await w.adapter.inventory(['app:example-chat', 'app:nope', 'app:Bad!', 'discord']), [
    { app: 'app:example-chat', installed: true, path: P.chatRoot, pid: 0 },
    { app: 'app:nope', installed: false, path: '', pid: 0 },
    { app: 'app:Bad!', installed: false, path: '', pid: 0 },
    { app: 'discord', installed: true, path: P.discordRoot, pid: 0 },
  ]);
  await w.adapter.inventory(['app:example-chat']);
  assert.equal(w.scans.length, 1);
  const [first] = w.scans;
  assert.deepEqual(first.args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(first.args.length, 5);
  assert.ok(!first.args.some(a => /^-File$/i.test(a)));
  assert.equal(first.opts.env.BEEDAZZLE_FOLDERS, `${USER_MENU}|${COMMON_MENU}`);
  assert.equal(first.opts.env.BEEDAZZLE_ICONS, '0');
  assert.equal(first.opts.timeout, 60000); assert.equal(first.opts.maxBuffer, 64 << 20); assert.equal(first.opts.windowsHide, true);
  assert.deepEqual(w.read, ['windows-apps.ps1']);

  await w.adapter.listApps();
  assert.equal(w.scans.length, 2);
  assert.equal(w.scans[1].opts.env.BEEDAZZLE_ICONS, '1'); assert.equal(w.scans[1].opts.timeout, 120000);
  await w.adapter.listApps();
  await w.adapter.inventory(['app:example-chat']);
  assert.equal(w.scans.length, 2, 'cached, icons included');
  await w.adapter.listApps({ refresh: true });
  assert.equal(w.scans.length, 3);
  assert.deepEqual(w.read, ['windows-apps.ps1'], 'the script is read once');
});

test('a failed scan is reported to listApps, and the poll does not retry it for a minute', async () => {
  const w = world();
  w.state.scanError = new Error('timed out');
  assert.deepEqual(await w.adapter.inventory(['app:example-chat']), [{ app: 'app:example-chat', installed: false, path: '', pid: 0 }]);
  await w.adapter.inventory(['app:example-chat']);
  assert.equal(w.scans.length, 1);
  await assert.rejects(w.adapter.listApps(), /timed out/);
  assert.equal(w.scans.length, 2);
  w.state.scanError = null;
  w.tick(30000);
  assert.equal((await w.adapter.inventory(['app:example-chat']))[0].installed, false);
  w.tick(31000);
  assert.equal((await w.adapter.inventory(['app:example-chat']))[0].installed, true);
  assert.equal(w.scans.length, 3);
});

test('launch quits a Squirrel app without /F and relaunches its newest exe with its start arguments and the two flags', async () => {
  const w = world({ procs: [proc(5200, P.chatExe, `"${P.chatExe}" --profile work`), proc(5201, P.chatExe, `"${P.chatExe}" --type=gpu-process`, { ParentProcessId: 5200 })],
    onSpawn: (file, args, state) => state.procs.push(proc(5400, file, [file, ...args].map(quoteWindowsArg).join(' '))) });
  assert.equal((await w.adapter.inventory(['app:example-chat']))[0].pid, 5200);
  await assert.rejects(w.adapter.launch({ app: 'app:example-chat', expectedPID: 1, port: 9333 }), /restarted while connecting/);
  assert.deepEqual(await w.adapter.launch({ app: 'app:example-chat', expectedPID: 5200, port: 9333 }), { pid: 5400, path: P.chatRoot, resources: win.dirname(P.chatExe) + '\\resources\\' });
  assert.deepEqual(w.taskkills(), [['/PID', '5200']]);
  assert.equal(w.spawned.length, 1);
  const [s] = w.spawned;
  assert.equal(s.file, P.chatExe);
  assert.deepEqual(s.args, ['--profile', 'work', ...FLAGS(9333)]);
  assert.equal(s.opts.cwd, win.dirname(P.chatExe)); assert.equal(s.opts.detached, true);
  assert.equal(s.opts.env.NODE_OPTIONS, undefined); assert.equal(s.opts.env.ELECTRON_RUN_AS_NODE, undefined); assert.equal(s.opts.env.LOCALAPPDATA, LOCAL);
  const meta = await w.adapter.metadata('app:example-chat');
  assert.deepEqual({ ...meta, accessibilityClient: undefined }, { bundleID: 'app:example-chat', name: 'Example Chat', path: P.chatRoot, executable: P.chatExe, version: '2.1.0', build: '2.1.0',
    runtime: 'electron', engine: 'electron', pid: 5400, startedAt: 1700000005400, accessibility: false, accessibilityClient: undefined });
});

test('launch puts the flags before a bare -- in the shortcut arguments, and finds a Chromium main process', async () => {
  const w = world({ onSpawn: (file, args, state) => state.procs.push(proc(5500, file, [file, ...args].map(quoteWindowsArg).join(' '))) });
  const launched = await w.adapter.launch({ app: 'app:example-browser', expectedPID: 0, port: 9444 });
  assert.deepEqual(launched, { pid: 5500, path: win.dirname(P.browserExe) });
  const url = 'https://example.com/collection/tracks';
  const scope = captureRendererScope(launched.path, [{ type: 'page', url }], launched.resources, 'win32');
  assert.equal(scope.resources, null);
  assert.equal(allowedAppURL(scope, url), true);
  assert.equal(allowedAppURL(scope, 'file:///C:/Program%20Files/Example%20Browser/local.html'), false);
  assert.deepEqual(w.spawned.map(s => [s.file, s.args, s.opts.cwd]), [[P.browserExe, ['--new-window', ...FLAGS(9444), '--', 'https://example.com/'], win.dirname(P.browserExe)]]);
  assert.deepEqual(w.taskkills(), []);
  const meta = await w.adapter.metadata('app:example-player');
  assert.deepEqual([meta.runtime, meta.engine, meta.version, meta.pid], ['cef', 'chromium', '3.4.5', 0]);
  assert.equal((await w.adapter.metadata('app:example-editor')).runtime, 'native');
  assert.equal((await w.adapter.metadata('discord')).engine, undefined, 'Discord metadata keeps its shape');
});

test('launch finds a main process with another exe name by its loopback listener, and remembers it', async () => {
  const w = world({ onSpawn: (file, args, state) => {
    // The launcher starts the real app, which listens on the port without the flag in its command line.
    state.procs.push(proc(5600, P.studioMain, `"${P.studioMain}"`));
    state.netstat.TCP = `\r\nActive Connections\r\n\r\n  Proto  Local Address          Foreign Address        State           PID\r\n  TCP    127.0.0.1:9555         0.0.0.0:0              LISTENING       5600\r\n`;
  } });
  assert.deepEqual(await w.adapter.launch({ app: 'app:example-studio', expectedPID: 0, port: 9555 }), { pid: 5600, path: win.dirname(P.studioLauncher), resources: win.dirname(P.studioMain) + '\\resources\\' });
  assert.deepEqual(w.spawned.map(s => [s.file, s.args]), [[P.studioLauncher, FLAGS(9555)]]);
  assert.equal((await w.adapter.inventory(['app:example-studio']))[0].pid, 5600, 'found by its own exe name now');
  assert.equal((await w.adapter.listApps()).find(x => x.id === 'app:example-studio').running, true);
  assert.equal((await w.adapter.metadata('app:example-studio')).executable, P.studioMain);

  // Quitting it later uses that process too.
  w.state.netstat.TCP = '';
  w.state.procs = [proc(5600, P.studioMain, `"${P.studioMain}"`)];
  await assert.rejects(w.adapter.launch({ app: 'app:example-studio', expectedPID: 5600, port: 9556 }), /did not start/);
  assert.deepEqual(w.taskkills(), [['/PID', '5600']]);
});

test('a listener outside the install, or not on loopback, is not taken', async () => {
  for (const [exe, address] of [['C:\\Elsewhere\\other.exe', '127.0.0.1'], [P.studioMain, '0.0.0.0']]) {
    const w = world({ onSpawn: (file, args, state) => {
      state.procs.push(proc(5700, exe, `"${exe}"`));
      state.netstat.TCP = `  TCP    ${address}:9666         0.0.0.0:0              LISTENING       5700\r\n`;
    } });
    await assert.rejects(w.adapter.launch({ app: 'app:example-studio', expectedPID: 0, port: 9666 }), /Example Studio did not start with the connection enabled/);
    assert.ok(w.time() >= 15000);
    assert.equal((await w.adapter.inventory(['app:example-studio']))[0].pid, 0);
  }
});

test('never a force-quit; apps without a web engine and unknown ids are refused before anything happens', async () => {
  const w = world({ procs: [proc(5300, P.editorExe, `"${P.editorExe}"`), proc(5100, P.notesExe, `"${P.notesExe}"`)], onTaskkill: () => {} });
  await assert.rejects(w.adapter.launch({ app: 'app:example-editor', expectedPID: 5300, port: 9222 }), { message: 'Example Editor isn’t built on Electron or Chromium, so BeeDazzle can’t connect to it.' });
  await assert.rejects(w.adapter.launch({ app: 'app:nope', expectedPID: 0, port: 9222 }), /Install the app first/);
  await assert.rejects(w.adapter.launch({ app: 'app:Nope', expectedPID: 0, port: 9222 }), /Unknown app identifier/);
  await assert.rejects(w.adapter.launch({ app: 'app:notes', expectedPID: 5100, port: 80 }), /Invalid debugging port/);
  assert.deepEqual(w.taskkills(), []);
  // An app that keeps running after the close request is left alone.
  await assert.rejects(w.adapter.launch({ app: 'app:notes', expectedPID: 5100, port: 9222 }), /Notes is still running.*never force-quits/);
  assert.deepEqual(w.taskkills(), [['/PID', '5100']]);
  assert.ok(w.time() >= 10000 && w.time() < 11000);
  assert.ok(!w.calls.some(c => c.args.some(a => /^\/F$/i.test(a))));
  assert.deepEqual(w.spawned, []);
  await assert.rejects(w.adapter.focus('app:nope'), /Install the app first/);
  await assert.rejects(w.adapter.metadata('app:nope'), /Install the app first/);
});

test('focus brings a running app:<slug> forward, and starts a closed one through its shortcut without flags', async () => {
  const w = world({ procs: [proc(5100, P.notesExe, `"${P.notesExe}"`)] });
  await w.adapter.focus('app:notes');
  assert.deepEqual(w.spawned, []);
  const activate = w.calls.find(c => c.file === PS && decode(c.args).includes('AppActivate'));
  assert.equal(activate.opts.env.BEEDAZZLE_PID, '5100');
  await w.adapter.focus('app:example-chat');
  await w.adapter.focus('app:example-browser');
  assert.deepEqual(w.spawned.map(s => [s.file, s.args, s.opts.cwd]), [
    [P.chatExe, ['--profile', 'work'], win.dirname(P.chatExe)],
    [P.browserExe, ['--new-window', '--', 'https://example.com/'], win.dirname(P.browserExe)],
  ]);
  assert.deepEqual(w.taskkills(), []);
});
