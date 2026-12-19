import { execFile, spawn as spawnChild } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defaultDataDir } from '../paths.mjs';
import { parseNetstat, verifyNetstatListeners } from '../listeners-windows.mjs';
import { isAppId, assignIds, slug, byName, iconUrl, debugFlags, withFlags, runtimeOf, notEngine, mapLimit } from './apps.mjs';
import { createInspector } from '../windows-native/engine/inspect.mjs';
import { SYSTEM } from '../windows-native/engine/policy.mjs';

// The Windows platform adapter for desktop/host/host.mjs (contract: PLATFORMS.md).
// Every path is built with path.win32 so the tests behave the same on Linux, and every system
// call goes through an injectable option. Importing this module does no I/O. Besides Discord and
// Notion, every app in the Start menu is `app:<slug>` (listApps); those built on Electron or
// Chromium/CEF can be relaunched with a DevTools port through their shortcut, as Discord is. The
// others are changed while they run by the native engine (desktop/windows-native/engine) when this
// copy of BeeDazzle carries it: listApps and metadata say what it found (`native`).

const win = path.win32;
const MAX_PREVIEW = 1536;
const QUIT_WAIT = 10000, START_WAIT = 15000;
const APPS = {
  discord: { name: 'Discord', image: 'Discord.exe' },
  notion: { name: 'Notion', image: 'Notion.exe' },
};

export const DOWNLOADS = { discord: 'https://discord.com/download', notion: 'https://www.notion.com/desktop' };

// Numeric version compare: app-1.0.10 is newer than app-1.0.9.
export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// `tasklist /FO CSV /NH` rows look like "Discord.exe","1234","Console","1","98,765 K". Only the
// image name and pid are read: they are never localized, while the memory column and the
// "no tasks are running" INFO line are (that line has no quotes, so it never matches).
export function parseTasklist(stdout, image) {
  const pids = new Set();
  for (const line of String(stdout).split(/\r?\n/)) {
    const m = /^"([^"]*)","(\d+)"/.exec(line.trim());
    if (m && m[1].toLowerCase() === image.toLowerCase()) pids.add(Number(m[2]));
  }
  return [...pids].filter(p => p > 0).sort((a, b) => a - b);
}

