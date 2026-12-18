// Helpers for the native-apps end-to-end test (README.md): the fixtures, probe.exe, the shipped
// BeeDazzle started headless on its own port and data folder, its window API and a minimal MCP
// client. Dependency-free, so it also runs on the bundled BeeDazzle.exe as Node (the test VM has
// no Node of its own).
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const exec = promisify(execFile);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const here = path.dirname(fileURLToPath(import.meta.url));
const windir = process.env.SystemRoot || 'C:\\Windows';
export const powershell = path.join(windir, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Polls fn until it returns something truthy; throws `what` with the last value or error after ms.
// An error with `fatal: true` (the app is gone, say) ends the wait at once.
export async function until(fn, ms, what) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { const value = await fn(); if (value) return value; last = value; } catch (e) { if (e.fatal) throw e; last = e; }
    if (Date.now() > end) throw new Error(`${what} (after ${ms / 1000} s${last instanceof Error ? `: ${last.message}` : last !== undefined ? `: ${JSON.stringify(last)?.slice(0, 500)}` : ''})`);
    await sleep(500);
  }
}

// ---- the fixtures (targets/build.ps1 builds them; their contract is in README.md) ----

// `kit` is the in-process kit for the framework (desktop/windows-native/kits/<kit>); `uia` says
// whether UI Automation sees the fixture's controls (Java's needs the Access Bridge, which is off).
export const FIXTURES = [
  { kind: 'win32', title: 'BeeDazzle Fixture Win32', exe: 'win32/BeeDazzleFixtureWin32.exe', framework: 'win32', arch: 'x64', kit: 'win32', uia: true },
  { kind: 'win32-x86', title: 'BeeDazzle Fixture Win32 x86', exe: 'win32-x86/BeeDazzleFixtureWin32x86.exe', framework: 'win32', arch: 'x86', kit: 'win32', uia: true },
  { kind: 'winforms', title: 'BeeDazzle Fixture WinForms', exe: 'winforms/BeeDazzleFixtureWinForms.exe', framework: 'winforms', arch: 'x64', kit: 'dotnet', uia: true },
  { kind: 'wpf', title: 'BeeDazzle Fixture WPF', exe: 'wpf/BeeDazzleFixtureWpf.exe', framework: 'wpf', arch: 'x64', kit: 'dotnet', uia: true },
  { kind: 'qt', title: 'BeeDazzle Fixture Qt', exe: 'qt/BeeDazzleFixtureQt.exe', framework: 'qt6', arch: 'x64', kit: 'qt', uia: true },
  { kind: 'swing', title: 'BeeDazzle Fixture Swing', exe: 'swing/BeeDazzleFixtureSwing/BeeDazzleFixtureSwing.exe', framework: 'java', arch: 'x64', kit: null, uia: false },
  { kind: 'winui', title: 'BeeDazzle Fixture WinUI', exe: 'winui/BeeDazzleFixtureWinUI.exe', framework: 'xaml', arch: 'x64', kit: 'xaml', uia: true },
  // .NET Framework 4.x, compiled on each run with Windows' own csc.exe (compileFrameworkFixtures).
  { kind: 'winforms-fx', title: 'BeeDazzle Fixture WinForms Fx', compiled: 'BeeDazzleFixtureWinFormsFx.exe', framework: 'winforms', arch: 'x64', kit: 'dotnet', uia: true },
  { kind: 'winforms-fx-x86', title: 'BeeDazzle Fixture WinForms Fx x86', compiled: 'BeeDazzleFixtureWinFormsFxx86.exe', framework: 'winforms', arch: 'x86', kit: 'dotnet', uia: true },
  // Installed like Store apps (MSIX, signed with a throwaway certificate; installPackages) and
  // started through the shell. AppContainer runs sandboxed, at low integrity.
  { kind: 'packaged', title: 'BeeDazzle Fixture Packaged', package: 'BeeDazzle.Fixture.Packaged', framework: 'win32', arch: 'x64', kit: 'win32', uia: true },
  { kind: 'appcontainer', title: 'BeeDazzle Fixture AppContainer', package: 'BeeDazzle.Fixture.AppContainer', framework: 'win32', arch: 'x64', kit: 'win32', uia: true, integrity: 'Low' },
];
// Apps BeeDazzle must refuse, and the words the refusal must contain. The AntiCheat fixture's folder
// has a neutral name: the engine also looks for anti-cheat names in the folders above a program, so a
// sibling folder called "anticheat" would make it refuse every other fixture too.
export const REFUSALS = [
  { kind: 'anticheat', title: 'BeeDazzle Fixture AntiCheat', exe: 'protected-game/BeeDazzleFixtureAntiCheat.exe', words: /anti-cheat/i },
  { kind: 'elevated', title: 'BeeDazzle Fixture Elevated', exe: 'elevated/BeeDazzleFixtureElevated.exe', words: /administrator/i, elevated: true },
  { kind: 'system', title: 'BeeDazzle Fixture System', system: 'winlogon.exe', words: /part of Windows/i },
];
export const START_MENU_FOLDER = 'BeeDazzle Fixtures';

