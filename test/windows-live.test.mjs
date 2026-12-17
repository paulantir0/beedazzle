// The Windows adapter and core against real Windows: tasklist, CIM, taskkill without /F, netstat,
// the shortcut and preview scripts, and a real npm shim. CI runs it on windows-2022 with
// BEEDAZZLE_WINDOWS_LIVE=1. The stand-in apps are tiny programs compiled here, named Discord.exe
// and Notion.exe inside a throwaway %LOCALAPPDATA%; the real apps are never involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';

const live = process.platform === 'win32' && process.env.BEEDAZZLE_WINDOWS_LIVE === '1';
const skip = !live && 'set BEEDAZZLE_WINDOWS_LIVE=1 on Windows';
const exec = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const ps = (script, env = {}) => exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, ...env }, windowsHide: true, timeout: 120000 });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// A window that closes on WM_CLOSE (what taskkill without /F sends), and a windowless program
// that only a forced kill would end: the tray case.
const WINDOW_APP = `using System; using System.Windows.Forms;
public static class StandIn { [STAThread] public static void Main(string[] args) { var f = new Form(); f.Text = "BeeDazzle stand-in"; Application.Run(f); } }`;
const TRAY_APP = `public static class StandIn { public static void Main(string[] args) { System.Threading.Thread.Sleep(-1); } }`;
async function compile(file, source, type) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await ps(`$ErrorActionPreference = 'Stop'; Add-Type -OutputType ${type} -OutputAssembly $env:OUT -ReferencedAssemblies System.Windows.Forms -TypeDefinition $env:SRC`, { OUT: file, SRC: source });
}

let base, adapterFor;
test.before(async () => {
  if (!live) return;
  // The adapter reports long paths, and the runner's TEMP is an 8.3 one (C:\Users\RUNNER~1\…).
  base = String(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bee-win-live-')))).replace(/^\\\\\?\\/, '');
  const { createAdapter } = await import('../desktop/host/windows.mjs');
  const env = { ...process.env, LOCALAPPDATA: path.join(base, 'Local'), APPDATA: path.join(base, 'Roaming') };
  adapterFor = () => createAdapter({ env });
  await compile(path.join(base, 'Local', 'Discord', 'app-1.0.9', 'Discord.exe'), WINDOW_APP, 'WindowsApplication');
  await compile(path.join(base, 'Local', 'Programs', 'Notion', 'Notion.exe'), TRAY_APP, 'ConsoleApplication');
});
test.after(async () => { if (base) await fs.rm(base, { recursive: true, force: true }).catch(() => {}); });

const started = [];
test.afterEach(() => { for (const pid of started.splice(0)) if (alive(pid)) process.kill(pid); }); // our own stand-ins only

async function waitFor(fn, ms, what) {
  const deadline = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > deadline) throw new Error(`timed out: ${what}`); await sleep(300); }
}

test('installer waits out a Windows directory lock, then preserves the previous copy', { skip, timeout: 30000 }, async () => {
  const installer = await fs.readFile(new URL('../web/public/install-windows.ps1', import.meta.url), 'utf8');
  const move = installer.match(/^    function Move-Folder\([\s\S]*?^    \}/m)?.[0];
  assert.ok(move);
  const from = path.join(base, 'locked app'), to = path.join(base, 'backup');
  await fs.mkdir(from);
  await fs.writeFile(path.join(from, 'VERSION'), 'original');
  // The process working directory locks the folder on Windows. Replace the sleep
  // so the test can release it after six retries without relying on wall time.
  await ps(`$ErrorActionPreference = 'Stop'
${move}
$previous = [Environment]::CurrentDirectory
$script:waits = 0
function Start-Sleep([int]$Milliseconds) {
  $script:waits++
  if ($script:waits -eq 6) { [Environment]::CurrentDirectory = $previous }
}
try {
  [Environment]::CurrentDirectory = $env:SOURCE_DIR
  Move-Folder $env:SOURCE_DIR $env:BACKUP_DIR
  if ($script:waits -lt 6) { throw 'Expected a locked directory' }
} finally { [Environment]::CurrentDirectory = $previous }`, { SOURCE_DIR: from, BACKUP_DIR: to });
  assert.equal(await fs.readFile(path.join(to, 'VERSION'), 'utf8'), 'original');
  await assert.rejects(fs.stat(from), { code: 'ENOENT' });
});

