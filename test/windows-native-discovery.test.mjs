// Discovery for the native engine on Windows, from files alone (no real Windows): game stores,
// launchers and anti-cheat; programs in the Windows folder; packaged apps from their
// AppxManifest.xml; which .NET runs an app; AnyCPU .NET programs. Every program, manifest and
// folder here is a small fake with example names.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readPe } from '../desktop/windows-native/engine/pe.mjs';
import { frameworkOf, refusal, antiCheatIn, ANTI_CHEAT_SERVICES } from '../desktop/windows-native/engine/policy.mjs';
import { packageOf, dotnetOf } from '../desktop/windows-native/engine/manifests.mjs';
import { createInspector } from '../desktop/windows-native/engine/inspect.mjs';
import { kitsFor } from '../desktop/windows-native/kits/index.mjs';
import { createAdapter } from '../desktop/host/windows.mjs';

const win = path.win32;

// A PE32+ program (PE32 for x86) with one section: its imports and, for .NET, a CLR header with
// these flags (1 IL only, 2 32-bit required, 0x20000 32-bit preferred) and assembly references.
function makePe({ machine = 0x8664, imports = [], references = null, clrFlags = 1 } = {}) {
  const plus = machine !== 0x14c, RVA = 0x1000, RAW = 0x400, section = Buffer.alloc(0x1000);
  let at = 0;
  const put = buf => { at = Math.ceil(at / 4) * 4; buf.copy(section, at); const rva = RVA + at; at += buf.length; return rva; };
  const cstr = s => Buffer.from(s + '\0', 'latin1');
  const names = imports.map(n => put(cstr(n)));
  const idesc = Buffer.alloc(20 * (imports.length + 1)); names.forEach((rva, i) => idesc.writeUInt32LE(rva, i * 20 + 12));
  const importRva = imports.length ? put(idesc) : 0;
  let clrRva = 0;
  if (references) {
    const meta = Buffer.concat([Buffer.from('BSJB'), Buffer.alloc(12), ...references.map(cstr)]), metaRva = put(meta);
    const clr = Buffer.alloc(72); clr.writeUInt32LE(72, 0); clr.writeUInt32LE(metaRva, 8); clr.writeUInt32LE(meta.length, 12); clr.writeUInt32LE(clrFlags, 16); clrRva = put(clr);
  }
  const optional = plus ? 240 : 224, pe = 0x80, opt = pe + 24, dirs = opt + (plus ? 112 : 96), file = Buffer.alloc(RAW + section.length);
  file.write('MZ', 0); file.writeUInt32LE(pe, 0x3c); file.writeUInt32LE(0x4550, pe);
  file.writeUInt16LE(machine, pe + 4); file.writeUInt16LE(1, pe + 6); file.writeUInt16LE(optional, pe + 20); file.writeUInt16LE(0x22, pe + 22);
  file.writeUInt16LE(plus ? 0x20b : 0x10b, opt);
  if (plus) file.writeBigUInt64LE(0x140000000n, opt + 24); else file.writeUInt32LE(0x400000, opt + 28);
  file.writeUInt32LE(16, dirs - 4);
  file.writeUInt32LE(importRva, dirs + 8); file.writeUInt32LE(idesc.length, dirs + 12);
  file.writeUInt32LE(clrRva, dirs + 112); file.writeUInt32LE(clrRva ? 72 : 0, dirs + 116);
  const sec = opt + optional; file.write('.rdata', sec); file.writeUInt32LE(section.length, sec + 8); file.writeUInt32LE(RVA, sec + 12); file.writeUInt32LE(section.length, sec + 16); file.writeUInt32LE(RAW, sec + 20);
  section.copy(file, RAW);
  return file;
}
const reader = buf => async (offset, length) => buf.subarray(offset, offset + length);
const WIN32 = ['KERNEL32.dll', 'USER32.dll', 'GDI32.dll', 'COMCTL32.dll'];

// An AppxManifest.xml. apps: [{ exe, attrs }] (attrs: EntryPoint or RuntimeBehavior and the like).
const appx = ({ name, arch = 'x64', deps = [], apps }) => `\uFEFF<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10" IgnorableNamespaces="uap uap10">
  <Identity Name="${name}" Publisher="CN=Example Publisher, O=Example, C=US" Version="1.0.0.0" ProcessorArchitecture="${arch}" />
  <Properties><DisplayName>Example</DisplayName><PublisherDisplayName>Example Publisher</PublisherDisplayName><Logo>logo.png</Logo></Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
    ${deps.map(d => `<PackageDependency Name="${d}" MinVersion="1.0.0.0" Publisher="CN=Example Publisher, O=Example, C=US" />`).join('\n    ')}
  </Dependencies>
  <Applications>
    ${apps.map(a => `<Application Id="${a.id || 'App'}" Executable="${a.exe}" ${a.attrs || ''}>
      <uap:VisualElements DisplayName="Example" Description="Example" BackgroundColor="transparent" Square150x150Logo="logo.png" Square44x44Logo="logo.png" />
    </Application>`).join('\n    ')}
  </Applications>
</Package>`;
const FULL_TRUST = 'EntryPoint="Windows.FullTrustApplication"';