// Windows PowerShell 5.1 with a fixed script (values only in environment variables). Without
// PSModulePath: on a runner it comes from PowerShell 7 and breaks Windows PowerShell's own modules
// (the Cert: drive, Appx).
export async function ps(script, values = {}, timeout = 120000) {
  const env = { ...process.env, ...values };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const { stdout } = await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64')], { env, windowsHide: true, timeout, maxBuffer: 16 << 20 });
  return stdout;
}

// The fixtures' Start menu entries, which is how BeeDazzle lists them (as app:<slug of the name>).
export async function makeShortcuts(folder, items) {
  await ps(`$shell = New-Object -ComObject WScript.Shell
New-Item -ItemType Directory -Force $env:BEE_FOLDER | Out-Null
foreach ($i in ($env:BEE_LINKS | ConvertFrom-Json)) {
  $l = $shell.CreateShortcut((Join-Path $env:BEE_FOLDER ($i.name + '.lnk'))); $l.TargetPath = $i.target; $l.WorkingDirectory = $i.cwd; $l.Save()
}`, { BEE_FOLDER: folder, BEE_LINKS: JSON.stringify(items) }, 60000);
}

// The packaged fixtures, as CI built them (test/windows-native-engine-windows/packaged.ps1, copied to
// <targets>/packaged: *.msix and fixtures.cer). Installing needs administrator rights (the
// certificate goes in the machine's TrustedPeople store); the packages register for this account.
// Returns { <package name>: { family, aumid, exe } }.
export async function installPackages(dir) {
  const out = await ps(`Import-Certificate -FilePath (Join-Path $env:BEE_DIR 'fixtures.cer') -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null
$rows = @()
foreach ($msix in Get-ChildItem $env:BEE_DIR -Filter *.msix) {
  $name = $msix.BaseName
  Get-AppxPackage -Name $name | Remove-AppxPackage
  Add-AppxPackage -Path $msix.FullName
  $p = Get-AppxPackage -Name $name
  if (-not $p) { throw "$name did not install." }
  $rows += @{ name = $name; family = $p.PackageFamilyName; aumid = $p.PackageFamilyName + '!App'; exe = Join-Path $p.InstallLocation 'Fixture.exe' }
}
ConvertTo-Json -InputObject @($rows) -Compress`, { BEE_DIR: dir }, 300000);
  return Object.fromEntries(JSON.parse(out).map((r) => [r.name, r]));
}

// Uninstalls them and takes the certificate out again (by its subject: packaged.ps1's).
export async function removePackages(names) {
  await ps(`foreach ($name in ($env:BEE_NAMES | ConvertFrom-Json)) { Get-AppxPackage -Name $name | Remove-AppxPackage }
Get-ChildItem Cert:\\LocalMachine\\TrustedPeople | Where-Object { $_.Subject -eq 'CN=BeeDazzle Test Fixtures' } | Remove-Item`, { BEE_NAMES: JSON.stringify(names) }, 120000);
}

// ---- probe.exe ----

