#!/usr/bin/env node
// BeeDazzle.app's Node shell (see mac.mjs). BeeDazzle.swift starts it with the bundled node
// (Contents/MacOS/node) where it used to start the companion, and speaks to it over stdin/stdout. It runs
// the companion and serves the window page on 127.0.0.1 with ui-server.mjs (the same one-time code and
// session as on Linux and Windows); MainWindow.swift shows that page in BeeDazzle's main window.
//
//   --print-link   give Swift a second one-time link to print, for the Mac window test (test/mac-window-e2e.mjs)
//
// Swift ending this process's stdin is Quit: the companion's own shutdown runs, then this process exits 0.
// Exit 0 means BeeDazzle quit on purpose (Quit in the window, or the app quitting); anything else is a crash,
// which Swift restarts.
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from '../paths.mjs';
import { createUiServer } from './ui-server.mjs';
import { MacShell, createAdapter } from './mac.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.dirname(here), bundleDir = path.dirname(desktopDir); // Contents/Resources in the app
const args = process.argv.slice(2);
const toSwift = m => process.stdout.write(JSON.stringify(m) + '\n');
const dataDir = defaultDataDir();
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const uiFile = path.join(dataDir, 'ui.json');

let ui = null, leaving = false;
const shell = new MacShell({
  adapter: createAdapter({ host: (name, input, timeout) => shell.swift(name, input, timeout) }),
  desktopDir, bundleDir, dataDir, env: process.env, toSwift,
  // Work in progress and answers that land while the window is away (the Dock icon asks for attention).
  onActivity: ({ busy, done }) => toSwift({ type: 'shell-activity', ...(typeof busy === 'boolean' ? { busy } : {}), ...(done ? { done: { name: String(done.name || ''), error: !!done.error } } : {}) }),
  onQuit: async () => {
    leaving = true;
    await ui?.close();
    await fs.rm(uiFile, { force: true });
    const exit = () => process.exit(0);
    // A pipe write on macOS is asynchronous: exit once Swift has the line, or soon anyway.
    process.stdout.write(JSON.stringify({ type: 'shell-quit' }) + '\n', exit);
    setTimeout(exit, 1000).unref();
  },
});
// `/api/open` (master token) shows the window: Swift loads it with a fresh one-time link.
shell.openWindow = async () => toSwift({ type: 'shell-open', link: ui.link() });

ui = createUiServer({ shell, uiDir: path.join(here, 'ui'), assets: { icon: path.join(desktopDir, 'assets/BeeDazzle.png'), beeCat: path.join(bundleDir, 'extension/icons/cat-bee.png') } });
await ui.listen();
shell.link = view => ui.link(view);
// As on Linux and Windows: the port and the master token (mode 0600), for `/api/open` and `/api/quit`.
await fs.writeFile(uiFile + '.tmp', JSON.stringify({ port: ui.port, master: ui.master, pid: process.pid }), { mode: 0o600 });
await fs.rename(uiFile + '.tmp', uiFile);

readline.createInterface({ input: process.stdin })
  .on('line', line => { let m; try { m = JSON.parse(line); } catch { return; } try { shell.fromSwift(m); } catch {} })
  .on('close', () => { if (!leaving) shell.quit(); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shell.quit());

// The window can open while the companion starts: the page shows it starting.
// The side bee's box (/box) loads beforehand too, so it opens at once.
toSwift({ type: 'shell-ready', port: ui.port, link: ui.link(), box: ui.link('/box'), ...(args.includes('--print-link') ? { print: ui.link() } : {}) });
await shell.start().catch(e => shell.change({ companion: 'stopped', error: `BeeDazzle couldn’t start: ${e.message}` }));