test('finds a running app with tasklist and CIM, quits it without /F, and restarts it with the debugging flags', { skip, timeout: 120000 }, async () => {
  const adapter = adapterFor();
  const exe = path.join(base, 'Local', 'Discord', 'app-1.0.9', 'Discord.exe');
  const first = spawn(exe, [], { detached: true, stdio: 'ignore' }); first.unref(); started.push(first.pid);
  const item = await waitFor(async () => (await adapter.inventory(['discord']))[0].pid === first.pid && (await adapter.inventory(['discord']))[0], 15000, 'inventory sees the app');
  assert.equal(item.installed, true);
  assert.equal(item.path.toLowerCase(), path.join(base, 'Local', 'Discord').toLowerCase());
  const meta = await adapter.metadata('discord');
  assert.equal(meta.version, '1.0.9');
  assert.equal(meta.pid, first.pid);
  assert.ok(Math.abs(meta.startedAt - Date.now()) < 120000, 'CIM start time is in Unix milliseconds');
  await assert.rejects(adapter.launch({ app: 'discord', expectedPID: 0, port: 45678 }), /restarted while connecting/);

  const result = await adapter.launch({ app: 'discord', expectedPID: first.pid, port: 45678 });
  started.push(result.pid);
  assert.ok(!alive(first.pid), 'the first copy closed on its own');
  assert.notEqual(result.pid, first.pid);
  assert.equal(result.path.toLowerCase(), path.join(base, 'Local', 'Discord').toLowerCase());
  assert.equal(result.resources.toLowerCase(), path.join(base, 'Local', 'Discord', 'app-1.0.9', 'resources').toLowerCase() + '\\');
  const { stdout } = await ps(`(Get-CimInstance Win32_Process -Filter ("ProcessId=" + $env:P)).CommandLine`, { P: String(result.pid) });
  assert.match(stdout, /--remote-debugging-address=127\.0\.0\.1 --remote-debugging-port=45678\b/);
  await adapter.focus('discord');
  assert.equal((await adapter.inventory(['discord']))[0].pid, result.pid);
  spawnSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(result.pid)]);
  await waitFor(() => !alive(result.pid), 10000, 'the restarted copy closes');
});

test('an app that will not close gets the tray message, and is left running', { skip, timeout: 60000 }, async () => {
  const adapter = adapterFor();
  const exe = path.join(base, 'Local', 'Programs', 'Notion', 'Notion.exe');
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true }); child.unref(); started.push(child.pid);
  await waitFor(async () => (await adapter.inventory(['notion']))[0].pid === child.pid, 15000, 'inventory sees the app');
  const t = Date.now();
  await assert.rejects(adapter.launch({ app: 'notion', expectedPID: child.pid, port: 45679 }), /system tray.*never force-quits/s);
  assert.ok(Date.now() - t >= 9000, 'waited for it');
  assert.ok(alive(child.pid), 'not force-quit');
});

test('netstat ownership: only the owner listening on loopback counts', { skip }, async () => {
  const { windowsOwnsListener } = await import('../desktop/listeners-windows.mjs');
  const listen = (host) => new Promise((resolve) => { const s = net.createServer(); s.listen(0, host, () => resolve(s)); });
  const loop4 = await listen('127.0.0.1'), loop6 = await listen('::1'), any = await listen('0.0.0.0');
  try {
    assert.equal(await windowsOwnsListener(process.pid, loop4.address().port), true);
    assert.equal(await windowsOwnsListener(process.pid, loop6.address().port), true);
    assert.equal(await windowsOwnsListener(process.pid, any.address().port), false, 'reachable from the network');
    assert.equal(await windowsOwnsListener(4, loop4.address().port), false, 'another process');
    const port = loop4.address().port;
    await new Promise((r) => loop4.close(r));
    assert.equal(await windowsOwnsListener(process.pid, port), false, 'nothing listening');
  } finally { loop6.close(); any.close(); if (loop4.listening) loop4.close(); }
});

test('image previews: scaled, turned upright by EXIF orientation, and refused when unreadable', { skip, timeout: 120000 }, async () => {
  const adapter = adapterFor();
  const large = path.join(base, 'large.jpg'), turned = path.join(base, 'turned.jpg');
  await ps(`$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Drawing
$b = New-Object System.Drawing.Bitmap 4000, 3000; $g = [System.Drawing.Graphics]::FromImage($b); $g.Clear([System.Drawing.Color]::Gold); $g.Dispose()
$b.Save($env:OUT, [System.Drawing.Imaging.ImageFormat]::Jpeg); $b.Dispose()`, { OUT: large });
  await ps(`$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName PresentationCore, WindowsBase
$src = [System.Windows.Media.Imaging.BitmapSource]::Create(400, 300, 96, 96, [System.Windows.Media.PixelFormats]::Bgr24, $null, (New-Object byte[] (400 * 300 * 3)), 400 * 3)
$meta = New-Object System.Windows.Media.Imaging.BitmapMetadata 'jpg'
$meta.SetQuery('/app1/ifd/{ushort=274}', [uint16]6)
$enc = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($src, $null, $meta, $null))
$f = [System.IO.File]::Create($env:OUT); $enc.Save($f); $f.Close()`, { OUT: turned });
  const a = await adapter.preview({ data: (await fs.readFile(large)).toString('base64'), mime: 'image/jpeg' });
  assert.deepEqual([a.width, a.height], [1536, 1152]);
  assert.equal(Buffer.from(a.image, 'base64').readUInt32BE(0), 0x89504e47);
  const b = await adapter.preview({ data: (await fs.readFile(turned)).toString('base64'), mime: 'image/jpeg' });
  assert.deepEqual([b.width, b.height], [300, 400], 'orientation 6 turns it to portrait');
  await assert.rejects(adapter.preview({ data: Buffer.from('not an image').toString('base64'), mime: 'image/png' }), /could not be previewed/);
  await assert.rejects(adapter.preview({ data: Buffer.from('%PDF-1.4').toString('base64'), mime: 'application/pdf' }), /PDF/);
  assert.deepEqual((await fs.readdir(os.tmpdir())).filter((n) => n.startsWith('beedazzle-preview-')), [], 'temporary folders are removed');
});