// PowerShell's ConvertTo-Json prints one object for a single process, an array for several and
// nothing for none.
export function parseProcesses(stdout) {
  const text = String(stdout).replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const value = JSON.parse(text);
  // A start time PowerShell serialized itself: "/Date(ms)/", or { value: "/Date(ms)/", … }.
  const time = v => { const m = /\/Date\((-?\d+)\)\//.exec(typeof v === 'string' ? v : v?.value || ''); return m ? Number(m[1]) : v; };
  return (Array.isArray(value) ? value : [value]).filter(p => p && Number.isInteger(p.ProcessId) && p.ProcessId > 0).map(p => ({ ...p, CreationDate: time(p.CreationDate) }));
}

function inside(file, root) {
  if (typeof file !== 'string' || !win.isAbsolute(file)) return false;
  const f = win.resolve(file).toLowerCase(), r = win.resolve(root).toLowerCase();
  return f.startsWith(r.endsWith('\\') ? r : r + '\\');
}

// The Electron main (browser) process: its executable lives in the install and its command line
// has no --type= (renderers, GPU and crashpad children all do). With `port`, only the instance
// started with exactly that debugging port counts. A native app (no engine) has no such children;
// a process of it that runs above BeeDazzle shows CIM no path and no command line, so one with the
// right name but no path counts when no other does, marked `unverified` (the native engine checks
// its program file before reporting it, and never attaches to it unconfirmed).
export function pickMain(rows, root, port = 0, { native = false } = {}) {
  let candidates = rows.filter(p => inside(p.ExecutablePath, root) && (native ? !p.CommandLine?.includes?.('--type=') : typeof p.CommandLine === 'string' && !p.CommandLine.includes('--type='))
    && (!port || [...p.CommandLine.matchAll(/--remote-debugging-port=(\d+)/g)].some(m => Number(m[1]) === port)));
  if (native && !candidates.length && !port) candidates = rows.filter(p => !p.ExecutablePath).map(p => ({ ...p, unverified: true }));
  if (!candidates.length) return null;
  // Several processes of one native program (a launcher that starts itself again, as a Java app's
  // can): the one with a window is the app.
  if (native && candidates.length > 1 && candidates.some(p => p.HasWindow)) candidates = candidates.filter(p => p.HasWindow);
  const pids = new Set(candidates.map(p => p.ProcessId));
  const roots = candidates.filter(p => !pids.has(p.ParentProcessId));
  return (roots.length ? roots : candidates).sort((a, b) => (a.CreationDate || 0) - (b.CreationDate || 0) || a.ProcessId - b.ProcessId)[0];
}

// One argument of a Windows command line, quoted the way CommandLineToArgvW and the MSVC runtime
// (node.exe) read it back: backslashes are literal unless they precede a quote.
export function quoteWindowsArg(arg) {
  const value = String(arg);
  if (/[\0\r\n]/.test(value)) throw new Error('Invalid startup argument.');
  if (value && !/[\s"]/.test(value)) return value;
  let out = '"', slashes = 0;
  for (const ch of value) {
    if (ch === '\\') { slashes++; continue; }
    out += ch === '"' ? '\\'.repeat(slashes * 2 + 1) + '"' : '\\'.repeat(slashes) + ch;
    slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2) + '"';
}

export function pngSize(buffer) {
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// A Windows command line (a shortcut's Arguments) split the way CommandLineToArgvW and the MSVC
// runtime split it; the inverse of quoteWindowsArg.
export function parseWindowsArgs(line) {
  const s = String(line || ''), out = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (i >= s.length) break;
    let arg = '', quoted = false;
    while (i < s.length && (quoted || (s[i] !== ' ' && s[i] !== '\t'))) {
      let n = 0;
      while (s[i] === '\\') { n++; i++; }
      if (s[i] === '"') {
        arg += '\\'.repeat(n >> 1);
        if (n % 2) { arg += '"'; i++; }
        else if (quoted && s[i + 1] === '"') { arg += '"'; i += 2; }
        else { quoted = !quoted; i++; }
      } else {
        arg += '\\'.repeat(n);
        if (i < s.length && (quoted || (s[i] !== ' ' && s[i] !== '\t'))) arg += s[i++];
      }
    }
    out.push(arg);
  }
  return out;
}

// A file name Windows allows that is also safe inside a WQL string (no quote or backslash).
const IMAGE = /^[^\\/:*?"<>|'\x00-\x1f]{1,120}\.exe$/i;

// Squirrel (Discord, Slack, GitHub Desktop, Teams classic…) shortcuts start
// `<app>\Update.exe --processStart App.exe [--process-start-args "…"]`.
export function squirrelTarget(target, args) {
  if (typeof target !== 'string' || !win.isAbsolute(target) || win.basename(target).toLowerCase() !== 'update.exe') return null;
  const words = parseWindowsArgs(args);
  const value = name => { const i = words.findIndex(w => w.toLowerCase() === name || w.toLowerCase().startsWith(name + '=')); return i < 0 ? null : words[i].includes('=') ? words[i].slice(words[i].indexOf('=') + 1) : words[i + 1] ?? null; };
  const image = value('--processstart');
  if (!image || !IMAGE.test(image)) return null;
  return { root: win.dirname(target), image, args: parseWindowsArgs(value('--process-start-args') || '') };
}

// The rows windows-apps.ps1 prints (one object or an array).
export function parseShortcuts(stdout) {
  const text = String(stdout).replace(/^﻿/, '').trim();
  if (!text) return [];
  const value = JSON.parse(text);
  const str = v => typeof v === 'string' ? v : '';
  return (Array.isArray(value) ? value : [value]).filter(r => r && typeof r.Link === 'string' && typeof r.Target === 'string')
    .map(r => ({ link: r.Link, name: str(r.Name), target: r.Target, arguments: str(r.Arguments), workingDirectory: str(r.WorkingDirectory), icon: str(r.Icon) }));
}

// The rows windows-packaged.ps1 prints: Start menu apps from packages (Store apps, Windows' own
// Notepad, Paint, Terminal…). Only well-formed ids, absolute install folders and relative program
// files are kept.
export function parsePackaged(stdout) {
  const text = String(stdout).replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const value = JSON.parse(text);
  const str = v => typeof v === 'string' ? v : '';
  return (Array.isArray(value) ? value : [value]).filter(r => r && /^[\w.-]{1,200}![\w.-]{1,200}$/.test(str(r.AppId)) && win.isAbsolute(str(r.Root)) && /^[^:*?"<>|]+\.exe$/i.test(str(r.Executable)) && !str(r.Executable).split(/[\\/]/).some(p => p === '..' || p === '.'))
    .map(r => ({ aumid: r.AppId, name: str(r.Name), root: r.Root, executable: r.Executable, version: /^[\d.]{1,40}$/.test(str(r.Version)) ? r.Version : null, stub: r.Stub === true, icon: str(r.Icon) }));
}

// Every image name in `tasklist /FO CSV /NH` output, lower case.
export function tasklistImages(stdout) {
  const out = new Set();
  for (const line of String(stdout).split(/\r?\n/)) { const m = /^"([^"]*)","(\d+)"/.exec(line.trim()); if (m) out.add(m[1].toLowerCase()); }
  return out;
}

// Start menu entries that are not apps.
const NOT_AN_APP = /\b(uninstall(er)?|deinstall|help|readme|read me|documentation|manual|user guide|website|web site|home ?page|release notes|change ?log|licen[cs]e|eula|what'?s new|faq)\b/i;
const UNINSTALLER = /^(unins\d*|uninst.*|.*uninstall.*)\.exe$/i;
const HOSTS = new Set(['explorer.exe', 'hh.exe', 'rundll32.exe', 'msiexec.exe', 'mmc.exe', 'control.exe', 'wscript.exe', 'cscript.exe']);
// Windows 11's notepad.exe and mspaint.exe in the Windows folder only open the packaged Notepad and
// Paint: with those installed, their shortcuts are listed as the packaged apps.
const STUBS = { 'notepad.exe': /^Microsoft\.WindowsNotepad_/i, 'mspaint.exe': /^Microsoft\.Paint_/i };

// Fixed PowerShell programs, sent with -EncodedCommand so no quoting is involved. Values reach
// them only through environment variables.
export const PS_PROCESSES = `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$utf8 = $true; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { $utf8 = $false }
function Out-Json([string]$text) { if ($utf8) { return $text }; -join ($text.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { [string]$_ } else { '\\u{0:x4}' -f [int]$_ } }) }
# Plain ordered hashtables: constrained language mode refuses [pscustomobject] and the date methods;
# there the DateTime itself goes out and
# ConvertTo-Json writes it as /Date(milliseconds since 1970)/ (parseProcesses reads both).
$full = $ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage'
$rows = @(Get-CimInstance -ClassName Win32_Process -Filter ("Name='" + $env:BEEDAZZLE_IMAGE + "'") | ForEach-Object {
  $window = $false; try { $window = (Get-Process -Id $_.ProcessId -ErrorAction Stop).MainWindowHandle -ne [IntPtr]::Zero } catch {}
  [ordered]@{ ProcessId = [int]$_.ProcessId; ParentProcessId = [int]$_.ParentProcessId; ExecutablePath = $_.ExecutablePath; CommandLine = $_.CommandLine; HasWindow = $window
    CreationDate = $(if (-not $_.CreationDate) { 0 } elseif ($full) { [DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds() } else { $_.CreationDate }) }
})
if ($rows.Count) { Out-Json (ConvertTo-Json -InputObject $(if ($rows.Count -eq 1) { $rows[0] } else { $rows }) -Compress) }`;
// The same, for one process id (the one listening on a debugging port).
const PS_PROCESS_ID = PS_PROCESSES.replace(`("Name='" + $env:BEEDAZZLE_IMAGE + "'")`, `("ProcessId=" + [int]$env:BEEDAZZLE_PID)`);
const PS_ACTIVATE = `$ProgressPreference = 'SilentlyContinue'; (New-Object -ComObject WScript.Shell).AppActivate([int]$env:BEEDAZZLE_PID)`;
const PS_VERSION = `$ProgressPreference = 'SilentlyContinue'; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
(Get-Item -LiteralPath $env:BEEDAZZLE_EXE).VersionInfo.ProductVersion`;
const encoded = script => Buffer.from(script, 'utf16le').toString('base64');

const TRAY = name => `${name} is still running, probably in the system tray. Right-click its tray icon and choose Quit, then click Reconnect. BeeDazzle never force-quits apps.`;

// ---- the window in front (the side bee; PLATFORMS.md, "The window in front") ----

// One line of windows-foreground.cs, or null for anything else.
export function parseForegroundLine(line) {
  let value;
  try { value = JSON.parse(String(line).trim()); } catch { return null; }
  return value && typeof value === 'object' && typeof value.type === 'string' ? value : null;
}

// Windows' own pieces of the screen, by window class. The desktop is "no window".
const DESKTOP_CLASSES = new Set(['progman', 'workerw']);
// The taskbar and its overflow, Alt+Tab and Task View (Windows 10 and 11), Start, search, notifications
// and quick settings (a CoreWindow on its own: an app's is inside an ApplicationFrameWindow), menus,
// tooltips, the input switcher, taskbar thumbnails.
const SHELL_CLASSES = new Set(['shell_traywnd', 'shell_secondarytraywnd', 'notifyiconoverflowwindow', 'toplevelwindowforoverflowxamlisland', 'multitaskingviewframe',
  'xamlexplorerhostislandwindow', 'foregroundstaging', 'taskswitcherwnd', 'tasklistthumbnailwnd', 'windows.ui.core.corewindow', 'immersivelauncher', 'immersiveswitchlist',
  'applicationmanager_immersiveshellwindow', 'shell_inputswitchtoplevelwindow', '#32768', 'tooltips_class32']);
// The lock screen, sign-in and UAC when they show on the normal desktop.
const SECURE_IMAGES = new Set(['lockapp.exe', 'logonui.exe', 'consent.exe', 'credentialuibroker.exe']);

// Why the bee hides for this helper line, or null when it belongs to an app (then matchWindowApp
// says which). self: the helper's own token ({ integrity, elevated, user, session }), which is
// BeeDazzle's; pid: BeeDazzle's process, which owns all its windows (not its children: the apps it
// starts are those).
export function foregroundHidden(row, { self = {}, pid = 0 } = {}) {
  if (!row || row.type === 'none') return row?.reason === 'secure' ? 'secure' : 'none';
  if (row.type !== 'window') return 'none';
  const exe = typeof row.exe === 'string' ? row.exe : '', image = win.basename(exe).toLowerCase(), cls = String(row.class || '').toLowerCase();
  if (pid && (row.pid === pid || row.windowPid === pid) || image === 'beedazzle.exe') return 'self';
  if (DESKTOP_CLASSES.has(cls)) return 'none';
  if (SECURE_IMAGES.has(image)) return 'secure';
  if (SHELL_CLASSES.has(cls) || SYSTEM.has(image)) return 'system';
  if (row.visible === false || row.cloaked) return 'none';
  if (row.minimized) return 'minimized';
  // Above BeeDazzle: a higher integrity level, or a token BeeDazzle may not even read.
  if (!Number.isInteger(row.integrity) || row.integrity < 0) return 'elevated';
  if (Number.isInteger(self.integrity) && self.integrity >= 0 ? row.integrity > self.integrity : row.elevated === true && self.elevated !== true) return 'elevated';
  if (row.user && self.user && row.user !== self.user || Number.isInteger(self.session) && row.session !== self.session) return 'refused';
  if (!exe) return 'unknown';
  return null;
}

// The listed app a program file belongs to: its exe, else the app whose own folder holds it (a
// Squirrel app's other app-* folder, a helper of an Electron or Chromium app, another program of a
// package), never a shared folder such as the Windows folder. The deepest folder wins.
export function matchWindowApp(exe, list, { systemRoot = 'C:\\Windows' } = {}) {
  if (typeof exe !== 'string' || !win.isAbsolute(exe)) return null;
  const file = exe.toLowerCase();
  const exact = list.find(i => typeof i.exe === 'string' && i.exe.toLowerCase() === file);
  if (exact) return exact;
  return list.filter(i => (i.squirrel || i.engine || i.packaged) && typeof i.root === 'string' && !inside(win.join(i.root, 'x'), systemRoot) && inside(exe, i.root))
    .sort((a, b) => b.root.length - a.root.length)[0] || null;
}

export function createAdapter(options = {}) {
  const env = options.env || process.env;
  const home = options.home || (env.USERPROFILE && win.isAbsolute(env.USERPROFILE) ? env.USERPROFILE : os.homedir());
  const fs = options.fs || fsp;
  const run = options.run || (async (file, args, opts) => promisify(execFile)(file, args, opts));
  const spawn = options.spawn || spawnChild;
  const now = options.now || Date.now;
  const sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  // options.kill is accepted for the shared contract but never used: on Windows process.kill is
  // TerminateProcess, a force-quit. Quitting goes through taskkill without /F instead.
  const tmpdir = options.tmpdir || (() => os.tmpdir());
  const scriptDir = options.scriptDir || fileURLToPath(new URL('.', import.meta.url));
  // The shipped .ps1 programs run as -EncodedCommand text, never with -File: a Group Policy
  // execution policy (AllSigned, say) overrides -ExecutionPolicy Bypass for script files, but
  // does not apply to a command. Their values travel in BEEDAZZLE_* environment variables.
  const readScript = options.readScript || (name => fsp.readFile(win.join(scriptDir, name), 'utf8'));
  const scripts = new Map();
  const shipped = name => { if (!scripts.has(name)) scripts.set(name, Promise.resolve(readScript(name)).then(text => String(text).replace(/^\uFEFF/, '')).catch(e => { scripts.delete(name); throw e; })); return scripts.get(name); };
  // The folder host.mjs calls bundleDir: two levels above desktop/host.
  const bundleDir = options.bundleDir || win.resolve(scriptDir, '..', '..');
  const cache = new Map(), versions = new Map();

  const dir = (name, fallback) => env[name] && win.isAbsolute(env[name]) ? env[name] : fallback;
  const systemRoot = () => dir('SystemRoot', dir('windir', 'C:\\Windows'));
  const localAppData = () => dir('LOCALAPPDATA', win.join(home, 'AppData', 'Local'));
  const appData = () => dir('APPDATA', win.join(home, 'AppData', 'Roaming'));
  const programFiles = () => [dir('ProgramFiles', 'C:\\Program Files'), dir('ProgramFiles(x86)', 'C:\\Program Files (x86)')];
  // Absolute paths: a bare name would let libuv find a same-named file in the current directory first.
  const system32 = file => win.join(systemRoot(), 'System32', file);
  const powershell = () => win.join(systemRoot(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const explorer = () => win.join(systemRoot(), 'explorer.exe');
  // Opens a web link in the default browser. Not explorer.exe: it treats a link with a query string
  // (https://beedazzle.app/link?code=…) as a folder and opens Documents instead.
  const openLink = href => start(system32('rundll32.exe'), ['url.dll,FileProtocolHandler', href]);

  const exists = async file => { try { await fs.stat(file); return true; } catch { return false; } };
  const firstExisting = async files => { for (const f of files) if (await exists(f)) return f; return null; };

  // Windows PowerShell with its own module path: one inherited from PowerShell 7 (BeeDazzle started
  // from a pwsh terminal) makes it load modules it cannot use (no Cert: drive, no Get-StartApps).
  const psEnv = extra => {
    const childEnv = { ...env, ...extra };
    for (const key of Object.keys(childEnv)) if (key.toLowerCase() === 'psmodulepath') delete childEnv[key];
    return childEnv;
  };
  const psArgs = script => ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(script)];
  async function ps(script, extra = {}, timeout = 15000, maxBuffer = 4 << 20) {
    const { stdout } = await run(powershell(), psArgs(script), { env: psEnv(extra), windowsHide: true, timeout, maxBuffer });
    return String(stdout);
  }

  // Resolves once the process exists (or rejects if it could not start), without waiting for it.
  function start(file, args, opts = {}) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false, ...opts }); }
      catch (e) { reject(e); return; }
      child.once('error', reject);
      child.once('spawn', () => { child.removeListener('error', reject); child.on('error', () => {}); child.unref?.(); resolve(child); });
    });
  }

  // One form for every Windows path the adapter compares: a shortcut may name a folder by its 8.3
  // short name (C:\Users\RUNNER~1\…) while CIM reports the program's long path, and then a running
  // app was never found. fs.realpath gives the long, final path (links resolved, the same on both
  // sides); a path that cannot be resolved (not there yet) is kept as it is and asked again later.
  const longs = new Map();
  async function longPath(file) {
    if (typeof file !== 'string' || !win.isAbsolute(file) || typeof fs.realpath !== 'function') return file;
    if (longs.has(file)) return longs.get(file);
    let value;
    try { value = String(await fs.realpath(file)).replace(/^\\\\\?\\(?!UNC\\)/, ''); } catch { return file; }
    if (longs.size > 2000) longs.clear();
    longs.set(file, value);
    return value;
  }
  const withLongPath = async row => row?.ExecutablePath ? { ...row, ExecutablePath: await longPath(row.ExecutablePath) } : row;

  // A Squirrel app (Discord, and others in the Start menu) lives in one folder with Update.exe
  // and one app-<version> folder per update. That folder is the stable id; the newest app-* that
  // has the exe holds the app.
  async function squirrel(root, image) {
    root = await longPath(root);
    let names = [];
    try { names = await fs.readdir(root); } catch { return null; }
    const found = names.map(n => /^app-(\d+(?:\.\d+)*)$/.exec(String(n))).filter(Boolean).sort((a, b) => compareVersions(b[1], a[1]));
    for (const m of found) {
      const exe = win.join(root, m[0], image);
      if (await exists(exe)) return { root, exe, version: m[1] };
    }
    return null;
  }

  // Each install: `root` is the stable id installed.mjs compares, `exe` the app's exe, `image`
  // the process name its main process has. Discord is Squirrel in %LOCALAPPDATA%\Discord; Notion
  // (electron-builder) installs per user or for all users; app:<slug> comes from the Start menu.
  async function locate(app) {
    if (app === 'discord') {
      const found = await squirrel(win.join(localAppData(), 'Discord'), 'Discord.exe');
      return found && { ...found, ...APPS.discord, engine: 'electron' };
    }
    if (app === 'notion') {
      for (const folder of [win.join(localAppData(), 'Programs', 'Notion'), ...programFiles().map(p => win.join(p, 'Notion'))]) {
        if (!await exists(win.join(folder, 'Notion.exe'))) continue;
        const root = await longPath(folder);
        return { root, exe: win.join(root, 'Notion.exe'), version: null, ...APPS.notion, engine: 'electron' };
      }
    }
    if (isAppId(app)) {
      const item = (await catalogue()).get(app);
      if (!item) return null;
      const image = learned.get(app) || item.image;
      if (item.squirrel) { const found = await squirrel(item.root, item.image); return found && { ...item, ...found, image }; }
      return await exists(item.exe) ? { ...item, image } : null;
    }
    return null;
  }

  async function tasklist(filter) {
    const { stdout } = await run(system32('tasklist.exe'), ['/FO', 'CSV', '/NH', ...(filter ? ['/FI', filter] : [])], { windowsHide: true, timeout: 5000, maxBuffer: 4 << 20 });
    return String(stdout);
  }
  // tasklist's filter is "IMAGENAME eq <name>"; a name with spaces is matched on the full list.
  const byImage = image => tasklist(/^[\w.-]+$/.test(image) ? `IMAGENAME eq ${image}` : null);
  async function processes(image) {
    if (!IMAGE.test(image)) throw new Error('Invalid image name.');
    return Promise.all(parseProcesses(await ps(PS_PROCESSES, { BEEDAZZLE_IMAGE: image })).map(withLongPath));
  }

  // Polled every 2 s: tasklist is cheap, so CIM (a PowerShell start) only runs when the set of
  // pids with this image name changed since the last look.
  async function running(app, install) {
    const { image } = install;
    const previous = cache.get(app);
    let pids;
    try { pids = parseTasklist(await byImage(image), image); }
    catch (e) { if (previous?.root === install.root) return previous.main; throw e; }
    const key = install.root.toLowerCase() + '|' + image.toLowerCase() + '|' + pids.join(',');
    if (previous?.key === key && !(previous.unsettled > 0)) return previous.main;
    const main = pids.length ? pickMain(await processes(image), install.root, 0, { native: !install.engine }) : null;
    // A native app with several processes and no window yet is looked at again for 30 s, until
    // the one that opens its window can be told apart.
    const unsettled = !install.engine && pids.length > 1 && main && !main.HasWindow ? (previous?.key === key ? previous.unsettled - 1 : 15) : 0;
    cache.set(app, { key, root: install.root, main, unsettled });
    return main;
  }

  async function alive(pid, image) {
    return parseTasklist(await tasklist(`PID eq ${pid}`), image).includes(pid);
  }

  async function version(install) {
    if (install.version) return install.version;
    if (versions.has(install.exe)) return versions.get(install.exe);
    let value = 'unknown';
    try { value = (await ps(PS_VERSION, { BEEDAZZLE_EXE: install.exe })).trim() || 'unknown'; } catch {}
    if (!/^[\w.+-]{1,64}$/.test(value)) value = 'unknown';
    versions.set(install.exe, value);
    return value;
  }

  const spec = app => {
    if (!Object.hasOwn(APPS, app) && !isAppId(app)) throw new Error('Unknown app identifier.');
  };
  // Electron reads these from the environment; the app starts as it would from its own shortcut.
  const appEnv = () => { const e = { ...env }; delete e.ELECTRON_RUN_AS_NODE; delete e.NODE_OPTIONS; return e; };
  // How an install starts: Squirrel apps (and Discord, Notion) as their exe, others through the
  // shortcut's target with its arguments.
  const command = (install, flags = []) => {
    // A packaged app starts through its Start menu id; it takes no flags (it has no engine).
    if (install.aumid) return { file: explorer(), args: [`shell:AppsFolder\\${install.aumid}`], cwd: systemRoot() };
    const file = install.target || install.exe;
    return { file, args: withFlags([file, ...(install.args || [])], 0, flags).slice(1), cwd: install.cwd || win.dirname(file) };
  };

  // ---- the Start menu (app:<slug>) ----

  const programData = () => dir('ProgramData', dir('ALLUSERSPROFILE', 'C:\\ProgramData'));
  const startMenus = () => [win.join(appData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs'), win.join(programData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  const learned = new Map();
  let catalog = null, scanning = null, failedAt = -Infinity;

  // Electron: resources\app.asar (or electron.asar, default_app.asar). Chromium/CEF: libcef.dll,
  // or chrome_100_percent.pak with resources.pak or snapshot_blob.bin, beside the exe or in its
  // newest <version> folder (Chrome, Edge, Brave keep them in Application\<version>\).
  async function engineOf(folder) {
    if (inside(win.join(folder, 'x'), systemRoot())) return null;
    const at = (...p) => exists(win.join(folder, ...p));
    if (await at('resources', 'app.asar') || await at('resources', 'electron.asar') || await at('resources', 'default_app.asar')) return 'electron';
    const chromium = async d => await exists(win.join(d, 'libcef.dll')) || (await exists(win.join(d, 'chrome_100_percent.pak')) && (await exists(win.join(d, 'resources.pak')) || await exists(win.join(d, 'snapshot_blob.bin'))));
    if (await chromium(folder)) return await at('resources', 'app', 'package.json') ? 'electron' : 'chromium';
    let names = [];
    try { names = (await fs.readdir(folder)).map(String); } catch {}
    for (const v of names.filter(n => /^\d+(\.\d+){1,3}$/.test(n)).sort((a, b) => compareVersions(b, a)).slice(0, 2)) {
      const d = win.join(folder, v);
      if (await chromium(d) || await exists(win.join(d, 'chrome.dll')) || await exists(win.join(d, 'msedge.dll'))) return 'chromium';
    }
    return null;
  }

  // One run of windows-apps.ps1 for every shortcut, then everything else here: which shortcuts
  // are apps, where Squirrel's Update.exe leads, which are Discord or Notion, and the engine.
  async function scan(icons) {
    const folders = startMenus();
    // Packaged apps have no engine BeeDazzle can reach, only the native engine: listed when it is here.
    const [stdout, packaged] = await Promise.all([
      ps(await shipped('windows-apps.ps1'), { BEEDAZZLE_FOLDERS: folders.join('|'), BEEDAZZLE_ICONS: icons ? '1' : '0' }, icons ? 120000 : 60000, 64 << 20),
      inspector.available().then(on => on ? shipped('windows-packaged.ps1').then(script => ps(script, { BEEDAZZLE_ICONS: icons ? '1' : '0' }, icons ? 120000 : 60000, 64 << 20)).then(parsePackaged) : []).catch(() => []),
    ]);
    const order = link => { const i = folders.findIndex(f => inside(link, f)); return i < 0 ? folders.length : i; };
    const rows = parseShortcuts(stdout).sort((a, b) => order(a.link) - order(b.link) || (a.link.toLowerCase() < b.link.toLowerCase() ? -1 : 1));
    const known = { discord: await locate('discord'), notion: await locate('notion') };
    const items = [], seen = new Set(), mapped = new Map();
    for (const row of rows) {
      const name = row.name.trim();
      if (!name || name === 'BeeDazzle' || NOT_AN_APP.test(name) || /--app-id=/i.test(row.arguments)) continue; // a browser's web-app shortcut: the browser is listed itself
      if (!win.isAbsolute(row.target) || !/\.exe$/i.test(row.target)) continue;
      const base = win.basename(row.target).toLowerCase();
      if (HOSTS.has(base) || UNINSTALLER.test(base)) continue;
      if (Object.hasOwn(STUBS, base) && inside(row.target, systemRoot()) && packaged.some(p => STUBS[base].test(p.aumid))) continue;
      let item;
      const sq = squirrelTarget(row.target, row.arguments);
      if (sq) {
        const found = await squirrel(sq.root, sq.image);
        if (!found) continue;
        item = { squirrel: true, root: sq.root, exe: found.exe, image: sq.image, version: found.version, target: null, args: sq.args, cwd: '' };
      } else {
        if (!IMAGE.test(win.basename(row.target)) || !await exists(row.target)) continue;
        // Matched by its long path; started as the shortcut starts it.
        const exe = await longPath(row.target);
        if (!IMAGE.test(win.basename(exe))) continue;
        item = { squirrel: false, root: win.dirname(exe), exe, image: win.basename(exe), version: null, target: row.target,
          args: parseWindowsArgs(row.arguments), cwd: win.isAbsolute(row.workingDirectory) ? row.workingDirectory : '' };
      }
      const key = item.exe.toLowerCase() + '\0' + item.args.join('\0').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const icon = row.icon ? iconUrl(Buffer.from(row.icon, 'base64')) : null;
      Object.assign(item, { name, link: row.link, icon: icon?.startsWith('data:image/png;') ? icon : null });
      const app = Object.keys(known).find(k => known[k] && inside(item.exe, known[k].root));
      if (app) { if (!mapped.has(app)) mapped.set(app, { ...item, app, engine: 'electron' }); continue; }
      item.engine = await engineOf(win.dirname(item.exe));
      items.push(item);
    }
    // After the shortcuts, so an app that has both keeps the shortcut's id.
    for (const row of packaged) {
      const root = await longPath(row.root);
      const name = row.name.trim(), exe = win.join(root, row.executable), image = win.basename(exe);
      if (!name || NOT_AN_APP.test(name) || !IMAGE.test(image) || HOSTS.has(image.toLowerCase())) continue;
      const key = exe.toLowerCase() + '\0';
      if (seen.has(key)) continue;
      seen.add(key);
      const icon = row.icon ? iconUrl(Buffer.from(row.icon, 'base64')) : null;
      items.push({ squirrel: false, packaged: true, stub: row.stub, aumid: row.aumid, root, exe, image, version: row.version, target: null, args: [], cwd: '', name, link: null, icon: icon?.startsWith('data:image/png;') ? icon : null, engine: null });
    }
    assignIds(items, i => slug(i.name) || slug(i.image.replace(/\.exe$/i, '')));
    return { icons, apps: new Map([...mapped, ...items.map(i => [i.app, i])]) };
  }
  // The scanned list (app id → item), kept until a refresh. The 2 s inventory poll may build it
  // without icons; listApps asks for them. A failed scan is not retried by the poll for a minute.
  function catalogue({ icons = false, refresh = false } = {}) {
    if (catalog && !refresh && (catalog.icons || !icons)) return Promise.resolve(catalog.apps);
    if (!refresh && !icons && now() - failedAt < 60000) return Promise.resolve(new Map());
    if (scanning && (scanning.icons || !icons)) return scanning.promise;
    const promise = scan(icons).then(result => { catalog = result; return result.apps; }, e => { failedAt = now(); throw e; });
    scanning = { icons, promise };
    promise.finally(() => { if (scanning?.promise === promise) scanning = null; }).catch(() => {});
    return promise;
  }
  // After a relaunch through a launcher exe that is not the main process's: the process that
  // owns the loopback listener on the port, if its exe is in the install. Remembered as the app's
  // process name for the inventory.
  async function listener(app, install, port) {
    let outputs;
    try { outputs = await Promise.all(['TCP', 'TCPv6'].map(async proto => String((await run(system32('netstat.exe'), ['-ano', '-p', proto], { windowsHide: true, timeout: 2500, maxBuffer: 4 << 20 })).stdout))); }
    catch { return null; }
    const found = parseNetstat(outputs, port), pid = found[0]?.pid;
    if (!pid || !verifyNetstatListeners(found, pid)) return null;
    let row;
    try { row = await withLongPath(parseProcesses(await ps(PS_PROCESS_ID, { BEEDAZZLE_PID: String(pid) }))[0]); } catch { return null; }
    if (!row || !inside(row.ExecutablePath, install.root) || typeof row.CommandLine !== 'string' || row.CommandLine.includes('--type=') || !IMAGE.test(win.basename(row.ExecutablePath))) return null;
    learned.set(app, win.basename(row.ExecutablePath));
    cache.delete(app);
    return row;
  }
  // Chrome installs for all users or, without admin rights, per user.
  async function chrome() {
    return firstExisting([...programFiles(), localAppData()].map(p => win.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe')));
  }
  async function edge() {
    return firstExisting(programFiles().reverse().map(p => win.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')));
  }

  const startupLink = () => win.join(appData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'BeeDazzle.lnk');

  // The native engine's discovery: framework, architecture, elevation and refusals for apps with no
  // engine. Its probe.ps1 runs like the shipped scripts above.
  const inspector = options.inspector || createInspector({ fs, env, ps, systemRoot: systemRoot(), bundleDir, now });
  // What the app list says about an engine-less app: changeable (framework and a note for the
  // window) or refused (why). Only files are read; nothing running is looked at.
  async function nativeRow(item) {
    if (item.engine || !await inspector.available()) return null;
    try {
      const found = await inspector.describe({ name: item.name, exe: item.exe, pid: 0, startedAt: 0, ...(item.stub ? { stub: true } : {}) });
      if (found.native?.refusal) return { refused: found.native.refusal.message };
      return found.native?.available ? { framework: found.framework, arch: found.arch, note: found.native.note } : null;
    } catch { return null; }
  }
  // An app:<slug> with a web engine that is a game, a game launcher or has anti-cheat (games.mjs,
  // from its program and folder): listed as refused and never restarted with a debugging port.
  async function gameOf(install) {
    if (!install?.engine || !inspector.game) return null;
    return inspector.game({ name: install.name, exe: install.exe }).catch(() => null);
  }

  // ---- the window in front (the side bee) ----

  // BeeDazzle's own process: in the app it is Electron's main process, which owns every window of it.
  const selfPid = Number.isInteger(options.pid) ? options.pid : process.pid;
  const logError = options.logError || (text => process.stderr.write(text + '\n'));
  // The apps a window can belong to: the scanned list (without icons, scanned if it is not yet), and
  // Discord and Notion when they have no Start menu shortcut. Kept for 10 s; a new scan also forgets
  // which apps were refused.
  let windowList = null;
  const verdicts = new Map();
  async function windowApps() {
    const apps = await catalogue();
    if (windowList?.apps === apps && now() - windowList.at < 10000) return windowList.list;
    if (windowList?.apps !== apps) verdicts.clear();
    const list = [...apps].map(([id, item]) => ({ ...item, id }));
    for (const app of Object.keys(APPS)) if (!apps.has(app)) { const install = await locate(app).catch(() => null); if (install) list.push({ ...install, id: app }); }
    windowList = { apps, at: now(), list };
    return list;
  }
  // The bee shows for an app the window lists without a refusal: not a game, launcher or app with
  // anti-cheat, and, with no web engine, one the native engine in this copy can change.
  function refusedApp(item) {
    if (!isAppId(item.id)) return Promise.resolve(false);
    const key = item.id + '|' + item.exe;
    if (!verdicts.has(key)) verdicts.set(key, (item.engine ? gameOf(item).then(game => !!game) : nativeRow(item).then(native => !native || !!native.refused)).catch(() => true));
    return verdicts.get(key);
  }
  // { app, name } for a window's process, or { why }. A window of a child process of an Electron or
  // Chromium app whose program is elsewhere counts as the app's.
  async function windowOwner(row) {
    const list = await windowApps(), place = { systemRoot: systemRoot() };
    let item = matchWindowApp(await longPath(row.exe), list, place);
    if (!item && row.parentExe) { const parent = matchWindowApp(await longPath(row.parentExe), list, place); if (parent?.engine) item = parent; }
    if (!item) return { why: 'unknown' };
    if (await refusedApp(item)) return { why: 'refused' };
    return { app: item.id, name: item.name };
  }

  // Follows the window in front with windows-foreground.cs, one helper for the whole watch. onChange
  // gets (target, why) only when either changed; see PLATFORMS.md. toDip: Electron's
  // screen.screenToDipRect(null, rect), since the helper reports physical pixels. moves: false leaves out
  // moves, resizes and title changes (the floating bee only needs which app is in front).
  function watchForeground(onChange, { toDip, moves = true } = {}) {
    let stopped = false, child = null, self = null, problem = '', last = null, seq = 0, failures = [];
    const owners = new Map();
    const emit = (target, why) => {
      const key = JSON.stringify([target, why]);
      if (stopped || key === last) return;
      last = key;
      try { onChange(target, why); } catch {}
    };
    const unavailable = message => {
      if (stopped) return;
      emit(null, 'unavailable');
      stopped = true;
      logError(`BeeDazzle: the floating bee can’t see the window in front: ${message || 'its helper stopped'}`);
    };
    async function handle(row) {
      if (row.type === 'ready') { self = row; return; }
      if (row.type === 'error') { problem = String(row.message || ''); return; }
      if (row.type !== 'window' && row.type !== 'none') return;
      const n = ++seq;
      let why = foregroundHidden(row, { self: self || {}, pid: selfPid }), target = null;
      if (!why) {
        // The same process while it is dragged: looked up once (for 30 s).
        const key = `${row.pid}|${row.started}|${row.exe}|${row.parentExe}`;
        if (!(now() - owners.get(key)?.at < 30000)) { if (owners.size > 200) owners.clear(); owners.set(key, { at: now(), owner: windowOwner(row).catch(() => ({ why: 'unknown' })) }); }
        const owner = await owners.get(key).owner;
        if (n !== seq) return; // a newer line came in meanwhile
        why = owner.why || null;
        if (!why) {
          let bounds = { x: row.x, y: row.y, width: row.width, height: row.height };
          if (toDip) { try { const r = toDip(bounds); bounds = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; } catch {} }
          target = { app: owner.app, name: owner.name, pid: row.pid, window: String(row.hwnd), title: String(row.title || '').slice(0, 200), bounds, fullscreen: !!row.fullscreen, minimized: false };
        }
      }
      emit(target, why);
    }
    function exited(mine, code, stderr) {
      if (mine !== child) return;
      child = null;
      if (stopped) return;
      // Exit 3: this computer doesn't let PowerShell compile it. Otherwise started again, a few times.
      failures = [...failures.filter(t => now() - t < 120000), now()];
      if (code === 3 || failures.length > 4) { unavailable(problem || String(stderr || '').trim().split(/\r?\n/)[0]); return; }
      emit(null, 'restarting');
      sleep(1000 * 2 ** failures.length).then(() => { if (!stopped) start(); });
    }
    async function start() {
      let script, source;
      try { [script, source] = await Promise.all([shipped('windows-foreground.ps1'), shipped('windows-foreground.cs')]); }
      catch (e) { unavailable(e.message); return; }
      if (stopped) return;
      let mine;
      try { mine = spawn(powershell(), psArgs(script), { env: psEnv({ BEEDAZZLE_SOURCE: source, ...(moves ? {} : { BEEDAZZLE_FOREGROUND_MOVES: '0' }) }), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
      catch (e) { unavailable(e.message); return; }
      child = mine;
      let out = '', err = '';
      mine.stdout.setEncoding?.('utf8');
      mine.stdout.on('data', chunk => {
        out += chunk;
        for (let i; (i = out.indexOf('\n')) >= 0;) { const row = parseForegroundLine(out.slice(0, i)); out = out.slice(i + 1); if (row) handle(row).catch(() => {}); }
        if (out.length > 1 << 20) out = '';
      });
      mine.stderr?.on('data', chunk => { err = (err + chunk).slice(-2000); });
      mine.stdin?.on?.('error', () => {});
      mine.on('error', e => exited(mine, null, e.message));
      mine.on('exit', code => exited(mine, code, err));
    }
    start();
    // Ending its input ends the helper (it is never killed); it also ends when BeeDazzle does.
    return () => {
      stopped = true;
      const mine = child;
      child = null;
      try { mine?.stdin?.end(); } catch {}
    };
  }
  // One look, with a helper of its own (tests; the shell watches instead).
  function foreground({ toDip, timeout = 30000 } = {}) {
    return new Promise(resolve => {
      let done = false, stop = null;
      const finish = target => { if (done) return; done = true; resolve(target); Promise.resolve().then(() => stop?.()); };
      stop = watchForeground((target, why) => { if (why !== 'restarting') finish(target); }, { toDip });
      sleep(timeout).then(() => finish(null));
    });
  }

  return {
    os: 'windows',
    label: 'Windows',
    downloads: { ...DOWNLOADS },
    dataDir: () => defaultDataDir({ platform: 'win32', env, home }),

    // Claude Code's native installer puts claude.exe in %USERPROFILE%\.local\bin; npm global
    // installs (Codex, older Claude Code) put .cmd shims in %APPDATA%\npm, and those shims need
    // node.exe, which the official installer puts in %ProgramFiles%\nodejs.
    async agentPath() {
      const candidates = [win.join(home, '.local', 'bin'), win.join(appData(), 'npm'), win.join(programFiles()[0], 'nodejs'), win.join(localAppData(), 'Programs', 'nodejs')];
      if (env.NVM_SYMLINK && win.isAbsolute(env.NVM_SYMLINK)) candidates.push(env.NVM_SYMLINK);
      const found = [];
      for (const c of candidates) if (!found.some(f => f.toLowerCase() === c.toLowerCase()) && await exists(c)) found.push(c);
      return found;
    },

    async inventory(apps = Object.keys(APPS)) {
      return Promise.all((Array.isArray(apps) ? apps : []).map(async app => {
        if (!Object.hasOwn(APPS, app) && !isAppId(app)) return { app, installed: false, path: '', pid: 0 };
        const install = isAppId(app) ? await locate(app).catch(() => null) : await locate(app);
        if (!install) { cache.delete(app); return { app, installed: false, path: '', pid: 0 }; }
        const main = await running(app, install), game = isAppId(app) ? await gameOf(install) : null;
        return { app, installed: true, path: install.root, pid: main?.ProcessId || 0, ...(game ? { refused: game.message } : {}) };
      }));
    },

    async launch({ app, expectedPID = 0, port } = {}) {
      spec(app);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid debugging port.');
      const install = await locate(app);
      if (!install) throw new Error('Install the app first, then refresh BeeDazzle.');
      const { name, image } = install;
      if (!install.engine) throw notEngine(name);
      const game = isAppId(app) ? await gameOf(install) : null;
      if (game) throw new Error(game.message);
      const current = (await running(app, install))?.ProcessId || 0;
      if (current !== (Number.isInteger(expectedPID) && expectedPID > 0 ? expectedPID : 0)) throw new Error('The app restarted while connecting. Click Reconnect.');
      if (current) {
        // Without /F, taskkill posts WM_CLOSE to the process's windows: the same as clicking
        // their close button. Discord and Notion often hide to the tray instead of quitting.
        try { await run(system32('taskkill.exe'), ['/PID', String(current)], { windowsHide: true, timeout: 5000 }); } catch {}
        const deadline = now() + QUIT_WAIT;
        while (await alive(current, image)) {
          if (now() >= deadline) throw new Error(TRAY(name));
          await sleep(250);
        }
      }
      // The real installed exe (or the shortcut's target and arguments) with its normal profile,
      // plus only the two debugging flags.
      const { file, args, cwd } = command(install, debugFlags(port));
      await start(file, args, { cwd, env: appEnv() });
      cache.delete(app);
      const deadline = now() + START_WAIT;
      for (;;) {
        const main = pickMain(await processes(learned.get(app) || image).catch(() => []), install.root, port) || (isAppId(app) ? await listener(app, install, port) : null);
        if (main) {
          const result = { pid: main.ProcessId, path: install.root };
          // CEF uses its verified web origin. Only Electron ships a renderer resources directory.
          if (install.engine !== 'chromium') result.resources = win.join(win.dirname(main.ExecutablePath), 'resources') + '\\';
          return result;
        }
        if (now() >= deadline) throw new Error(`${name} did not start with the connection enabled. If it is updating, wait for it to finish, then click Reconnect.`);
        await sleep(500);
      }
    },

    async focus(app) {
      spec(app);
      const install = await locate(app);
      if (!install) throw new Error('Install the app first.');
      const { file, args, cwd } = command(install);
      const main = await running(app, install).catch(() => null);
      if (main) {
        try { if (/true/i.test(await ps(PS_ACTIVATE, { BEEDAZZLE_PID: String(main.ProcessId) }, 10000))) return; } catch {}
        // Hidden in the tray: starting the exe again hands over to the running instance, which
        // shows its window (Electron's single-instance lock), then exits.
        await start(file, args, { cwd, env: appEnv() }).catch(() => {});
        return;
      }
      try { await start(file, args, { cwd, env: appEnv() }); }
      catch { throw new Error(`${install.name} could not start. Open it from the Start menu.`); }
    },

    // An engine-less app's own windows: their list, or one as a PNG (the native engine's
    // screenshot_app). Only for the process this adapter identifies as the app, which the caller
    // names as `pid` so a restart in between is noticed.
    async capture(app, { pid = 0, window = '', list = false } = {}) {
      spec(app);
      const install = await locate(app);
      if (!install) throw new Error('Install the app first.');
      if (install.engine || !isAppId(app)) throw new Error('This app has a web frontend: its screenshots come from there.');
      const main = await running(app, install).catch(() => null);
      if (!main || main.unverified) throw new Error(`Open ${install.name} first.`);
      if (main.ProcessId !== pid) throw new Error(`${install.name} restarted. Try again.`);
      return inspector.capture(pid, { window, list });
    },

    watchForeground,
    foreground,

    // `fresh`: the native engine is about to attach, so a running process is looked at again.
    async metadata(app, { fresh = false } = {}) {
      spec(app);
      const install = await locate(app);
      if (!install) throw new Error('Install the app first.');
      const main = await running(app, install).catch(() => null);
      const executable = main?.ExecutablePath || install.exe;
      const folder = (app === 'discord' || install.squirrel) && /^app-(\d+(?:\.\d+)*)$/i.exec(win.basename(win.dirname(executable)));
      const value = folder ? folder[1] : await version(install);
      const meta = {
        bundleID: app, name: install.name, path: install.root, executable, version: value, build: value, runtime: runtimeOf(install.engine),
        ...(isAppId(app) ? { engine: install.engine } : {}), pid: main?.ProcessId || 0, startedAt: main?.CreationDate || 0,
        accessibility: false, accessibilityClient: { granted: false, message: 'Accessibility mappings are only available on macOS. Use the app’s web frontend engine on Windows.' },
      };
      if (install.engine || !isAppId(app)) return meta;
      // No engine: what the native engine found. A process it could not confirm is not reported.
      const found = await inspector.describe({ name: install.name, exe: executable, pid: meta.pid, startedAt: meta.startedAt, unverified: !!main?.unverified, ...(install.stub ? { stub: true } : {}) }, { fresh });
      if (main?.unverified && found.native?.refusal?.code === 'identity') Object.assign(meta, { pid: 0, startedAt: 0 });
      return { ...meta, ...found };
    },

    // Every app in the Start menu: [{ id, name, icon, engine, path, running }] by name. The list
    // and icons come from one PowerShell run and are kept until `refresh`; `running` (whether a
    // process with the app's exe name runs) is looked up on every call.
    async listApps({ refresh = false } = {}) {
      const apps = await catalogue({ icons: true, refresh });
      let images = null;
      try { images = tasklistImages(await tasklist(null)); } catch {}
      const items = [];
      for (const app of Object.keys(APPS)) {
        if (apps.has(app)) continue;
        const install = await locate(app); // installed, without a Start menu shortcut
        if (install) items.push({ id: app, name: install.name, icon: null, engine: 'electron', path: install.root, running: !!images?.has(install.image.toLowerCase()) });
      }
      const rows = await mapLimit([...apps], 8, async ([id, item]) => {
        const install = await locate(id);
        if (!install) return null;
        const native = isAppId(id) ? await nativeRow({ ...item, exe: install.exe }) : null, game = isAppId(id) ? await gameOf({ ...item, exe: install.exe }) : null;
        return { id, name: item.name, icon: item.icon, engine: item.engine, path: install.root, running: !!images?.has(install.image.toLowerCase()), ...(native ? { native } : {}), ...(game ? { refused: game.message } : {}) };
      });
      items.push(...rows.filter(Boolean));
      return items.sort(byName);
    },
    async preview({ data, mime } = {}) {
      if (typeof data !== 'string' || data.length > 14 * 1024 * 1024) throw new Error('Invalid attachment data.');
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('Invalid attachment data.');
      if (mime === 'application/pdf') throw new Error('PDF text preview is not available on Windows yet. Attach the text or an image of the page.');
      if (typeof mime !== 'string' || !mime.startsWith('image/')) throw new Error('This image could not be previewed.');
      const size = mime === 'image/png' && pngSize(bytes);
      if (size && size.width > 0 && size.height > 0 && Math.max(size.width, size.height) <= MAX_PREVIEW) return { image: data, ...size };
      const folder = await fs.mkdtemp(win.join(tmpdir(), 'beedazzle-preview-'));
      try {
        const input = win.join(folder, 'input'), output = win.join(folder, 'preview.png');
        await fs.writeFile(input, bytes, { mode: 0o600, flag: 'wx' });
        try {
          await ps(await shipped('windows-preview.ps1'), { BEEDAZZLE_INPUT: input, BEEDAZZLE_OUTPUT: output, BEEDAZZLE_MAX: String(MAX_PREVIEW) }, 30000);
        } catch (e) {
          if (e.code === 3 && mime === 'image/heic') throw new Error('Windows can’t read this HEIC photo. Install HEIF Image Extensions from the Microsoft Store, or attach it as JPEG or PNG.');
          throw new Error('This image could not be previewed.');
        }
        const png = await fs.readFile(output);
        const out = pngSize(png);
        if (!out || !out.width || !out.height || Math.max(out.width, out.height) > MAX_PREVIEW) throw new Error('Image preview could not be created.');
        return { image: png.toString('base64'), ...out };
      } finally {
        await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
      }
    },

    autostart: {
      enabled: () => exists(startupLink()),
      async set(on, { command, args = [], icon } = {}) {
        const link = startupLink();
        if (!on) { await fs.rm(link, { force: true }); return; }
        if (typeof command !== 'string' || !win.isAbsolute(command) || !Array.isArray(args)) throw new Error('Invalid startup command.');
        const ico = typeof icon === 'string' && /\.ico$/i.test(icon) && win.isAbsolute(icon) ? icon : win.join(bundleDir, 'beedazzle.ico');
        // Values go through the environment, so the quotes in the Arguments string survive as they are.
        await ps(await shipped('windows-shortcut.ps1'), { BEEDAZZLE_LINK: link, BEEDAZZLE_TARGET: command, BEEDAZZLE_ARGUMENTS: args.map(quoteWindowsArg).join(' '), BEEDAZZLE_DIRECTORY: bundleDir, BEEDAZZLE_ICON: await exists(ico) ? ico : '' });
      },
    },

    // The URL carries the window's token: it is never logged.
    async openWindow(url) {
      const u = new URL(url);
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Invalid window address.');
      const browser = await chrome() || await edge();
      if (browser) { await start(browser, ['--app=' + u.href]); return; }
      await openLink(u.href);
    },
    async openExternal(url) {
      let u; try { u = new URL(url); } catch { throw new Error('Only https links can be opened.'); }
      if (u.protocol !== 'https:') throw new Error('Only https links can be opened.');
      await openLink(u.href);
    },
    async reveal(folder) {
      if (typeof folder !== 'string' || !win.isAbsolute(folder)) throw new Error('Invalid folder.');
      await start(explorer(), [win.resolve(folder)]);
    },
    // The extension's store page: it installs only in Chrome, whatever the default browser is.
    async openInChrome(url) {
      let u; try { u = new URL(url); } catch { throw new Error('Only https links can be opened.'); }
      if (u.protocol !== 'https:') throw new Error('Only https links can be opened.');
      const browser = await chrome();
      if (!browser) throw new Error('Install Google Chrome to add the BeeDazzle extension, then try again.');
      await start(browser, [u.href]);
    },
  };
}