// Compiled with the .NET Framework's own csc.exe, which every Windows 10 and 11 has.
export async function compileProbe(dir) {
  const framework = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const csc = path.join(framework, 'csc.exe');
  const find = async (name) => {
    for (const file of [path.join(framework, 'WPF', name), path.join(windir, 'Microsoft.NET', 'assembly', 'GAC_MSIL', name.replace(/\.dll$/, ''), 'v4.0_4.0.0.0__31bf3856ad364e35', name)]) {
      if (await fs.access(file).then(() => true, () => false)) return file;
    }
    throw new Error(`${name} for the .NET Framework is missing.`);
  };
  const out = path.join(dir, 'probe.exe');
  const refs = await Promise.all(['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map(find));
  await exec(csc, ['/nologo', '/optimize+', '/target:exe', `/out:${out}`, '/r:System.Drawing.dll', ...refs.map((r) => `/r:${r}`), path.join(here, 'probe.cs')], { windowsHide: true, timeout: 120000 });
  return out;
}

// A reg.exe that changes nothing and fails. A BeeDazzle that starts writes its browser registration
// (HKCU\Software\<browser>\NativeMessagingHosts\app.beedazzle.open, desktop/native-host.mjs) with
// reg.exe; the test's copy must not overwrite the person's own BeeDazzle's, so its PATH starts here.
export async function compileRegistryGuard(dir) {
  const folder = path.join(dir, 'registry-guard');
  await fs.mkdir(folder, { recursive: true });
  const source = path.join(folder, 'reg.cs');
  await fs.writeFile(source, 'public static class Reg { public static int Main(string[] args) { System.Console.Error.WriteLine("The BeeDazzle test does not change the registry."); return 1; } }\n');
  const csc = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  await exec(csc, ['/nologo', '/target:exe', `/out:${path.join(folder, 'reg.exe')}`, source], { windowsHide: true, timeout: 120000 });
  return folder;
}

// The .NET Framework 4.x WinForms fixture (targets/winforms-fx/Fixture.cs), x64 and x86, with the
// compilers that come with Windows. Returns { <exe name>: path }.
export async function compileFrameworkFixtures(dir) {
  const folder = path.join(dir, 'winforms-fx');
  await fs.mkdir(folder, { recursive: true });
  const source = path.join(here, 'targets', 'winforms-fx', 'Fixture.cs');
  const out = {};
  for (const [framework, platform, exe, define] of [['Framework64', 'x64', 'BeeDazzleFixtureWinFormsFx.exe', []], ['Framework', 'x86', 'BeeDazzleFixtureWinFormsFxx86.exe', ['/define:X86']]]) {
    const csc = path.join(windir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    const file = path.join(folder, exe);
    await exec(csc, ['/nologo', '/optimize+', '/target:winexe', `/platform:${platform}`, `/out:${file}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', ...define, source], { windowsHide: true, timeout: 120000 });
    out[exe] = file;
  }
  return out;
}

export function makeProbe(exe) {
  return async (...args) => {
    try {
      const { stdout } = await exec(exe, args.map(String), { windowsHide: true, timeout: 60000, maxBuffer: 16 << 20 });
      return JSON.parse(stdout);
    } catch (e) {
      throw new Error(`probe ${args[0]} failed: ${(e.stderr || e.message || '').toString().trim()}`);
    }
  };
}

export const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

// ---- BeeDazzle ----

// The shipped app, headless (--no-window prints the window link), on `port` with `dataDir`. With
// `medium`, it starts through probe.exe with the account's normal-user token, as a person's apps
// run when this test itself is elevated.
export async function startBeeDazzle({ app, dataDir, port, probeExe, medium, guardDir }) {
  const exe = path.join(app, 'BeeDazzle.exe');
  const env = { ...process.env, BEEDAZZLE_DATA_DIR: dataDir, BEEDAZZLE_PORT: String(port), BEEDAZZLE_NO_DETACH: '1', BEEDAZZLE_NO_ANALYTICS: '1' };
  // guardDir (compileRegistryGuard) goes first on its PATH, so its reg.exe answers instead of Windows'.
  if (guardDir) {
    const current = Object.keys(env).filter((k) => k.toLowerCase() === 'path').map((k) => env[k]).find(Boolean) || '';
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
    env.Path = `${guardDir};${current}`;
  }
  delete env.ELECTRON_RUN_AS_NODE; // the app itself, not Electron's Node mode
  delete env.NODE_OPTIONS;
  const [file, args] = medium ? [probeExe, ['start', 'medium', 'wait', app, exe, '--no-window']] : [exe, ['--no-window']];
  const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', (b) => { stderr = (stderr + b).slice(-20000); });
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  const ready = await Promise.race([
    new Promise((resolve, reject) => {
      let seen = false;
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        if (seen || !line.trim()) return;
        seen = true;
        try { resolve(JSON.parse(line)); } catch { reject(new Error(`BeeDazzle's first line is not its ready message: ${line.slice(0, 300)}`)); }
      });
    }),
    exited.then((code) => { throw new Error(`BeeDazzle exited early (${code}): ${stderr}`); }),
    sleep(60000).then(() => { throw new Error(`BeeDazzle did not start: ${stderr}`); }),
  ]);
  if (ready.type !== 'ready' || !Number.isInteger(ready.port) || typeof ready.link !== 'string') throw new Error(`Unexpected ready message: ${JSON.stringify(ready)}`);
  const quit = async () => {
    await exec(exe, ['--quit'], { env, timeout: 30000, windowsHide: true }).catch(() => {});
    return Promise.race([exited, sleep(30000).then(() => 'still running')]);
  };
  return { child, ready, env, exited, quit, stderr: () => stderr };
}