// An in-memory file system with case-insensitive Windows paths that can also open files.
function fakeFs(files = {}) {
  const entries = new Map(Object.entries(files).map(([p, data]) => [win.resolve(p).toLowerCase(), { name: win.resolve(p), data: Buffer.isBuffer(data) ? data : Buffer.from(data) }]));
  const enoent = p => Object.assign(new Error('ENOENT ' + p), { code: 'ENOENT' });
  const isDir = p => [...entries.keys()].some(k => k.startsWith(win.resolve(p).toLowerCase() + '\\'));
  return {
    entries,
    async stat(p) { const e = entries.get(win.resolve(p).toLowerCase()); if (e) return { size: e.data.length, mtimeMs: 1, isFile: () => true, isDirectory: () => false }; if (isDir(p)) return { isFile: () => false, isDirectory: () => true }; throw enoent(p); },
    async readdir(p) { if (!isDir(p)) throw enoent(p); const out = new Set(); const root = win.resolve(p).toLowerCase() + '\\'; for (const [k, e] of entries) if (k.startsWith(root)) out.add(e.name.slice(root.length).split('\\')[0]); return [...out]; },
    async readFile(p) { const e = entries.get(win.resolve(p).toLowerCase()); if (!e) throw enoent(p); return e.data; },
    async open(p) { const e = entries.get(win.resolve(p).toLowerCase()); if (!e) throw enoent(p); return { async read(buf, off, len, pos) { const n = e.data.copy(buf, off, pos, pos + len); return { bytesRead: n }; }, async close() {} }; },
  };
}
const FRIDA = 'C:\\BeeDazzle\\frida';
const BINDING = FRIDA + '\\node_modules\\frida\\build\\frida_binding.node';
const SELF = { user: 'S-1-5-21-1-2-3-1001', integrity: 0x2000, elevated: false, session: 1 };
// The inspector over these files, with the real kit rules; nothing runs.
const inspectorOver = files => createInspector({ fs: fakeFs({ ...files, [BINDING]: 'MZ' }), ps: async () => JSON.stringify({ method: 'full', self: SELF, target: null, services: [] }),
  readScript: () => '', fridaDir: FRIDA, kits: async () => ({ kitsFor }), systemRoot: 'C:\\Windows', bundleDir: 'C:\\BeeDazzle' });
const closed = (inspector, name, exe) => inspector.describe({ name, exe, pid: 0, startedAt: 0 });
const decide = (exe, { name = 'Example', framework = 'win32', files = [], identity = '', services = [] } = {}) =>
  refusal({ app: { name, exe, arch: 'x64', framework, identity }, place: { systemRoot: 'C:\\Windows', bundleDir: 'C:\\BeeDazzle' }, seen: { names: [], files }, probe: { self: SELF, services } });
const is = (result, code, words) => { assert.equal(result?.code ?? null, code, JSON.stringify(result)); if (words) assert.match(result.message, words); };

// ---- files the app carries -----------------------------------------------------------------------

test('packageOf reads the package name, architecture, framework packages and whether the app is a UWP app', () => {
  const uwp = packageOf(appx({ name: 'Example.Calculator', deps: ['Microsoft.UI.Xaml.2.8', 'Microsoft.VCLibs.140.00'], apps: [{ exe: 'ExampleCalc.exe', attrs: 'EntryPoint="ExampleCalc.App"' }] }), 'ExampleCalc.exe');
  assert.deepEqual(uwp, { name: 'Example.Calculator', arch: 'x64', dependencies: ['Microsoft.UI.Xaml.2.8', 'Microsoft.VCLibs.140.00'], uwp: true });
  const desktop = packageOf(appx({ name: 'Example.Paint', deps: ['Microsoft.WindowsAppRuntime.1.6'], apps: [{ exe: 'PaintApp\\ExamplePaint.exe', attrs: FULL_TRUST }] }), 'PaintApp\\ExamplePaint.exe');
  assert.deepEqual([desktop.uwp, desktop.dependencies], [false, ['Microsoft.WindowsAppRuntime.1.6']]);
  // uap10:RuntimeBehavior decides when it is there; an AppContainer desktop program is not UWP.
  const behaviour = attrs => packageOf(appx({ name: 'Example.App', apps: [{ exe: 'App.exe', attrs }] }), 'App.exe').uwp;
  assert.equal(behaviour('uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="appContainer"'), false);
  assert.equal(behaviour('uap10:RuntimeBehavior="win32App" uap10:TrustLevel="mediumIL"'), false);
  assert.equal(behaviour('uap10:RuntimeBehavior="windowsApp" EntryPoint="Example.App"'), true);
  assert.equal(behaviour(''), false, 'neither: a program, not a UWP app');
  // Several apps in one package: the one whose program it is (slashes and case aside).
  const two = appx({ name: 'Example.Suite', apps: [{ id: 'Writer', exe: 'Writer\\Writer.exe', attrs: FULL_TRUST }, { id: 'Viewer', exe: 'Viewer/Viewer.exe', attrs: 'EntryPoint="Viewer.App"' }] });
  assert.equal(packageOf(two, 'viewer\\VIEWER.exe').uwp, true);
  assert.equal(packageOf(two, 'Writer\\Writer.exe').uwp, false);
  assert.equal(packageOf(two, 'Other.exe').uwp, false, 'none named: the first');
  // A dependency that is commented out does not count; neutral packages have no architecture.
  const commented = appx({ name: 'Example.Neutral', arch: 'neutral', deps: ['Microsoft.VCLibs.140.00'], apps: [{ exe: 'A.exe', attrs: FULL_TRUST }] }).replace('<PackageDependency', '<!-- <PackageDependency Name="Microsoft.UI.Xaml.2.8" /> --><PackageDependency');
  assert.deepEqual([packageOf(commented, 'A.exe').arch, packageOf(commented, 'A.exe').dependencies], [null, ['Microsoft.VCLibs.140.00']]);
  assert.equal(packageOf('<Package><Applications /></Package>'), null);
  assert.equal(packageOf('not xml at all'), null);
});

