import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn as spawnChild } from 'node:child_process';
import { promisify } from 'node:util';
import { defaultDataDir } from '../paths.mjs';
import { procOwnsListener } from '../listeners.mjs';
import { isAppId, assignIds, slug, byName, debugFlags, runtimeOf, notEngine, mapLimit } from './apps.mjs';
import { createLinuxApps, parseDesktopEntry, rewriteEntry, execWithFlags } from './linux-apps.mjs';
import { gameRefusal, gameEngineIn } from '../games.mjs';
import { connectX11, followForeground } from './linux-x11.mjs';

// The Linux adapter for desktop/host/host.mjs (contract: PLATFORMS.md). Discord ships official
// Linux builds (deb, rpm, tar, Snap, Flatpak); Notion has no official Linux app, so it is reported
// as not installed rather than guessed from unofficial wrappers. Every other app the desktop's menu
// shows is `app:<slug>` (listApps, linux-apps.mjs); those built on Electron or Chromium can be
// relaunched with a DevTools port through their own launcher, the same way as Discord.

const execFileP = promisify(execFile);
const SIZE = 1536, PDF_PAGES = 200, PDF_CHARS = 200000;
const QUIT_WAIT = 10000, START_WAIT = 15000;
const FLATPAK_DISCORD = 'com.discordapp.Discord';
const CHROMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser', 'microsoft-edge', 'microsoft-edge-stable', 'vivaldi'];

export const fail = text => Object.assign(new Error(text), { expected: true });