// The window's API, as the window page uses it: a one-time code from the link becomes a session;
// /api/events streams the whole window state as JSON lines; /api/command sends what a click would.
export class AppWindow {
  constructor(link) { const url = new URL(link); this.base = url.origin; this.code = url.hash.slice(1); this.state = null; this.waiters = new Set(); }
  async open() {
    const res = await fetch(this.base + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: this.code }) });
    if (!res.ok) throw new Error(`The window link did not open a session (${res.status}).`);
    this.session = (await res.json()).session;
    this.stream = new AbortController();
    const events = await fetch(this.base + '/api/events', { headers: { 'x-beedazzle-session': this.session }, signal: this.stream.signal });
    (async () => {
      let buffer = '';
      try {
        for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
          buffer += chunk;
          for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) {
            const line = buffer.slice(0, end).trim();
            if (!line) continue;
            try { this.state = JSON.parse(line); } catch { continue; }
            for (const w of [...this.waiters]) if (w.test(this.state)) { this.waiters.delete(w); w.resolve(this.state); }
          }
        }
      } catch {}
    })();
    return this;
  }
  async command(body) {
    const res = await fetch(this.base + '/api/command', { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': this.session }, body: JSON.stringify(body) });
    const value = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(value.error || `The window command failed (${res.status}).`);
    return value.value;
  }
  waitFor(test, ms, what) {
    if (this.state && test(this.state)) return Promise.resolve(this.state);
    return new Promise((resolve, reject) => {
      const w = { test, resolve };
      this.waiters.add(w);
      setTimeout(() => { if (this.waiters.delete(w)) reject(new Error(`${what} (window state: ${JSON.stringify(this.state)?.slice(0, 1500)})`)); }, ms).unref();
    });
  }
  close() { this.stream?.abort(); }
}

// Stateless MCP over HTTP, what any local agent does with the connection BeeDazzle gives it.
export class Mcp {
  constructor(url, token) { this.url = url; this.token = token; this.id = 0; }
  async post(message) {
    const res = await fetch(this.url, { method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify(message), signal: AbortSignal.timeout(120000) });
    const text = await res.text();
    if (!res.ok && res.status !== 202) throw new Error(`MCP ${message.method}: HTTP ${res.status} ${text.slice(0, 500)}`);
    return text ? JSON.parse(text) : null;
  }
  async rpc(method, params) {
    const reply = await this.post({ jsonrpc: '2.0', id: ++this.id, method, params });
    if (reply.error) throw new Error(`MCP ${method}: ${reply.error.message}`);
    return reply.result;
  }
  async init() {
    const result = await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'beedazzle-native-e2e', version: '1' } });
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return result;
  }
  // { isError, text, json, images } where json is the text parsed, when it is JSON, and images the
  // image parts ({ data (base64), mimeType }).
  async call(name, args) {
    const result = await this.rpc('tools/call', { name, arguments: args });
    const text = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    let json; try { json = JSON.parse(text); } catch {}
    return { isError: !!result.isError, text, json, images: (result.content || []).filter((c) => c.type === 'image') };
  }
  // The same, but an error result throws.
  async ok(name, args) {
    const r = await this.call(name, args);
    if (r.isError) throw new Error(`${name} failed: ${r.text}`);
    return r.json ?? r.text;
  }
}