test('dotnetOf: runtimeconfig.json names .NET (Core), .exe.config names .NET Framework, a managed .exe is .NET Framework', () => {
  const config = runtimeOptions => JSON.stringify({ runtimeOptions });
  assert.equal(dotnetOf({ runtimeconfig: config({ tfm: 'net8.0', framework: { name: 'Microsoft.NETCore.App', version: '8.0.0' } }) }), 'core');
  assert.equal(dotnetOf({ runtimeconfig: config({ tfm: 'net8.0-windows', frameworks: [{ name: 'Microsoft.NETCore.App' }, { name: 'Microsoft.WindowsDesktop.App' }] }) }), 'core');
  assert.equal(dotnetOf({ runtimeconfig: '\uFEFF' + config({ includedFrameworks: [{ name: 'Microsoft.WindowsDesktop.App', version: '8.0.0' }] }) }), 'core', 'self-contained, with a byte order mark');
  // A runtimeconfig.json that names no .NET, or is not JSON, says nothing: the other files decide.
  assert.equal(dotnetOf({ runtimeconfig: config({ framework: { name: 'Example.Runtime' } }) }), null);
  assert.equal(dotnetOf({ runtimeconfig: '{ not json', config: '<configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.8" /></startup></configuration>' }), 'framework');
  assert.equal(dotnetOf({ config: '<configuration><startup><supportedRuntime version="v2.0.50727" /></startup></configuration>' }), 'framework2');
  assert.equal(dotnetOf({ config: '<configuration><startup><supportedRuntime version="v2.0.50727" /><supportedRuntime version="v4.0" /></startup></configuration>' }), 'framework');
  assert.equal(dotnetOf({ config: '<configuration><!-- <supportedRuntime version="v4.0" /> --></configuration>' }), null);
  assert.equal(dotnetOf({ clr: true, imports: ['mscoree.dll'] }), 'framework');
  assert.equal(dotnetOf({ clr: true, imports: [] }), null);
  assert.equal(dotnetOf({ imports: WIN32 }), null);
});

test('pe.mjs: an AnyCPU .NET program says so; 32-bit required or preferred stays x86', async () => {
  const flags = async clrFlags => { const pe = await readPe(reader(makePe({ machine: 0x14c, imports: ['mscoree.dll'], references: ['PresentationFramework'], clrFlags }))); return [pe.arch, pe.anyCpu]; };
  assert.deepEqual(await flags(1), ['x86', true]);
  assert.deepEqual(await flags(1 | 2), ['x86', false]);
  assert.deepEqual(await flags(1 | 0x20000), ['x86', false]);
  assert.deepEqual(await flags(0), ['x86', false], 'not IL only (C++/CLI)');
  const x64 = await readPe(reader(makePe({ imports: ['mscoree.dll'], references: [] })));
  assert.deepEqual([x64.arch, x64.anyCpu], ['x64', false]);
  assert.equal((await readPe(reader(makePe({ machine: 0x14c, imports: WIN32 })))).anyCpu, false);
});

// ---- policy ------------------------------------------------------------------------------------

test('frameworkOf: a packaged app’s framework packages and UWP apps, before they run', () => {
  const f = (names, extra) => frameworkOf({ names, ...extra });
  assert.deepEqual(f(WIN32, { packages: ['Microsoft.VCLibs.140.00', 'Microsoft.VCLibs.140.00.UWPDesktop'] }), { framework: 'win32', evidence: null }, 'VCLibs alone is not XAML');
  assert.deepEqual(f(WIN32, { packages: ['Microsoft.VCLibs.140.00', 'Microsoft.UI.Xaml.2.8'] }), { framework: 'xaml', evidence: 'Microsoft.UI.Xaml.2.8' });
  assert.deepEqual(f(WIN32, { packages: ['Microsoft.WindowsAppRuntime.1.6'] }), { framework: 'xaml', evidence: 'Microsoft.WindowsAppRuntime.1.6' });
  assert.equal(f(['PresentationFramework.dll', 'System.Windows.Forms.dll'], { packages: ['Microsoft.WindowsAppRuntime.1.6'] }).framework, 'xaml', 'WinUI 3 before the WPF copies of a self-contained app');
  assert.deepEqual(f(['vccorlib140_app.dll'], { uwp: true }), { framework: 'xaml', evidence: 'UWP app' });
  assert.equal(f(['UnityPlayer.dll'], { uwp: true }).framework, 'game');
  assert.equal(f(['Qt6Core.dll'], { packages: ['Microsoft.VCLibs.140.00'] }).framework, 'qt6');
});