// Desktop Entry Exec quoting: quote every argument, escape " ` $ \ inside, double %, then apply
// the string-level backslash escaping that the spec applies before unquoting.
// https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html
export function desktopExec(argv) {
  return argv.map(a => {
    if (/[\n\r\0]/.test(a)) throw new Error('Unsupported character in a launcher path.');
    const quoted = '"' + a.replace(/[\\"`$]/g, c => '\\' + c).replace(/%/g, '%%') + '"';
    return quoted.replace(/\\/g, '\\\\');
  }).join(' ');
}

export function pngSize(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function createAdapter({
  env = process.env, home = os.homedir(), fs = fsp, run = (file, args, opts) => execFileP(file, args, opts),
  spawn = spawnChild, kill = (pid, signal) => process.kill(pid, signal), now = Date.now,
  sleep = ms => new Promise(r => setTimeout(r, ms)), proc = '/proc', tmp = os.tmpdir(), installs: findInstalls,
  snapRoot = '/snap', flatpakRoots, snapdDesktop = '/var/lib/snapd/desktop', iconTheme,
  pid: selfPid = process.pid, x11 = connectX11, log = line => process.stderr.write(`BeeDazzle ${line}\n`),
} = {}) {
  const exists = p => fs.access(p).then(() => true, () => false);
  const which = async name => {
    for (const dir of (env.PATH || '').split(':').filter(d => path.isAbsolute(d))) {
      const candidate = path.join(dir, name);
      try { await fs.access(candidate, fsp.constants?.X_OK ?? 1); return candidate; } catch {}
    }
    return null;
  };
  const launchDetached = (file, args, extra = {}) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', env, ...extra });
    child.on?.('error', () => {});
    child.unref?.();
    return child;
  };
  // An app starts as it would from the desktop: without the Node/Electron variables BeeDazzle's
  // own process may carry (ELECTRON_RUN_AS_NODE would turn an Electron app into plain Node).
  const appEnv = () => { const e = { ...env }; delete e.ELECTRON_RUN_AS_NODE; delete e.NODE_OPTIONS; return e; };
  const launchApp = (argv, cwd) => launchDetached(argv[0], argv.slice(1), { env: appEnv(), ...(cwd ? { cwd } : {}) });

  // Each supported install: `id` is the stable path installed.mjs compares, `command` starts it,
  // `owns(exe, pid)` says whether a running executable belongs to it, `needle` is a string its
  // command line always contains (a cheap first filter for the 2 s poll).
  async function discordInstalls() {
    const found = [];
    const discord = { name: 'Discord', engine: 'electron', needle: 'Discord' };
    for (const dir of ['/usr/share/discord', '/opt/discord', '/opt/Discord', '/usr/lib/discord', path.join(home, '.local/share/discord'), path.join(home, 'Discord')]) {
      const exe = path.join(dir, 'Discord');
      if (await exists(exe)) found.push({ ...discord, kind: 'native', id: exe, command: [exe], resources: path.join(dir, 'resources'), owns: async p => p === exe });
    }
    if (await exists('/snap/bin/discord')) {
      found.push({ ...discord, kind: 'snap', snap: 'discord', id: '/snap/bin/discord', command: ['/snap/bin/discord'], resources: '/snap/discord/current/usr/share/discord/resources',
        owns: async p => /^\/snap\/discord\/[^/]+\/usr\/share\/discord\/Discord$/.test(p) });
    }
    for (const base of [path.join(home, '.local/share/flatpak'), '/var/lib/flatpak']) {
      const app = path.join(base, 'app', FLATPAK_DISCORD);
      if (!await exists(app)) continue;
      found.push({ ...discord, kind: 'flatpak', flatpak: FLATPAK_DISCORD, id: app, command: ['flatpak', 'run', FLATPAK_DISCORD], resources: path.join(app, 'current/active/files/discord/resources'),
        owns: async (p, pid) => p === '/app/discord/Discord' && (await fs.readFile(`${proc}/${pid}/root/.flatpak-info`, 'utf8').catch(() => '')).includes(`name=${FLATPAK_DISCORD}`) });
      break;
    }
    return found;
  }
  // Tests (and only tests) pass `installs` to describe fake installs.
  const installs = findInstalls || (async app => app === 'discord' ? discordInstalls() : []);

  // One pass over /proc: every browser process (no --type= switch) with its real executable,
  // only those whose command line contains `needle` when one is given. Chromium rewrites its
  // process title, so /proc/<pid>/cmdline is often one space-joined string rather than
  // NUL-separated arguments: switches are matched on the joined text, and identity comes from the
  // exe link, never from the command line. Called every 2 s, so it reads cmdline first and
  // resolves exe only for the candidates.
  let sandboxes = new Map();
  async function processes(needle = 'Discord') {
    const out = [];
    sandboxes = new Map();
    let entries = [];
    try { entries = await fs.readdir(proc); } catch { return out; }
    for (const name of entries) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      let raw;
      try { raw = await fs.readFile(`${proc}/${pid}/cmdline`, 'utf8'); } catch { continue; }
      if (!raw || (needle && !raw.includes(needle))) continue;
      const cmdline = raw.split('\0').filter(Boolean).join(' ');
      if (/(^|\s)--type=/.test(cmdline)) continue;
      const exe = await fs.readlink(`${proc}/${pid}/exe`).catch(() => '');
      if (exe) out.push({ pid, exe: exe.replace(/ \(deleted\)$/, ''), cmdline });
    }
    return out;
  }
  // The flatpak app a process runs in (its sandbox's /.flatpak-info), remembered for one pass.
  function flatpakName(pid) {
    if (!sandboxes.has(pid)) sandboxes.set(pid, fs.readFile(`${proc}/${pid}/root/.flatpak-info`, 'utf8').then(t => /^name=(.+)$/m.exec(t)?.[1]?.trim() || null, () => null));
    return sandboxes.get(pid);
  }
  const hasSwitch = (p, value) => new RegExp(`(^|\\s)${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(p.cmdline);
  async function parentPid(pid) {
    try { const stat = await fs.readFile(`${proc}/${pid}/stat`, 'utf8'); return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) || 0; } catch { return 0; }
  }
  // The install's main process: of its processes without --type=, the one whose parent is not
  // one of them (a launcher it forked from, a helper it started), then the oldest.
  async function mainProcess(install, filter = () => true, list) {
    const owned = [];
    for (const p of list || await processes(install.needle ?? null)) if (filter(p) && await install.owns(p.exe, p.pid)) owned.push(p);
    if (owned.length < 2) return owned[0] || null;
    const pids = new Set(owned.map(p => p.pid));
    const info = await Promise.all(owned.map(async p => ({ p, parent: await parentPid(p.pid), start: await startTime(p.pid) })));
    const roots = info.filter(x => !pids.has(x.parent));
    return (roots.length ? roots : info).sort((a, b) => a.start - b.start || a.p.pid - b.p.pid)[0].p;
  }
  // After a relaunch, when the command line no longer shows the port (a launcher that rewrote
  // it): the app's process that owns the loopback listener on it. An exe that BeeDazzle did not
  // expect but that started with exactly this port and listens on it is remembered as the app's.
  async function listening(install, list, port) {
    const owns = p => procOwnsListener(p.pid, port, { proc, readFile: fs.readFile, readdir: fs.readdir, readlink: fs.readlink });
    for (const p of list) if (await install.owns(p.exe, p.pid) && await owns(p)) return p;
    if (!install.learn) return null;
    for (const p of list) if (hasSwitch(p, `--remote-debugging-port=${port}`) && await owns(p)) { install.learn(p.exe); return p; }
    return null;
  }

  // ---- every other app (app:<slug>) ----
  const appList = createLinuxApps({ fs, env, home, which, run, tmp, snapRoot, flatpakRoots, snapdDesktop, theme: iconTheme, flatpakName });
  const learned = new Map(), NONE = new Set();
  let catalog = null, scanning = null;
  // The scanned list: `generic` maps app:<slug> to its install record (linux-apps.mjs), `mapped`
  // holds the desktop entries that turned out to be Discord or Notion. Kept until a refresh.
  function catalogue(refresh = false) {
    if (catalog && !refresh) return Promise.resolve(catalog);
    scanning ||= (async () => {
      const records = await appList.scan(r => learned.get(r.app) || NONE);
      const knownInstalls = await Promise.all(['discord', 'notion'].map(async app => [app, await installs(app)]));
      const mapped = new Map(), kept = [], seen = new Set();
      for (const r of records) {
        let app = null, matched = null;
        for (const [k, list] of knownInstalls) for (const inst of list) {
          if (app) break;
          if ((r.kind === 'snap' && inst.snap && r.snap === inst.snap) || (r.kind === 'flatpak' && inst.flatpak && r.flatpak === inst.flatpak) || r.id === inst.id
            || (r.binary && await inst.owns(r.binary, 0).catch(() => false))) { app = k; matched = inst.id; }
        }
        if (app) { if (!mapped.has(app)) mapped.set(app, Object.assign(r, { installId: matched })); continue; }
        // BeeDazzle itself, and a second entry for the same app under the same name.
        const key = r.name.toLowerCase() + '\0' + r.id;
        if (r.name === 'BeeDazzle' || seen.has(key)) continue;
        seen.add(key); kept.push(r);
      }
      assignIds(kept, r => slug(r.base));
      for (const r of kept) Object.assign(r, { needle: null, learn: exe => { if (!learned.has(r.app)) learned.set(r.app, new Set()); learned.get(r.app).add(exe); } });
      catalog = { generic: new Map(kept.map(r => [r.app, r])), mapped };
      return catalog;
    })().finally(() => { scanning = null; });
    return scanning;
  }
  // Discord's menu entry, when it starts the same install: BeeDazzle starts the app with its command,
  // so a wrapper the user put there (a script adding GPU flags, say) still runs, and the desktop
  // tracks the window as that entry's app.
  async function entryFor(app, install) {
    if (isAppId(app)) return null;
    const r = (await catalogue()).mapped.get(app);
    return r && !r.shell && r.installId === install.id ? r : null;
  }
  async function installsOf(app) {
    if (!isAppId(app)) return installs(app);
    const r = (await catalogue()).generic.get(app);
    return r && await exists(r.check) ? [r] : [];
  }

  async function located(app, list) {
    const all = await installsOf(app);
    if (!all.length) return null;
    // Prefer the copy that is running, then the first found in the order above.
    for (const install of all) { const running = await mainProcess(install, undefined, list); if (running) return { install, running }; }
    return { install: all[0], running: null };
  }
  async function startTime(pid) {
    try {
      const stat = await fs.readFile(`${proc}/${pid}/stat`, 'utf8');
      const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
      const boot = Number(/^btime (\d+)$/m.exec(await fs.readFile(`${proc}/stat`, 'utf8'))?.[1]);
      return Number.isFinite(ticks) && boot ? boot * 1000 + Math.round(ticks * 10) : 0; // USER_HZ is 100 on Linux
    } catch { return 0; }
  }
  const alive = async (pid, started) => (await startTime(pid)) === started && started !== 0;
  const name = (app, install) => install?.name || (app === 'discord' ? 'Discord' : app === 'notion' ? 'Notion' : 'The app');
  const known = app => app === 'discord' || app === 'notion' || isAppId(app);
  // An app:<slug> with a web engine that is a game, a game launcher or has anti-cheat (games.mjs,
  // from its program, its flatpak or snap and the files beside its engine): listed as refused and
  // never started with a debugging port. Looked at once per scan of the menu.
  function gameOf(r) {
    if (!r?.engine || !isAppId(r.app)) return Promise.resolve(null);
    r.refusal ||= (async () => {
      const files = r.engineDir ? (await fs.readdir(r.engineDir).catch(() => [])).map(String) : [];
      return gameRefusal({ name: r.name, exe: r.binary || r.id, names: files, files, identity: r.flatpak || r.snap || '', framework: gameEngineIn(files) ? 'game' : '' });
    })();
    return r.refusal;
  }

  // ---- kept launchers: the app's menu and login entries open it with its debugging port ----
  // A system entry gets a copy in the user's applications folder (same desktop id, so it shadows
  // the system one) that names it in X-BeeDazzle-From and is rebuilt from it each time; an entry
  // already in the user's folders is changed in place and its original kept in BeeDazzle's data
  // folder. Every changed file says which app and port in X-BeeDazzle-App and X-BeeDazzle-Port.
  const xdgHome = (value, fallback) => path.resolve(value && path.isAbsolute(value) ? value : path.join(home, fallback));
  const userApps = () => path.join(xdgHome(env.XDG_DATA_HOME, '.local/share'), 'applications');
  const autostartDir = () => path.join(xdgHome(env.XDG_CONFIG_HOME, '.config'), 'autostart');
  const backupOf = file => path.join(defaultDataDir({ platform: 'linux', env, home }), 'launchers', path.basename(path.dirname(file)) + '-' + path.basename(file));
  async function readSmall(file) { try { const st = await fs.stat(file); return st.isFile() && st.size <= 256 * 1024 ? await fs.readFile(file, 'utf8') : null; } catch { return null; } }
  async function writeFile(file, text) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file + '.beedazzle-tmp', text, { mode: 0o644 }); await fs.rename(file + '.beedazzle-tmp', file);
  }
  const marksOf = text => { const e = parseDesktopEntry(text || ''); return { app: e['X-BeeDazzle-App'] || null, port: Number(e['X-BeeDazzle-Port']) || 0, from: e['X-BeeDazzle-From'] || null }; };
  // The files BeeDazzle changed for `app`, in the two folders it writes to.
  async function keptFiles(app) {
    const out = [];
    for (const dir of [userApps(), autostartDir()]) {
      for (const name of await fs.readdir(dir).catch(() => [])) {
        if (!name.endsWith('.desktop')) continue;
        const file = path.join(dir, name), text = await readSmall(file);
        if (text?.includes('X-BeeDazzle-App=') && marksOf(text).app === app) out.push({ file, text });
      }
    }
    return out;
  }
  // `file` (as the record `r` read it) rewritten at `target` with the flags after r.program.
  async function keepEntry(app, r, file, target, port) {
    const current = await readSmall(file);
    if (current == null) return false;
    const marks = marksOf(current);
    let source = current, from = null;
    if (marks.port && marks.from) { from = marks.from; source = await readSmall(from); }
    else if (marks.port) source = await readSmall(backupOf(target));
    else if (path.resolve(file) === target) await writeFile(backupOf(target), current); // the user's own entry: keep the original
    else from = file;
    if (source == null) { if (marks.port) await forgetEntry(target, current); return false; } // what it was made from is gone
    const next = rewriteEntry(source, v => execWithFlags(v, r.program, debugFlags(port)), { App: app, Port: port, ...(from ? { From: from } : {}) });
    if (next == null) return false;
    if (next !== await readSmall(target)) await writeFile(target, next);
    return true;
  }
  async function forgetEntry(file, text) {
    const { from } = marksOf(text), backup = backupOf(file);
    const original = from ? null : await readSmall(backup);
    if (original != null) await writeFile(file, original); else await fs.rm(file, { force: true });
    await fs.rm(backup, { force: true });
  }
  const launcher = {
    // Returns { kept: [files] }: the menu entry and login entries now carrying the port.
    async keep({ app, port } = {}) {
      if (!known(app) || !Number.isInteger(port) || port < 1024 || port > 65535) throw fail('Unknown app or port.');
      const { generic, mapped } = await catalogue();
      const r = isAppId(app) ? generic.get(app) : mapped.get(app);
      const game = isAppId(app) ? await gameOf(r) : null;
      if (game) throw fail(game.message);
      const kept = [];
      if (r && !r.shell && r.desktopId) {
        const target = path.join(userApps(), r.desktopId);
        if (await keepEntry(app, r, r.file, target, port)) kept.push(target);
      }
      // Login entries (~/.config/autostart) that start the same install, changed in place.
      const ids = new Set([r?.id, ...(await installsOf(app)).map(i => i.id)].filter(Boolean));
      for (const name of await fs.readdir(autostartDir()).catch(() => [])) {
        if (!name.endsWith('.desktop') || name === 'beedazzle.desktop') continue;
        const file = path.join(autostartDir(), name), owner = marksOf(await readSmall(file)).app;
        if (owner && owner !== app) continue; // kept for another entry of the same program
        const a = await appList.read(file);
        if (a && !a.shell && ids.has(a.id) && await keepEntry(app, a, file, file, port)) kept.push(file);
      }
      catalog = null; // the menu entry may be a new file: read the list again
      return { kept };
    },
    // Puts back every entry BeeDazzle changed for the app.
    async forget({ app } = {}) {
      if (!known(app)) throw fail('Unknown app.');
      const files = await keptFiles(app);
      for (const { file, text } of files) await forgetEntry(file, text);
      catalog = null;
      return { restored: files.map(f => f.file) };
    },
  };

  // ---- the window in front, for the side bee (PLATFORMS.md, "The foreground") ----
  // Whose window a process's is: the listed app whose main process it is, or whose child it is (its
  // parents are walked up as inventory would find the app), BeeDazzle itself, or nobody.
  async function ownerOf(pid) {
    const { generic, mapped } = await catalogue();
    const known = [];
    for (const app of ['discord', 'notion']) for (const inst of await installs(app)) known.push([app, inst, mapped.get(app)?.name || name(app)]);
    for (const r of generic.values()) known.push([r.app, r, r.name]);
    for (let p = pid, depth = 0; p > 1 && depth < 8; depth++, p = await parentPid(p)) {
      if (p === selfPid) return { self: true };
      const exe = (await fs.readlink(`${proc}/${p}/exe`).catch(() => '')).replace(/ \(deleted\)$/, '');
      if (!exe) continue;
      for (const [app, inst, label] of known) {
        if (!await inst.owns(exe, p).catch(() => false)) continue;
        if (isAppId(app) && !await exists(inst.check)) continue;
        // Listed, but with no web engine BeeDazzle can't change it on Linux: not an app for the bee.
        if (isAppId(app) && !inst.engine) return null;
        const game = await gameOf(inst);
        return game ? { refused: game.message } : { app, name: label };
      }
    }
    return null;
  }
  const wayland = () => !!env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland';
  async function watchForeground(onChange, { toDip } = {}) {
    const desktop = (env.XDG_CURRENT_DESKTOP || '').split(':').filter(Boolean).pop() || 'this desktop';
    let x;
    try {
      if (!env.DISPLAY) throw new Error(wayland() ? 'this Wayland session has no XWayland (DISPLAY is not set)' : 'DISPLAY is not set');
      x = await x11({ env, home });
    } catch (e) {
      log(`side bee: off, no X display to follow windows on: ${e.message}.`);
      try { onChange(null, 'unavailable'); } catch {}
      return () => {};
    }
    // On Wayland only XWayland's windows can be read (BeeDazzle itself runs through XWayland so that its
    // bee can be placed at all): those are followed, and with anything else in front the bee docks.
    log(wayland()
      ? `side bee: ${desktop} on Wayland: where a window can't be read, the bee waits at the right edge of the screen and asks which app; apps that run through XWayland are followed.`
      : `side bee: X11 (${desktop}): following the window in front.`);
    return followForeground(x, { appOf: ownerOf, onChange, toDip, docked: wayland(), log });
  }

  async function chrome() { for (const c of CHROMES) { const p = await which(c); if (p) return p; } return null; }

  return {
    os: 'linux',
    label: 'Linux',
    dataDir: () => defaultDataDir({ platform: 'linux', env, home }),
    async agentPath() {
      const dirs = [path.join(home, '.local/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.bun/bin'), path.join(home, '.volta/bin'), path.join(home, '.local/share/pnpm'), '/usr/local/bin', '/snap/bin'];
      try {
        const versions = (await fs.readdir(path.join(home, '.nvm/versions/node'))).filter(v => /^v\d+\.\d+\.\d+$/.test(v))
          .sort((a, b) => b.slice(1).localeCompare(a.slice(1), 'en', { numeric: true }));
        if (versions[0]) dirs.push(path.join(home, '.nvm/versions/node', versions[0], 'bin'));
      } catch {}
      const present = [];
      for (const d of dirs) if (await exists(d)) present.push(d);
      return present;
    },
    async inventory(apps = []) {
      const ids = [...new Set(['discord', 'notion', ...apps])].sort();
      const result = [];
      let list = null; // one pass over /proc for every app:<slug>
      for (const app of ids) {
        const found = known(app) ? await located(app, isAppId(app) ? (list ||= await processes(null)) : undefined) : null;
        const game = found && await gameOf(found.install);
        result.push(found ? { app, installed: true, path: found.install.id, pid: found.running?.pid || 0, ...(game ? { refused: game.message } : {}) } : { app, installed: false, path: '', pid: 0 });
      }
      return result;
    },
    async launch({ app, expectedPID = 0, port } = {}) {
      if (!known(app) || !Number.isInteger(port) || port < 1024 || port > 65535) throw fail('Install the app first, then refresh BeeDazzle.');
      const found = await located(app);
      if (!found) throw fail(app === 'notion' ? 'Notion has no official Linux app.' : app === 'discord' ? 'Install Discord first, then refresh BeeDazzle.' : 'Install the app first, then refresh BeeDazzle.');
      const { install, running } = found;
      const label = name(app, install);
      if (isAppId(app) && !install.engine) throw notEngine(label);
      const game = await gameOf(install);
      if (game) throw fail(game.message);
      if ((running?.pid || 0) !== (expectedPID || 0)) throw fail('The app restarted while connecting. Click Reconnect.');
      if (running) {
        // SIGTERM is the normal "please quit" on Linux; Electron saves and exits on it. It is
        // never followed by SIGKILL: an app that stays open is the user's to close.
        const started = await startTime(running.pid);
        try { kill(running.pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw fail(`${label} declined to quit. Quit it yourself, then click Reconnect.`); }
        const until = now() + QUIT_WAIT;
        while (await alive(running.pid, started) && now() < until) await sleep(100);
        if (await alive(running.pid, started)) throw fail(`${label} is still open. Finish any upload or call, quit it from its tray icon, then click Reconnect. BeeDazzle never force-quits apps.`);
      }
      // Its own launcher (the desktop entry's Exec, flatpak run, the snap's command) with only
      // the two debugging flags added.
      const flag = `--remote-debugging-port=${port}`, entry = await entryFor(app, install);
      launchApp(entry ? entry.debug(port) : install.debug ? install.debug(port) : [...install.command, ...debugFlags(port)], entry ? entry.cwd : install.cwd);
      const until = now() + START_WAIT;
      while (now() < until) {
        const list = await processes(install.needle ?? null);
        const started = await mainProcess(install, p => hasSwitch(p, flag), list) || await listening(install, list, port);
        if (started) return { pid: started.pid, path: install.id, ...(isAppId(app) && install.resources ? { resources: install.resources } : {}) };
        await sleep(250);
      }
      throw fail(`${label} did not start. Open it normally and click Reconnect.`);
    },
    // `port`: an app whose launcher BeeDazzle keeps opens with it, as from its menu entry.
    async focus(app, { port } = {}) {
      const found = known(app) ? await located(app) : null;
      if (!found) throw fail(isAppId(app) ? 'Install the app first.' : `Install ${name(app)} first.`);
      if (found.running) return; // Linux desktops don't let one app raise another's window reliably.
      const install = found.install, debug = Number.isInteger(port) && port >= 1024 && port <= 65535 && (!isAppId(app) || install.engine) && !await gameOf(install);
      const run = (await entryFor(app, install)) || install;
      launchApp(debug ? (run.debug ? run.debug(port) : [...run.command, ...debugFlags(port)]) : run.start ? run.start() : run.command, run.cwd);
    },
    launcher,
    async metadata(app) {
      const found = known(app) ? await located(app) : null;
      if (!found) throw fail(isAppId(app) ? 'Install the app first, then refresh BeeDazzle.' : known(app) ? `Install ${name(app)} first.` : 'Unknown app identifier.');
      const pid = found.running?.pid || 0, install = found.install;
      if (isAppId(app)) {
        return { bundleID: app, name: install.name, path: install.id, executable: found.running?.exe || install.binary || install.command[install.program], version: install.version || 'unknown', build: 'unknown',
          runtime: runtimeOf(install.engine), engine: install.engine, pid, startedAt: pid ? await startTime(pid) : 0, processIdentitySource: 'kernel', accessibility: false,
          accessibilityClient: { granted: false, message: 'The Linux app changes apps through their web frontend. Native accessibility controls are available in the Mac app only.' } };
      }
      let version = 'unknown', build = 'unknown';
      try { const info = JSON.parse(await fs.readFile(path.join(install.resources, 'build_info.json'), 'utf8')); version = String(info.version || 'unknown'); build = String(info.releaseChannel || 'unknown'); } catch {}
      return { bundleID: app, name: name(app), path: install.id, executable: found.running?.exe || install.command[0], version, build, runtime: 'electron', pid,
        startedAt: pid ? await startTime(pid) : 0, processIdentitySource: 'kernel', accessibility: false,
        accessibilityClient: { granted: false, message: 'The Linux app changes Discord through its web frontend. Native accessibility controls are available in the Mac app only.' } };
    },
    async preview({ data, mime } = {}) {
      if (typeof data !== 'string' || data.length > 14 * 1024 * 1024) throw fail('Invalid attachment data.');
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw fail('Invalid attachment data.');
      const dir = await fs.mkdtemp(path.join(tmp, 'beedazzle-preview-'));
      try {
        const input = path.join(dir, 'input');
        await fs.writeFile(input, bytes, { mode: 0o600 });
        if (mime === 'application/pdf') {
          const pdftotext = await which('pdftotext');
          if (!pdftotext) throw fail('Reading PDFs needs pdftotext. Install poppler-utils (sudo apt install poppler-utils), then try again.');
          let pages = 0;
          const pdfinfo = await which('pdfinfo');
          if (pdfinfo) { try { pages = Number(/^Pages:\s+(\d+)/m.exec((await run(pdfinfo, [input], { timeout: 20000, maxBuffer: 1 << 20 })).stdout)?.[1]) || 0; } catch {} }
          let stdout;
          try { ({ stdout } = await run(pdftotext, ['-l', String(PDF_PAGES), '-enc', 'UTF-8', input, '-'], { timeout: 60000, maxBuffer: 64 << 20 })); }
          catch { throw fail('This PDF is unreadable or password protected.'); }
          const text = stdout.split('\f').map((page, i) => page.trim() ? `\n[Page ${i + 1}]\n${page}` : '').join('');
          return { text: text.slice(0, PDF_CHARS), pages, truncated: text.length > PDF_CHARS || pages > PDF_PAGES };
        }
        const format = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic' }[mime];
        if (!format) throw fail('Image preview is unavailable for this file type.');
        const size = format === 'png' ? pngSize(bytes) : null;
        if (size && size.width <= SIZE && size.height <= SIZE) return { image: bytes.toString('base64'), ...size };
        const output = path.join(dir, 'preview.png');
        const magick = await which('magick'), convert = magick ? null : await which('convert'), pixbuf = await which('gdk-pixbuf-thumbnailer');
        // The format prefix pins the decoder to the type already sniffed from the bytes.
        if (magick || convert) await run(magick || convert, [`${format}:${input}${format === 'gif' ? '[0]' : ''}`, '-auto-orient', '-resize', `${SIZE}x${SIZE}>`, `png:${output}`], { timeout: 30000, maxBuffer: 1 << 20 }).catch(() => { throw fail('The image could not be decoded.'); });
        else if (pixbuf) await run(pixbuf, ['-s', String(SIZE), input, output], { timeout: 30000, maxBuffer: 1 << 20 }).catch(() => { throw fail('The image could not be decoded.'); });
        else throw fail('Image previews need ImageMagick (sudo apt install imagemagick).');
        const png = await fs.readFile(output), dims = pngSize(png);
        if (!dims || dims.width > SIZE || dims.height > SIZE) throw fail('Image preview could not be created.');
        return { image: png.toString('base64'), ...dims };
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    },
    autostart: {
      file() { const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config'); return path.join(config, 'autostart', 'beedazzle.desktop'); },
      async enabled() { return exists(this.file()); },
      async set(on, { command, args = [], icon } = {}) {
        const file = this.file();
        if (!on) { await fs.rm(file, { force: true }); return; }
        if (typeof command !== 'string' || !path.isAbsolute(command)) throw new Error('Unknown BeeDazzle location.');
        await fs.mkdir(path.dirname(file), { recursive: true });
        const entry = ['[Desktop Entry]', 'Type=Application', 'Name=BeeDazzle', 'Comment=Keeps your BeeDazzle changes in your apps', `Exec=${desktopExec([command, ...args])}`,
          ...(icon ? [`Icon=${icon}`] : []), 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
        await fs.writeFile(file + '.tmp', entry, { mode: 0o644 }); await fs.rename(file + '.tmp', file);
      },
    },
    async openWindow(url) {
      const browser = await chrome();
      if (browser) launchDetached(browser, [`--app=${url}`]);
      else { const opener = await which('xdg-open'); if (!opener) throw fail('Open BeeDazzle’s address in your browser: no browser opener was found.'); launchDetached(opener, [url]); }
    },
    async openExternal(url) {
      if (!/^https:\/\//.test(String(url))) throw fail('Only web links can be opened.');
      const opener = await which('xdg-open'); if (!opener) throw fail('No browser opener was found.');
      launchDetached(opener, [url]);
    },
    async reveal(dir) {
      const opener = await which('xdg-open'); if (!opener) throw fail(`Open this folder yourself: ${dir}`);
      launchDetached(opener, [dir]);
    },
    // The extension's store page, in Chrome or Chromium (the first four names), whatever the default browser is.
    async openInChrome(url) {
      if (!/^https:\/\//.test(String(url))) throw fail('Only web links can be opened.');
      for (const c of CHROMES.slice(0, 4)) { const p = await which(c); if (p) { launchDetached(p, [url]); return; } }
      throw fail('Install Google Chrome to add the BeeDazzle extension, then try again.');
    },
    // Every app the desktop's menu shows: [{ id, name, icon, engine, path, running }] by name.
    // The list and icons are kept until `refresh`; `running` is looked up on every call.
    async listApps({ refresh = false } = {}) {
      if (refresh) appList.forget();
      const { generic, mapped } = await catalogue(refresh);
      const list = await processes(null);
      const items = [];
      for (const app of ['discord', 'notion']) {
        const found = await located(app, list);
        if (found) items.push({ id: app, name: mapped.get(app)?.name || name(app), iconKey: mapped.get(app)?.iconKey || app, engine: 'electron', path: found.install.id, running: !!found.running });
      }
      for (const r of generic.values()) {
        if (await exists(r.check)) items.push({ id: r.app, name: r.name, iconKey: r.iconKey, engine: r.engine, path: r.id, running: !!await mainProcess(r, undefined, list), refused: (await gameOf(r))?.message });
      }
      const icons = await mapLimit(items, 6, x => appList.icon(x.iconKey));
      return items.map((x, i) => ({ id: x.id, name: x.name, icon: icons[i], engine: x.engine, path: x.path, running: x.running, ...(x.refused ? { refused: x.refused } : {}) })).sort(byName);
    },
    downloads: { discord: 'https://discord.com/download', notion: null },
    watchForeground,
    // One look at the window in front, the same way the watch sees it.
    async foreground({ toDip } = {}) {
      let stop = () => {}, done;
      const first = new Promise(resolve => { done = resolve; });
      stop = await watchForeground(target => done(target), { toDip });
      const target = await first;
      stop();
      return target;
    },
  };
}