// The slug BeeDazzle gives a Start menu entry, from the bundle's own code.
export async function appIdFor(app, title) {
  const { slug } = await import(pathToFileURL(path.join(app, 'desktop', 'host', 'apps.mjs')).href);
  return 'app:' + slug(title);
}

export const exists = (file) => fs.access(file).then(() => true, () => false);

// Colours as the swatch shows them can be off by a step or two (ClearType, dithering, DWM).
export function near(hex, want, tolerance = 6) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(hex), rgb(want)];
  return a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
}

// A PNG as { width, height, rgb } (3 bytes a pixel): 8-bit RGB or RGBA, not interlaced, which is
// what a screenshot is. Enough to check screenshot_app images without an image library.
export function pngImage(png) {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG.');
  let at = 8, width, height, type, idat = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at), kind = png.toString('latin1', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || ![2, 6].includes(type) || data[12] !== 0) throw new Error('Only 8-bit RGB or RGBA PNGs without interlacing.');
    } else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const rgb = Buffer.alloc(width * height * 3);
  let previous = Buffer.alloc(stride);
  for (let r = 0; r < height; r++) {
    const filter = raw[r * (stride + 1)], line = raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1));
    const row = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = previous[i], c = i >= bpp ? previous[i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predict = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      if (predict === undefined) throw new Error(`Unknown PNG filter ${filter}.`);
      row[i] = (line[i] + predict) & 0xff;
    }
    for (let x = 0; x < width; x++) row.copy(rgb, (r * width + x) * 3, x * bpp, x * bpp + 3);
    previous = row;
  }
  return { width, height, rgb };
}

const hexAt = (image, x, y) => '#' + [0, 1, 2].map((k) => image.rgb[(y * image.width + x) * 3 + k].toString(16).padStart(2, '0')).join('').toUpperCase();

// The colour at (fx, fy) (fractions of width and height) of a PNG.
export function pngPixel(png, fx, fy) {
  const image = pngImage(png);
  return hexAt(image, Math.min(image.width - 1, Math.floor(image.width * fx)), Math.min(image.height - 1, Math.floor(image.height * fy)));
}

// How two screenshots differ: the pixels where any channel moved by more than `tolerance`.
export function imageDiff(a, b, tolerance = 8) {
  if (a.width !== b.width || a.height !== b.height) return { sameSize: false, sizes: `${a.width}x${a.height} vs ${b.width}x${b.height}`, changed: a.width * a.height, fraction: 1 };
  let changed = 0, maxDelta = 0;
  for (let i = 0; i < a.rgb.length; i += 3) {
    const d = Math.max(Math.abs(a.rgb[i] - b.rgb[i]), Math.abs(a.rgb[i + 1] - b.rgb[i + 1]), Math.abs(a.rgb[i + 2] - b.rgb[i + 2]));
    if (d > maxDelta) maxDelta = d;
    if (d > tolerance) changed++;
  }
  return { sameSize: true, changed, fraction: changed / (a.width * a.height), maxDelta };
}

// How many pixels of an image are near a colour.
export function countNear(image, hex, tolerance = 10) {
  const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let n = 0;
  for (let i = 0; i < image.rgb.length; i += 3) if (Math.abs(image.rgb[i] - want[0]) <= tolerance && Math.abs(image.rgb[i + 1] - want[1]) <= tolerance && Math.abs(image.rgb[i + 2] - want[2]) <= tolerance) n++;
  return n;
}
