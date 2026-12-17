// The Windows native engine without Windows: program files read by pe.mjs (small PEs built here),
// framework detection and refusals (policy.mjs), discovery (inspect.mjs) over a fake file system
// and a fake probe.ps1, the Windows adapter's native fields, and RuntimeInjection, InstalledApps and
// the request context with a fake Frida provider. test/windows-native-engine-frida.test.mjs runs the
// real bundled Frida; the test rig's CI runs it all on Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareFrida } from '../desktop/windows-native/engine/binding.mjs';
import { stageHelpers } from '../desktop/windows-native/engine/helpers.mjs';
import { Shell } from '../desktop/host/shell.mjs';
import { readPe } from '../desktop/windows-native/engine/pe.mjs';
import { frameworkOf, refusal, antiCheatIn, elevatedOf, ANTI_CHEAT_SERVICES } from '../desktop/windows-native/engine/policy.mjs';
import { createInspector } from '../desktop/windows-native/engine/inspect.mjs';
import { pickMain, createAdapter, parsePackaged, parseProcesses } from '../desktop/host/windows.mjs';
import { EventEmitter } from 'node:events';
import { RuntimeInjection, INJECTION_TOOLS } from '../desktop/injection.mjs';
import { InstalledApps } from '../desktop/installed.mjs';
import { SharedEngines } from '../desktop/engines.mjs';
import { pinnedGenericTools, PINNED_TOOLS } from '../desktop/connected.mjs';
import { UIA_TOOLS } from '../desktop/windows-native/engine/uia.mjs'; // the kits' UI Automation tools: Windows only
import { nativeRequestContext } from '../desktop/native-policy.mjs';

const win = path.win32;

// ---- a minimal Windows program -----------------------------------------------------------------

function resources(base, { manifest = null, rcdata = [] }) {
  const chunks = []; let size = 0;
  const alloc = n => { const c = { off: size, buf: Buffer.alloc(n) }; size += Math.ceil(n / 4) * 4; chunks.push(c); return c; };
  const types = [...(rcdata.length ? [{ id: 10, items: rcdata.map(name => ({ name, data: Buffer.from('x') })) }] : []), ...(manifest ? [{ id: 24, items: [{ id: 1, data: Buffer.from(manifest) }] }] : [])];
  const root = alloc(16 + 8 * types.length); root.buf.writeUInt16LE(types.length, 14);
  types.forEach((type, t) => {
    const dir = alloc(16 + 8 * type.items.length);
    dir.buf.writeUInt16LE(type.items.filter(i => i.name).length, 12); dir.buf.writeUInt16LE(type.items.filter(i => !i.name).length, 14);
    root.buf.writeUInt32LE(type.id, 16 + t * 8); root.buf.writeUInt32LE((0x80000000 | dir.off) >>> 0, 20 + t * 8);
    type.items.forEach((item, i) => {
      const lang = alloc(24), entry = alloc(16), data = alloc(item.data.length);
      item.data.copy(data.buf);
      let id = item.id;
      if (item.name) { const s = alloc(2 + item.name.length * 2); s.buf.writeUInt16LE(item.name.length, 0); s.buf.write(item.name, 2, 'utf16le'); id = (0x80000000 | s.off) >>> 0; }
      dir.buf.writeUInt32LE(id, 16 + i * 8); dir.buf.writeUInt32LE((0x80000000 | lang.off) >>> 0, 20 + i * 8);
      lang.buf.writeUInt16LE(1, 14); lang.buf.writeUInt32LE(1033, 16); lang.buf.writeUInt32LE(entry.off, 20);
      entry.buf.writeUInt32LE(base + data.off, 0); entry.buf.writeUInt32LE(item.data.length, 4);
    });
  });
  const out = Buffer.alloc(size); for (const c of chunks) c.buf.copy(out, c.off); return out;
}
// PE32+ (PE32 for x86) with one section at RVA 0x1000 holding every table.
function makePe({ machine = 0x8664, imports = [], delay = [], references = null, manifest = null, rcdata = [], dll = false } = {}) {
  const plus = machine !== 0x14c, RVA = 0x1000, RAW = 0x400, base = plus ? 0x140000000 : 0x400000;
  const section = Buffer.alloc(0x4000); let at = 0;
  const put = (buf, align = 4) => { at = Math.ceil(at / align) * align; buf.copy(section, at); const rva = RVA + at; at += buf.length; return rva; };
  const cstr = s => Buffer.from(s + '\0', 'latin1');
  const names = imports.map(n => put(cstr(n), 2));
  const idesc = Buffer.alloc(20 * (imports.length + 1)); names.forEach((rva, i) => idesc.writeUInt32LE(rva, i * 20 + 12));
  const importRva = imports.length ? put(idesc) : 0;
  const dnames = delay.map(n => put(cstr(n), 2));
  const ddesc = Buffer.alloc(32 * (delay.length + 1)); dnames.forEach((rva, i) => { ddesc.writeUInt32LE(1, i * 32); ddesc.writeUInt32LE(rva, i * 32 + 4); });
  const delayRva = delay.length ? put(ddesc) : 0;
  let clrRva = 0;
  if (references) {
    const meta = Buffer.concat([Buffer.from('BSJB'), Buffer.alloc(12), ...references.map(cstr)]), metaRva = put(meta);
    const clr = Buffer.alloc(72); clr.writeUInt32LE(72, 0); clr.writeUInt32LE(metaRva, 8); clr.writeUInt32LE(meta.length, 12); clrRva = put(clr);
  }
  let resRva = 0, resSize = 0;
  if (manifest || rcdata.length) { at = Math.ceil(at / 4) * 4; const tree = resources(RVA + at, { manifest, rcdata }); resRva = put(tree); resSize = tree.length; }
  const optional = plus ? 240 : 224, file = Buffer.alloc(RAW + section.length), pe = 0x80, opt = pe + 24, dirs = opt + (plus ? 112 : 96);
  file.write('MZ', 0); file.writeUInt32LE(pe, 0x3c); file.writeUInt32LE(0x4550, pe);
  file.writeUInt16LE(machine, pe + 4); file.writeUInt16LE(1, pe + 6); file.writeUInt16LE(optional, pe + 20); file.writeUInt16LE(0x22 | (dll ? 0x2000 : 0), pe + 22);
  file.writeUInt16LE(plus ? 0x20b : 0x10b, opt);
  if (plus) file.writeBigUInt64LE(BigInt(base), opt + 24); else file.writeUInt32LE(base, opt + 28);
  file.writeUInt32LE(16, dirs - 4);
  const dir = (i, rva, size) => { file.writeUInt32LE(rva, dirs + i * 8); file.writeUInt32LE(size, dirs + i * 8 + 4); };
  dir(1, importRva, idesc.length); dir(2, resRva, resSize); dir(13, delayRva, ddesc.length); dir(14, clrRva, clrRva ? 72 : 0);
  const sec = opt + optional; file.write('.rdata', sec); file.writeUInt32LE(section.length, sec + 8); file.writeUInt32LE(RVA, sec + 12); file.writeUInt32LE(section.length, sec + 16); file.writeUInt32LE(RAW, sec + 20);
  section.copy(file, RAW);
  return file;
}
const reader = buf => async (offset, length) => buf.subarray(offset, offset + length);
const MANIFEST = level => `<?xml version="1.0"?><assembly xmlns="urn:schemas-microsoft-com:asm.v1"><trustInfo><security><requestedPrivileges><requestedExecutionLevel level="${level}" uiAccess="false"/></requestedPrivileges></security></trustInfo></assembly>`;

test('pe.mjs reads architecture, imports, delay imports, .NET references, the manifest level and RCDATA names', async () => {
  const qt = await readPe(reader(makePe({ imports: ['Qt6Core.dll', 'Qt6Widgets.dll', 'KERNEL32.dll'], delay: ['dwmapi.dll'], manifest: MANIFEST('asInvoker') })));
  assert.deepEqual([qt.arch, qt.dll, qt.imports, qt.delayImports, qt.clr, qt.level], ['x64', false, ['Qt6Core.dll', 'Qt6Widgets.dll', 'KERNEL32.dll'], ['dwmapi.dll'], false, 'asInvoker']);
  const net = await readPe(reader(makePe({ machine: 0x14c, imports: ['mscoree.dll'], references: ['mscorlib', 'PresentationFramework', 'WindowsBase'] })));
  assert.deepEqual([net.arch, net.clr, net.references], ['x86', true, ['PresentationFramework']]);
  const delphi = await readPe(reader(makePe({ imports: ['user32.dll'], rcdata: ['DVCLAL', 'PACKAGEINFO'], manifest: MANIFEST('requireAdministrator') })));
  assert.deepEqual([delphi.rcdata, delphi.level], [['DVCLAL', 'PACKAGEINFO'], 'requireAdministrator']);
  assert.equal((await readPe(reader(makePe({ machine: 0xaa64, dll: true })))).arch, 'arm64');
  await assert.rejects(readPe(reader(Buffer.from('not a program at all, just text that is long enough to have a header'))), /Not a Windows program/);
  // A damaged table never reads outside the file or loops: names that are not DLL names are dropped.
  const broken = makePe({ imports: ['good.dll', 'bad name\u0001.dll'] });
  assert.deepEqual((await readPe(reader(broken))).imports, ['good.dll']);
});

// ---- policy ------------------------------------------------------------------------------------

