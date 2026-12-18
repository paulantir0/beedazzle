#!/usr/bin/env node
// Starts an installed BeeDazzle for Linux or Windows headless and checks it end to end, then quits
// it the way a person does. CI runs it against the installed bundle on each OS.
//   node scripts/smoke-desktop.mjs <app> [arguments...]
// <app> is the installed program, started with --no-window (and later --quit) after any arguments
// given here: BeeDazzle/beedazzle on Linux (it still needs a display server: on a machine without
// one, run this under xvfb-run), BeeDazzle\BeeDazzle.exe on Windows.
// It uses a throwaway data folder, needs the companion port 8798 free, and never touches a
// running BeeDazzle of the person's own (it refuses to start if 8798 answers).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { companionVersion } from './companion-version.mjs';

const [app, ...lead] = process.argv.slice(2);
if (!app) { console.error('Usage: node scripts/smoke-desktop.mjs <app> [arguments...]'); process.exit(2); }
const exec = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A race's time limit: it must not keep the script alive once the race is decided.
const limit = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)).unref());
const check = (ok, what) => { if (!ok) throw new Error(`Smoke test failed: ${what}`); console.log(`ok - ${what}`); };
const answers = async (url) => { try { return await (await fetch(url, { signal: AbortSignal.timeout(2000) })).json(); } catch { return null; } };

const expected = companionVersion(path.resolve(import.meta.dirname, '..'));
if (await answers('http://127.0.0.1:8798/health')) { console.error('Something already answers on 127.0.0.1:8798; quit BeeDazzle first.'); process.exit(2); }
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-smoke-'));
const env = { ...process.env, BEEDAZZLE_DATA_DIR: dataDir, BEEDAZZLE_NO_DETACH: '1', BEEDAZZLE_NO_ANALYTICS: '1' };
delete env.ELECTRON_RUN_AS_NODE; // the app itself, not Electron's Node mode
const child = spawn(app, [...lead, '--no-window'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let stderr = '';
child.stderr.on('data', (b) => { stderr = (stderr + b).slice(-4000); });
const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));

try {
  const ready = await Promise.race([
    // The first line with text is the ready message. Electron on Windows may print a blank line first.
    new Promise((resolve, reject) => {
      let seen = false;
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        if (seen || !line.trim()) return;
        seen = true;
        try { resolve(JSON.parse(line)); } catch { reject(new Error(`the app's first line is not its ready message: ${JSON.stringify(line.slice(0, 300))}`)); }
      });
    }),
    exited.then((code) => { throw new Error(`the app exited early (${code}): ${stderr}`); }),
    limit(30000).then(() => { throw new Error(`the app did not start: ${stderr}`); }),
  ]);
  check(ready.type === 'ready' && Number.isInteger(ready.port) && typeof ready.link === 'string', 'the shell reports ready with a window link');
  const base = `http://127.0.0.1:${ready.port}`;
  let health = null;
  for (let i = 0; i < 60 && !health; i++) { health = await answers('http://127.0.0.1:8798/health'); if (!health) await sleep(500); }
  check(health?.name === 'BeeDazzle' && health.version === expected, `the companion answers on 8798 as BeeDazzle ${expected}`);

  const page = await fetch(base + '/');
  check(page.status === 200 && /script-src 'self'/.test(page.headers.get('content-security-policy') || '') && (await page.text()).includes('app.js'), 'the window page loads with its CSP');
  for (const asset of ['/app.js', '/style.css', '/icon.png', '/fonts/fraunces.woff2', '/fonts/inter.woff2']) check((await fetch(base + asset)).status === 200, `serves ${asset}`);
  const foreignHost = await new Promise((resolve) => {
    import('node:http').then(({ default: http }) => http.get({ host: '127.0.0.1', port: ready.port, path: '/', headers: { host: 'example.com' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0)));
  });
  check(foreignHost === 421, 'refuses another Host name (DNS rebinding)');
  const post = (route, body, headers = {}) => fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  check((await post('/api/command', { type: 'agents' })).status === 401, 'refuses commands without a session');
  check((await post('/api/command', { type: 'agents' }, { origin: 'https://example.com' })).status === 403, 'refuses another origin');
  const code = new URL(ready.link).hash.slice(1);
  const session = (await (await post('/api/session', { code })).json()).session;
  check(typeof session === 'string' && session.length >= 32, 'the link code opens a session');
  check((await post('/api/session', { code })).status === 401, 'the link code works once');
  const auth = { 'x-beedazzle-session': session };

  const events = await fetch(base + '/api/events', { headers: auth });
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
  let state = null, buffer = '';
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && state?.companion !== 'running') {
    const { value, done } = await Promise.race([reader.read(), limit(deadline - Date.now()).then(() => ({ done: true }))]);
    if (done) break;
    buffer += value;
    for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) { const line = buffer.slice(0, end).trim(); if (line) state = JSON.parse(line); }
  }
  reader.cancel().catch(() => {});
  check(state?.companion === 'running', 'the window state shows the companion running');
  check(['Linux', 'Windows'].includes(state.os) && Array.isArray(state.apps), `the window state is for ${state.os}`);
  check(state.apps.some((a) => a.id === 'web') && state.apps.every((a) => typeof a.id === 'string' && typeof a.state === 'string'), 'lists the apps and websites in Chrome');
  const created = await post('/api/command', { type: 'create-connection', name: 'Smoke test' }, auth);
  check(created.status === 200, 'creates an agent connection');
  check((await post('/api/command', { type: 'open-link', link: 'https://example.com/' }, auth)).status === 400, 'refuses to open arbitrary links');

  const again = await exec(app, [...lead, '--no-window'], { env, timeout: 20000, windowsHide: true });
  check(!again.stdout.includes('"ready"'), 'a second start hands over to the running copy');

  await exec(app, [...lead, '--quit'], { env, timeout: 20000, windowsHide: true });
  const code2 = await Promise.race([exited, limit(15000).then(() => 'timeout')]);
  check(code2 === 0, 'quits cleanly when asked');
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) { gone = !(await answers('http://127.0.0.1:8798/health')); if (!gone) await sleep(500); }
  check(gone, 'the companion stopped with it');
  check(!(await fs.stat(path.join(dataDir, 'ui.json')).catch(() => null)), 'removes its window record');
  console.log('Smoke test passed.');
} catch (e) {
  console.error(e.message);
  if (stderr) console.error(stderr);
  process.exitCode = 1;
} finally {
  if (child.exitCode === null) {
    // Ask it to stop; tell the person if it would not.
    await exec(app, [...lead, '--quit'], { env, timeout: 20000, windowsHide: true }).catch(() => {});
    await Promise.race([exited, limit(10000)]);
    if (child.exitCode === null) { console.error('The app did not quit.'); process.exitCode = 1; }
  }
  await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
}
