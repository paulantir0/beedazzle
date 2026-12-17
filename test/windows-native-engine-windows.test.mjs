// The native engine on real Windows, without BeeDazzle.exe: the PowerShell programs it runs (probe.ps1
// in full and in constrained language mode, windows-apps.ps1, capture.ps1), the Windows adapter's
// app list (a shortcut naming its folder by the 8.3 short name, Package.IsStub), launch and screenshots, the bundled Frida attaching to packaged apps (full trust and
// AppContainer), UWP-style windows held by an ApplicationFrameHost frame, and Windows' own
// Calculator and Notepad where this Windows has them. .github/workflows/windows-native-engine.yml runs it on windows-latest; the test
// rig's e2e (test/windows-native-e2e) covers the shipped app.
//   set BEEDAZZLE_WINDOWS_ENGINE_TEST=1 && node --test test/windows-native-engine-windows.test.mjs
// Optional: BEEDAZZLE_FRIDA_DIR (a laid-out Frida, else scripts/build-windows.mjs lays one out),
// BEEDAZZLE_ENGINE_TEST_OUT (screenshots), BEEDAZZLE_SKIP_PACKAGED=1 (no MSIX build: needs the C++
// tools, the Windows SDK and an elevated shell).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createAdapter, PS_PROCESSES, parseProcesses } from '../desktop/host/windows.mjs';
import { createInspector } from '../desktop/windows-native/engine/inspect.mjs';
import { RuntimeInjection } from '../desktop/injection.mjs';
import { NativeInjection } from '../desktop/native-injection.mjs';
import { layoutFrida } from '../scripts/build-windows.mjs';