test('frameworkOf names the UI framework from modules, .NET references, resources and the program name', () => {
  const f = (names, extra = {}) => frameworkOf({ names, ...extra }).framework;
  assert.equal(f(['KERNEL32.dll', 'USER32.dll', 'COMCTL32.dll']), 'win32');
  assert.equal(f(['Qt5Core.dll', 'Qt5Widgets.dll']), 'qt5');
  assert.equal(f(['Qt6Core.dll', 'Qt6Gui.dll']), 'qt6');
  assert.equal(f(['mscoree.dll'], { references: ['PresentationFramework'] }), 'wpf');
  assert.equal(f(['PresentationFramework.ni.dll', 'clr.dll']), 'wpf');
  assert.equal(f(['mscoree.dll'], { references: ['System.Windows.Forms'] }), 'winforms');
  assert.equal(f(['Microsoft.UI.Xaml.dll']), 'xaml');
  assert.equal(f(['Windows.UI.Xaml.dll']), 'xaml');
  assert.equal(f(['jvm.dll']), 'java');
  assert.equal(f([], { exe: 'C:\\Program Files\\Java\\bin\\javaw.exe' }), 'java');
  assert.equal(f(['flutter_windows.dll']), 'flutter');
  assert.equal(f(['user32.dll'], { rcdata: ['DVCLAL'] }), 'vcl');
  assert.equal(f(['wxmsw32u_core_vc_x64_custom.dll']), 'wx');
  assert.equal(f(['libgtk-3-0.dll']), 'gtk');
  assert.equal(f(['UnityPlayer.dll']), 'game');
  assert.equal(f([], { exe: 'C:\\Games\\Example\\Binaries\\Win64\\Example-Win64-Shipping.exe' }), 'game');
  assert.equal(frameworkOf({ names: ['QT6CORE.DLL'] }).evidence, 'qt6core.dll');
});

const SELF = { user: 'S-1-5-21-1-2-3-1001', integrity: 0x2000, elevated: false, session: 1 };
const TARGET = { pid: 4242, user: SELF.user, integrity: 0x2000, elevated: false, session: 1, protected: false, modules: ['app.exe', 'USER32.dll'] };
const decide = ({ app = {}, target = {}, self = {}, seen = {}, services } = {}) => refusal({
  app: { name: 'Example', exe: 'C:\\Program Files\\Example\\example.exe', arch: 'x64', framework: 'win32', ...app },
  place: { systemRoot: 'C:\\Windows', bundleDir: 'C:\\Users\\Example User\\AppData\\Local\\Programs\\BeeDazzle' },
  seen, probe: { self: { ...SELF, ...self }, target: { ...TARGET, ...target }, services: services || [] } });