test('game launchers, games from stores and anti-cheat are refused, naming the product', () => {
  const launcher = (result, who) => is(result, 'game', new RegExp(`^${who.replace(/[.()]/g, '\\$&')} is a game launcher\\. Changing it could get your account banned`));
  const game = (result, product) => is(result, 'game', new RegExp(`^Example Game is a game from ${product.replace(/\./g, '\\.')}\\. Changing it could get your account banned, so BeeDazzle doesn’t change games\\.$`));
  // Blizzard: Battle.net, its Agent, and its games (their .build.info / .product.db, or _retail_).
  launcher(decide('C:\\Program Files (x86)\\Battle.net\\Battle.net Launcher.exe', { name: 'Battle.net' }), 'Battle.net');
  launcher(decide('C:\\Program Files (x86)\\Battle.net\\Battle.net.15000\\Battle.net.exe', { name: 'Battle.net' }), 'Battle.net');
  launcher(decide('C:\\ProgramData\\Battle.net\\Agent\\Agent.9000\\Agent.exe', { name: 'Agent' }), 'Agent (Battle.net)');
  game(decide('C:\\Program Files (x86)\\Example Game\\Example Game Launcher.exe', { name: 'Example Game', files: ['.build.info', '.product.db', 'Example Game Launcher.exe'] }), 'Battle.net');
  game(decide('D:\\Games\\Example Game\\_retail_\\ExampleGame.exe', { name: 'Example Game' }), 'Battle.net');
  // Steam itself, and its games in any library.
  launcher(decide('C:\\Program Files (x86)\\Steam\\steam.exe', { name: 'Steam' }), 'Steam');
  game(decide('D:\\SteamLibrary\\steamapps\\common\\Example Game\\ExampleGame.exe', { name: 'Example Game' }), 'Steam');
  // Epic: the launcher, and its games where they were put (.egstore at the game's root).
  launcher(decide('C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe', { name: 'Epic Games Launcher' }), 'Epic Games Launcher');
  game(decide('C:\\Program Files\\Epic Games\\ExampleGame\\ExampleGame.exe', { name: 'Example Game' }), 'Epic Games');
  game(decide('D:\\Games\\ExampleGame\\Binaries\\Win64\\ExampleGame.exe', { name: 'Example Game', files: ['.egstore'] }), 'Epic Games');
  // Riot: its client and games; Vanguard is anti-cheat.
  launcher(decide('C:\\Riot Games\\Riot Client\\RiotClientServices.exe', { name: 'Riot Client' }), 'Riot Client (Riot Games)');
  game(decide('C:\\Riot Games\\Example Game\\live\\ExampleGame.exe', { name: 'Example Game' }), 'Riot Games');
  is(decide('C:\\Program Files\\Riot Vanguard\\vgtray.exe', { name: 'Riot Vanguard', files: ['vgc.exe', 'vgk.sys', 'vgtray.exe'] }), 'anti_cheat', /anti-cheat \(Riot Vanguard\)/);
  // The EA app (a Qt app, refused all the same) and its games (__Installer at the game's root).
  launcher(decide('C:\\Program Files\\Electronic Arts\\EA Desktop\\EA Desktop\\EADesktop.exe', { name: 'EA', framework: 'qt6' }), 'EA');
  game(decide('C:\\Program Files\\EA Games\\Example Game\\ExampleGame.exe', { name: 'Example Game' }), 'EA');
  game(decide('D:\\Games\\Example Game\\ExampleGame.exe', { name: 'Example Game', files: ['__Installer'] }), 'EA');
  // Ubisoft Connect and its games (their uplay/upc loader).
  launcher(decide('C:\\Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\UbisoftConnect.exe', { name: 'Ubisoft Connect' }), 'Ubisoft Connect');
  game(decide('C:\\Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\games\\Example Game\\ExampleGame.exe', { name: 'Example Game' }), 'Ubisoft Connect');
  game(decide('D:\\Games\\Example Game\\ExampleGame.exe', { name: 'Example Game', files: ['uplay_r2_loader64.dll'] }), 'Ubisoft Connect');
  // Xbox: the app (by package), its games under XboxGames or with MicrosoftGame.config, Microsoft's own games.
  launcher(decide('C:\\Program Files\\WindowsApps\\Microsoft.GamingApp_2500.1.0.0_x64__8wekyb3d8bbwe\\XboxPcApp.exe', { name: 'XBOX', identity: 'Microsoft.GamingApp' }), 'XBOX');
  game(decide('C:\\XboxGames\\Example Game\\Content\\ExampleGame.exe', { name: 'Example Game' }), 'Xbox');
  game(decide('E:\\Games\\Example Game\\Content\\ExampleGame.exe', { name: 'Example Game', files: ['MicrosoftGame.config'] }), 'Xbox');
  game(decide('C:\\Program Files\\WindowsApps\\Microsoft.MicrosoftSolitaireCollection_4.0.0.0_x64__8wekyb3d8bbwe\\Solitaire.exe', { name: 'Example Game', identity: 'Microsoft.MicrosoftSolitaireCollection' }), 'Xbox');
  // When in doubt, a game is refused; a running anti-cheat service is named for any game.
  is(decide('C:\\Games\\Example Game\\ExampleGame.exe', { name: 'Example Game', framework: 'game' }), 'game', /^Example Game looks like a game\. Changing it could get your account banned/);
  is(decide('D:\\SteamLibrary\\steamapps\\common\\Example Game\\ExampleGame.exe', { name: 'Example Game', services: ['BEService'] }), 'anti_cheat', /anti-cheat \(BEService\) is running/);
  is(decide('C:\\Program Files (x86)\\Steam\\steam.exe', { name: 'Steam', services: ['BEService'] }), 'game', /game launcher/);
  // Not games: ordinary apps whose names only look like it.
  for (const exe of ['C:\\Program Files\\Example Steamworks Tools\\tool.exe', 'C:\\Program Files\\Example Game Studio\\launcher.exe', 'C:\\Program Files\\Example\\upcoming.exe', 'C:\\Program Files\\Example Origin Labs\\Origin64.exe']) assert.equal(decide(exe), null, exe);
});

test('anti-cheat drivers, services and files of every product are named', () => {
  const label = name => antiCheatIn([name])?.label;
  assert.equal(label('BEDaisy.sys'), 'BattlEye');
  assert.equal(label('BEClient_x64.dll'), 'BattlEye');
  assert.equal(label('EasyAntiCheat_EOS.sys'), 'EasyAntiCheat');
  assert.equal(label('vgk.sys'), 'Riot Vanguard');
  assert.equal(label('vgc.exe'), 'Riot Vanguard');
  assert.equal(label('faceit.sys'), 'FACEIT');
  assert.equal(label('ACE-BASE.sys'), 'Anti-Cheat Expert');
  assert.equal(label('npggNT.des'), 'nProtect GameGuard');
  assert.equal(label('GameMon.des'), 'nProtect GameGuard');
  assert.equal(label('xigncode.sys'), 'XIGNCODE');
  assert.equal(label('x3.xem'), 'XIGNCODE');
  assert.equal(label('randgrid.sys'), 'Ricochet');
  assert.equal(label('EAAntiCheat.GameServiceLauncher.exe'), 'EA AntiCheat');
  const services = new RegExp(ANTI_CHEAT_SERVICES);
  for (const name of ['BEService', 'BEDaisy', 'EasyAntiCheat_EOS', 'vgk', 'vgc', 'FACEIT', 'ACE-GAME', 'npggsvc', 'xhunter1', 'atvi-randgrid_sr', 'atvi-randgrid_msstore']) assert.match(name, services);
  assert.doesNotMatch('atvi-randgrid_', services);
});

