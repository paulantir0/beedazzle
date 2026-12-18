#!/usr/bin/env node
// BeeDazzle for Linux and Windows. The Mac app is BeeDazzle.app (desktop/*.swift); this is the
// same companion in a shell made of Node and a small local web page. See PLATFORMS.md.
//
// In the app this file is Electron's main process (resources/app/main.mjs imports it) and the page
// opens in BeeDazzle's own window (window.mjs). Run with plain Node, for development and tests, the
// page opens as a Chrome app window instead.
//
//   BeeDazzle                                start, or open the window of the running copy and show its bee
//   BeeDazzle --background                   start without opening a window (login item)
//   BeeDazzle --quit                         stop the running copy
//   BeeDazzle beedazzle://install?…          open the window and hand it the link (what the system runs for a link)
//   --no-window                              like --background, and print the window link (tests)
//   node desktop/host/host.mjs [same flags]  the same, without Electron
import fs from 'node:fs/promises';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from '../paths.mjs';
import { Shell } from './shell.mjs';
import { createUiServer } from './ui-server.mjs';
import { procPeerUid } from '../listeners.mjs';

const electron = process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE ? await import('electron') : null;
const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.dirname(here), bundleDir = path.dirname(desktopDir);
// A packaged Electron app gets no script path in argv; `electron host.mjs` (process.defaultApp) and node do.
const args = process.argv.slice(electron && !process.defaultApp ? 1 : 2);
// A beedazzle:// link (the website's Install button for an app's mod): the system starts BeeDazzle
// with it as an argument (install-linux.sh's menu entry, the beedazzle key on Windows). The shell
// checks it; anything longer than 2000 characters isn't one.
const isLink = a => typeof a === 'string' && /^beedazzle:/i.test(a);
const linkIn = argv => { const a = argv.find(isLink); return a && a.length <= 2000 ? a : null; };
const link = linkIn(args);
// A packaged app ignores a script path: `BeeDazzle some.mjs` without ELECTRON_RUN_AS_NODE=1 starts
// the whole app again instead of the script. A spawn that forgot the variable would then chain copy
// after copy, so such a start stops here before it does anything. A link may end in .js too.
if (electron && !process.defaultApp && args.some(a => !isLink(a) && /\.(m|c)?js$/i.test(a))) {
  process.stderr.write('BeeDazzle was started with a script path but without ELECTRON_RUN_AS_NODE=1; not starting another copy.\n');
  process.exit(2);
}
const flag = name => args.includes(name);
// A link always opens the window (only --no-window, for tests, keeps it closed).
const headless = (flag('--background') && !link) || flag('--no-window') || flag('--quit');
const say = (type, value = {}) => process.stdout.write(JSON.stringify({ type, ...value }) + '\n');
const die = text => {
  process.stderr.write(text + '\n');
  // Started from the app menu nobody reads stderr.
  if (electron && !headless) { try { electron.dialog.showErrorBox('BeeDazzle', text); } catch {} }
  process.exit(1);
};

if (process.platform !== 'linux' && process.platform !== 'win32') die('On macOS, open BeeDazzle.app. This launcher is for Linux and Windows.');

