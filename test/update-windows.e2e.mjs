// In-app updates on Windows, end to end (GitHub's Windows runner: .github/workflows/update-windows.yml).
// The bundle scripts/build-windows.mjs built, and two "newer" copies of it (VERSION, the companion's
// version and the file name bumped), served with their manifests from 127.0.0.1. The current one is
// installed with web/public/install-windows.ps1 into a temp folder and started with a temp data folder
// and port. Clicking "Update to …" in its window (through DevTools input) must:
// - make the old copy quit by itself;
// - install and start the new one (/health, "Updated to …");
// - keep the old copy as a backup;
// - keep chats and settings.
// Then, with short timers, the window closed and BeeDazzle idle, the next version must install by
// itself, start without its window, and leave only the newest backup.
//   BEEDAZZLE_UPDATE_E2E=1 BEEDAZZLE_E2E_ZIP=dist\BeeDazzle-windows-x64.zip node --test test/update-windows.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { BUNDLE, appFiles, readZip, writeZip } from '../scripts/build-windows.mjs';
import { compileProbe, compileRegistryGuard, makeProbe } from './windows-native-e2e/lib.mjs';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const zipPath = process.env.BEEDAZZLE_E2E_ZIP || path.join(repo, 'dist/BeeDazzle-windows-x64.zip');
const out = process.env.BEEDAZZLE_E2E_OUT || '';
const skip = process.platform !== 'win32' ? 'Windows only' : process.env.BEEDAZZLE_UPDATE_E2E !== '1' ? 'set BEEDAZZLE_UPDATE_E2E=1 (it installs and starts BeeDazzle)' : !existsSync(zipPath) ? 'build the Windows bundle first' : false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = b => createHash('sha256').update(b).digest('hex');
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function until(what, check, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (e) { last = e; } await sleep(250); }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}
const bump = (v, n) => { const p = v.split('.').map(Number); p[2] += n; return p.join('.'); };
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function zipAt(entries, from, to) {
  const entry = new Map(appFiles(to).map(f => [`${BUNDLE}/${f.name}`, f.data]));
  return writeZip(entries.filter(e => !e.dir).map(e => {
    let data = e.read();
    if (e.name === `${BUNDLE}/VERSION`) data = Buffer.from(`${to}\r\n`);
    else if (e.name === `${BUNDLE}/desktop/companion.mjs`) data = Buffer.from(data.toString('utf8').replace(`{ name: 'BeeDazzle', version: '${from}' }`, `{ name: 'BeeDazzle', version: '${to}' }`));
    else if (entry.has(e.name)) data = entry.get(e.name);
    return { name: e.name, data };
  }));
}
const manifestOf = (version, bytes) => JSON.stringify({ version, file: `BeeDazzle-windows-${version}-x64.zip`, architecture: 'x64', sha256: sha(bytes), signed: false }, null, 2) + '\n';