test('the Startup shortcut keeps paths with spaces and quotes exactly', { skip, timeout: 60000 }, async () => {
  const adapter = adapterFor();
  const { quoteWindowsArg } = await import('../desktop/host/windows.mjs');
  const args = ['C:\\Program Files\\Bee Dazzle\\desktop\\host\\host.mjs', '--background', 'say "hi"', 'trailing\\'];
  await adapter.autostart.set(true, { command: process.execPath, args });
  assert.equal(await adapter.autostart.enabled(), true);
  const link = path.join(base, 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'BeeDazzle.lnk');
  const { stdout } = await ps(`[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); @{ target = $l.TargetPath; args = $l.Arguments; dir = $l.WorkingDirectory; style = $l.WindowStyle } | ConvertTo-Json -Compress`, { LNK: link });
  const read = JSON.parse(stdout);
  assert.equal(read.target.toLowerCase(), process.execPath.toLowerCase());
  assert.equal(read.args, args.map(quoteWindowsArg).join(' '));
  assert.equal(read.style, 7);
  // The real round trip: the program started from these Arguments gets the same argv.
  const echo = path.join(base, 'echo.cjs');
  await fs.writeFile(echo, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const out = await exec(process.execPath, [echo, ...args]);
  assert.deepEqual(JSON.parse(out.stdout), args);
  await adapter.autostart.set(false);
  assert.equal(await adapter.autostart.enabled(), false);
});

test('a real npm shim is followed to its script, and JSON arguments arrive intact', { skip, timeout: 180000 }, async () => {
  const { detectAgents, invocation } = await import('../desktop/agents.mjs');
  const pkg = path.join(base, 'fake-codex'), prefix = path.join(base, 'npm-prefix');
  await fs.mkdir(path.join(pkg, 'bin'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ name: 'fake-codex', version: '1.0.0', bin: { codex: 'bin/codex.js' } }));
  await fs.writeFile(path.join(pkg, 'bin', 'codex.js'), "#!/usr/bin/env node\nconst a = process.argv.slice(2);\nif (a.join(' ') === 'login status') console.log('Logged in using ChatGPT'); else console.log(JSON.stringify(a));\n");
  const npm = spawnSync('npm', ['install', '-g', '--no-audit', '--no-fund', '--install-links', '--prefix', prefix, pkg], { shell: true, encoding: 'utf8' });
  assert.equal(npm.status, 0, npm.stderr);
  const empty = path.join(base, 'empty');
  await fs.mkdir(empty, { recursive: true });
  const agents = await detectAgents({ platform: 'win32', env: { PATH: prefix, PATHEXT: '.COM;.EXE;.BAT;.CMD', APPDATA: empty, LOCALAPPDATA: empty, SystemRoot: process.env.SystemRoot }, home: empty });
  const codex = agents.find((a) => a.name === 'codex');
  assert.equal(codex.installed, true);
  assert.equal(codex.ready, true, 'login status ran through the shim target');
  assert.match(codex.binary, /codex\.cmd$/i);
  assert.equal(codex.launcher.length, 2);
  const tricky = ['{"mcpServers":{"beedazzle":{"url":"http://127.0.0.1:8798/mcp"}}}', 'a b & c', '%PATH%', '"quoted"'];
  const [file, argv] = invocation(codex, tricky);
  const { stdout } = await exec(file, argv, { windowsHide: true });
  assert.deepEqual(JSON.parse(stdout), tricky);
});

test('Stop ends an agent run with its grandchildren (codex.js starting codex.exe)', { skip, timeout: 60000 }, async () => {
  const { windowsKillTree } = await import('../desktop/agents.mjs');
  const grandchild = 'setInterval(() => {}, 1000)';
  const parent = spawn(process.execPath, ['-e', `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' }); console.log(c.pid); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const inner = Number(await new Promise((resolve) => parent.stdout.once('data', (b) => resolve(String(b).trim()))));
  assert(alive(parent.pid) && alive(inner));
  await windowsKillTree(parent.pid);
  for (let i = 0; i < 50 && (alive(parent.pid) || alive(inner)); i++) await sleep(100);
  assert(!alive(parent.pid), 'the agent process ended');
  assert(!alive(inner), 'its grandchild ended too');
});