const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const live = process.platform === 'win32' && process.env.BEEDAZZLE_WINDOWS_ENGINE_TEST === '1';
const skip = !live && 'set BEEDAZZLE_WINDOWS_ENGINE_TEST=1 on Windows';
const OUT = process.env.BEEDAZZLE_ENGINE_TEST_OUT || path.join(os.tmpdir(), 'beedazzle-engine-test');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const script = name => fs.readFile(path.join(root, 'desktop', name), 'utf8').then(t => t.replace(/^\uFEFF/, ''));
// The way host/windows.mjs runs its programs. `constrained` runs the same text in constrained
// language mode, as on a computer whose policy enforces it (AppLocker, WDAC).
const CONSTRAINED = "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\nif ($ExecutionContext.SessionState.LanguageMode -ne 'ConstrainedLanguage') { throw 'not constrained' }\n";
// Like the adapter, without PSModulePath (the runner's comes from PowerShell 7).
const winEnv = (extra = {}) => { const e = { ...process.env, ...extra }; for (const k of Object.keys(e)) if (k.toLowerCase() === 'psmodulepath') delete e[k]; return e; };
async function ps(text, env = {}, timeout = 120000, { constrained = false } = {}) {
  const body = (constrained ? CONSTRAINED : '') + text;
  const { stdout } = await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(body, 'utf16le').toString('base64')], { env: winEnv(env), windowsHide: true, timeout, maxBuffer: 64 << 20 });
  return String(stdout);
}
const json = text => JSON.parse(String(text).replace(/^\uFEFF/, '').trim().replace(/^[^[{]*/, ''));
const until = async (fn, ms, what) => { for (const end = Date.now() + ms; Date.now() < end; await delay(500)) { const v = await fn().catch(() => null); if (v) return v; } throw new Error(`Timed out: ${what}`); };

// The colour at (x, y) of a PNG (8-bit RGB or RGBA, not interlaced: what System.Drawing writes).
function decode(png) {
  let width = 0, height = 0, type = 0; const idat = [];
  for (let p = 8; p < png.length;) { const len = png.readUInt32BE(p), kind = png.toString('latin1', p + 4, p + 8), body = png.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); type = body[9]; } else if (kind === 'IDAT') idat.push(body); p += 12 + len; }
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) { const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) { const v = raw[y * (stride + 1) + 1 + x], a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      out[y * stride + x] = (v + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (Math.abs(b - c) <= Math.abs(a - c) && Math.abs(b - c) <= Math.abs(a + b - 2 * c) ? a : Math.abs(a - c) <= Math.abs(a + b - 2 * c) ? b : c) : 0)) & 255; } }
  return { width, height, bpp, stride, out };
}
const hexAt = ({ out }, i) => '#' + [out[i], out[i + 1], out[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
function pixel(png, fx, fy) {
  const image = decode(png);
  return { width: image.width, height: image.height, hex: hexAt(image, Math.floor(fy * (image.height - 1)) * image.stride + Math.floor(fx * (image.width - 1)) * image.bpp) };
}
// How many pixels of a PNG are near a colour.
function countNear(png, want, tolerance = 12) {
  const image = decode(png); let n = 0;
  for (let i = 0; i < image.out.length; i += image.bpp) if (near(hexAt(image, i), want, tolerance)) n++;
  return n;
}
const near = (hex, want, tolerance = 12) => [1, 3, 5].every(i => Math.abs(parseInt(hex.slice(i, i + 2), 16) - parseInt(want.slice(i, i + 2), 16)) <= tolerance);

// The bundled Frida, laid out once as the download carries it (binary compressed, quality 1 here):
// the first attach unpacks it.
let frida;
const fridaDir = async () => process.env.BEEDAZZLE_FRIDA_DIR || (frida ||= fs.mkdtemp(path.join(os.tmpdir(), 'bee-frida-')).then(dir => layoutFrida(root, path.join(dir, 'frida'), 'win32-x64', { compressed: { quality: 1 } })));
// A C program built with the Visual Studio C++ tools (found with vswhere).
async function compile(source, exe, subsystem = 'CONSOLE') {
  const vswhere = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = (await exec(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'])).stdout.trim();
  const vcvars = path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');
  // Built in its own folder (cl writes its .obj beside), so no path ends in a backslash before a quote.
  await exec('cmd.exe', ['/d', '/s', '/c', `"call "${vcvars}" x64 >nul && cl /nologo /O2 /MT "${source}" /Fe"${exe}" /link /SUBSYSTEM:${subsystem} user32.lib gdi32.lib"`], { cwd: path.dirname(exe), windowsVerbatimArguments: true, timeout: 300000 });
  return exe;
}
// The process rows host/windows.mjs reads (start time as CIM reports it), for one image name.
const processRows = image => ps(PS_PROCESSES, { BEEDAZZLE_IMAGE: image }, 60000).then(parseProcesses);
// The engine attached the way the watcher does when an app starts (auto: waits for its first window).
function engineFor(app, meta, work) {
  const state = { installed: { [app]: { enabled: true, native: true, name: meta.name } } };
  return fridaDir().then(dir => new RuntimeInjection({ state, persist: async () => {}, dataDir: work, native: new NativeInjection({ env: { ...process.env, BEEDAZZLE_FRIDA_DIR: dir } }),
    host: async name => { if (name === 'engine-discover') return typeof meta === 'function' ? meta() : meta; throw new Error(name); } }));
}

// A plain window of a known colour in a process of its own (Windows Forms through PowerShell).
async function colouredWindow(title, rgb) {
  const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = '${title}'; $f.BackColor = [System.Drawing.Color]::FromArgb(${rgb.join(',')}); $f.Width = 400; $f.Height = 300; $f.StartPosition = 'Manual'; $f.Left = 60; $f.Top = 60; [System.Windows.Forms.Application]::Run($f)`], { stdio: 'ignore', windowsHide: false });
  await until(async () => json(await ps(await script('windows-native/engine/capture.ps1'), { BEEDAZZLE_PID: String(child.pid), BEEDAZZLE_LIST: '1' }, 60000)).windows.some(w => w.title === title), 60000, `${title} to open`);
  return child;
}

test.before(async () => { if (live) await fs.mkdir(OUT, { recursive: true }); });

test('probe.ps1 tells the same in full and in constrained language mode', { skip, timeout: 300000 }, async () => {
  const target = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await delay(1000);
    const probe = await script('windows-native/engine/probe.ps1');
    const full = json(await ps(probe, { BEEDAZZLE_PID: String(target.pid) }));
    const limited = json(await ps(probe, { BEEDAZZLE_PID: String(target.pid) }, 120000, { constrained: true }));
    await fs.writeFile(path.join(OUT, 'probe.json'), JSON.stringify({ full, limited }, null, 2));
    assert.equal(full.method, 'full'); assert.equal(limited.method, 'basic');
    assert.match(full.self.user, /^S-1-5-21-/); assert.equal(limited.self.user, full.self.user);
    assert.ok(Number.isInteger(full.self.integrity)); assert.equal(limited.self.integrity, full.self.integrity);
    assert.equal(full.target.pid, target.pid); assert.equal(limited.target.pid, target.pid);
    assert.equal(limited.target.user, full.target.user);
    assert.equal(full.target.path.toLowerCase(), process.execPath.toLowerCase()); assert.equal(limited.target.path.toLowerCase(), process.execPath.toLowerCase());
    for (const result of [full, limited]) assert.ok(result.target.modules.some(m => m.toLowerCase() === 'node.exe'), JSON.stringify(result.target).slice(0, 500));
    assert.equal(full.target.integrity, full.self.integrity); assert.equal(full.target.protected, false);
    // The inspector on top of a constrained PowerShell: the same answer for a running program.
    const inspector = createInspector({ ps: (text, env, timeout) => ps(text, env, timeout, { constrained: true }), fridaDir: path.join(root, 'no-frida'), kits: async () => null, systemRoot: process.env.SystemRoot });
    const found = await inspector.processInfo(target.pid, 1, { antiCheat: true });
    assert.equal(found.method, 'basic'); assert.deepEqual(found.services, []);
  } finally { target.kill(); }
});

test('under constrained language mode: processes and paths come through intact, and what cannot work says why', { skip, timeout: 300000 }, async () => {
  // A program in a folder whose name is not ASCII: its path must survive without UTF-8 output.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'Bëe Prüfung-'));
  const copy = path.join(dir, 'bee-node-copy.exe');
  await fs.copyFile(process.execPath, copy);
  const target = spawn(copy, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await delay(1000);
    for (const constrained of [false, true]) {
      const rows = parseProcesses(await ps(PS_PROCESSES, { BEEDAZZLE_IMAGE: 'bee-node-copy.exe' }, 60000, { constrained }));
      assert.deepEqual(rows.map(r => [r.ProcessId, r.ExecutablePath]), [[target.pid, copy]], `constrained: ${constrained}`);
    }
    const probe = json(await ps(await script('windows-native/engine/probe.ps1'), { BEEDAZZLE_PID: String(target.pid) }, 60000, { constrained: true }));
    assert.equal(probe.target.path, copy);
    // The Start menu's own lists need COM objects constrained language mode refuses: they say so.
    await assert.rejects(ps(await script('host/windows-packaged.ps1'), { BEEDAZZLE_ICONS: '1' }, 240000, { constrained: true }), /constrained language mode\) does not let BeeDazzle list the Start menu's apps/);
    await assert.rejects(ps(await script('host/windows-apps.ps1'), { BEEDAZZLE_FOLDERS: path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), BEEDAZZLE_ICONS: '0' }, 120000, { constrained: true }),
      /constrained language mode\) does not let BeeDazzle read the Start menu's shortcuts/);
    await assert.rejects(ps(await script('windows-native/engine/capture.ps1'), { BEEDAZZLE_PID: String(target.pid) }, 60000, { constrained: true }), /Add-Type, which this computer's policy does not allow/);
  } finally { target.kill(); await delay(500); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});

test('an app whose Start menu shortcut names its folder by the 8.3 short name (C:\\Users\\RUNNER~1\\…) is found running by the long path CIM reports', { skip, timeout: 300000 }, async t => {
  const work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bee short path-')));
  const exe = path.join(work, 'Bee Short Tool', 'bee-short-tool.exe');
  await fs.mkdir(path.dirname(exe)); await fs.copyFile(process.execPath, exe);
  const short = (await ps('(New-Object -ComObject Scripting.FileSystemObject).GetFile($env:BEE_FILE).ShortPath', { BEE_FILE: exe })).trim();
  if (!short.includes('~')) { await fs.rm(work, { recursive: true, force: true }); return t.skip('this volume has no 8.3 names'); }
  const appData = path.join(work, 'Roaming'), menu = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  await fs.mkdir(menu, { recursive: true });
  const link = path.join(menu, 'Bee Short Tool.lnk');
  await ps('$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:BEE_LINK); $s.TargetPath = $env:BEE_TARGET; $s.Save()', { BEE_LINK: link, BEE_TARGET: short });
  // WScript.Shell saves an existing target in its long form here, while the test rig's shortcut
  // came back short; so the Start menu scan's answer for this one shortcut gets the short form.
  // Everything else is Windows' own: the scan, CIM's long path and the long path lookup.
  let shortened = 0;
  const run = async (file, args, opts) => {
    const out = await exec(file, args, { maxBuffer: 64 << 20, ...opts });
    if (!opts?.env?.BEEDAZZLE_FOLDERS) return out;
    const rows = [].concat(json(out.stdout)).map(r => r.Link?.toLowerCase() === link.toLowerCase() ? (shortened++, { ...r, Target: short }) : r);
    return { ...out, stdout: JSON.stringify(rows) };
  };
  const child = spawn(exe, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    const adapter = createAdapter({ env: { ...process.env, APPDATA: appData, BEEDAZZLE_FRIDA_DIR: await fridaDir() }, run });
    const app = (await adapter.listApps()).find(a => a.name === 'Bee Short Tool');
    assert.ok(app, 'listed'); assert.ok(shortened > 0, 'the scan named it by its short path');
    assert.equal(app.path.toLowerCase(), path.dirname(exe).toLowerCase());
    const meta = await until(async () => { const m = await adapter.metadata(app.id, { fresh: true }); return m.pid && m; }, 30000, 'the running app');
    assert.deepEqual([meta.pid, meta.executable.toLowerCase()], [child.pid, exe.toLowerCase()]);
  } finally { child.kill(); await delay(500); await fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
});

test('windows-packaged.ps1 reads Package.IsStub through WinRT in Windows PowerShell 5.1', { skip, timeout: 300000 }, async () => {
  // The script's own lines, with its quiet catches made loud: here a failure must show.
  const block = /\$stubs = @\{\}[\s\S]*?\n\} catch \{\}/.exec(await script('host/windows-packaged.ps1'))?.[0];
  assert.ok(block, 'the stub block');
  const out = json(await ps(`$packages = @{}
foreach ($package in @(Get-AppxPackage -PackageTypeFilter Main -ErrorAction SilentlyContinue)) { if ($package.InstallLocation -and -not $package.IsFramework) { $packages[[string]$package.PackageFamilyName] = $package } }
${block.replaceAll('catch {}', 'catch { throw }')}
$first = @((New-Object Windows.Management.Deployment.PackageManager).FindPackagesForUser(''))[0]
ConvertTo-Json -Compress -InputObject @{ packages = $packages.Count; stubs = @($stubs.Keys); isBool = ($first.IsStub -is [bool]) }`, {}, 240000));
  assert.ok(out.packages > 0, 'this Windows has packaged apps');
  // A missing property would read as $null, and every package as no stub.
  assert.equal(out.isBool, true, 'Package.IsStub is there');
  assert.ok(Array.isArray(out.stubs));
});

test('capture.ps1 draws a window as the app shows it, at its real size, and lists the windows', { skip, timeout: 300000 }, async () => {
  const BLUE = [30, 58, 95];
  const window = await colouredWindow('BeeDazzle Capture Test', BLUE);
  try {
    const capture = await script('windows-native/engine/capture.ps1');
    const listed = json(await ps(capture, { BEEDAZZLE_PID: String(window.pid), BEEDAZZLE_LIST: '1' }));
    const main = listed.windows.find(w => w.title === 'BeeDazzle Capture Test');
    assert.ok(main && !main.owned && !main.minimized && main.width >= 300 && main.height >= 200, JSON.stringify(listed));
    assert.equal(listed.image, undefined);
    const shot = json(await ps(capture, { BEEDAZZLE_PID: String(window.pid), BEEDAZZLE_MAX: '1568' }));
    assert.equal(shot.id, main.id); assert.equal(shot.title, 'BeeDazzle Capture Test');
    const png = Buffer.from(shot.image, 'base64');
    await fs.writeFile(path.join(OUT, 'capture-window.png'), png);
    const middle = pixel(png, 0.5, 0.6);
    assert.deepEqual([middle.width, middle.height], [shot.width, shot.height]);
    assert.ok(Math.abs(shot.width - main.width) <= 2 && Math.abs(shot.height - main.height) <= 2, `${shot.width}x${shot.height} vs ${main.width}x${main.height}`);
    assert.ok(near(middle.hex, '#1E3A5F'), `the middle is ${middle.hex}`);
    const small = json(await ps(capture, { BEEDAZZLE_PID: String(window.pid), BEEDAZZLE_MAX: '100' }));
    assert.ok(Math.max(small.width, small.height) <= 100);
    await assert.rejects(ps(capture, { BEEDAZZLE_PID: String(window.pid), BEEDAZZLE_WINDOW: '12345' }), /not one of this app's open windows/);
    await assert.rejects(ps(capture, { BEEDAZZLE_PID: String(process.pid) }), /no window open/);
  } finally { window.kill(); }
});

test('packaged apps: listed, opened through their Start menu id, attached with Frida (full trust and AppContainer), changed and captured', { skip: skip || (process.env.BEEDAZZLE_SKIP_PACKAGED === '1' && 'BEEDAZZLE_SKIP_PACKAGED=1'), timeout: 900000 }, async (t) => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-packaged-'));
  const env = { ...process.env, BEEDAZZLE_FRIDA_DIR: await fridaDir() };
  const fixtures = json((await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'windows-native-engine-windows', 'packaged.ps1'), '-Out', path.join(work, 'packages')], { env: winEnv(), timeout: 600000, maxBuffer: 16 << 20 })).stdout);
  const adapter = createAdapter({ env });
  const opened = [];
  try {
    // Get-StartApps can take a moment to show a package that was just installed.
    const listed = await until(async () => { const apps = await adapter.listApps({ refresh: true }); return fixtures.every(f => apps.some(a => a.name === f.name)) && apps; }, 120000, 'the packaged fixtures in the app list');
    for (const fixture of fixtures) {
      await t.test(fixture.name, async () => {
        const row = listed.find(a => a.name === fixture.name);
        assert.equal(row.engine, null); assert.equal(row.path.toLowerCase(), fixture.root.toLowerCase());
        assert.deepEqual([row.native?.framework, row.native?.arch], ['win32', 'x64'], JSON.stringify(row));
        const app = row.id;
        await adapter.focus(app); // shell:AppsFolder\<id>, as the window's Open does
        const pid = await until(async () => (await adapter.inventory([app]))[0].pid, 60000, `${fixture.name} to start`);
        opened.push(pid);
        const meta = await adapter.metadata(app, { fresh: true });
        await fs.writeFile(path.join(OUT, `${app.slice(4)}-metadata.json`), JSON.stringify(meta, null, 2));
        assert.equal(meta.pid, pid); assert.equal(meta.runtime, 'native'); assert.equal(meta.native.refusal, undefined, JSON.stringify(meta.native));
        // On the runner everything is elevated, a full-trust app too; an AppContainer runs at low integrity.
        if (fixture.appContainer) assert.equal(meta.elevated, false);
        const state = { installed: { [app]: { enabled: true, native: true, name: fixture.name } } };
        const runtime = new RuntimeInjection({ state, persist: async () => {}, dataDir: work, native: new NativeInjection({ env }),
          host: async (name, input) => { if (name === 'engine-discover') return adapter.metadata(input.app, { fresh: input.fresh === true }); throw new Error(name); } });
        const call = async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app, ...args })).content);
        try {
          const attached = await call('attach_runtime');
          assert.equal(attached.pid, pid); assert.equal(attached.inProcess, true);
          const FIND = `const user32 = Process.getModuleByName('user32.dll'); const f = (n, r, a) => new NativeFunction(user32.getExportByName(n), r, a);
            const EnumWindows = f('EnumWindows', 'int', ['pointer', 'pointer']), Owner = f('GetWindowThreadProcessId', 'uint32', ['pointer', 'pointer']), Visible = f('IsWindowVisible', 'int', ['pointer']);
            const GetText = f('GetWindowTextW', 'int', ['pointer', 'pointer', 'int']), SetText = f('SetWindowTextW', 'int', ['pointer', 'pointer']);
            const out = Memory.alloc(4), text = Memory.alloc(1024); const title = h => { GetText(h, text, 511); return text.readUtf16String(); };
            let hwnd = null; EnumWindows(new NativeCallback(h => { Owner(h, out); if (out.readU32() === Process.id && Visible(h) && title(h).startsWith('BeeDazzle Fixture')) { hwnd = h; return 0; } return 1; }, 'int', ['pointer', 'pointer']), NULL);
            if (!hwnd) throw new Error('no fixture window');`;
          assert.equal((await call('run_native_code', { code: `${FIND} return title(hwnd);` })).result, fixture.name);
          await call('save_runtime_mod', { id: 'title', name: 'Title', version: 0, code: `${FIND} const before = title(hwnd); ctx.onCleanup(() => SetText(hwnd, Memory.allocUtf16String(before))); SetText(hwnd, Memory.allocUtf16String('Changed by BeeDazzle')); return true;` });
          const changed = await adapter.capture(app, { pid });
          assert.equal(changed.title, 'Changed by BeeDazzle');
          await fs.writeFile(path.join(OUT, `${app.slice(4)}-changed.png`), Buffer.from(changed.image, 'base64'));
          await call('undo_runtime_mod');
          assert.equal((await adapter.capture(app, { pid, list: true })).windows.find(w => !w.owned).title, fixture.name);
        } finally { await runtime.close(); }
      });
    }
  } finally {
    for (const pid of opened) await exec(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(pid)]).catch(() => {});
    await delay(2000);
    await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'windows-native-engine-windows', 'packaged.ps1'), '-Remove'], { env: winEnv(), timeout: 120000 }).catch(() => {});
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
});

test('a UWP-style window, held by an ApplicationFrameHost frame of another process, is the app’s window: listed, captured (the frame), and the engine sees it at once', { skip, timeout: 600000 }, async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-frame-'));
  const exe = await compile(path.join(root, 'test', 'windows-native-engine-windows', 'framehost.c'), path.join(work, 'framehost.exe'));
  // Not windowsHide: Windows would hide the first window the frame process shows.
  const frame = spawn(exe, ['frame'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let child, runtime;
  try {
    const hwnd = await new Promise((resolve, reject) => { frame.stdout.once('data', d => resolve(String(d).trim())); frame.once('exit', reject); });
    child = spawn(exe, ['child', hwnd], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let said = ''; child.stderr.on('data', d => { said += d; });
    const capture = await script('windows-native/engine/capture.ps1');
    const listed = await until(async () => { const r = json(await ps(capture, { BEEDAZZLE_PID: String(child.pid), BEEDAZZLE_LIST: '1' })); return r.windows.length && r; }, 30000, 'the frame to count as the child’s window')
      .catch(async e => { throw new Error(`${e.message}. Child: exit ${child.exitCode}, said ${JSON.stringify(said.trim())}; the frame process's windows: ${JSON.stringify(json(await ps(capture, { BEEDAZZLE_PID: String(frame.pid), BEEDAZZLE_LIST: '1' })).windows)}`); });
    assert.deepEqual(listed.windows.map(w => [w.id, w.title, w.frame]), [[hwnd, 'BeeDazzle Frame Test', true]]);
    const shot = json(await ps(capture, { BEEDAZZLE_PID: String(child.pid) }));
    assert.equal(shot.id, hwnd);
    const png = Buffer.from(shot.image, 'base64');
    await fs.writeFile(path.join(OUT, 'frame-window.png'), png);
    // The frame itself, at its size. (PrintWindow does not draw a plain child window of another
    // process into this stand-in; the real ApplicationFrameHost composes the app's content, which the
    // Calculator test below checks.)
    const drawn = pixel(png, 0.5, 0.6);
    assert.ok(Math.abs(drawn.width - listed.windows[0].width) <= 2 && Math.abs(drawn.height - listed.windows[0].height) <= 2, `${drawn.width}×${drawn.height}`);
    // The frame process itself has its own window, not the child's frame twice.
    assert.deepEqual(json(await ps(capture, { BEEDAZZLE_PID: String(frame.pid), BEEDAZZLE_LIST: '1' })).windows.map(w => [w.id, w.frame]), [[hwnd, false]]);
    // The watcher's attach waits for the first window: here it is there at once (the frame counts).
    const [row] = (await processRows('framehost.exe')).filter(r => r.ProcessId === child.pid);
    // CIM's program path (the temp folder's long name), as the adapter reports it.
    const meta = { bundleID: 'app:frame', name: 'Frame Test', path: work, executable: row.ExecutablePath, version: '1', build: '1', runtime: 'native', engine: null, pid: child.pid, startedAt: row.CreationDate,
      framework: 'xaml', arch: 'x64', elevated: false, kits: [], native: { available: true, note: '' } };
    runtime = await engineFor('app:frame', meta, work);
    assert.equal(runtime.watchApp('app:frame', { pid: child.pid }).status, 'connecting');
    await until(async () => runtime.watchApp('app:frame', { pid: child.pid }).status === 'ready', 60000, 'the watcher to attach');
    const { watch } = await runtime.status('app:frame');
    assert.ok(watch.timing.window < 3000, `waited ${watch.timing.window} ms for a window that was there`);
  } finally {
    await runtime?.close();
    child?.kill(); frame.kill();
    await delay(500); await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
});

// Windows' own modern apps, where this Windows has them (Windows 11 does; Windows Server, the CI
// runner, has neither unless the workflow could install them). Opened the way BeeDazzle opens them,
// found the way it finds them, captured, attached. What processes and windows they had is written to
// BEEDAZZLE_ENGINE_TEST_OUT/inbox-<app>.json.
for (const inbox of [{ kind: 'calculator', package: 'Microsoft.WindowsCalculator', image: 'CalculatorApp.exe', kit: 'xaml' }, { kind: 'notepad', package: 'Microsoft.WindowsNotepad', image: 'Notepad.exe' }]) {
  test(`${inbox.kind}: opened through its Start menu id, its window found and captured, attached`, { skip, timeout: 600000 }, async (t) => {
    const installed = (await ps(`Get-AppxPackage -Name $env:BEE_PACKAGE | Select-Object -First 1 -ExpandProperty PackageFamilyName`, { BEE_PACKAGE: inbox.package }, 60000)).trim();
    if (!installed) return t.skip(`${inbox.package} is not installed on this Windows`);
    if ((await processRows(inbox.image)).length) return t.skip(`${inbox.image} is already running: not touched`);
    const work = await fs.mkdtemp(path.join(os.tmpdir(), `bee-${inbox.kind}-`));
    const adapter = createAdapter({ env: { ...process.env, BEEDAZZLE_FRIDA_DIR: await fridaDir() } });
    const evidence = { family: installed, steps: [] };
    let runtime;
    try {
      const apps = await until(async () => { const list = await adapter.listApps({ refresh: true }); return list.some(a => a.path && a.native && a.id) && list; }, 120000, 'the app list');
      const row = apps.find(a => (a.path || '').toLowerCase().includes(installed.toLowerCase().split('_')[0].toLowerCase()));
      assert.ok(row, `${inbox.package} is not in the app list: ${JSON.stringify(apps.map(a => a.id))}`);
      evidence.row = row;
      await adapter.focus(row.id);
      const pid = await until(async () => (await adapter.inventory([row.id]))[0].pid, 60000, `${inbox.kind} to start`);
      evidence.picked = pid;
      const windows = await until(async () => { const w = (await adapter.capture(row.id, { pid, list: true })).windows; return w.length && w; }, 60000, `${inbox.kind}'s window`)
        .finally(async () => { evidence.processes = await processRows(inbox.image).catch(e => e.message); });
      evidence.windows = windows;
      const shot = await adapter.capture(row.id, { pid });
      await fs.writeFile(path.join(OUT, `inbox-${inbox.kind}.png`), Buffer.from(shot.image, 'base64'));
      const meta = await adapter.metadata(row.id, { fresh: true });
      evidence.meta = { framework: meta.framework, elevated: meta.elevated, kits: meta.kits, refusal: meta.native?.refusal };
      runtime = await engineFor(row.id, () => adapter.metadata(row.id, { fresh: true }), work);
      runtime.watchApp(row.id, { pid });
      await until(async () => runtime.watchApp(row.id, { pid }).status === 'ready', 90000, 'the watcher to attach');
      evidence.watch = (await runtime.status(row.id)).watch;
      assert.ok(evidence.watch.timing.window < 3000, `waited ${evidence.watch.timing.window} ms for its window`);
      if (inbox.kit) {
        // The kit's helper DLL loaded inside the app (for Calculator: inside its AppContainer), a
        // visible change through it, and undo.
        const call = async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app: row.id, ...args })).content);
        const status = await call('runtime_status');
        evidence.kitsError = status.session?.kitsError || null;
        assert.equal(evidence.kitsError, null);
        const tree = (await call('run_native_code', { code: `return ctx.kit.${inbox.kit}.tree({ depth: 6, limit: 80 });` })).result;
        evidence.tree = JSON.stringify(tree).slice(0, 2000);
        assert.ok(Array.isArray(tree) && tree.length, `the ${inbox.kit} kit's tree is empty`);
        const before = Buffer.from((await adapter.capture(row.id, { pid })).image, 'base64');
        await call('save_runtime_mod', { id: 'blue', name: 'Blue background', version: status.version, code: `ctx.kit.${inbox.kit}.style({ background: '#1E3A5F' }); return true;` });
        const blue = await until(async () => { const png = Buffer.from((await adapter.capture(row.id, { pid })).image, 'base64'); return countNear(png, '#1E3A5F') > 500 && png; }, 20000, 'the background in a screenshot');
        await fs.writeFile(path.join(OUT, `inbox-${inbox.kind}-styled.png`), blue);
        evidence.styled = countNear(blue, '#1E3A5F');
        await call('undo_runtime_mod');
        await until(async () => countNear(Buffer.from((await adapter.capture(row.id, { pid })).image, 'base64'), '#1E3A5F') <= countNear(before, '#1E3A5F') + 50, 20000, 'the original look after undo');
      }
    } finally {
      await fs.writeFile(path.join(OUT, `inbox-${inbox.kind}.json`), JSON.stringify(evidence, null, 2)).catch(() => {});
      await runtime?.close();
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  });
}
