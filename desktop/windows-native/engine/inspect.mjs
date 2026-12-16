// Discovery for the native engine, used by the Windows adapter (host/windows.mjs): for an app with
// no Electron or Chromium engine, which framework it is built with, its architecture, whether it
// runs above BeeDazzle (elevated), which UI kits apply, and whether the engine refuses it. Reads the
// program file (pe.mjs) and its folder, and runs probe.ps1 once per running process (cached by pid
// and start time) and once for BeeDazzle itself. Nothing here attaches to or changes a process.
// Importing this module does no I/O; every system call goes through an option.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readPe, fileReader } from './pe.mjs';
import { frameworkOf, refusal, antiCheatIn, elevatedOf, FRAMEWORK_NOTES, ANTI_CHEAT_SERVICES } from './policy.mjs';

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
    const folder = win.dirname(exe), listed = await names(folder);
    // A .NET (Core) program: the managed code is <name>.dll beside the small launcher.
    const stem = win.basename(exe).replace(/\.exe$/i, '');
    let references = pe.references;
    if (!pe.clr && listed.some(n => n.toLowerCase() === `${stem}.runtimeconfig.json`.toLowerCase())) {
      const dll = win.join(folder, stem + '.dll');
      try { const h = await fs.open(dll, 'r'); try { references = (await readPe(fileReader(h))).references; } finally { await h.close(); } } catch {}
    }
    // Anti-cheat often sits a few folders up (an Unreal game's exe is in Game\Binaries\Win64).
    const above = [];
    let dir = folder;
    for (let i = 0; i < 3; i++) {
      const parent = win.dirname(dir);
      if (parent === dir || /^[a-z]:\\?$/i.test(parent) || /\\(program files( \(x86\))?|windowsapps|users|steamapps\\common)$/i.test(parent)) break;
      above.push(...(await names(parent)).filter(n => antiCheatIn([n])));
      dir = parent;
    }
    // A Java app with its own runtime (jpackage, launch4j…) loads jvm.dll only from that runtime.
    const markers = [];
    for (const jvm of ['runtime\\bin\\server\\jvm.dll', 'runtime\\bin\\client\\jvm.dll', 'jre\\bin\\server\\jvm.dll', 'jre\\bin\\client\\jvm.dll']) {
      if (await exists(win.join(folder, jvm))) { markers.push('jvm.dll'); break; }
    }
    const value = { ...pe, references, markers, folder: listed.filter(n => /\.(dll|bpl|sys|exe)$/i.test(n) || antiCheatIn([n])), above };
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

  // Everything discover_app and the app list report for one engine-less app.
  //   app: { name, exe, pid, startedAt }   (pid 0: not running)
  async function describe(app, { fresh = false } = {}) {
    if (!await available()) return { runtime: 'native', native: { available: false, reason: 'This copy of BeeDazzle has no native engine. Install the latest BeeDazzle from beedazzle.app.' } };
    const info = await program(app.exe);
    const running = Number.isInteger(app.pid) && app.pid > 0;
    let seen = null, probeError = null;
    try { seen = running ? await processInfo(app.pid, app.startedAt, { fresh, antiCheat: true }) : { self: await selfInfo() }; }
    catch (e) { probeError = e.message; }
    const loaded = seen?.target?.modules || null;
    const moduleNames = [...new Set([...(loaded || info.folder.filter(n => /\.(dll|bpl)$/i.test(n))), ...info.imports, ...info.delayImports, ...(info.markers || [])])];
    const { framework, evidence } = frameworkOf({ names: moduleNames, references: info.references, rcdata: info.rcdata, exe: app.exe });
    let refused = refusal({ app: { name: app.name, exe: app.exe, arch: info.arch, framework, level: info.level }, place: { systemRoot, bundleDir }, seen: { names: moduleNames, files: [...info.folder, ...info.above] }, probe: seen });
    // A process whose program file CIM could not read (one above BeeDazzle) is this app only if
    // Windows names the same file; without that, nothing is attached to it.
    const image = seen?.target?.path;
    if (running && app.unverified && !refused && !(image && image.toLowerCase() === app.exe.toLowerCase())) refused = { code: 'identity', message: `BeeDazzle couldn’t confirm that the running ${app.name} is the one installed here, so it didn’t connect to it.` };
    if (running && !refused && probeError && framework === 'game') refused = { code: 'anti_cheat', message: `BeeDazzle couldn’t check ${app.name} for anti-cheat, so it doesn’t change it.` };
    kits ??= await loadKits();
    let kitNames = [];
    try { kitNames = [...(kits?.kitsFor?.(moduleNames) || [])]; } catch {}
    return {
      runtime: 'native', framework, evidence, arch: info.arch, elevated: running ? elevatedOf(seen) : info.level === 'requireAdministrator', kits: kitNames,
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

  return { available, describe, program, processInfo, selfInfo, capture, fridaDir };
}
