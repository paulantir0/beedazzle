#!/usr/bin/env node
// BeeDazzle for Linux and Windows. The Mac app is BeeDazzle.app (desktop/*.swift); this is the
// same companion in a shell made of Node and a small local web page. See PLATFORMS.md.
//
//   node desktop/host/host.mjs               start, or open the window of the running copy
//   node desktop/host/host.mjs --background  start without opening a window (login item)
//   node desktop/host/host.mjs --quit        stop the running copy
//   --no-window                              like --background, and print the window link (tests)
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from '../paths.mjs';
import { Shell } from './shell.mjs';
import { createUiServer } from './ui-server.mjs';
import { procPeerUid } from '../listeners.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.dirname(here), bundleDir = path.dirname(desktopDir);
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const say = (type, value = {}) => process.stdout.write(JSON.stringify({ type, ...value }) + '\n');
const die = text => { process.stderr.write(text + '\n'); process.exit(1); };

if (process.platform !== 'linux' && process.platform !== 'win32') die('On macOS, open BeeDazzle.app. This launcher is for Linux and Windows.');

// Windows: node.exe is a console program. Start again detached and hidden, so the console of
// this first process (minimized by the shortcut) closes at once. Linux, from a terminal: start
// again in its own session, so the prompt comes back and closing the terminal leaves it running.
const fromTerminal = process.platform === 'win32' || process.stdout.isTTY || process.stdin.isTTY;
if (fromTerminal && !flag('--attached') && !flag('--quit') && !flag('--no-window') && !process.env.BEEDAZZLE_NO_DETACH) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args, '--attached'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  process.exit(0);
}

const { createAdapter } = await import(process.platform === 'win32' ? './windows.mjs' : './linux.mjs');
const adapter = createAdapter();
const dataDir = defaultDataDir();
const uiFile = path.join(dataDir, 'ui.json'), lockFile = path.join(dataDir, 'shell.lock');
await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });

async function running() {
  try {
    const ui = JSON.parse(await fs.readFile(uiFile, 'utf8'));
    if (!Number.isInteger(ui.port) || typeof ui.master !== 'string') return null;
    const call = route => fetch(`http://127.0.0.1:${ui.port}${route}`, { method: route === '/api/ping' ? 'GET' : 'POST', headers: { 'x-beedazzle-master': ui.master }, signal: AbortSignal.timeout(3000) });
    return (await call('/api/ping')).ok ? { ...ui, call } : null;
  } catch { return null; }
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
  if (!flag('--background') && !flag('--no-window')) await existing.call('/api/open').catch(() => die('BeeDazzle is running but did not answer. Quit it and try again.'));
  process.exit(0);
}
const locked = await lock();
if (locked !== true) {
  if (!flag('--background') && !flag('--no-window')) await locked.call('/api/open').catch(() => {});
  process.exit(0);
}

// What a login item or shortcut should start.
const unixLauncher = path.join(bundleDir, 'BeeDazzle');
const hostScript = fileURLToPath(import.meta.url);
const launcher = process.platform === 'linux' && await fs.access(unixLauncher).then(() => true, () => false)
  ? { command: unixLauncher, args: ['--background'], icon: path.join(bundleDir, 'beedazzle.png') }
  : { command: process.execPath, args: [hostScript, '--background'] };

let ui;
const shell = new Shell({ adapter, desktopDir, bundleDir, dataDir, launcher, onQuit: async () => {
  await ui?.close();
  await fs.rm(uiFile, { force: true }); await fs.rm(lockFile, { force: true });
  process.exit(0);
} });
const icon = [path.join(bundleDir, 'beedazzle.png'), path.join(desktopDir, 'assets/BeeDazzle.png')];
// On Linux the kernel says which account opened each connection to the window server.
const peerCheck = process.platform === 'linux' ? async socket => await procPeerUid({ address: socket.remoteAddress, port: socket.remotePort }, { address: socket.localAddress, port: socket.localPort }) === process.getuid() : null;
ui = createUiServer({ shell, uiDir: path.join(here, 'ui'), assets: { icon: await fs.access(icon[0]).then(() => icon[0], () => icon[1]) }, peerCheck });
shell.openWindow = () => adapter.openWindow(ui.link());
await ui.listen();
await fs.writeFile(uiFile + '.tmp', JSON.stringify({ port: ui.port, master: ui.master, pid: process.pid }), { mode: 0o600 });
await fs.rename(uiFile + '.tmp', uiFile);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shell.quit());
await shell.start();
say('ready', { port: ui.port, ...(flag('--no-window') ? { link: ui.link() } : {}) });
if (!flag('--background') && !flag('--no-window')) await shell.openWindow().catch(e => shell.change({ error: e.message }));