// Started from a terminal on Linux: start again in its own session, so the prompt comes back and
// closing the terminal leaves it running. Windows with plain Node: node.exe is a console program,
// so it starts again detached and hidden and the console of this first process (minimized by the
// shortcut) closes at once. Electron is a window program and needs neither on Windows.
const fromTerminal = (process.platform === 'win32' && !electron) || process.stdout.isTTY || process.stdin.isTTY;
if (fromTerminal && !flag('--attached') && !flag('--quit') && !flag('--no-window') && !process.env.BEEDAZZLE_NO_DETACH) {
  // The link stays last: Electron on Windows refuses to start when anything follows a link argument.
  const again = (electron ? process.argv.slice(1) : [fileURLToPath(import.meta.url), ...args]).filter(a => !isLink(a));
  const child = spawn(process.execPath, [...again, '--attached', ...(link ? [link] : [])], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  process.exit(0);
}

const dataDir = defaultDataDir();
mkdirSync(dataDir, { recursive: true, mode: 0o700 });

// One copy per data folder. Electron's own lock hands a second launch's arguments to the running
// copy, which opens its window (and shows the bee) or quits; the ui.json check below still finds a copy that started
// without Electron (development) or before the update. Both Electron calls must come before its
// ready event, so nothing above them waits.
const AUMID = 'app.beedazzle.BeeDazzle';
const early = [];
let fromSecond = argv => early.push(argv);
if (electron) {
  const { app } = electron;
  app.setName('BeeDazzle');
  app.setPath('userData', path.join(dataDir, 'window')); // Chromium's own files (cache, page storage)
  if (!app.requestSingleInstanceLock({ args })) process.exit(0);
  app.on('second-instance', (event, argv, cwd, data) => fromSecond(Array.isArray(data?.args) ? data.args : argv));
  app.on('window-all-closed', () => {}); // closing the window leaves BeeDazzle running; Quit is in the tray and Settings
  // Electron's own quit (SIGTERM, SIGINT or SIGHUP, which it takes before Node does, and the session ending) goes
  // through the shell's, which saves, closes the companion's app connections and exits. Without this the box,
  // which only hides when closed, would stop it.
  app.on('before-quit', event => { event.preventDefault(); try { shell.quit(); } catch { process.exit(0); } });
  // Windows groups taskbar buttons, pins and notifications by this id; the Start menu shortcut
  // gets the same one below, so a pinned BeeDazzle and its running window share one button.
  if (process.platform === 'win32') app.setAppUserModelId(AUMID);
  // On Wayland no app may place its own windows or keep them on top, so BeeDazzle runs through XWayland,
  // where it can: the floating bee stays where you put it and above other windows, knows the app you were
  // using when that app runs through XWayland too, and asks otherwise (linux.mjs). Any time, since the bee
  // can be shown again from the tray or a second launch.
  // Tests only: DevTools for BeeDazzle's own pages on 127.0.0.1, also in the copy an update starts
  // (0: a free port, written to DevToolsActivePort in the window's profile folder).
  if (/^(0|\d{4,5})$/.test(process.env.BEEDAZZLE_DEVTOOLS_PORT || '')) app.commandLine.appendSwitch('remote-debugging-port', process.env.BEEDAZZLE_DEVTOOLS_PORT);
  if (process.platform === 'linux' && (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') && process.env.DISPLAY) app.commandLine.appendSwitch('ozone-platform', 'x11');
}

// Electron points CHROME_DESKTOP at BeeDazzle's menu entry; the apps BeeDazzle starts (Chrome among
// them) must not inherit it.
const childEnv = { ...process.env };
if (electron) delete childEnv.CHROME_DESKTOP;
const { createAdapter } = await import(process.platform === 'win32' ? './windows.mjs' : './linux.mjs');
const adapter = createAdapter({ env: childEnv });
const uiFile = path.join(dataDir, 'ui.json'), lockFile = path.join(dataDir, 'shell.lock');

async function running() {
  try {
    const ui = JSON.parse(await fs.readFile(uiFile, 'utf8'));
    if (!Number.isInteger(ui.port) || typeof ui.master !== 'string') return null;
    const call = (route, body) => fetch(`http://127.0.0.1:${ui.port}${route}`, { method: route === '/api/ping' ? 'GET' : 'POST',
      headers: { 'x-beedazzle-master': ui.master, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(body ? 10000 : 3000) });
    return (await call('/api/ping')).ok ? { ...ui, call } : null;
  } catch { return null; }
}
// The running copy opens its window, with the link if there is one, and shows its bee if it was hidden (not for
// a link). A copy from before links (no /api/link), or one that refused the link, still opens its window.
async function tell(other) {
  if (link && (await other.call('/api/link', { url: link }).catch(() => null))?.ok) return;
  await other.call(link ? '/api/open' : '/api/open?bee=1');
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function lock() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try { await fs.writeFile(lockFile, String(process.pid), { flag: 'wx', mode: 0o600 }); return true; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const owner = Number(await fs.readFile(lockFile, 'utf8').catch(() => ''));
      if (!owner || !alive(owner)) { await fs.rm(lockFile, { force: true }); continue; }
      const other = await running();
      if (other) return other;
      // A copy that is starting writes ui.json within a second; after 5 s the lock is stale
      // (its pid was reused by something else).
      if (attempt >= 25) { await fs.rm(lockFile, { force: true }); continue; }
      await new Promise(r => setTimeout(r, 200));
    }
  }
  die('Another BeeDazzle is starting. Try again in a moment.');
}

const existing = await running();
if (flag('--quit')) {
  if (existing) await existing.call('/api/quit').catch(() => {});
  process.exit(0);
}
if (existing) {
  if (!headless || link) await tell(existing).catch(() => die('BeeDazzle is running but did not answer. Quit it and try again.'));
  process.exit(0);
}
const locked = await lock();
if (locked !== true) {
  if (!headless || link) await tell(locked).catch(() => {});
  process.exit(0);
}

// What a login item or shortcut should start.
const unixLauncher = path.join(bundleDir, 'BeeDazzle');
const hostScript = fileURLToPath(import.meta.url);
const launcher = process.platform === 'linux' && await fs.access(unixLauncher).then(() => true, () => false)
  ? { command: unixLauncher, args: ['--background'], icon: path.join(bundleDir, 'beedazzle.png') }
  : electron && !process.defaultApp ? { command: process.execPath, args: ['--background'] }
  : { command: process.execPath, args: [electron ? process.argv[1] : hostScript, '--background'] };

const exists = file => fs.access(file).then(() => true, () => false);
const png = await exists(path.join(bundleDir, 'beedazzle.png')) ? path.join(bundleDir, 'beedazzle.png') : path.join(desktopDir, 'assets/BeeDazzle.png');
const ico = path.join(bundleDir, 'beedazzle.ico');
const windowIcon = process.platform === 'win32' && await exists(ico) ? ico : png;

let ui, appWindow, sideBee, beeWindows, updater;
// The companion runs on the same binary: Electron's is Node with ELECTRON_RUN_AS_NODE=1.
const companionEnv = electron ? { ...childEnv, ELECTRON_RUN_AS_NODE: '1' } : childEnv;
const shell = new Shell({ adapter, desktopDir, bundleDir, dataDir, launcher, env: companionEnv, onActivity: event => { appWindow?.activity(event); if (event.busy === false) updater?.tick(); }, onWindow: op => appWindow?.control?.(op), onQuit: async () => {
  updater?.stop();
  await sideBee?.stop(); beeWindows?.close();
  appWindow?.close();
  await ui?.close();
  await fs.rm(uiFile, { force: true }); await fs.rm(lockFile, { force: true });
  process.exit(0);
} });
// On Linux the kernel says which account opened each connection to the window server.
const peerCheck = process.platform === 'linux' ? async socket => await procPeerUid({ address: socket.remoteAddress, port: socket.remotePort }, { address: socket.localAddress, port: socket.localPort }) === process.getuid() : null;
ui = createUiServer({ shell, uiDir: path.join(here, 'ui'), assets: { icon: png, beeCat: path.join(bundleDir, 'extension/icons/cat-bee.png') }, peerCheck });
await ui.listen();
await fs.writeFile(uiFile + '.tmp', JSON.stringify({ port: ui.port, master: ui.master, pid: process.pid }), { mode: 0o600 });
await fs.rename(uiFile + '.tmp', uiFile);

// The floating bee (sidebee.mjs): only in the app (it draws Electron windows), and only where BeeDazzle can
// place a small window and keep it above the others: Windows, and X11 (XWayland on a Wayland desktop). Without
// that the window has no switch for it and nothing else changes. Where it is, for each screen setup, is kept
// in bee.json in the data folder.
async function startSideBee() {
  if (process.platform === 'linux' && !childEnv.DISPLAY) return;
  const { SideBee } = await import('./sidebee.mjs');
  const { createSideBeeWindows } = await import('./sidebee-electron.mjs');
  const { screen, nativeTheme } = electron;
  // See-through windows need a compositor; X11 desktops without one get plain rectangles.
  const transparent = process.platform !== 'linux' || await import('./linux-x11.mjs').then(m => m.compositing({ env: childEnv })).catch(() => false);
  beeWindows = createSideBeeWindows(electron, { origin: () => `http://127.0.0.1:${ui.port}`, boxLink: () => ui.link('/box'), guard: appWindow.guard, transparent,
    onToggle: () => sideBee?.toggle(), onMove: (rect, done) => sideBee?.moved(rect, done), onHide: () => sideBee?.setShown(false).catch(e => shell.change({ error: e.message })),
    openWindow: () => shell.openWindow().catch(e => shell.change({ error: e.message })),
    tray: state => appWindow.setBee(state), dark: () => nativeTheme.shouldUseDarkColors, onInput: () => updater?.noteInput() });
  // Adapters report physical pixels; Electron places windows in DIPs. Windows converts per monitor; on
  // X11 one scale applies to every screen.
  const toDip = process.platform === 'win32' ? r => screen.screenToDipRect(null, r)
    : r => { const k = screen.getPrimaryDisplay().scaleFactor || 1; return { x: r.x / k, y: r.y / k, width: r.width / k, height: r.height / k }; };
  const beeFile = path.join(dataDir, 'bee.json');
  const store = {
    load: () => JSON.parse(readFileSync(beeFile, 'utf8')),
    save: value => fs.writeFile(beeFile + '.tmp', JSON.stringify(value), { mode: 0o600 }).then(() => fs.rename(beeFile + '.tmp', beeFile)).catch(e => process.stderr.write(`BeeDazzle floating bee: its place wasn’t saved: ${e.message}\n`)),
  };
  sideBee = new SideBee({ adapter, shell, view: beeWindows, toDip, on: shell.prefs.sideBee !== false, own: pid => pid === process.pid, onOpen: () => shell.analytics.track('side_bee_opened'), store,
    displays: () => screen.getAllDisplays().map(d => ({ bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor, primary: d.id === screen.getPrimaryDisplay().id })),
    log: line => process.stderr.write(`BeeDazzle ${line}\n`) });
  shell.onBee = body => sideBee.handle(body);
  shell.showBee = () => sideBee.setShown(true);
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, () => sideBee.screens());
  if (sideBee.on) beeWindows.prepare();
  await sideBee.start();
}

// In-app updates (updater.mjs): the version badge's state, the window's update commands, and updates
// that install by themselves when BeeDazzle is idle. Only an installed copy can replace itself; a
// source checkout still checks, and says why it can't update.
async function startUpdater() {
  if (!shell.state.version) return;
  const { Updater } = await import('./updater.mjs');
  updater = new Updater({ system: process.platform === 'win32' ? 'windows' : 'linux', version: shell.state.version, bundleDir, dataDir, packaged: !!electron && !process.defaultApp,
    auto: shell.prefs.autoUpdate !== false, env: childEnv,
    host: { busy: () => shell.busy(), windowOpen: () => !!appWindow?.isOpen?.(), windowFocused: () => !!appWindow?.isFocused?.(), boxOpen: () => !!sideBee?.open },
    onChange: state => {
      if (state.status === 'failed' && shell.update?.status !== 'failed') shell.analytics.track('error', { type: 'update', message: 'the update failed' });
      shell.setUpdate(state); appWindow?.setUpdate?.(state);
    },
    onUpdated: update => shell.analytics.track('update_installed', update), log: line => process.stderr.write(`BeeDazzle ${line}\n`) });
  // Updating from the window or the tray: the new copy starts as this one runs (with its window, or without).
  shell.onUpdate = ({ op, on }) => op === 'check' ? updater.check() : op === 'install' ? updater.install({ background: !appWindow?.isOpen?.() })
    : op === 'cancel' ? updater.cancel() : op === 'seen' ? updater.seen() : op === 'auto' ? updater.setAuto(on) : undefined;
  shell.setUpdate(updater.view());
  await updater.start();
}

// The installer's Start menu shortcut starts this exe; give it the app's id (see AUMID) if it lacks it.
function tagShortcut(shellApi) {
  const link = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'BeeDazzle.lnk');
  try {
    const current = shellApi.readShortcutLink(link);
    if (path.resolve(current.target).toLowerCase() === process.execPath.toLowerCase() && current.appUserModelId !== AUMID) shellApi.writeShortcutLink(link, 'update', { appUserModelId: AUMID });
  } catch {} // no shortcut (started from the folder) or not ours: leave it
}

// The shell checks a link and asks about it in the window, which it opens itself. A link it refuses
// still opens the window, with the reason.
async function openLink(url) {
  try { await (shell.openLink ? shell.openLink(url) : shell.openWindow()); }
  catch (e) { shell.change({ error: e.message }); await shell.openWindow().catch(() => {}); }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shell.quit());
async function run() {
  await shell.start();
  say('ready', { port: ui.port, ...(flag('--no-window') ? { link: ui.link() } : {}) });
  if (!headless) await (link ? openLink(link) : shell.openWindow().catch(e => shell.change({ error: e.message })));
}
if (electron) {
  // Electron sends ready only once this module has finished loading, so the window is set up from
  // its callback; awaiting it up here would never return.
  electron.app.whenReady().then(async () => {
    const { createAppWindow } = await import('./window.mjs');
    appWindow = createAppWindow(electron, { link: () => ui.link(), origin: () => `http://127.0.0.1:${ui.port}`, icon: windowIcon, dataDir, quit: () => shell.quit(), tray: !flag('--no-window'),
      bee: { change: () => sideBee?.openCurrent(), undo: () => sideBee?.undoCurrent().catch(e => shell.change({ error: e.message })), show: on => sideBee?.setShown(on).catch(e => shell.change({ error: e.message })) },
      update: { install: () => updater?.install({ background: !appWindow.isOpen() }).catch(e => shell.change({ error: e.message })) },
      onOpen: () => { shell.analytics.track('window_opened'); updater?.windowOpened(); }, onInput: () => updater?.noteInput() });
    shell.openWindow = async () => appWindow.open();
    // A second launch (the menu entry, the Start menu, the desktop icon): the window, and the bee if it was hidden.
    fromSecond = argv => {
      const url = linkIn(argv);
      if (argv.includes('--quit')) shell.quit();
      else if (url) openLink(url);
      else if (!argv.includes('--background') && !argv.includes('--no-window')) {
        shell.openWindow().catch(e => shell.change({ error: e.message }));
        shell.showBee?.().catch(e => shell.change({ error: e.message }));
      }
    };
    for (const argv of early.splice(0)) fromSecond(argv);
    if (process.platform === 'win32' && !process.defaultApp) {
      tagShortcut(electron.shell);
      // beedazzle:// links start this exe (HKCU\Software\Classes\beedazzle). The installer registers it
      // too; this covers copies installed before links, and a copy that was moved.
      try { if (!electron.app.isDefaultProtocolClient('beedazzle')) electron.app.setAsDefaultProtocolClient('beedazzle'); } catch {}
    }
    await run();
    await startUpdater().catch(e => process.stderr.write(`BeeDazzle update: ${e.message}\n`));
    await startSideBee().catch(e => process.stderr.write(`BeeDazzle side bee: ${e.message}\n`));
  }).catch(e => die(`BeeDazzle couldn’t start: ${e.message}`));
} else {
  shell.openWindow = () => { shell.analytics.track('window_opened'); return adapter.openWindow(ui.link()); };
  await run();
  await startUpdater().catch(e => process.stderr.write(`BeeDazzle update: ${e.message}\n`));
}