test('refusals: parts of Windows, BeeDazzle, browsers, security software, anti-cheat, ARM, protected, other accounts and services', () => {
  assert.equal(decide(), null);
  const is = (result, code, words) => { assert.equal(result?.code, code, JSON.stringify(result)); if (words) assert.match(result.message, words); };
  is(decide({ app: { name: 'winlogon', exe: 'C:\\Windows\\System32\\winlogon.exe' } }), 'system', /part of Windows/);
  is(decide({ app: { name: 'Service Host', exe: 'C:\\Windows\\System32\\svchost.exe' } }), 'system', /part of Windows/);
  is(decide({ app: { exe: 'C:\\Windows\\explorer.exe' } }), 'system', /part of Windows/);
  is(decide({ app: { exe: 'C:\\Users\\Example User\\AppData\\Local\\Programs\\BeeDazzle\\BeeDazzle.exe' } }), 'self');
  is(decide({ app: { name: 'Firefox', exe: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' } }), 'browser', /extension in Chrome/);
  is(decide({ app: { name: 'Opera', exe: 'C:\\Users\\Example User\\AppData\\Local\\Programs\\Opera\\launcher.exe' } }), 'browser');
  assert.equal(decide({ app: { exe: 'C:\\Program Files\\Example Game\\launcher.exe' } }), null, 'a launcher.exe that is not a browser');
  is(decide({ app: { exe: 'C:\\Program Files\\Windows Defender\\MsMpEng.exe' } }), 'security');
  is(decide({ seen: { names: ['EasyAntiCheat_x64.dll'] } }), 'anti_cheat', /anti-cheat \(EasyAntiCheat\)/);
  is(decide({ seen: { files: ['BattlEye'] } }), 'anti_cheat', /BattlEye/);
  is(decide({ seen: { files: ['vgk.sys'] } }), 'anti_cheat', /Vanguard/);
  is(decide({ app: { framework: 'game' }, services: ['vgk'] }), 'anti_cheat', /anti-cheat \(vgk\) is running/);
  assert.equal(decide({ app: { framework: 'qt6' }, services: ['vgk'] }), null, 'anti-cheat services only matter for games');
  is(decide({ app: { arch: 'arm64' } }), 'architecture', /ARM64/);
  is(decide({ target: { protected: true } }), 'protected');
  is(decide({ target: { user: 'S-1-5-18' } }), 'system', /system process/);
  is(decide({ target: { user: 'S-1-5-21-1-2-3-1002' } }), 'other_user', /another Windows account/);
  is(decide({ target: { session: 0 } }), 'service', /background service/);
  assert.equal(antiCheatIn(['C:\\Games\\X\\EasyAntiCheat\\EasyAntiCheat_EOS_Setup.exe'])?.label, 'EasyAntiCheat');
  assert.equal(antiCheatIn(['Qt6Core.dll', 'beacon.dll', 'user32.dll']), null);
  assert.equal(antiCheatIn(['AntiCheat.dll'])?.label, 'anti-cheat');
  assert.equal(antiCheatIn(['ExampleAntiCheat.exe', 'KERNEL32.dll', 'EasyAntiCheat_x64.dll'])?.label, 'EasyAntiCheat', 'the product, not the generic match');
  assert.equal(antiCheatIn(['anticheat', 'AntiCheat Tests', 'anti-cheat-notes.txt']), null, 'folders and other files that only say so');
  assert.match('EasyAntiCheat_EOS', new RegExp(ANTI_CHEAT_SERVICES));
  assert.doesNotMatch('EasyAntiCheatHelperX', new RegExp(ANTI_CHEAT_SERVICES));
});

test('elevation compares integrity levels, not membership of Administrators', () => {
  const is = (result, code) => assert.equal(result?.code ?? null, code, JSON.stringify(result));
  // The test rig's runner: BeeDazzle with a restricted medium token, the fixture with the full token.
  const above = decide({ target: { integrity: 0x3000, elevated: true } });
  is(above, 'elevated'); assert.match(above.message, /running as administrator/);
  is(decide({ self: { integrity: 0x3000, elevated: true }, target: { integrity: 0x3000, elevated: true } }), null);
  is(decide({ self: { integrity: 0x3000, elevated: true }, target: { integrity: 0x2000 } }), null);
  // The probe without Add-Type: no integrity, but reading modules was denied (5) for our own process.
  is(decide({ self: { integrity: 0x2000 }, target: { integrity: undefined, elevated: undefined, modules: undefined, modulesError: 5 } }), 'elevated');
  is(decide({ self: { integrity: 0x2000 }, target: { integrity: undefined, elevated: undefined, modules: undefined, modulesError: 299 } }), null);
  // Not running: a manifest that demands administrator rights.
  const closed = refusal({ app: { name: 'Example', exe: 'C:\\Program Files\\Example\\example.exe', arch: 'x64', level: 'requireAdministrator' }, place: {}, seen: {}, probe: { self: SELF } });
  is(closed, 'elevated'); assert.match(closed.message, /always runs as administrator/);
  is(refusal({ app: { exe: 'C:\\x\\a.exe', arch: 'x64', level: 'requireAdministrator' }, probe: { self: { ...SELF, integrity: 0x3000 } } }), null);
  assert.equal(elevatedOf({ self: SELF, target: { integrity: 0x3000 } }), true);
  assert.equal(elevatedOf({ self: SELF, target: { integrity: 0x2000 } }), false);
  assert.equal(elevatedOf({ self: SELF, target: {} }), null);
});

// ---- discovery ---------------------------------------------------------------------------------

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
const probeScript = readFileSync(new URL('../desktop/windows-native/engine/probe.ps1', import.meta.url), 'utf8');

test('probe.ps1 only queries and reads, in Windows PowerShell 5.1 syntax', () => {
  assert.match(probeScript, /QueryLimited = 0x1000, QueryInformation = 0x0400, VmRead = 0x0010, TokenQuery = 0x0008/);
  for (const forbidden of [/VirtualAlloc|WriteProcessMemory|CreateRemoteThread|OpenThread|DebugActiveProcess|SeDebugPrivilege|AdjustTokenPrivileges/, /PROCESS_ALL_ACCESS|0x1F0FFF/i, /Stop-Process|taskkill|Invoke-Expression|iex\b|DownloadString|Start-Process/i]) assert.doesNotMatch(probeScript, forbidden);
  assert.doesNotMatch(probeScript, /\?\?|\?\.|\$\{[^}]*\?\}/, 'no PowerShell 7 operators');
  assert.match(probeScript, /ConvertTo-Json -Compress -Depth 4/);
  // It travels as -EncodedCommand: the whole command line must stay under Windows' 32,767 characters.
  assert.ok(Buffer.from(probeScript, 'utf16le').toString('base64').length < 30000);
});

test('inspect.mjs: framework from the program, its folder and the running modules; one probe per process; no engine, no native', async () => {
  const exe = 'C:\\Program Files\\Example Qt\\example.exe';
  const fs = fakeFs({ [exe]: makePe({ imports: ['Qt6Core.dll', 'Qt6Widgets.dll', 'KERNEL32.dll'] }), 'C:\\Program Files\\Example Qt\\Qt6Core.dll': 'MZ', [BINDING]: 'MZ' });
  const probes = [];
  const ps = async (script, env) => { probes.push(env); return JSON.stringify({ method: 'full', self: SELF, target: env.BEEDAZZLE_PID ? { ...TARGET, pid: Number(env.BEEDAZZLE_PID), modules: ['example.exe', 'Qt6Core.dll', 'Qt6Widgets.dll', 'qwindows.dll'] } : null, services: [] }); };
  const kits = { kitsFor: names => names.some(n => /^qt6/i.test(n)) ? ['qt', 'win32'] : ['win32'] };
  const inspector = createInspector({ fs, ps, readScript: () => probeScript, fridaDir: FRIDA, kits: async () => kits, systemRoot: 'C:\\Windows', bundleDir: 'C:\\BeeDazzle' });
  const closed = await inspector.describe({ name: 'Example', exe, pid: 0, startedAt: 0 });
  assert.deepEqual([closed.runtime, closed.framework, closed.arch, closed.elevated, closed.kits, closed.native.available, closed.native.modules], ['native', 'qt6', 'x64', false, ['qt', 'win32'], true, 'program']);
  assert.equal(probes.length, 1); assert.equal(probes[0].BEEDAZZLE_PID, undefined);
  const running = await inspector.describe({ name: 'Example', exe, pid: 4242, startedAt: 1000 });
  assert.deepEqual([running.framework, running.elevated, running.native.modules], ['qt6', false, 'process']);
  assert.equal(probes.at(-1).BEEDAZZLE_PID, '4242'); assert.equal(probes.at(-1).BEEDAZZLE_ANTICHEAT, ANTI_CHEAT_SERVICES);
  await inspector.describe({ name: 'Example', exe, pid: 4242, startedAt: 1000 });
  assert.equal(probes.length, 2, 'the same process is probed once');
  fs.entries.delete(BINDING.toLowerCase());
  const none = await inspector.describe({ name: 'Example', exe, pid: 0, startedAt: 0 });
  assert.equal(none.native.available, false); assert.match(none.native.reason, /no native engine/);
});

test('inspect.mjs: a Java app with its own runtime is java even before (or without) jvm.dll in its modules', async () => {
  const exe = 'C:\\Program Files\\Example Swing\\Example Swing.exe';
  const fs = fakeFs({ [exe]: makePe({ imports: ['KERNEL32.dll', 'USER32.dll'] }), 'C:\\Program Files\\Example Swing\\runtime\\bin\\server\\jvm.dll': 'MZ', 'C:\\Program Files\\Example Swing\\app\\Example Swing.cfg': '[Application]', [BINDING]: 'MZ' });
  const ps = async (script, env) => JSON.stringify({ self: SELF, target: env.BEEDAZZLE_PID ? { ...TARGET, modules: ['Example Swing.exe', 'KERNEL32.dll'] } : null, services: [] });
  const inspector = createInspector({ fs, ps, readScript: () => probeScript, fridaDir: FRIDA, kits: async () => null });
  assert.equal((await inspector.describe({ name: 'Example Swing', exe, pid: 0, startedAt: 0 })).framework, 'java');
  assert.equal((await inspector.describe({ name: 'Example Swing', exe, pid: 77, startedAt: 1 })).framework, 'java');
});

test('inspect.mjs: anti-cheat beside or above the game, elevated targets and unconfirmed processes are refused', async () => {
  const game = 'C:\\Games\\Example Game\\Game\\Binaries\\Win64\\Example-Win64-Shipping.exe';
  const exe = 'C:\\Program Files\\Example Tool\\tool.exe';
  // The test rig's layout: each fixture in its own folder, one of them called anticheat.
  const fixture = 'C:\\Fixtures\\win32\\fixture.exe';
  const fs = fakeFs({ [game]: makePe({ imports: ['d3d12.dll'] }), 'C:\\Games\\Example Game\\EasyAntiCheat\\Settings.json': '{}', [exe]: makePe({ imports: ['user32.dll'] }), [BINDING]: 'MZ',
    [fixture]: makePe({ imports: ['user32.dll'] }), 'C:\\Fixtures\\anticheat\\fixture.exe': 'MZ', 'C:\\Fixtures\\anticheat\\EasyAntiCheat_x64.dll': 'MZ' });
  let target = { ...TARGET };
  const ps = async () => JSON.stringify({ self: SELF, target, services: [] });
  const inspector = createInspector({ fs, ps, readScript: () => probeScript, fridaDir: FRIDA, kits: async () => null });
  const cheat = await inspector.describe({ name: 'Example Game', exe: game, pid: 0, startedAt: 0 });
  assert.equal(cheat.framework, 'game'); assert.equal(cheat.native.refusal.code, 'anti_cheat');
  const beside = await inspector.describe({ name: 'Fixture', exe: fixture, pid: 0, startedAt: 0 });
  assert.equal(beside.native.refusal, undefined, 'a sibling folder named anticheat is not anti-cheat');
  const protectedOne = await inspector.describe({ name: 'Fixture AntiCheat', exe: 'C:\\Fixtures\\anticheat\\fixture.exe', pid: 0, startedAt: 0 });
  assert.match(protectedOne.native.refusal.message, /anti-cheat \(EasyAntiCheat\)/);
  target = { ...TARGET, pid: 5, integrity: 0x3000, elevated: true, path: exe };
  const elevated = await inspector.describe({ name: 'Example Tool', exe, pid: 5, startedAt: 1, unverified: true });
  assert.equal(elevated.native.refusal.code, 'elevated'); assert.equal(elevated.elevated, true); assert.match(elevated.native.refusal.message, /administrator/);
  target = { ...TARGET, pid: 6, path: 'C:\\Other\\tool.exe' };
  const other = await inspector.describe({ name: 'Example Tool', exe, pid: 6, startedAt: 1, unverified: true });
  assert.equal(other.native.refusal.code, 'identity');
});

test('the Windows adapter: a native app’s process is found without a command line, listed with its framework and described in metadata', async () => {
  const root = 'C:\\Program Files\\Example';
  const rows = [{ ProcessId: 10, ParentProcessId: 1, ExecutablePath: null, CommandLine: null, CreationDate: 5 }, { ProcessId: 11, ParentProcessId: 1, ExecutablePath: null, CommandLine: null, CreationDate: 3 }];
  assert.equal(pickMain(rows, root), null, 'an Electron app needs a command line');
  assert.deepEqual(pickMain(rows, root, 0, { native: true }), { ...rows[1], unverified: true });
  const mine = { ProcessId: 12, ParentProcessId: 1, ExecutablePath: root + '\\example.exe', CommandLine: null, CreationDate: 9 };
  assert.equal(pickMain([...rows, mine], root, 0, { native: true }).ProcessId, 12);
  // A launcher that starts itself again: the process with the window is the app.
  const child = { ProcessId: 13, ParentProcessId: 12, ExecutablePath: root + '\\example.exe', CommandLine: null, CreationDate: 10, HasWindow: true };
  assert.equal(pickMain([mine, child], root, 0, { native: true }).ProcessId, 13);
  assert.equal(pickMain([mine, { ...child, HasWindow: false }], root, 0, { native: true }).ProcessId, 12);

  // listApps and metadata with the scan and the inspector faked.
  const exe = root + '\\example.exe', USER_MENU = 'C:\\Users\\Example User\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs';
  const fs = fakeFs({ [exe]: 'MZ', [root + '\\other.exe']: 'MZ', 'C:\\Program Files\\Mozilla Firefox\\firefox.exe': 'MZ' });
  const shortcuts = [{ Link: USER_MENU + '\\Example.lnk', Name: 'Example', Target: exe, Arguments: '', WorkingDirectory: '', Icon: '' }, { Link: USER_MENU + '\\Firefox.lnk', Name: 'Firefox', Target: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe', Arguments: '', WorkingDirectory: '', Icon: '' }];
  const run = async (file, args, opts) => {
    if (/tasklist/i.test(file)) return { stdout: args.includes('/FI') ? '"example.exe","4242","Console","1","10 K"\r\n' : '"example.exe","4242","Console","1","10 K"\r\n' };
    if (/powershell/i.test(file)) {
      if (opts.env.BEEDAZZLE_FOLDERS) return { stdout: JSON.stringify(shortcuts) };
      if (opts.env.BEEDAZZLE_IMAGE) return { stdout: JSON.stringify([{ ProcessId: 4242, ParentProcessId: 1, ExecutablePath: exe, CommandLine: `"${exe}"`, CreationDate: 1000 }]) };
      if (opts.env.BEEDAZZLE_EXE) return { stdout: '1.2.3\r\n' };
    }
    throw new Error('unexpected ' + file);
  };
  const described = [];
  const inspector = {
    available: async () => true,
    describe: async (app, options) => { described.push({ app, options }); return /firefox/i.test(app.exe) ? { runtime: 'native', framework: 'win32', native: { available: false, refusal: { code: 'browser', message: 'Firefox is a web browser.' } } } : { runtime: 'native', framework: 'qt6', arch: 'x64', elevated: false, kits: ['qt'], native: { available: true, note: 'Qt app · changed while it runs' } }; },
  };
  const adapter = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Example User\\AppData\\Local', SystemRoot: 'C:\\Windows', ProgramData: 'C:\\ProgramData' },
    home: 'C:\\Users\\Example User', fs, run, readScript: () => '', inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host' });
  const apps = await adapter.listApps();
  assert.deepEqual(apps.map(a => [a.id, a.engine, a.native]), [['app:example', null, { framework: 'qt6', arch: 'x64', note: 'Qt app · changed while it runs' }], ['app:firefox', null, { refused: 'Firefox is a web browser.' }]]);
  const meta = await adapter.metadata('app:example', { fresh: true });
  assert.deepEqual([meta.runtime, meta.engine, meta.pid, meta.startedAt, meta.framework, meta.kits, meta.native.available], ['native', null, 4242, 1000, 'qt6', ['qt'], true]);
  assert.deepEqual(described.at(-1), { app: { name: 'Example', exe, pid: 4242, startedAt: 1000, unverified: false }, options: { fresh: true } });
  await assert.rejects(adapter.launch({ app: 'app:example', port: 9555 }), /isn’t built on Electron or Chromium/);
});

// ---- the engine with a fake Frida ----------------------------------------------------------------

// What host/windows.mjs reports for a running engine-less app, and a fake bundled provider whose
// helper answers like frida-host.mjs.
const META = { bundleID: 'app:example', name: 'Example', path: 'C:\\Program Files\\Example', executable: 'C:\\Program Files\\Example\\example.exe', version: '1.0', build: '1.0', runtime: 'native', engine: null,
  pid: 4242, startedAt: 1000, framework: 'qt6', arch: 'x64', elevated: false, kits: ['qt', 'win32'], native: { available: true, note: 'Qt app · changed while it runs' } };
function fakeNative({ status = {}, modules = [{ name: 'example.exe' }, { name: 'Qt6Core.dll' }], fail = {} } = {}) {
  const provider = { attached: [], closed: 0, applied: [], events: null };
  provider.available = async () => ({ available: true, provider: 'bundled' });
  provider.attach = async (meta, { onEvent }) => {
    if (fail.attach) throw new Error('Native attachment failed: ' + fail.attach);
    provider.events = onEvent; provider.attached.push(meta.pid);
    const scripts = [];
    const call = async (operation, value, id) => {
      if (operation === 'modules') return modules;
      if (operation === 'ready') return true;
      if (operation === 'status') return { pid: meta.pid, inProcess: true, changes: scripts.map(s => s.id), kits: ['qt'] };
      if (operation === 'reset') { scripts.length = 0; return { reset: true }; }
      if (operation === 'apply') { if (fail.apply?.(id)) throw new Error('apply failed: ' + id); const i = scripts.findIndex(s => s.id === id); if (i >= 0) scripts.splice(i, 1); scripts.push({ id, value }); provider.applied.push(id); return { id, pid: meta.pid, inProcess: true, result: 1 }; }
      throw new Error('unexpected ' + operation);
    };
    return { call, close: () => { provider.closed++; }, status: { pid: meta.pid, runtime: 'native', inProcess: true, architecture: 'x64', executable: meta.executable, startedAt: meta.startedAt + 300, kits: ['qt'], ...status }, provider: 'bundled' };
  };
  return provider;
}
function engine({ meta = META, native = fakeNative(), state = { installed: { 'app:example': { enabled: true, native: true, name: 'Example' } } }, now } = {}) {
  let current = { ...meta };
  const notes = [];
  let clock = 50000;
  const runtime = new RuntimeInjection({ state, persist: async () => {}, host: async () => current, dataDir: '/tmp', native, notify: (app, text) => notes.push(text), now: now || (() => clock) });
  return { runtime, native, state, notes, set: m => { current = { ...current, ...m }; }, tick: ms => { clock += ms; }, call: async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app: 'app:example', ...args })).content) };
}

test('attach checks the process from inside: program file, start time and anti-cheat modules, before anything is applied', async () => {
  for (const [native, message] of [
    [fakeNative({ status: { executable: 'C:\\Other\\example.exe' } }), /not Example\. Nothing was changed/],
    [fakeNative({ status: { startedAt: 99999 } }), /restarted while BeeDazzle was connecting/],
    [fakeNative({ modules: [{ name: 'example.exe' }, { name: 'BEClient_x64.dll' }] }), /anti-cheat \(BattlEye\)/],
    [fakeNative({ fail: { attach: "Unable to access process with pid 4242 due to the current user's privileges" } }), /running as administrator or is protected/],
  ]) {
    const e = engine({ native });
    try {
      e.state.runtimeMods = { 'app:example': { version: 1, mods: [{ id: 'dark', name: 'Dark', code: 'return 1;' }], history: [] } };
      await assert.rejects(e.call('attach_runtime'), message);
      assert.deepEqual(native.applied, []); assert.equal(e.runtime.sessions.size, 0);
    } finally { await e.runtime.close(); }
  }
  const e = engine();
  try {
    const attached = await e.call('attach_runtime');
    assert.deepEqual([attached.pid, attached.inProcess, attached.verified, attached.framework, attached.kits, attached.reapplied], [4242, true, true, 'qt6', ['qt'], 0]);
    assert.deepEqual(Object.keys(attached.timing), ['discover', 'attach', 'verify', 'window', 'reapply']);
    e.set({ native: { available: true }, pid: 0, startedAt: 0 });
    e.runtime.sessions.clear();
    await assert.rejects(e.call('attach_runtime'), /Open Example first: BeeDazzle changes it while it runs/);
  } finally { await e.runtime.close(); }
});

test('refused and unavailable apps say why in discover, enable and attach', async () => {
  const refused = { ...META, native: { available: false, note: 'x', refusal: { code: 'elevated', message: 'Example is running as administrator. BeeDazzle doesn’t run as administrator, so it can’t change it.' } } };
  const e = engine({ meta: refused });
  try {
    const caps = await e.runtime.capabilities(refused);
    assert.deepEqual([caps.available, caps.code, caps.framework, caps.elevated], [false, 'elevated', 'qt6', false]);
    await assert.rejects(e.runtime.enableApp('app:example', refused), /administrator/);
    await assert.rejects(e.call('attach_runtime'), /administrator/);
    assert.deepEqual(e.native.attached, []);
    e.native.available = async () => ({ available: false, reason: 'This copy of BeeDazzle has no native engine.' });
    await assert.rejects(e.runtime.enableApp('app:example', META), /no native engine/);
  } finally { await e.runtime.close(); }
});

test('the watcher attaches when the app starts, reapplies its saved changes, and reports them in runtime_status', async () => {
  const native = fakeNative({ fail: { apply: id => id === 'broken' } });
  const e = engine({ native });
  try {
    e.state.runtimeMods = { 'app:example': { version: 2, mods: [{ id: 'dark', name: 'Dark', code: 'return 1;', savedAt: 7 }, { id: 'broken', name: 'Broken', code: 'return 2;' }], history: [[]] , identity: 'old version' } };
    e.set({ pid: 0, startedAt: 0 });
    assert.equal(e.runtime.watchApp('app:example', { pid: 0 }).status, 'closed');
    e.set({ pid: 4242, startedAt: 1000 });
    assert.equal(e.runtime.watchApp('app:example', { pid: 4242 }).status, 'connecting');
    assert.equal(e.runtime.watchApp('app:example', { pid: 4242 }).status, 'connecting', 'one attach at a time');
    await e.runtime.watch.get('app:example').attaching;
    const ready = e.runtime.watchApp('app:example', { pid: 4242 });
    assert.equal(ready.status, 'ready'); assert.match(ready.message, /“Broken” didn’t apply this time/);
    assert.deepEqual(native.attached, [4242]);
    assert.deepEqual(native.applied, ['dark']);
    assert.equal(e.notes.length, 1); assert.match(e.notes[0], /“Broken” didn’t apply when Example started: apply failed: broken/);
    const status = await e.call('runtime_status');
    assert.deepEqual([status.session.pid, status.session.changes, status.watch.pid, status.watch.reapplied, status.watch.failed.map(f => f.id), status.kits, status.framework], [4242, ['dark'], 4242, 1, ['broken'], ['qt', 'win32'], 'qt6']);
    assert.notEqual(e.state.runtimeMods['app:example'].identity, 'old version', 'an updated app keeps its changes');
    assert.deepEqual(e.runtime.modsFor('app:example').map(m => [m.id, m.updatedAt]), [['dark', 7], ['broken', null]]);
    // A failed attach is not retried for the same process.
    const failing = engine({ native: fakeNative({ fail: { attach: 'Process not found' } }) });
    try {
      failing.runtime.watchApp('app:example', { pid: 4242 });
      await failing.runtime.watch.get('app:example').attaching;
      const blocked = failing.runtime.watchApp('app:example', { pid: 4242 });
      assert.equal(blocked.status, 'blocked'); assert.match(blocked.message, /closed before BeeDazzle could connect/);
      assert.equal(failing.native.attached.length, 0);
    } finally { await failing.runtime.close(); }
  } finally { await e.runtime.close(); }
});

test('the crash-loop guard turns the newest change off after an abnormal end soon after applying, and only then', async () => {
  const scenario = async ({ exit, reason = 'process-terminated', after = 1000, experiment = false }) => {
    const e = engine();
    try {
      await e.call('attach_runtime');
      await e.call('save_runtime_mod', { id: 'one', name: 'One', code: 'return 1;', version: 0 });
      await e.call('save_runtime_mod', { id: 'two', name: 'Two', code: 'return 2;', version: 1 });
      if (experiment) { e.tick(10); await e.call('run_native_code', { code: 'return 3;' }); }
      e.tick(after);
      if (exit !== undefined) e.native.events({ event: 'exit', code: exit });
      e.native.events({ event: 'detached', reason });
      await e.runtime.tail;
      return { mods: e.state.runtimeMods['app:example'].mods.map(m => m.id), notes: e.notes, sessions: e.runtime.sessions.size, status: (e.set({ pid: 0, startedAt: 0 }), await e.call('runtime_status')) };
    } finally { await e.runtime.close(); }
  };
  const crashed = await scenario({});
  assert.deepEqual(crashed.mods, ['one']); assert.equal(crashed.sessions, 0);
  assert.deepEqual(crashed.notes, ['Example closed unexpectedly less than a minute after “Two” was applied, so BeeDazzle turned that change off. Undo brings it back.']);
  assert.equal(crashed.status.watch.disabled, 'two');
  assert.deepEqual((await scenario({ exit: 0xc0000005 })).mods, ['one'], 'an exception code is a crash');
  assert.deepEqual((await scenario({ exit: 0 })).mods, ['one', 'two'], 'a normal exit');
  assert.deepEqual((await scenario({ exit: 3 })).mods, ['one'], 'an exit with an error code');
  assert.deepEqual((await scenario({ after: 61000 })).mods, ['one', 'two'], 'long after');
  assert.deepEqual((await scenario({ reason: 'application-requested' })).mods, ['one', 'two'], 'BeeDazzle detached');
  assert.deepEqual((await scenario({ experiment: true })).mods, ['one', 'two'], 'an unsaved experiment ran last');
  assert.deepEqual((await scenario({})).notes.length, 1);
});

test('undo and restore work on a closed app: the saved set changes and comes back when it starts', async () => {
  const e = engine();
  try {
    e.state.runtimeMods = { 'app:example': { version: 3, mods: [{ id: 'a', name: 'A', code: 'return 1;' }, { id: 'b', name: 'B', code: 'return 2;' }], history: [[{ id: 'a', name: 'A', code: 'return 1;' }]] } };
    assert.deepEqual((await e.call('undo_runtime_mod')).mods.map(m => m.id), ['a']);
    await assert.rejects(e.call('undo_runtime_mod'), /No runtime change to undo/);
    assert.deepEqual((await e.runtime.clearMods('app:example')).mods, []);
    assert.equal(e.state.runtimeMods['app:example'].version, 5);
    assert.deepEqual((await e.call('undo_runtime_mod')).mods.map(m => m.id), ['a']);
    assert.deepEqual(e.native.attached, []);
  } finally { await e.runtime.close(); }
});

test('InstalledApps enables a native app without restarting it, follows it through the watcher and shows its saved changes', async () => {
  const calls = [], emitted = [];
  const state = { installed: {}, runtimeMods: { 'app:example': { version: 1, mods: [{ id: 'dark', name: 'Dark', code: 'return 1;', savedAt: 5 }], history: [] } } };
  let pid = 0;
  const host = async (name, input) => {
    calls.push(name);
    if (name === 'inventory') return { apps: input.apps.map(app => ({ app, installed: true, path: META.path, pid, name: 'Example' })) };
    if (name === 'engine-discover') return { ...META, pid, startedAt: pid ? 1000 : 0 };
    if (name === 'launch-installed') throw new Error('must not restart a native app');
    return {};
  };
  const watched = [];
  const native = { enableApp: async () => {}, disableApp: async app => { watched.push(['disable', app]); }, watchApp: (app, item) => { watched.push(['watch', item.pid]); return item.pid ? { status: 'ready', message: 'Connected. Your changes are applied while it runs.' } : { status: 'closed', message: 'Ready. Open Example normally.' }; },
    modsFor: app => state.runtimeMods[app].mods.map(m => ({ id: m.id, name: m.name, description: '', enabled: true, updatedAt: m.savedAt })) };
  const installed = new InstalledApps({ state, persist: async () => {}, host, runtime: '', patches: () => [], emit: (type, value) => emitted.push(value), platform: 'win32', native });
  await installed.enable('app:example', { name: 'Example' });
  assert.deepEqual(state.installed['app:example'], { enabled: true, native: true, name: 'Example' });
  assert.ok(!calls.includes('launch-installed') && !calls.includes('keep-launcher'));
  assert.deepEqual([installed.info['app:example'].status, installed.info['app:example'].changes, installed.info['app:example'].native, installed.info['app:example'].mods.map(m => m.id)], ['closed', 1, true, ['dark']]);
  pid = 4242;
  await installed.refresh();
  assert.equal(installed.info['app:example'].status, 'ready');
  assert.deepEqual(watched.filter(w => w[0] === 'watch').map(w => w[1]), [0, 4242]);
  await installed.disable('app:example');
  assert.deepEqual(watched.at(-1), ['disable', 'app:example']);
  assert.deepEqual([state.installed['app:example'].enabled, installed.info['app:example'].status], [false, 'disabled']);
  assert.ok(!calls.includes('forget-launcher'));
  // A refusal at enable leaves the app off.
  const refusing = new InstalledApps({ state: { installed: {} }, persist: async () => {}, host, runtime: '', patches: () => [], emit: () => {}, platform: 'win32', native: { ...native, enableApp: async () => { throw new Error('Example is running as administrator.'); } } });
  await assert.rejects(refusing.enable('app:example'), /administrator/);
  assert.equal(refusing.state.installed['app:example']?.enabled, undefined);
});

test('requests for a native app get its tools only, after attaching, with the kits for its framework', { skip: process.platform === 'darwin' && 'app:<id> apps are Linux and Windows ones' }, async () => {
  const names = pinnedGenericTools('native').map(t => t.name).sort();
  assert.deepEqual(names, ['attach_runtime', 'detach_runtime', 'discover_app', 'focus_app', 'inspect_runtime_module', 'list_attachments', 'list_runtime_modules', 'list_windows', 'read_attachment', 'remove_runtime_mod', 'run_native_code', 'runtime_status', 'save_runtime_mod', 'screenshot_app', 'undo_runtime_mod', ...UIA_TOOLS.map(t => t.name)].filter(n => PINNED_TOOLS.some(t => t.name === n)).sort());
  assert.ok(!names.includes('save_mod') && !names.includes('run_runtime_code'));
  assert.equal(pinnedGenericTools('electron'), PINNED_TOOLS);
  assert.ok(pinnedGenericTools('native').every(t => !('app' in t.inputSchema.properties)));
  let attachedWith;
  const context = await nativeRequestContext({ kind: 'native', key: 'app:example' }, async () => META, async (app, runtime) => { attachedWith = [app, runtime]; return { pid: 4242, inProcess: true, reapplied: 2, kits: ['qt', 'win32'] }; });
  assert.deepEqual(attachedWith, ['app:example', 'native']);
  assert.deepEqual([context.runtime, context.framework, context.kits, context.attachment.reapplied], ['native', 'qt6', ['qt', 'win32'], 2]);
  assert.match(context.instructions, /ctx\.kit\.<kit>/); assert.match(context.instructions, /Kits: qt, win32/);
  assert.match(context.instructions, /Before you say a change is done, verify it with screenshots[\s\S]*screenshot_app[\s\S]*region by region[\s\S]*list_windows[\s\S]*Say it is done only when the latest screenshots show it/);
  await assert.rejects(nativeRequestContext({ kind: 'native', key: 'app:example' }, async () => META, async () => ({ pid: 1, inProcess: true })), /right process/);
  assert.equal(await nativeRequestContext({ kind: 'native', key: 'app:chat' }, async () => ({ ...META, runtime: 'electron' }), async () => assert.fail('no attach for Electron')), null);
  // Tool text tells the agent about Frida 17 and the kits, and no tool takes a pid.
  assert.match(INJECTION_TOOLS.find(t => t.name === 'run_native_code').description, /Frida 17[\s\S]*ctx\.kit/);
  assert.ok(INJECTION_TOOLS.every(t => !('pid' in t.inputSchema.properties)));
});

test('discover_app accepts a native Windows app and DOM tools say to use the runtime tools', async () => {
  const state = { installed: { 'app:example': { enabled: true, native: true } } };
  const injection = new RuntimeInjection({ state, persist: async () => {}, host: async () => META, dataDir: '/tmp', native: fakeNative() });
  try {
    const engines = new SharedEngines({ state, persist: async () => {}, host: async () => META, installed: { info: {} }, mods: {}, macApps: {}, injection, platform: 'win32' });
    const found = JSON.parse((await engines.invoke('discover_app', { app: 'app:example' })).content);
    assert.deepEqual([found.runtime, found.framework, found.engines.dom.available, found.engines.injection.available, found.engines.injection.kits], ['native', 'qt6', false, true, ['qt', 'win32']]);
    await assert.rejects(engines.invoke('save_mod', { app: 'app:example', name: 'x', css: 'a{}' }), /no web frontend/);
    const linux = new SharedEngines({ state, persist: async () => {}, host: async () => ({ ...META, framework: undefined }), installed: { info: {} }, mods: {}, macApps: {}, injection, platform: 'linux' });
    await assert.rejects(linux.invoke('discover_app', { app: 'app:example' }), /Electron or CEF/);
  } finally { await injection.close(); }
});

test('UI Automation tools reach only an enabled native app, through the process the adapter identified', async () => {
  const state = { installed: { 'app:example': { enabled: true, native: true }, 'app:chat': { enabled: true } } };
  const calls = [];
  let meta = META;
  const tools = [{ name: 'read_app_controls' }, { name: 'use_app_control' }];
  const engines = new SharedEngines({ state, persist: async () => {}, host: async () => meta, installed: { info: {} }, mods: {}, macApps: {}, injection: null, platform: 'win32', uiaTools: tools,
    uia: async (name, input, { pid }) => { calls.push([name, input, pid]); return { content: '[]' }; } });
  assert.deepEqual(await engines.invoke('read_app_controls', { app: 'app:example', depth: 4 }), { content: '[]' });
  assert.deepEqual(calls, [['read_app_controls', { depth: 4 }, 4242]]);
  await assert.rejects(engines.invoke('use_app_control', { app: 'app:chat', id: '1', action: 'invoke' }), /Windows apps without a web frontend/);
  meta = { ...META, native: { available: false, refusal: { code: 'browser', message: 'Firefox is a web browser.' } } };
  await assert.rejects(engines.invoke('read_app_controls', { app: 'app:example' }), /web browser/);
  meta = { ...META, pid: 0 };
  await assert.rejects(engines.invoke('read_app_controls', { app: 'app:example' }), /Open Example first/);
  assert.equal(calls.length, 1);
});

test('packaged apps (Store and Windows’ own) are listed for the native engine and open through their Start menu id', async () => {
  const script = readFileSync(new URL('../desktop/host/windows-packaged.ps1', import.meta.url), 'utf8');
  for (const forbidden of [/Start-Process|Invoke-Item|Add-AppxPackage|Remove-AppxPackage|Reset-AppxPackage|Set-|New-Item|Remove-Item|Invoke-Expression|DownloadString/i]) assert.doesNotMatch(script, forbidden);
  assert.match(script, /Get-StartApps/); assert.match(script, /Get-AppxPackage -PackageTypeFilter Main/);
  assert.doesNotMatch(script, /\?\?|\?\./, 'Windows PowerShell 5.1 syntax');
  const NOTEPAD = 'C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2508.38.0_x64__8wekyb3d8bbwe';
  const rows = [
    { AppId: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App', Name: 'Notepad', Family: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe', Root: NOTEPAD, Executable: 'Notepad\\Notepad.exe', Version: '11.2508.38.0', Icon: '' },
    { AppId: 'bad id', Name: 'Bad', Root: NOTEPAD, Executable: 'x.exe' },
    { AppId: 'Example.App_1234567890abc!App', Name: 'Escape', Root: NOTEPAD, Executable: '..\\..\\evil.exe' },
    { AppId: 'Example.App_1234567890abc!App', Name: 'Relative', Root: 'WindowsApps\\x', Executable: 'x.exe' },
  ];
  assert.deepEqual(parsePackaged(JSON.stringify(rows)).map(r => r.name), ['Notepad']);
  const exe = NOTEPAD + '\\Notepad\\Notepad.exe';
  const fs = fakeFs({ [exe]: 'MZ' });
  const ps1 = [];
  const run = async (file, args, opts) => {
    if (/tasklist/i.test(file)) return { stdout: '"Notepad.exe","4300","Console","1","10 K"\r\n' };
    if (/powershell/i.test(file)) {
      if (opts.env.BEEDAZZLE_FOLDERS) return { stdout: '[]' };
      if (opts.env.BEEDAZZLE_IMAGE) return { stdout: JSON.stringify([{ ProcessId: 4300, ParentProcessId: 1, ExecutablePath: exe, CommandLine: `"${exe}"`, CreationDate: 2000 }]) };
      ps1.push(opts.env); return { stdout: JSON.stringify(rows) };
    }
    throw new Error('unexpected ' + file);
  };
  const started = [];
  const spawn = (file, args, opts) => { started.push([file, args, opts.cwd]); const child = new EventEmitter(); child.unref = () => {}; setImmediate(() => child.emit('spawn')); return child; };
  let engine = true;
  const inspector = { available: async () => engine, describe: async app => ({ runtime: 'native', framework: 'xaml', arch: 'x64', elevated: false, kits: ['xaml', 'win32'], native: { available: true, note: 'WinUI app · changed while it runs' }, seen: app }) };
  const adapter = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Example User\\AppData\\Local', SystemRoot: 'C:\\Windows', ProgramData: 'C:\\ProgramData' },
    home: 'C:\\Users\\Example User', fs, run, spawn, readScript: async name => name, inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host' });
  const apps = await adapter.listApps();
  assert.deepEqual(apps.map(a => [a.id, a.engine, a.path, a.native?.framework]), [['app:notepad', null, NOTEPAD, 'xaml']]);
  assert.equal(ps1.length, 1); assert.equal(ps1[0].BEEDAZZLE_ICONS, '1');
  const meta = await adapter.metadata('app:notepad');
  assert.deepEqual([meta.runtime, meta.pid, meta.startedAt, meta.version, meta.framework], ['native', 4300, 2000, '11.2508.38.0', 'xaml']);
  await assert.rejects(adapter.launch({ app: 'app:notepad', port: 9555 }), /isn’t built on Electron or Chromium/);
  // Opening it when it is closed goes through its Start menu id, never its program file.
  const closed = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', SystemRoot: 'C:\\Windows' }, home: 'C:\\Users\\Example User', fs, spawn, readScript: async name => name, inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host',
    run: async (file, args, opts) => /tasklist/i.test(file) ? { stdout: '' } : opts.env.BEEDAZZLE_FOLDERS ? { stdout: '[]' } : { stdout: JSON.stringify(rows) } });
  await closed.focus('app:notepad');
  assert.deepEqual(started.at(-1), ['C:\\Windows\\explorer.exe', ['shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App'], 'C:\\Windows']);
  // No native engine in this copy: packaged apps are not even looked for.
  engine = false;
  const none = createAdapter({ env: { SystemRoot: 'C:\\Windows' }, home: 'C:\\Users\\Example User', fs, run, readScript: async name => name, inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host' });
  assert.deepEqual(await none.listApps(), []);
  assert.equal(ps1.length, 1);
});

test('the Windows adapter: a shortcut that names its folder by its 8.3 short name finds the app CIM reports by its long path, and the other way round', async () => {
  const LONG = 'C:\\Users\\Example User\\AppData\\Local\\Programs\\Example Tool', SHORT = 'C:\\Users\\EXAMPL~1\\AppData\\Local\\Programs\\EXAMPL~1';
  const exe = LONG + '\\tool.exe', short = SHORT + '\\tool.exe';
  // Windows' short names: every call takes both forms, realpath answers the long one (Windows' own
  // \\?\ form included, as GetFinalPathNameByHandle gives it).
  const files = fakeFs({ [exe]: 'MZ' });
  const long = p => { const r = win.resolve(p); return r.toLowerCase().startsWith(SHORT.toLowerCase() + '\\') ? LONG + r.slice(SHORT.length) : r; };
  const fs = { ...files, stat: p => files.stat(long(p)), readdir: p => files.readdir(long(p)), readFile: p => files.readFile(long(p)), open: p => files.open(long(p)),
    async realpath(p) { await files.stat(long(p)); return '\\\\?\\' + long(p); } };
  const env = { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Example User\\AppData\\Local', SystemRoot: 'C:\\Windows', ProgramData: 'C:\\ProgramData' };
  const described = [];
  const inspector = { available: async () => true, describe: async app => { described.push(app); return { runtime: 'native', framework: 'win32', arch: 'x64', elevated: false, kits: ['win32'], native: { available: true, note: 'Windows app · changed while it runs' } }; } };
  const adapterFor = ({ target, cim }) => createAdapter({ env, home: env.USERPROFILE, fs, readScript: () => '', inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host',
    run: async (file, args, opts) => {
      if (/tasklist/i.test(file)) return { stdout: '"tool.exe","4242","Console","1","10 K"\r\n' };
      if (opts.env.BEEDAZZLE_FOLDERS) return { stdout: JSON.stringify([{ Link: env.APPDATA + '\\Microsoft\\Windows\\Start Menu\\Programs\\Example Tool.lnk', Name: 'Example Tool', Target: target, Arguments: '', WorkingDirectory: '', Icon: '' }]) };
      if (opts.env.BEEDAZZLE_IMAGE) return { stdout: JSON.stringify([{ ProcessId: 4242, ParentProcessId: 1, ExecutablePath: cim, CommandLine: `"${cim}"`, CreationDate: 1000 }]) };
      if (opts.env.BEEDAZZLE_EXE) return { stdout: '1.0\r\n' };
      throw new Error('unexpected ' + file);
    } });
  for (const [target, cim] of [[short, exe], [exe, short]]) {
    const adapter = adapterFor({ target, cim });
    const [app] = await adapter.listApps();
    assert.deepEqual([app.id, app.path], ['app:example-tool', LONG]);
    const meta = await adapter.metadata(app.id);
    assert.deepEqual([meta.pid, meta.startedAt, meta.executable], [4242, 1000, exe], `shortcut ${target}, CIM ${cim}`);
    assert.equal(described.at(-1).exe, exe);
  }
  // A folder that cannot be resolved keeps the shortcut's form; nothing is invented.
  const gone = adapterFor({ target: 'C:\\Users\\EXAMPL~1\\Gone\\tool.exe', cim: exe });
  assert.deepEqual(await gone.listApps(), []);
});

test('Dev Home: its WinUI 3 package is xaml, x64, .NET; Windows’ stub of it (a .NET Framework WPF placeholder) is refused, not described', async () => {
  const script = readFileSync(new URL('../desktop/host/windows-packaged.ps1', import.meta.url), 'utf8');
  assert.match(script, /Windows\.Management\.Deployment\.PackageManager[\s\S]*\$p\.IsStub/, 'stubs come from WinRT’s Package.IsStub');
  const manifest = deps => `\uFEFF<?xml version="1.0" encoding="utf-8"?><Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"><Identity Name="Microsoft.Windows.DevHome" Publisher="CN=Example Publisher" Version="0.2000.0.0" ProcessorArchitecture="x64" />
<Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.22621.0" />${deps.map(d => `<PackageDependency Name="${d}" MinVersion="1.0.0.0" Publisher="CN=Example Publisher" />`).join('')}</Dependencies>
<Applications><Application Id="App" Executable="DevHome.exe" EntryPoint="Windows.FullTrustApplication" /></Applications></Package>`;
  const APPS = 'C:\\Program Files\\WindowsApps', full = APPS + '\\Microsoft.Windows.DevHome_0.2000.0.0_x64__8wekyb3d8bbwe', stub = APPS + '\\Microsoft.Windows.DevHome_0.0.0.0_x64__8wekyb3d8bbwe';
  const runtimeconfig = JSON.stringify({ runtimeOptions: { tfm: 'net8.0-windows10.0.22621.0', includedFrameworks: [{ name: 'Microsoft.NETCore.App', version: '8.0.0' }, { name: 'Microsoft.WindowsDesktop.App', version: '8.0.0' }] } });
  const fs = fakeFs({
    // The app: a native launcher, its managed code (WinUI 3), Windows App SDK from its framework package.
    [full + '\\AppxManifest.xml']: manifest(['Microsoft.WindowsAppRuntime.1.5', 'Microsoft.VCLibs.140.00.UWPDesktop']),
    [full + '\\DevHome.exe']: makePe({ imports: ['KERNEL32.dll', 'USER32.dll', 'SHELL32.dll'] }), [full + '\\DevHome.dll']: makePe({ machine: 0x14c, references: ['Microsoft.WinUI', 'Microsoft.UI.Xaml', 'WinRT.Runtime'] }),
    [full + '\\DevHome.runtimeconfig.json']: runtimeconfig, [full + '\\PresentationFramework.dll']: 'MZ', [full + '\\coreclr.dll']: 'MZ',
    // The stub Windows ships under the same identity: a 32-bit .NET Framework WPF program that downloads the app.
    [stub + '\\AppxManifest.xml']: manifest([]), [stub + '\\DevHome.exe']: makePe({ machine: 0x14c, imports: ['mscoree.dll'], references: ['PresentationFramework', 'PresentationCore'] }),
    [stub + '\\DevHomeStub\\DevHomeStub.dll']: 'MZ', [BINDING]: 'MZ' });
  const inspector = createInspector({ fs, ps: async () => JSON.stringify({ self: SELF, target: null, services: [] }), readScript: () => probeScript, fridaDir: FRIDA, kits: async () => null, systemRoot: 'C:\\Windows', bundleDir: 'C:\\BeeDazzle' });
  const app = await inspector.describe({ name: 'Dev Home', exe: full + '\\DevHome.exe', pid: 0, startedAt: 0 });
  assert.deepEqual([app.framework, app.evidence, app.arch, app.dotnet, app.native.available], ['xaml', 'Microsoft.UI.Xaml', 'x64', 'core', true]);
  // What the laptop showed: the placeholder read as if it were the app.
  const placeholder = await inspector.describe({ name: 'Dev Home', exe: stub + '\\DevHome.exe', pid: 0, startedAt: 0 });
  assert.deepEqual([placeholder.framework, placeholder.dotnet], ['wpf', 'framework']);
  const refused = await inspector.describe({ name: 'Dev Home', exe: stub + '\\DevHome.exe', pid: 0, startedAt: 0, stub: true });
  assert.deepEqual([refused.framework, refused.arch, refused.kits, refused.native.available, refused.native.refusal.code], [null, null, [], false, 'stub']);
  assert.match(refused.native.refusal.message, /^Dev Home isn’t installed yet: Windows only has a placeholder .* Open it once/);

  // Through the adapter: the packaged scan's Stub (only a real true counts) reaches the app list.
  const row = { AppId: 'Microsoft.Windows.DevHome_8wekyb3d8bbwe!App', Name: 'Dev Home', Family: 'Microsoft.Windows.DevHome_8wekyb3d8bbwe', Root: stub, Executable: 'DevHome.exe', Version: '0.0.0.0', Icon: '' };
  assert.deepEqual(parsePackaged(JSON.stringify([{ ...row, Stub: true }, { ...row, Stub: 'true' }, row])).map(r => r.stub), [true, false, false]);
  const adapterFor = rows => createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', SystemRoot: 'C:\\Windows' }, home: 'C:\\Users\\Example User', fs, readScript: async name => name, inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host',
    run: async (file, args, opts) => /tasklist/i.test(file) ? { stdout: '' } : opts.env.BEEDAZZLE_FOLDERS ? { stdout: '[]' } : { stdout: JSON.stringify(rows) } });
  const listed = await adapterFor([{ ...row, Stub: true }]).listApps();
  assert.deepEqual(listed.map(a => a.id), ['app:dev-home']);
  assert.match(listed[0].native.refused, /^Dev Home isn’t installed yet/);
  const meta = await adapterFor([{ ...row, Stub: true }]).metadata('app:dev-home');
  assert.deepEqual([meta.framework, meta.native.refusal.code], [null, 'stub']);
  // Once opened, Windows replaces the stub with the app: the next scan lists it as what it is.
  const installed = await adapterFor([{ ...row, Root: full, Version: '0.2000.0.0', Stub: false }]).listApps();
  assert.deepEqual(installed[0].native, { framework: 'xaml', arch: 'x64', note: app.native.note });
});