test('programs in the Windows folder are part of Windows, except the Notepad and Paint stubs; Game Bar is too', () => {
  const tools = ['System32\\cmd.exe', 'System32\\charmap.exe', 'System32\\cleanmgr.exe', 'System32\\resmon.exe', 'System32\\mstsc.exe', 'System32\\odbcad32.exe', 'SysWOW64\\odbcad32.exe',
    'System32\\Magnify.exe', 'System32\\Narrator.exe', 'System32\\osk.exe', 'System32\\dfrgui.exe', 'System32\\LiveCaptions.exe', 'System32\\WindowsPowerShell\\v1.0\\powershell_ise.exe',
    'HelpPane.exe', 'SystemApps\\Example.Component_cw5n1h2txyewy\\ExampleComponent.exe'];
  for (const tool of tools) is(decide('C:\\Windows\\' + tool, { name: 'Example Tool' }), 'system', /^Example Tool is part of Windows, so BeeDazzle doesn’t change it\.$/);
  is(decide('c:\\windows\\system32\\CMD.EXE'), 'system');
  for (const stub of ['System32\\notepad.exe', 'SysWOW64\\notepad.exe', 'notepad.exe', 'System32\\mspaint.exe']) assert.equal(decide('C:\\Windows\\' + stub), null, stub);
  is(decide('C:\\Windows\\SystemApps\\Example.SecHealthUI_cw5n1h2txyewy\\SecHealthUI.exe', { name: 'Windows Security' }), 'security');
  // Game Bar: in the Store's folder, but part of Windows, not a game.
  is(decide('C:\\Program Files\\WindowsApps\\Microsoft.XboxGamingOverlay_7.0.0.0_x64__8wekyb3d8bbwe\\GameBar.exe', { name: 'Game Bar', framework: 'game', identity: 'Microsoft.XboxGamingOverlay' }), 'system', /^Game Bar is part of Windows/);
  assert.equal(decide('C:\\Program Files\\Example\\example.exe'), null);
  assert.equal(decide('C:\\Windowsill\\example.exe'), null, 'only the Windows folder itself');
});

// ---- inspect.mjs over fake folders --------------------------------------------------------------

test('inspect.mjs: a System32 tool is judged by its own imports, not the XAML DLLs beside it, and refused', async () => {
  const inspector = inspectorOver({
    'C:\\Windows\\System32\\charmap.exe': makePe({ imports: WIN32 }),
    'C:\\Windows\\System32\\notepad.exe': makePe({ imports: WIN32 }),
    'C:\\Windows\\System32\\Windows.UI.Xaml.dll': 'MZ', 'C:\\Windows\\System32\\PresentationFramework.dll': 'MZ', 'C:\\Windows\\System32\\EasyAntiCheat.sys': 'MZ',
  });
  const charmap = await closed(inspector, 'Character Map', 'C:\\Windows\\System32\\charmap.exe');
  assert.deepEqual([charmap.framework, charmap.kits, charmap.native.available, charmap.native.refusal.code], ['win32', ['win32'], false, 'system']);
  assert.match(charmap.native.refusal.message, /^Character Map is part of Windows/);
  const notepad = await closed(inspector, 'Notepad', 'C:\\Windows\\System32\\notepad.exe');
  assert.deepEqual([notepad.framework, notepad.native.available], ['win32', true], 'the classic stub is allowed');
});

test('inspect.mjs: packaged apps take their framework from AppxManifest.xml before they run', async () => {
  const APPS = 'C:\\Program Files\\WindowsApps';
  const calc = `${APPS}\\Example.Calculator_11.0.0.0_x64__8wekyb3d8bbwe`, paint = `${APPS}\\Example.Paint_11.0.0.0_x64__8wekyb3d8bbwe`;
  const tool = `${APPS}\\Example.Tool_1.0.0.0_x64__8wekyb3d8bbwe`, locked = `${APPS}\\Example.Locked_1.0.0.0_arm64__8wekyb3d8bbwe`;
  const inspector = inspectorOver({
    // A UWP app on WinUI 2: its program imports no XAML DLL at all.
    [`${calc}\\AppxManifest.xml`]: appx({ name: 'Example.Calculator', deps: ['Microsoft.UI.Xaml.2.8', 'Microsoft.VCLibs.140.00'], apps: [{ exe: 'ExampleCalc.exe', attrs: 'EntryPoint="ExampleCalc.App"' }] }),
    [`${calc}\\ExampleCalc.exe`]: makePe({ imports: ['api-ms-win-core-synch-l1-2-0.dll', 'vccorlib140_app.dll'] }),
    // A WinUI 3 desktop program in a subfolder of its package.
    [`${paint}\\AppxManifest.xml`]: appx({ name: 'Example.Paint', deps: ['Microsoft.WindowsAppRuntime.1.6', 'Microsoft.VCLibs.140.00.UWPDesktop'], apps: [{ exe: 'PaintApp\\ExamplePaint.exe', attrs: FULL_TRUST }] }),
    [`${paint}\\PaintApp\\ExamplePaint.exe`]: makePe({ imports: WIN32 }),
    // A desktop program in a package with only VCLibs: a classic window program.
    [`${tool}\\AppxManifest.xml`]: appx({ name: 'Example.Tool', deps: ['Microsoft.VCLibs.140.00.UWPDesktop'], apps: [{ exe: 'Tool.exe', attrs: FULL_TRUST }] }),
    [`${tool}\\Tool.exe`]: makePe({ imports: WIN32 }),
    // A program BeeDazzle may not read: its package says what it is.
    [`${locked}\\AppxManifest.xml`]: appx({ name: 'Example.Locked', arch: 'arm64', deps: ['Microsoft.UI.Xaml.2.8'], apps: [{ exe: 'Locked.exe', attrs: 'EntryPoint="Locked.App"' }] }),
  });
  const c = await closed(inspector, 'Example Calculator', `${calc}\\ExampleCalc.exe`);
  assert.deepEqual([c.framework, c.evidence, c.arch, c.kits, c.native.available, c.native.note], ['xaml', 'Microsoft.UI.Xaml.2.8', 'x64', ['xaml', 'win32'], true, 'WinUI app · changed while it runs']);
  const p = await closed(inspector, 'Example Paint', `${paint}\\PaintApp\\ExamplePaint.exe`);
  assert.deepEqual([p.framework, p.evidence, p.kits], ['xaml', 'Microsoft.WindowsAppRuntime.1.6', ['xaml', 'win32']]);
  const t = await closed(inspector, 'Example Tool', `${tool}\\Tool.exe`);
  assert.deepEqual([t.framework, t.kits], ['win32', ['win32']]);
  const l = await closed(inspector, 'Example Locked', `${locked}\\Locked.exe`);
  assert.deepEqual([l.framework, l.arch, l.native.refusal.code], ['xaml', 'arm64', 'architecture']);
});

