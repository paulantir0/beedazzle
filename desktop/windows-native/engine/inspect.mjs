// Discovery for the native engine, used by the Windows adapter (host/windows.mjs): for an app with
// no Electron or Chromium engine, which framework it is built with, its architecture, whether it
// runs above BeeDazzle (elevated), which UI kits apply, and whether the engine refuses it. Reads the
// program file (pe.mjs), its folder, a packaged app's AppxManifest.xml and a .NET app's config files
// (manifests.mjs), and runs probe.ps1 once per running process (cached by pid and start time) and
// once for BeeDazzle itself. Nothing here attaches to or changes a process.
// Importing this module does no I/O; every system call goes through an option.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readPe, fileReader } from './pe.mjs';
import { frameworkOf, refusal, antiCheatIn, isGameFile, elevatedOf, FRAMEWORK_NOTES, ANTI_CHEAT_SERVICES } from './policy.mjs';
import { packageOf, dotnetOf } from './manifests.mjs';
import { gameRefusal, gameEngineIn } from '../../games.mjs';

const win = path.win32;
const here = path.dirname(fileURLToPath(import.meta.url));
const PROCESS_TTL = 30000;

// The bundled Frida: BeeDazzle\frida, beside desktop\, unless BEEDAZZLE_FRIDA_DIR names another copy.
export const fridaDirOf = ({ env = process.env, bundleDir } = {}) => env.BEEDAZZLE_FRIDA_DIR || path.join(bundleDir || path.resolve(here, '..', '..', '..'), 'frida');
export const FRIDA_BINDING = ['node_modules', 'frida', 'build', 'frida_binding.node'];