test('screenshot_app and list_windows for a native app: its own windows, through the identified process, as an image like Electron’s', async () => {
  const script = readFileSync(new URL('../desktop/windows-native/engine/capture.ps1', import.meta.url), 'utf8');
  assert.match(script, /PrintWindow\(hwnd, hdc, 2\)/, 'PW_RENDERFULLCONTENT');
  assert.match(script, /"ApplicationFrameWindow"[\s\S]*EnumChildWindows/, 'a UWP app’s window is the ApplicationFrameHost frame holding its CoreWindow');
  assert.match(readFileSync(new URL('../desktop/windows-native/engine/probe-agent.js', import.meta.url), 'utf8'), /'ApplicationFrameWindow'[\s\S]*enumChildren/, 'the first-window check knows UWP frames too');
  for (const forbidden of [/SetForegroundWindow|ShowWindow|SetWindowPos|MoveWindow|SendInput|keybd_event|mouse_event|PostMessage|SendMessage|BringWindowToTop|OpenProcess/]) assert.doesNotMatch(script, forbidden, 'only reads');
  assert.doesNotMatch(script, /\?\?|\?\./, 'Windows PowerShell 5.1 syntax');
  assert.ok(Buffer.from(script, 'utf16le').toString('base64').length < 30000);

  // inspect.mjs runs capture.ps1 with the process and the window, and reports the script's own error.
  const calls = [];
  const inspector = createInspector({ fs: fakeFs({}), readScript: name => name === 'capture.ps1' ? script : probeScript, fridaDir: FRIDA, kits: async () => null,
    ps: async (text, env) => { calls.push(env); if (env.BEEDAZZLE_WINDOW === '999') throw Object.assign(new Error('Command failed'), { stderr: "That window is not one of this app's open windows. Call list_windows.\r\nAt line:1 char:1\r\n" }); return '\uFEFF' + JSON.stringify({ windows: [{ id: '1234', title: 'Example', x: 0, y: 0, width: 400, height: 300, owned: false, minimized: false }], id: '1234', title: 'Example', width: 400, height: 300, image: 'iVBORw0KGgo=' }); } });
  assert.equal((await inspector.capture(4242)).image, 'iVBORw0KGgo=');
  assert.deepEqual(calls[0], { BEEDAZZLE_PID: '4242', BEEDAZZLE_MAX: '1568' });
  await inspector.capture(4242, { list: true, window: '1234' });
  assert.deepEqual(calls[1], { BEEDAZZLE_PID: '4242', BEEDAZZLE_MAX: '1568', BEEDAZZLE_WINDOW: '1234', BEEDAZZLE_LIST: '1' });
  await assert.rejects(inspector.capture(4242, { window: '999' }), /not one of this app's open windows/);
  await assert.rejects(inspector.capture(4242, { window: '12; Stop-Process' }), /not a window of this app/);
  await assert.rejects(inspector.capture(0), /Open the app first/);

  // engines.mjs: only for an enabled native app, with the pid the adapter reports; refusals stay.
  const state = { installed: { 'app:example': { enabled: true, native: true }, 'app:chat': { enabled: true } } };
  let meta = META; const host = [];
  const engines = new SharedEngines({ state, persist: async () => {}, installed: { info: {}, invoke: async (target, name) => ({ content: 'dom ' + name }) }, mods: {}, macApps: {}, injection: null, platform: 'win32', uiaTools: [],
    host: async (name, input) => { host.push([name, input]); if (name === 'engine-discover') return meta; return { windows: [{ id: '1234', title: 'Example', x: 1, y: 2, width: 400, height: 300, owned: false, minimized: false }, { id: '77', title: 'Settings', x: 5, y: 5, width: 200, height: 100, owned: true, minimized: false }], id: '1234', title: 'Example', width: 400, height: 300, image: 'iVBORw0KGgo=' }; } });
  const shot = await engines.invoke('screenshot_app', { app: 'app:example' });
  assert.deepEqual(shot.content[0], { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' });
  assert.deepEqual(JSON.parse(shot.content[1].text), { window_id: '1234', title: 'Example', width: 400, height: 300, windows: 2 });
  assert.deepEqual(host.at(-1), ['native-capture', { app: 'app:example', pid: 4242, list: false }]);
  await engines.invoke('screenshot_app', { app: 'app:example', window_id: '77', full_page: true });
  assert.deepEqual(host.at(-1), ['native-capture', { app: 'app:example', pid: 4242, list: false, window: '77' }]);
  assert.deepEqual(JSON.parse((await engines.invoke('list_windows', { app: 'app:example' })).content), [
    { window_id: '1234', title: 'Example', bounds: { x: 1, y: 2, width: 400, height: 300 } }, { window_id: '77', title: 'Settings', bounds: { x: 5, y: 5, width: 200, height: 100 }, dialog: true }]);
  meta = { ...META, native: { available: false, refusal: { code: 'elevated', message: 'Example is running as administrator.' } } };
  await assert.rejects(engines.invoke('screenshot_app', { app: 'app:example' }), /administrator/);
  meta = { ...META, pid: 0 };
  await assert.rejects(engines.invoke('screenshot_app', { app: 'app:example' }), /Open Example first/);
  // An Electron app's screenshot still comes from its web frontend.
  state.installed['app:chat'] = { enabled: true, binding: {} };
  assert.deepEqual(await engines.invoke('screenshot_app', { app: 'app:chat' }), { content: 'dom screenshot_app' });
});

test('the Windows adapter captures only the process it identifies as the app', async () => {
  const root = 'C:\\Program Files\\Example', exe = root + '\\example.exe', USER_MENU = 'C:\\Users\\Example User\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs';
  const shortcuts = [{ Link: USER_MENU + '\\Example.lnk', Name: 'Example', Target: exe, Arguments: '', WorkingDirectory: '', Icon: '' }];
  let rows = [{ ProcessId: 4242, ParentProcessId: 1, ExecutablePath: exe, CommandLine: null, CreationDate: 1000, HasWindow: true }];
  const seen = [];
  const run = async (file, args, opts) => {
    seen.push(opts.env);
    if (/tasklist/i.test(file)) return { stdout: rows.map(r => `"example.exe","${r.ProcessId}","Console","1","10 K"`).join('\r\n') };
    if (opts.env.BEEDAZZLE_FOLDERS) return { stdout: JSON.stringify(shortcuts) };
    if (opts.env.BEEDAZZLE_IMAGE) return { stdout: JSON.stringify(rows) };
    throw new Error('unexpected');
  };
  const captured = [];
  const inspector = { available: async () => false, describe: async () => ({}), capture: async (pid, options) => { captured.push([pid, options]); return { windows: [], image: 'x' }; } };
  const adapter = createAdapter({ env: { USERPROFILE: 'C:\\Users\\Example User', APPDATA: 'C:\\Users\\Example User\\AppData\\Roaming', SystemRoot: 'C:\\Windows', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules' }, home: 'C:\\Users\\Example User', fs: fakeFs({ [exe]: 'MZ' }), run, readScript: async n => n, inspector, scriptDir: 'C:\\BeeDazzle\\desktop\\host' });
  assert.equal((await adapter.capture('app:example', { pid: 4242, window: '5' })).image, 'x');
  assert.ok(seen.some(e => e?.BEEDAZZLE_IMAGE) && seen.filter(e => e?.BEEDAZZLE_IMAGE || e?.BEEDAZZLE_FOLDERS).every(e => !('PSModulePath' in e)), 'Windows PowerShell gets its own module path');
  assert.deepEqual(captured, [[4242, { window: '5', list: false }]]);
  await assert.rejects(adapter.capture('app:example', { pid: 4243 }), /restarted/);
  rows = [{ ...rows[0], ProcessId: 4300, ExecutablePath: null }];
  await assert.rejects(adapter.capture('app:example', { pid: 4300 }), /Open Example first/, 'an unconfirmed process is never captured');
  assert.equal(captured.length, 1);
});

test('the bundled Frida binary is unpacked once, checked against its pinned hash, or copied to the data folder when the install is read-only', { skip: process.getuid?.() === 0 && 'root ignores read-only folders' }, async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bee-binding-'));
  try {
    const binary = Buffer.from('MZ a stand-in for frida_binding.node '.repeat(5000));
    const layout = async (folder, packed = zlib.brotliCompressSync(binary)) => {
      await fsp.mkdir(path.join(folder, 'node_modules', 'frida', 'build'), { recursive: true });
      await fsp.writeFile(path.join(folder, 'node_modules', 'frida', 'build', 'frida_binding.node.br'), packed);
      await fsp.writeFile(path.join(folder, 'node_modules', 'frida', 'package.json'), '{"name":"frida"}');
      await fsp.writeFile(path.join(folder, 'binding.json'), JSON.stringify({ file: 'node_modules/frida/build/frida_binding.node', size: binary.length, sha256: createHash('sha256').update(binary).digest('hex') }));
      return folder;
    };
    const target = folder => path.join(folder, 'node_modules', 'frida', 'build', 'frida_binding.node');
    const frida = await layout(path.join(dir, 'frida'));
    assert.deepEqual(await prepareFrida(frida), { dir: frida, unpacked: true });
    assert.deepEqual(await fsp.readFile(target(frida)), binary);
    assert.deepEqual(await prepareFrida(frida), { dir: frida }, 'only once');
    assert.deepEqual((await fsp.readdir(path.dirname(target(frida)))).filter(n => n.endsWith('.part')), []);
    // Damaged: nothing is left behind and nothing loads.
    const bad = await layout(path.join(dir, 'bad'), zlib.brotliCompressSync(Buffer.concat([binary, Buffer.from('!')])));
    assert.match((await prepareFrida(bad)).reason, /damaged/);
    assert.deepEqual((await fsp.readdir(path.dirname(target(bad)))).sort(), ['frida_binding.node.br']);
    // No engine at all.
    assert.match((await prepareFrida(path.join(dir, 'none'))).reason, /no native engine/);
    // A read-only install: the same folder, unpacked, in the data folder. (chmod makes a folder
    // read-only only outside Windows.)
    if (process.platform === 'win32') return;
    const locked = await layout(path.join(dir, 'locked'));
    await fsp.chmod(path.dirname(target(locked)), 0o555);
    try {
      const data = path.join(dir, 'data');
      const ready = await prepareFrida(locked, { dataDir: data });
      assert.equal(path.dirname(ready.dir), path.join(data, 'engine')); assert.equal(ready.unpacked, true);
      assert.deepEqual(await fsp.readFile(target(ready.dir)), binary);
      assert.equal(await fsp.readFile(path.join(ready.dir, 'node_modules', 'frida', 'package.json'), 'utf8'), '{"name":"frida"}');
      assert.deepEqual(await prepareFrida(locked, { dataDir: data }), { dir: ready.dir });
      await assert.rejects(prepareFrida(locked), { code: 'EACCES' }, 'without a data folder the error stays');
    } finally { await fsp.chmod(path.dirname(target(locked)), 0o755); }
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('process rows from constrained language mode carry the start time PowerShell serialized', () => {
  assert.deepEqual(parseProcesses(JSON.stringify([{ ProcessId: 5, CreationDate: '/Date(1797445864842)/' }, { ProcessId: 6, CreationDate: { value: '/Date(1797445864000)/', DateTime: 'Wednesday' } }, { ProcessId: 7, CreationDate: 1797445860000 }])).map(p => p.CreationDate),
    [1797445864842, 1797445864000, 1797445860000]);
});

test('the shell answers native-capture through the adapter, and says why where there is none', async () => {
  const calls = [];
  const make = adapter => { const shell = new Shell({ adapter, desktopDir: '/b/desktop', bundleDir: '/b', dataDir: os.tmpdir(), env: {}, launcher: { command: '/b/BeeDazzle', args: [] } }); const sent = []; shell.send = m => sent.push(m); return { shell, sent }; };
  const windows = make({ label: 'Windows', capture: async (app, options) => { calls.push([app, options]); return { windows: [], image: 'iVBOR' }; } });
  await windows.shell.host({ id: 'c1', name: 'native-capture', input: { app: 'app:example', pid: 4242, window: '77', list: false } });
  await windows.shell.host({ id: 'c2', name: 'native-capture', input: { app: 'app:example', pid: '4242; x', window: 5, list: 'yes' } });
  assert.deepEqual(calls, [['app:example', { pid: 4242, window: '77', list: false }], ['app:example', { pid: 0, window: '', list: false }]]);
  assert.deepEqual(windows.sent[0], { type: 'host-result', id: 'c1', result: { windows: [], image: 'iVBOR' } });
  const linux = make({ label: 'Linux' });
  await linux.shell.host({ id: 'c3', name: 'native-capture', input: { app: 'app:example', pid: 1 } });
  assert.match(linux.sent[0].error, /Windows only/);
});

test('kit helpers are copied for the app’s architecture into a folder every app can read, checked against their pins, and failures are reported', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bee-helpers-'));
  try {
    const kitsDir = path.join(dir, 'kits'), base = path.join(dir, 'local', 'BeeDazzle', 'helpers');
    const files = { 'dotnet/bin/Kit.dll': 'MZ dotnet', 'dotnet/bin/Kit.runtimeconfig.json': '{}', 'xaml/bin/x64/xaml.dll': 'MZ xaml 64', 'xaml/bin/x86/xaml.dll': 'MZ xaml 32' };
    for (const [file, data] of Object.entries(files)) { await fsp.mkdir(path.dirname(path.join(kitsDir, file)), { recursive: true }); await fsp.writeFile(path.join(kitsDir, file), data); }
    const pin = file => createHash('sha256').update(files[file]).digest('hex');
    const helpers = [{ name: 'dotnet', file: 'dotnet/bin/Kit.dll', sha256: pin('dotnet/bin/Kit.dll') }, { name: 'dotnet-config', file: 'dotnet/bin/Kit.runtimeconfig.json', sha256: pin('dotnet/bin/Kit.runtimeconfig.json') },
      { name: 'xaml', arch: 'x64', file: 'xaml/bin/x64/xaml.dll', sha256: pin('xaml/bin/x64/xaml.dll') }, { name: 'xaml', arch: 'ia32', file: 'xaml/bin/x86/xaml.dll', sha256: pin('xaml/bin/x86/xaml.dll') }];
    const granted = [];
    const run = async (file, args) => { granted.push([path.win32.basename(file), args]); };
    const staged = await stageHelpers({ kitsDir, helpers, arch: 'x64', base, env: { SystemRoot: 'C:\\Windows' }, run });
    assert.equal(path.dirname(staged.dir), base);
    assert.deepEqual(Object.keys(staged.paths).sort(), ['dotnet', 'dotnet-config', 'xaml']);
    assert.equal(await fsp.readFile(staged.paths.xaml, 'utf8'), 'MZ xaml 64');
    assert.equal(path.dirname(staged.paths.dotnet), path.dirname(staged.paths['dotnet-config']), 'the .NET helper keeps its runtimeconfig beside it');
    // The folder is opened to packaged apps before any file is written into it, so they inherit it.
    assert.deepEqual(granted.map(([file, args]) => [file, args.slice(1)]), [['icacls.exe', ['/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '*S-1-15-2-2:(OI)(CI)(RX)', '/Q']]]);
    assert.match(granted[0][1][0], /\.part$/);
    assert.deepEqual((await fsp.readdir(base)).filter(n => n.endsWith('.part')), []);
    // Once there and intact: used as it is.
    assert.deepEqual(await stageHelpers({ kitsDir, helpers, arch: 'x64', base, env: {}, run }), staged); assert.equal(granted.length, 1);
    // Another architecture gets its own set.
    const x86 = await stageHelpers({ kitsDir, helpers, arch: 'ia32', base, env: {}, run });
    assert.notEqual(x86.dir, staged.dir); assert.equal(await fsp.readFile(x86.paths.xaml, 'utf8'), 'MZ xaml 32');
    // A damaged copy (an app may still have the old one loaded) gets a fresh folder.
    await fsp.writeFile(staged.paths.xaml, 'changed');
    const again = await stageHelpers({ kitsDir, helpers, arch: 'x64', base, env: {}, run });
    assert.notEqual(again.dir, staged.dir); assert.equal(await fsp.readFile(again.paths.xaml, 'utf8'), 'MZ xaml 64');
    // A source that is not the pinned file, and icacls refusing: said, nothing half-made left behind.
    await fsp.writeFile(path.join(kitsDir, 'xaml/bin/x64/xaml.dll'), 'tampered');
    await assert.rejects(stageHelpers({ kitsDir, helpers, arch: 'x64', base: path.join(dir, 'other'), env: {}, run }), /xaml\.dll does not match its pinned SHA-256/);
    await fsp.writeFile(path.join(kitsDir, 'xaml/bin/x64/xaml.dll'), files['xaml/bin/x64/xaml.dll']);
    const refusing = async () => { throw Object.assign(new Error('Command failed'), { stderr: 'Access is denied.' }); };
    await assert.rejects(stageHelpers({ kitsDir, helpers, arch: 'x64', base: path.join(dir, 'third'), env: {}, run: refusing }), /did not let BeeDazzle open its helper folder to packaged apps \(icacls: Access is denied\.\)/);
    assert.deepEqual(await fsp.readdir(path.join(dir, 'third')), []);
    assert.deepEqual(await stageHelpers({ kitsDir, helpers: [], arch: 'x64', base, run }), { dir: null, paths: {} });
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});