test('inspect.mjs: Dev Home-like WinUI 3 .NET apps, AnyCPU .NET Framework apps and self-contained Windows Forms apps', async () => {
  const dev = 'C:\\Program Files\\WindowsApps\\Example.DevTools_0.2000.0.0_x64__8wekyb3d8bbwe';
  const host = 'C:\\Program Files (x86)\\Example Automate', forms = 'C:\\Program Files\\Example Forms';
  const selfContained = JSON.stringify({ runtimeOptions: { tfm: 'net8.0-windows10.0.22621.0', includedFrameworks: [{ name: 'Microsoft.NETCore.App', version: '8.0.0' }, { name: 'Microsoft.WindowsDesktop.App', version: '8.0.0' }] } });
  const inspector = inspectorOver({
    // A self-contained .NET 8 WinUI 3 app: the native launcher, its managed code, all of WPF and
    // Windows Forms beside it, and Windows App SDK from its framework package.
    [`${dev}\\AppxManifest.xml`]: appx({ name: 'Example.DevTools', deps: ['Microsoft.WindowsAppRuntime.1.5', 'Microsoft.VCLibs.140.00.UWPDesktop'], apps: [{ exe: 'DevTools.exe', attrs: FULL_TRUST }] }),
    [`${dev}\\DevTools.exe`]: makePe({ imports: WIN32 }), [`${dev}\\DevTools.dll`]: makePe({ machine: 0x14c, references: ['WinRT.Runtime'] }), [`${dev}\\DevTools.runtimeconfig.json`]: selfContained,
    [`${dev}\\PresentationFramework.dll`]: 'MZ', [`${dev}\\System.Windows.Forms.dll`]: 'MZ', [`${dev}\\wpfgfx_cor3.dll`]: 'MZ', [`${dev}\\coreclr.dll`]: 'MZ',
    // A .NET Framework WPF program built for any CPU, with its .exe.config.
    [`${host}\\Example.Host.exe`]: makePe({ machine: 0x14c, imports: ['mscoree.dll'], references: ['PresentationFramework'] }),
    [`${host}\\Example.Host.exe.config`]: '<?xml version="1.0"?><configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.7.2" /></startup></configuration>',
    [`${host}\\Example.Prefer32.exe`]: makePe({ machine: 0x14c, imports: ['mscoree.dll'], references: ['PresentationFramework'], clrFlags: 0x20001 }),
    // A self-contained Windows Forms app also carries WPF's DLLs.
    [`${forms}\\ExampleForms.exe`]: makePe({ imports: WIN32 }), [`${forms}\\ExampleForms.dll`]: makePe({ machine: 0x14c, references: ['System.Windows.Forms'] }), [`${forms}\\ExampleForms.runtimeconfig.json`]: selfContained,
    [`${forms}\\PresentationFramework.dll`]: 'MZ', [`${forms}\\PresentationCore.dll`]: 'MZ', [`${forms}\\System.Windows.Forms.dll`]: 'MZ', [`${forms}\\wpfgfx_cor3.dll`]: 'MZ',
  });
  const d = await closed(inspector, 'Example Dev Tools', `${dev}\\DevTools.exe`);
  assert.deepEqual([d.framework, d.evidence, d.arch, d.dotnet, d.kits, d.native.available], ['xaml', 'Microsoft.WindowsAppRuntime.1.5', 'x64', 'core', ['xaml', 'dotnet', 'win32'], true]);
  const h = await closed(inspector, 'Example Automate', `${host}\\Example.Host.exe`);
  assert.deepEqual([h.framework, h.arch, h.dotnet, h.kits], ['wpf', 'x64', 'framework', ['dotnet', 'win32']]);
  const prefer32 = await closed(inspector, 'Example Automate', `${host}\\Example.Prefer32.exe`);
  assert.deepEqual([prefer32.arch, prefer32.dotnet], ['x86', 'framework'], 'no .exe.config: the managed program itself says .NET Framework');
  const f = await closed(inspector, 'Example Forms', `${forms}\\ExampleForms.exe`);
  assert.deepEqual([f.framework, f.evidence, f.dotnet], ['winforms', 'System.Windows.Forms', 'core']);
  const native = await closed(inspectorOver({ 'C:\\Program Files\\Example\\example.exe': makePe({ imports: WIN32 }) }), 'Example', 'C:\\Program Files\\Example\\example.exe');
  assert.equal('dotnet' in native, false);
});