// The message of the first error PowerShell wrote to stderr (plain, or CLIXML when stderr is a pipe).
export function powershellError(stderr) {
  let lines = String(stderr).split(/\r?\n/);
  if (/^#< CLIXML/.test(stderr)) lines = [...stderr.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map(m => m[1].replace(/_x([0-9A-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')).join('').split(/\r?\n/);
  const line = lines.map(l => l.trim()).find(l => l && !/^(At |\+|CategoryInfo|FullyQualifiedErrorId|#< CLIXML|At line:)/.test(l));
  return line ? line.replace(/^[\w-]+ : /, '') : '';
}

export function createInspector(options = {}) {
  const fs = options.fs || fsp;
  const env = options.env || process.env;
  const now = options.now || Date.now;
  const ps = options.ps; // (script, env, timeout) → stdout
  const readScript = options.readScript || (name => fsp.readFile(path.join(here, name), 'utf8'));
  const systemRoot = options.systemRoot || 'C:\\Windows';
  const bundleDir = options.bundleDir || '';
  const fridaDir = options.fridaDir || fridaDirOf({ env, bundleDir });
  const loadKits = options.kits || (() => import(pathToFileURL(path.join(here, '..', 'kits', 'index.mjs')).href).catch(() => null));
  const programs = new Map(), processes = new Map();
  let self = null, script = null, kits;

  const exists = async file => { try { await fs.stat(file); return true; } catch { return false; } };
  const names = async dir => { try { return (await fs.readdir(dir)).map(String); } catch { return []; } };
  // A small text file (its first 1 MB), or null.
  async function text(file) {
    const handle = await fs.open(file, 'r').catch(() => null);
    if (!handle) return null;
    try { return (await fileReader(handle)(0, 1 << 20)).toString('utf8'); } catch { return null; } finally { await handle.close(); }
  }
  async function available() {
    if (env.BEEDAZZLE_NATIVE_ENGINE === '0') return false;
    // Unpacked, or still compressed as the download carries it (binding.mjs unpacks it on first use).
    const binding = path.join(fridaDir, ...FRIDA_BINDING);
    return await exists(binding) || exists(binding + '.br');
  }
  // The engine's PowerShell programs, read once. A failure says the script's own message.
  const scripts = new Map();
  async function run(name, extra, timeout) {
    if (!scripts.has(name)) scripts.set(name, Promise.resolve(readScript(name)).then(text => String(text).replace(/^\uFEFF/, '')).catch(e => { scripts.delete(name); throw e; }));
    let stdout;
    try { stdout = await ps(await scripts.get(name), extra, timeout); }
    catch (e) { throw new Error(powershellError(String(e.stderr || '')) || e.message); }
    const text = String(stdout).replace(/^\uFEFF/, '').trim();
    return JSON.parse(text.slice(text.indexOf('{')));
  }
  const probe = extra => run('probe.ps1', extra, 20000);

  // The program file and its folder, kept until the file changes (size or time).
  async function program(exe) {
    const stat = await fs.stat(exe).catch(() => ({ size: -1, mtimeMs: 0 }));
    const key = `${exe.toLowerCase()}|${stat.size}|${Number(stat.mtimeMs)}`;
    if (programs.get(exe.toLowerCase())?.key === key) return programs.get(exe.toLowerCase()).value;
    let pe = { arch: null, imports: [], delayImports: [], references: [], rcdata: [], level: null };
    // A program BeeDazzle may not read (some packaged apps) is described from its folder alone.
    const handle = await fs.open(exe, 'r').catch(() => null);
    if (handle) { try { pe = await readPe(fileReader(handle)); } catch {} finally { await handle.close(); } }
    // A program in the Windows folder is judged by its own imports alone: System32 holds every
    // system DLL (Windows.UI.Xaml.dll among them), and none of them says what this program uses.
    const folder = win.dirname(exe), system = exe.toLowerCase().startsWith(systemRoot.toLowerCase().replace(/\\?$/, '\\'));
    const listed = system ? [] : await names(folder), has = name => listed.find(n => n.toLowerCase() === name.toLowerCase());
    // A .NET (Core) program: the managed code is <name>.dll beside the small launcher.
    const stem = win.basename(exe).replace(/\.exe$/i, '');
    let references = pe.references;
    if (!pe.clr && has(`${stem}.runtimeconfig.json`)) {
      const dll = win.join(folder, stem + '.dll');
      try { const h = await fs.open(dll, 'r'); try { references = (await readPe(fileReader(h))).references; } finally { await h.close(); } } catch {}
    }
    const beside = async name => has(name) ? text(win.join(folder, has(name))) : null;
    const dotnet = dotnetOf({ runtimeconfig: await beside(`${stem}.runtimeconfig.json`), config: await beside(`${win.basename(exe)}.config`), clr: pe.clr, imports: pe.imports });
    // Anti-cheat and a game store's files often sit a few folders up (an Unreal game's exe is in
    // Game\Binaries\Win64), and so does a packaged app's AppxManifest.xml.
    const above = [];
    let dir = folder, root = has('AppxManifest.xml') ? folder : null;
    for (let i = 0; i < 3 && !system; i++) {
      const parent = win.dirname(dir);
      if (parent === dir || /^[a-z]:\\?$/i.test(parent) || /\\(program files( \(x86\))?|windowsapps|users|steamapps\\common)$/i.test(parent)) break;
      const list = await names(parent);
      above.push(...list.filter(n => antiCheatIn([n]) || isGameFile(n)));
      if (!root && list.some(n => /^appxmanifest\.xml$/i.test(n))) root = parent;
      dir = parent;
    }
    const manifest = root && await text(win.join(root, 'AppxManifest.xml'));
    // A Java app with its own runtime (jpackage, launch4j…) loads jvm.dll only from that runtime.
    const markers = [];
    for (const jvm of ['runtime\\bin\\server\\jvm.dll', 'runtime\\bin\\client\\jvm.dll', 'jre\\bin\\server\\jvm.dll', 'jre\\bin\\client\\jvm.dll']) {
      if (await exists(win.join(folder, jvm))) { markers.push('jvm.dll'); break; }
    }
    const value = { ...pe, references, markers, folder: listed.filter(n => /\.(dll|bpl|sys|exe)$/i.test(n) || antiCheatIn([n]) || isGameFile(n)), above,
      package: manifest ? packageOf(manifest, win.relative(root, exe)) : null, dotnet };
    programs.set(exe.toLowerCase(), { key, value });
    return value;
  }

  // BeeDazzle's own account and level never change while it runs.
  async function selfInfo() {
    self ||= probe({}).then(r => r.self || {}).catch(e => { self = null; throw e; });
    return self;
  }
  // One running process, looked at again after PROCESS_TTL when asked for a fresh look (attach).
  async function processInfo(pid, startedAt, { fresh = false, antiCheat = false } = {}) {
    const key = `${pid}|${startedAt}`, cached = processes.get(key);
    if (cached && (!fresh || now() - cached.at < PROCESS_TTL) && (!antiCheat || cached.antiCheat)) return cached.value;
    const value = await probe({ BEEDAZZLE_PID: String(pid), ...(antiCheat ? { BEEDAZZLE_ANTICHEAT: ANTI_CHEAT_SERVICES } : {}) });
    if (!self && value.self) self = Promise.resolve(value.self);
    for (const k of processes.keys()) if (k.startsWith(`${pid}|`) && k !== key) processes.delete(k);
    processes.set(key, { at: now(), antiCheat, value });
    return value;
  }

  // A packaged program's package name, from its manifest or its folder in WindowsApps.
  const identityOf = (info, exe) => info.package?.name || /\\windowsapps\\([^\\_]+)_[^\\]*\\/i.exec(exe)?.[1] || '';

  // Whether an app with a web engine (Electron, Chromium, CEF) is a game, a game launcher or has
  // anti-cheat, from its program and folder alone, before it is restarted with a debugging port:
  // null or { code, message }. Only a game engine's own libraries count as game signals here:
  // Chromium ships vulkan-1.dll and the like beside every Electron app.
  async function game({ name, exe }) {
    const info = await program(exe), names = [...info.folder, ...info.imports, ...info.delayImports];
    return gameRefusal({ name, exe, names, files: [...info.folder, ...info.above], identity: identityOf(info, exe), framework: gameEngineIn(names) ? 'game' : '' });
  }

  // Everything discover_app and the app list report for one engine-less app.
  //   app: { name, exe, pid, startedAt, unverified?, stub? }   (pid 0: not running)
  async function describe(app, { fresh = false } = {}) {
    if (!await available()) return { runtime: 'native', native: { available: false, reason: 'This copy of BeeDazzle has no native engine. Install the latest BeeDazzle from beedazzle.app.' } };
    // Windows has only a stub of it (the packaged scan says so): its program is a placeholder that
    // downloads the app (Dev Home's is a .NET Framework WPF program), so it says nothing about the app.
    if (app.stub) return { runtime: 'native', framework: null, arch: null, elevated: false, kits: [],
      native: { available: false, refusal: { code: 'stub', message: `${app.name} isn’t installed yet: Windows only has a placeholder that downloads it the first time it’s opened. Open it once, then BeeDazzle can change it.` }, modules: 'program' } };
    const info = await program(app.exe);
    const running = Number.isInteger(app.pid) && app.pid > 0;
    let seen = null, probeError = null;
    try { seen = running ? await processInfo(app.pid, app.startedAt, { fresh, antiCheat: true }) : { self: await selfInfo() }; }
    catch (e) { probeError = e.message; }
    const loaded = seen?.target?.modules || null;
    // A self-contained .NET app carries all of WPF and Windows Forms beside it: when its own
    // assembly names its UI framework, those copies say nothing.
    const named = info.references.some(r => /^(PresentationFramework|PresentationCore|System\.Windows\.Forms|Microsoft\.UI\.Xaml|Microsoft\.WinUI)$/.test(r));
    const beside = info.folder.filter(n => /\.(dll|bpl)$/i.test(n) && !(named && /^(presentation(framework|core)|system\.windows\.forms|wpfgfx_cor3)\.dll$/i.test(n)));
    const moduleNames = [...new Set([...(loaded || beside), ...info.imports, ...info.delayImports, ...(info.markers || [])])];
    const pkg = info.package;
    const { framework, evidence } = frameworkOf({ names: moduleNames, references: info.references, rcdata: info.rcdata, exe: app.exe, packages: pkg?.dependencies, uwp: pkg?.uwp });
    // AnyCPU .NET runs as x64 here (BeeDazzle for Windows is x64); a packaged program BeeDazzle may
    // not read has its package's architecture.
    const arch = info.anyCpu ? 'x64' : info.arch || pkg?.arch || null;
    const identity = identityOf(info, app.exe);
    let refused = refusal({ app: { name: app.name, exe: app.exe, arch, framework, level: info.level, identity }, place: { systemRoot, bundleDir }, seen: { names: moduleNames, files: [...info.folder, ...info.above] }, probe: seen });
    // A process whose program file CIM could not read (one above BeeDazzle) is this app only if
    // Windows names the same file; without that, nothing is attached to it.
    const image = seen?.target?.path;
    if (running && app.unverified && !refused && !(image && image.toLowerCase() === app.exe.toLowerCase())) refused = { code: 'identity', message: `BeeDazzle couldn’t confirm that the running ${app.name} is the one installed here, so it didn’t connect to it.` };
    if (running && !refused && probeError && framework === 'game') refused = { code: 'anti_cheat', message: `BeeDazzle couldn’t check ${app.name} for anti-cheat, so it doesn’t change it.` };
    kits ??= await loadKits();
    // Before it runs, also the modules its framework and .NET will load.
    const expected = loaded ? [] : [...(['xaml', 'wpf', 'winforms'].includes(framework) ? ['user32.dll'] : []), ...(framework === 'xaml' ? ['Microsoft.UI.Xaml.dll'] : []),
      ...(info.dotnet === 'core' ? ['coreclr.dll'] : info.dotnet === 'framework' ? ['clr.dll'] : [])];
    let kitNames = [];
    try { kitNames = [...(kits?.kitsFor?.([...moduleNames, ...expected]) || [])]; } catch {}
    return {
      runtime: 'native', framework, evidence, arch, ...(info.dotnet ? { dotnet: info.dotnet } : {}), elevated: running ? elevatedOf(seen) : info.level === 'requireAdministrator', kits: kitNames,
      native: { available: !refused, note: FRAMEWORK_NOTES[framework], ...(refused ? { refusal: refused } : {}), ...(probeError ? { probeError } : {}), modules: loaded ? 'process' : 'program' },
    };
  }

  // The app's own windows (capture.ps1): the list, or one of them as a PNG. pid is the process the
  // adapter identified; window an id from the list.
  async function capture(pid, { window = '', list = false, max = 1568 } = {}) {
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Open the app first.');
    if (window && !/^\d{1,20}$/.test(window)) throw new Error('That is not a window of this app. Call list_windows.');
    return run('capture.ps1', { BEEDAZZLE_PID: String(pid), BEEDAZZLE_MAX: String(max), ...(window ? { BEEDAZZLE_WINDOW: window } : {}), ...(list ? { BEEDAZZLE_LIST: '1' } : {}) }, 30000);
  }

  return { available, describe, game, program, processInfo, selfInfo, capture, fridaDir };
}