test('Windows: “Update to …” installs the next version in place, and the one after installs by itself', { skip, timeout: 900000 }, async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-update-'));
  const dest = path.join(tmp, 'Programs'), app = path.join(dest, 'BeeDazzle'), data = path.join(tmp, 'data'), www = path.join(tmp, 'www');
  const exe = path.join(app, 'BeeDazzle.exe');
  const log = async (name, text) => { if (out) { await fs.mkdir(out, { recursive: true }); await fs.appendFile(path.join(out, name), text + '\n'); } };
  // BeeDazzle processes of this test: any BeeDazzle.exe under the temp install folder (never by name alone).
  // The runner's temp folder is an 8.3 name (C:\Users\RUNNER~1\…), and Windows keeps a program's path as it was
  // started: this test starts the first copy through it, the installer the next ones through the long form.
  const ours = async () => {
    const forms = [...new Set([dest, await fs.realpath(dest).catch(() => dest)])];
    const match = forms.map(f => `$_.ExecutablePath.StartsWith('${f.replace(/'/g, "''")}\\', [StringComparison]::OrdinalIgnoreCase)`).join(' -or ');
    const { stdout } = await exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name = 'BeeDazzle.exe'" | Where-Object { $_.ExecutablePath -and (${match}) } | ForEach-Object { $_.ProcessId }`]);
    return stdout.split(/\s+/).filter(Boolean).map(Number);
  };
  let server, work;
  t.after(async () => {
    // Asked to quit, as a person would.
    if (existsSync(exe)) await exec(exe, ['--quit'], { env: baseEnv, timeout: 30000 }).catch(() => {});
    for (let i = 0; i < 60 && (await ours().catch(() => [])).length; i++) await sleep(500);
    server?.close();
    await log('update.log', await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '(no update.log)'));
    await log('update.out', await fs.readFile(path.join(data, 'update.out'), 'utf8').catch(() => '(no update.out)'));
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => {});
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  });

  const v0bytes = await fs.readFile(zipPath), entries = readZip(v0bytes);
  const v0 = entries.find(e => e.name === `${BUNDLE}/VERSION`).read().toString('utf8').trim();
  const v1 = bump(v0, 1), v2 = bump(v0, 2);
  const builds = { [v0]: v0bytes, [v1]: zipAt(entries, v0, v1), [v2]: zipAt(entries, v0, v2) };
  await fs.mkdir(www, { recursive: true });
  let served = v1;
  const requests = [];
  server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/download/windows-release.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(manifestOf(served, builds[served])); }
    const m = /^\/download\/BeeDazzle-windows-(\d+\.\d+\.\d+)-x64\.zip$/.exec(req.url);
    if (!m || !builds[m[1]]) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/zip', 'content-length': builds[m[1]].length }); res.end(builds[m[1]]);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = await freePort();
  // DevTools (tests only) on a free port each copy picks itself: an update's new copy may inherit the
  // old one's socket on Windows. Chromium writes the port to DevToolsActivePort in the window's profile.
  const activePort = path.join(data, 'window', 'DevToolsActivePort');
  const devtoolsPort = async () => Number((await fs.readFile(activePort, 'utf8')).split(/\r?\n/)[0]);
  // A person's BeeDazzle runs at medium integrity; the runner is elevated, and an elevated installer
  // never starts BeeDazzle. probe.exe starts it with this account's normal-user token (and our
  // environment); the copies an update starts inherit that. A stand-in reg.exe first on PATH keeps
  // the runner's registry as it is.
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-update-tools-'));
  const probeExe = await compileProbe(work), probe = makeProbe(probeExe), guard = await compileRegistryGuard(work);
  const medium = ['High', 'System'].includes((await probe('elevation')).integrity);
  const pathKey = Object.keys(process.env).find(k => k.toLowerCase() === 'path') || 'Path';
  var baseEnv = { ...process.env, [pathKey]: `${guard};${process.env[pathKey] || ''}`, BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(port), BEEDAZZLE_UPDATE_BASE: `http://127.0.0.1:${server.address().port}/download/`, BEEDAZZLE_DEVTOOLS_PORT: '0', BEEDAZZLE_NO_ANALYTICS: '1',
    BEEDAZZLE_UPDATE_FIRST_MS: '300', BEEDAZZLE_UPDATE_EVERY_MS: '2000', BEEDAZZLE_UPDATE_POLL_MS: '300', BEEDAZZLE_UPDATE_IDLE_MS: '3000' };
  delete baseEnv.ELECTRON_RUN_AS_NODE;

  // Installed with the website's installer, into the temp folder.
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(www, `BeeDazzle-windows-${v0}-x64.zip`), v0bytes);
  await fs.writeFile(path.join(www, 'current.json'), manifestOf(v0, v0bytes));
  const installed = await exec(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'web/public/install-windows.ps1'), '-Archive', path.join(www, `BeeDazzle-windows-${v0}-x64.zip`), '-Manifest', path.join(www, 'current.json'), '-Destination', dest, '-NoOpen'], { env: baseEnv, timeout: 300000 });
  await log('install.log', installed.stdout + installed.stderr);
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v0);
  assert.ok(existsSync(path.join(app, 'installer/install-windows.ps1')), 'the bundle carries its installer');

  const chat = { id: '11111111-2222-4333-8444-555555555555', at: 1, updated: 2, messages: [{ id: 'm1', role: 'you', text: 'Make the sidebar darker', at: 1 }, { id: 'm2', role: 'bee', text: 'Done.', at: 2 }] };
  await fs.writeFile(path.join(data, 'chats.json'), JSON.stringify({ 'app:example': [chat] }));
  await fs.writeFile(path.join(data, 'window.json'), JSON.stringify({ models: {}, efforts: { claude: 'low' }, sideBee: false, autoUpdate: false }));

  const [file, args] = medium ? [probeExe, ['start', 'medium', 'wait', app, exe]] : [exe, []];
  const first = spawn(file, args, { env: baseEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let said = '';
  for (const stream of [first.stdout, first.stderr]) stream.on('data', b => { said = (said + b).slice(-20000); });
  const firstExit = new Promise(r => first.once('exit', (code, signal) => r({ code, signal })));
  t.after(() => log('beedazzle-first.log', said));
  const health = async () => { try { return (await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).json()).version; } catch { return null; } };
  await until('BeeDazzle to start', async () => (await health()) === v0, 90000);
  const firstPids = await ours();

  const devtoolsPage = async () => {
    const page = await until('the window', async () => (await (await fetch(`http://127.0.0.1:${await devtoolsPort()}/json/list`, { signal: AbortSignal.timeout(3000) })).json()).find(p => p.type === 'page' && new URL(p.url).pathname === '/'), 60000);
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const call = (method, params) => new Promise((resolve, reject) => {
      const k = ++id;
      // The window goes away while it restarts: a call then ends instead of waiting for an answer forever.
      const done = () => { clearTimeout(timer); socket.removeEventListener('message', on); socket.removeEventListener('close', closed); };
      const on = e => { const m = JSON.parse(e.data); if (m.id !== k) return; done(); m.error ? reject(new Error(m.error.message)) : resolve(m.result); };
      const closed = () => { done(); reject(new Error('the window closed')); };
      const timer = setTimeout(() => { done(); reject(new Error(`${method} got no answer`)); }, 10000);
      socket.addEventListener('message', on);
      socket.addEventListener('close', closed);
      if (socket.readyState !== WebSocket.OPEN) return closed();
      socket.send(JSON.stringify({ id: k, method, params }));
    });
    const evaluate = async expression => { const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result?.value; };
    return { socket, call, evaluate };
  };
  let page = await devtoolsPage();
  const pill = () => page.evaluate(`(() => { const b = document.getElementById('update-pill'); return b.hidden ? null : { text: b.textContent.trim(), kind: b.dataset.kind }; })()`);
  await until(`"Update to ${v1}"`, async () => (await pill())?.text === `Update to ${v1}`);
  // A click on it: real mouse events through Chromium's input pipeline, once the button is laid out and
  // is what sits under its centre (nothing over it, the window shown). A click that changes nothing in
  // 5 s is tried again, as a person would, and each try is logged with what was under the pointer.
  const spot = () => page.evaluate(`(() => { const b = document.getElementById('update-pill'), r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, under = document.elementFromPoint(x, y); return { x, y, w: r.width, hit: !!under && b.contains(under), under: under ? under.id || under.className || under.tagName : null, visible: document.visibilityState }; })()`);
  for (let attempt = 1; ; attempt++) {
    const at = await until('the button laid out under the pointer', async () => { const p = await spot(); return p.w > 0 && p.hit ? p : null; }, 30000);
    await log('after-click.log', `${new Date().toISOString()} click ${attempt} at ${JSON.stringify(at)}`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    const moved = await until('the click to start the update', async () => { const p = await pill().catch(() => null); return !p || p.text !== `Update to ${v1}` ? true : null; }, 5000).catch(() => false);
    if (moved || attempt === 3) break;
  }
  // What the window says while it updates (kept for the artifacts).
  for (let i = 0, last = ''; i < 60; i++) { const p = JSON.stringify(await pill().catch(e => ({ gone: e.message }))); if (p !== last) await log('after-click.log', `${new Date().toISOString()} ${p}`); last = p; if (/gone/.test(p)) break; await sleep(1000); }
  page.socket.close();

  const exit = await Promise.race([firstExit, sleep(180000).then(() => null)]);
  assert.ok(exit, `the old copy did not quit:\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`);
  assert.equal(exit.code, 0, 'it quit normally');
  await until(`BeeDazzle ${v1} running`, async () => (await health()) === v1, 180000).catch(async e => { throw new Error(`${e.message}\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`); });
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v1);
  const secondPids = await ours();
  assert.ok(secondPids.length > 0 && !secondPids.some(p => firstPids.includes(p)));
  const backups = (await fs.readdir(dest)).filter(n => n.startsWith('BeeDazzle-backup-'));
  assert.equal(backups.length, 1);
  assert.equal((await fs.readFile(path.join(dest, backups[0], 'VERSION'), 'utf8')).trim(), v0);
  assert.ok(requests.includes(`/download/BeeDazzle-windows-${v1}-x64.zip`));
  page = await devtoolsPage();
  await until(`"Updated to ${v1}"`, async () => (await pill())?.text === `Updated to ${v1}`, 60000);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'chats.json'), 'utf8'))['app:example'][0].messages.map(m => m.text), ['Make the sidebar darker', 'Done.']);
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'window.json'), 'utf8')).efforts.claude, 'low');

  // By itself, with the window closed: the next version installs and starts without its window.
  const session = await page.evaluate(`sessionStorage.getItem('bd-session')`);
  const ui = JSON.parse(await fs.readFile(path.join(data, 'ui.json'), 'utf8'));
  page.socket.close();
  served = v2;
  const command = async body => { const r = await fetch(`http://127.0.0.1:${ui.port}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': session }, body: JSON.stringify(body) }); assert.equal(r.status, 200, JSON.stringify(body)); };
  await command({ type: 'update-auto', on: true });
  await command({ type: 'window', op: 'close' });
  await until(`BeeDazzle ${v2} running`, async () => (await health()) === v2, 240000).catch(async e => { throw new Error(`${e.message}\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`); });
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v2);
  await sleep(2000);
  const pages = await (await fetch(`http://127.0.0.1:${await devtoolsPort()}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
  assert.ok(!pages.some(p => p.type === 'page' && new URL(p.url).pathname === '/'), 'started without its window');
  const left = await until('the older backup to go', async () => { const l = (await fs.readdir(dest)).filter(n => n.startsWith('BeeDazzle-backup-')); return l.length === 1 ? l : null; });
  assert.equal((await fs.readFile(path.join(dest, left[0], 'VERSION'), 'utf8')).trim(), v1);
  // Opened later, its window says what it updated to.
  await exec(exe, [], { env: baseEnv, timeout: 30000 });
  page = await devtoolsPage();
  await until(`"Updated to ${v2}"`, async () => (await pill())?.text === `Updated to ${v2}`, 60000);
  page.socket.close();
  await log('result.txt', `ok: ${v0} -> ${v1} (button) -> ${v2} (by itself, in the background)`);
});