test('inspect.mjs: Game Bar, game launchers and games are refused from their files', async () => {
  const bar = 'C:\\Program Files\\WindowsApps\\Microsoft.XboxGamingOverlay_7.0.0.0_x64__8wekyb3d8bbwe';
  const inspector = inspectorOver({
    [`${bar}\\AppxManifest.xml`]: appx({ name: 'Microsoft.XboxGamingOverlay', deps: ['Microsoft.UI.Xaml.2.8', 'Microsoft.VCLibs.140.00'], apps: [{ exe: 'GameBar.exe', attrs: 'EntryPoint="GameBar.App"' }] }),
    [`${bar}\\GameBar.exe`]: makePe({ imports: [...WIN32, 'xinput1_4.dll', 'd3d11.dll'] }),
    'C:\\Program Files (x86)\\Battle.net\\Battle.net Launcher.exe': makePe({ machine: 0x14c, imports: WIN32 }),
    'C:\\Program Files (x86)\\Example Game\\Example Game Launcher.exe': makePe({ machine: 0x14c, imports: WIN32 }),
    'C:\\Program Files (x86)\\Example Game\\.build.info': 'Branch!STRING:0', 'C:\\Program Files (x86)\\Example Game\\.product.db': 'x',
    'C:\\Program Files (x86)\\Example Game\\_retail_\\ExampleGame.exe': makePe({ imports: [...WIN32, 'd3d12.dll'] }),
    'D:\\Games\\Example Epic\\ExampleEpic\\Binaries\\Win64\\ExampleEpic.exe': makePe({ imports: WIN32 }), 'D:\\Games\\Example Epic\\.egstore\\Example.manifest': 'x',
    'E:\\Games\\Example Xbox\\Content\\ExampleXbox.exe': makePe({ imports: WIN32 }), 'E:\\Games\\Example Xbox\\Content\\MicrosoftGame.config': '<Game />',
    'C:\\Games\\Example Unity\\ExampleUnity.exe': makePe({ imports: [...WIN32, 'UnityPlayer.dll'] }),
  });
  const gameBar = await closed(inspector, 'Game Bar', `${bar}\\GameBar.exe`);
  assert.equal(gameBar.native.refusal.code, 'system'); assert.match(gameBar.native.refusal.message, /^Game Bar is part of Windows/);
  const launcher = await closed(inspector, 'Battle.net', 'C:\\Program Files (x86)\\Battle.net\\Battle.net Launcher.exe');
  assert.deepEqual([launcher.arch, launcher.native.available, launcher.native.refusal.code], ['x86', false, 'game']);
  assert.match(launcher.native.refusal.message, /^Battle\.net is a game launcher\./);
  for (const exe of ['C:\\Program Files (x86)\\Example Game\\Example Game Launcher.exe', 'C:\\Program Files (x86)\\Example Game\\_retail_\\ExampleGame.exe']) {
    const r = await closed(inspector, 'Example Game', exe);
    assert.match(r.native.refusal?.message || '', /^Example Game is a game from Battle\.net\./, exe);
  }
  assert.match((await closed(inspector, 'Example Epic', 'D:\\Games\\Example Epic\\ExampleEpic\\Binaries\\Win64\\ExampleEpic.exe')).native.refusal.message, /is a game from Epic Games/);
  assert.match((await closed(inspector, 'Example Xbox', 'E:\\Games\\Example Xbox\\Content\\ExampleXbox.exe')).native.refusal.message, /is a game from Xbox/);
  const unity = await closed(inspector, 'Example Unity', 'C:\\Games\\Example Unity\\ExampleUnity.exe');
  assert.deepEqual([unity.framework, unity.native.refusal.code], ['game', 'game']);
});

// ---- the app list -------------------------------------------------------------------------------

test('the app list shows the packaged Notepad instead of its classic stub, and System32 tools as part of Windows', async () => {
  const NOTEPAD = 'C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2508.38.0_x64__8wekyb3d8bbwe';
  const files = {
    [`${NOTEPAD}\\AppxManifest.xml`]: appx({ name: 'Microsoft.WindowsNotepad', deps: ['Microsoft.WindowsAppRuntime.1.7', 'Microsoft.VCLibs.140.00.UWPDesktop'], apps: [{ exe: 'Notepad\\Notepad.exe', attrs: FULL_TRUST }] }),
    [`${NOTEPAD}\\Notepad\\Notepad.exe`]: makePe({ imports: WIN32 }),
    'C:\\Windows\\System32\\notepad.exe': makePe({ imports: WIN32 }), 'C:\\Windows\\System32\\mspaint.exe': makePe({ imports: WIN32 }),
    'C:\\Windows\\System32\\charmap.exe': makePe({ imports: WIN32 }), 'C:\\Windows\\System32\\Windows.UI.Xaml.dll': 'MZ',
  };
  const menu = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Accessories';
  const shortcut = (name, target) => ({ Link: `${menu}\\${name}.lnk`, Name: name, Target: target, Arguments: '', WorkingDirectory: '', Icon: '' });
  const shortcuts = [shortcut('Notepad', 'C:\\Windows\\System32\\notepad.exe'), shortcut('Paint', 'C:\\Windows\\System32\\mspaint.exe'), shortcut('Character Map', 'C:\\Windows\\System32\\charmap.exe')];
  const packaged = [{ AppId: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App', Name: 'Notepad', Family: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe', Root: NOTEPAD, Executable: 'Notepad\\Notepad.exe', Version: '11.2508.38.0', Icon: '' }];
  const fs = fakeFs(files);
  const run = async (file, args, opts) => {
    if (/tasklist/i.test(file)) return { stdout: '' };
    if (/powershell/i.test(file)) return { stdout: JSON.stringify(opts.env.BEEDAZZLE_FOLDERS ? shortcuts : packaged) };
    throw new Error('unexpected ' + file);
  };
  const adapter = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', SystemRoot: 'C:\\Windows', ProgramData: 'C:\\ProgramData' },
    home: 'C:\\Users\\Example User', fs, run, readScript: async name => name, scriptDir: 'C:\\BeeDazzle\\desktop\\host', inspector: inspectorOver(files) });
  const apps = await adapter.listApps();
  assert.deepEqual(apps.map(a => [a.id, a.path, a.native?.framework ?? null, a.native?.refused ?? null]), [
    ['app:character-map', 'C:\\Windows\\System32', null, 'Character Map is part of Windows, so BeeDazzle doesn’t change it.'],
    ['app:notepad', NOTEPAD, 'xaml', null],
    // No packaged Paint here: the classic one is listed, and allowed.
    ['app:paint', 'C:\\Windows\\System32', 'win32', null],
  ]);
});

