// Lets the BeeDazzle extension start this app when it isn't running. Chrome's native messaging runs a
// small script that this app writes for the extension it is paired with (that extension only): the
// script starts BeeDazzle in the background and exits. It reads nothing the extension sends and
// answers nothing, so the extension can open the app and no more. The app writes the script and its
// registrations again each time it starts and after pairing, so a moved or updated install keeps
// pointing at itself; the last copy started is the one Chrome opens.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const NATIVE_HOST = 'app.beedazzle.open';
const EXTENSION = /^chrome-extension:\/\/[a-p]{32}$/;

// Chromium browsers' own folders: hosts are registered with each one installed.
const LINUX_BROWSERS = ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'chromium', 'microsoft-edge', 'BraveSoftware/Brave-Browser', 'vivaldi'];
const MAC_BROWSERS = ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'Microsoft Edge', 'BraveSoftware/Brave-Browser', 'Vivaldi'];
const WINDOWS_KEYS = ['Google\\Chrome', 'Chromium', 'Microsoft\\Edge', 'BraveSoftware\\Brave-Browser'];

// What starts BeeDazzle in the background: the Linux and Windows shell passes its launcher (the one its
// login item uses); on macOS the companion runs inside BeeDazzle.app (Contents/MacOS/node). Anything
// else (the companion run from a checkout, the tests) has nothing to register.
export function launchCommand({ env = process.env, platform = process.platform, execPath = process.execPath } = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  if (env.BEEDAZZLE_LAUNCH) {
    try {
      const l = JSON.parse(env.BEEDAZZLE_LAUNCH);
      const args = l?.args ?? [];
      if (typeof l?.command === 'string' && paths.isAbsolute(l.command) && Array.isArray(args) && args.every(a => typeof a === 'string')) return { command: l.command, args };
    } catch {}
    return null;
  }
  if (platform === 'darwin') {
    const app = /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1];
    if (app) return { command: '/usr/bin/open', args: ['-g', '-a', app] };
  }
  return null;
}

const shQuote = s => `'${s.replace(/'/g, `'\\''`)}'`;
// cmd.exe has no quoting that survives these, so a path with one isn't written.
const cmdSafe = s => !/["%^&|<>!\r\n\0]/.test(s);

// The script Chrome runs. It lets go of Chrome's pipes first, so the app it starts doesn't hold them.
export function hostScript(launch, platform) {
  const all = [launch.command, ...launch.args];
  if (all.some(a => /[\r\n\0]/.test(a))) throw new Error('Unsupported character in the launch command.');
  if (platform === 'win32') {
    if (!all.every(cmdSafe)) throw new Error('Unsupported character in the launch command.');
    return ['@echo off', 'rem Chrome runs this when the BeeDazzle extension asks to open the app. It starts BeeDazzle', 'rem in the background and exits.', `start "" ${all.map(a => `"${a}"`).join(' ')} <nul >nul 2>&1`, ''].join('\r\n');
  }
  const command = all.map(shQuote).join(' ');
  return ['#!/bin/sh', '# Chrome runs this when the BeeDazzle extension asks to open the app. It starts BeeDazzle in the', '# background, in a session of its own so it outlives this script, and exits.', 'exec </dev/null >/dev/null 2>&1',
    // open(1) hands the app to launchd and returns; elsewhere the app gets its own session.
    platform === 'darwin' ? command : `if command -v setsid >/dev/null; then setsid ${command} & else nohup ${command} & fi`, 'exit 0', ''].join('\n');
}

const runFile = (file, args) => new Promise((resolve, reject) => execFile(file, args, { windowsHide: true, timeout: 10000 }, e => (e ? reject(e) : resolve())));

// Writes a file only when it changed, through a temporary file so Chrome never reads half of one.
async function put(files, paths, file, text, mode) {
  if (await files.readFile(file, 'utf8').catch(() => null) === text) return;
  await files.mkdir(paths.dirname(file), { recursive: true });
  await files.writeFile(file + '.tmp', text, { mode });
  await files.rename(file + '.tmp', file);
}

// Registers the host for `origin` (the paired extension) with every Chromium browser found. Returns
// what it wrote; a browser it can't write for is skipped.
export async function registerNativeHost({ origin, launch, dataDir, platform = process.platform, home = os.homedir(), env = process.env, files = fs, run = runFile }) {
  if (!EXTENSION.test(origin || '') || !launch) return { script: null, manifests: [], keys: [] };
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const dir = paths.join(dataDir, 'native-host');
  const script = paths.join(dir, platform === 'win32' ? 'open-beedazzle.cmd' : 'open-beedazzle.sh');
  await put(files, paths, script, hostScript(launch, platform), 0o755);
  const manifest = JSON.stringify({ name: NATIVE_HOST, description: 'Opens the BeeDazzle app for its extension', path: script, type: 'stdio', allowed_origins: [`${origin}/`] }, null, 2) + '\n';
  const written = { script, manifests: [], keys: [] };
  if (platform === 'win32') {
    const file = paths.join(dir, `${NATIVE_HOST}.json`);
    await put(files, paths, file, manifest, 0o644);
    written.manifests.push(file);
    for (const key of WINDOWS_KEYS.map(b => `HKCU\\Software\\${b}\\NativeMessagingHosts\\${NATIVE_HOST}`)) {
      try { await run('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', file, '/f']); written.keys.push(key); } catch {}
    }
    return written;
  }
  const config = platform === 'darwin' ? paths.join(home, 'Library/Application Support')
    : env.XDG_CONFIG_HOME && paths.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : paths.join(home, '.config');
  for (const browser of platform === 'darwin' ? MAC_BROWSERS : LINUX_BROWSERS) {
    const profile = paths.join(config, browser);
    if (!(await files.stat(profile).then(s => s.isDirectory(), () => false))) continue;
    const file = paths.join(profile, 'NativeMessagingHosts', `${NATIVE_HOST}.json`);
    try { await put(files, paths, file, manifest, 0o644); written.manifests.push(file); } catch {}
  }
  return written;
}