test('apps with a web engine that are game launchers, games or have anti-cheat are listed as refused and never relaunched with a port', async () => {
  const files = {
    // Launchers and games whose frontend is Chromium (CEF) or Electron.
    'C:\\Riot Games\\Riot Client\\RiotClientServices.exe': makePe({ imports: WIN32 }), 'C:\\Riot Games\\Riot Client\\libcef.dll': 'MZ',
    'C:\\Program Files (x86)\\Battle.net\\Battle.net.15000\\Battle.net.exe': makePe({ machine: 0x14c, imports: WIN32 }), 'C:\\Program Files (x86)\\Battle.net\\Battle.net.15000\\libcef.dll': 'MZ',
    'D:\\SteamLibrary\\steamapps\\common\\Example Game\\Example Game.exe': makePe({ imports: WIN32 }), 'D:\\SteamLibrary\\steamapps\\common\\Example Game\\resources\\app.asar': 'asar',
    'C:\\Games\\Example Unity\\Example Unity.exe': makePe({ imports: WIN32 }), 'C:\\Games\\Example Unity\\libcef.dll': 'MZ', 'C:\\Games\\Example Unity\\UnityPlayer.dll': 'MZ',
    'C:\\Program Files\\FACEIT\\FACEIT.exe': makePe({ imports: WIN32 }), 'C:\\Program Files\\FACEIT\\resources\\app.asar': 'asar',
    // An ordinary Electron app: Chromium's own vulkan-1.dll beside it does not make it a game.
    'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Chat\\Example Chat.exe': makePe({ imports: WIN32 }),
    'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Chat\\resources\\app.asar': 'asar',
    'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Chat\\vulkan-1.dll': 'MZ', 'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Chat\\d3dcompiler_47.dll': 'MZ',
  };
  const menu = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs';
  const shortcut = (name, target) => ({ Link: `${menu}\\${name}.lnk`, Name: name, Target: target, Arguments: '', WorkingDirectory: '', Icon: '' });
  const shortcuts = [shortcut('Riot Client', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe'), shortcut('Battle.net', 'C:\\Program Files (x86)\\Battle.net\\Battle.net.15000\\Battle.net.exe'),
    shortcut('Example Game', 'D:\\SteamLibrary\\steamapps\\common\\Example Game\\Example Game.exe'), shortcut('Example Unity', 'C:\\Games\\Example Unity\\Example Unity.exe'),
    shortcut('FACEIT', 'C:\\Program Files\\FACEIT\\FACEIT.exe'), shortcut('Example Chat', 'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Chat\\Example Chat.exe')];
  const calls = [], spawned = [];
  const run = async (file, args, opts) => {
    calls.push(win.basename(file).toLowerCase());
    if (/tasklist/i.test(file)) return { stdout: '"RiotClientServices.exe","4242","Console","1","10 K"\r\n' };
    if (/powershell/i.test(file)) return { stdout: opts.env.BEEDAZZLE_FOLDERS ? JSON.stringify(shortcuts) : opts.env.BEEDAZZLE_IMAGE ? JSON.stringify([{ ProcessId: 4242, ParentProcessId: 1, ExecutablePath: 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', CommandLine: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe"', CreationDate: 1000 }]) : '[]' };
    throw new Error('unexpected ' + file);
  };
  const adapter = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', SystemRoot: 'C:\\Windows', ProgramData: 'C:\\ProgramData' },
    home: 'C:\\Users\\Example User', fs: fakeFs(files), run, spawn: (...a) => { spawned.push(a); throw new Error('nothing may start'); }, readScript: async name => name, scriptDir: 'C:\\BeeDazzle\\desktop\\host', inspector: inspectorOver(files) });
  const apps = await adapter.listApps();
  assert.deepEqual(apps.map(a => [a.id, a.engine, a.refused ?? null]), [
    ['app:battle.net', 'chromium', 'Battle.net is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.'],
    ['app:example-chat', 'electron', null],
    ['app:example-game', 'electron', 'Example Game is a game from Steam. Changing it could get your account banned, so BeeDazzle doesn’t change games.'],
    ['app:example-unity', 'chromium', 'Example Unity looks like a game. Changing it could get your account banned, so BeeDazzle doesn’t change games.'],
    ['app:faceit', 'electron', 'FACEIT uses anti-cheat (FACEIT). Changing it could get your account banned, so BeeDazzle doesn’t change games with anti-cheat.'],
    ['app:riot-client', 'chromium', 'Riot Client (Riot Games) is a game launcher. Changing it could get your account banned, so BeeDazzle doesn’t change game launchers.'],
  ]);
  // The inventory says so too (installed.mjs never restarts it), and launch refuses before asking it to quit.
  const inventory = await adapter.inventory(['app:riot-client', 'app:example-chat']);
  assert.match(inventory.find(i => i.app === 'app:riot-client').refused, /^Riot Client \(Riot Games\) is a game launcher\./);
  assert.equal(inventory.find(i => i.app === 'app:example-chat').refused, undefined);
  calls.length = 0;
  await assert.rejects(adapter.launch({ app: 'app:riot-client', expectedPID: 4242, port: 9555 }), /is a game launcher/);
  assert.equal(calls.includes('taskkill.exe'), false, 'never asked to quit'); assert.equal(spawned.length, 0);
});
