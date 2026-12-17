// In-app updates on Linux, end to end: real builds of BeeDazzle (this repo's, with the real Electron)
// as 0.x.y and two "newer" copies of it (VERSION, the companion's version and the file name bumped),
// served with their manifests from 127.0.0.1; the current one installed with web/public/install-linux.sh
// into a temp folder and started on a private Xvfb display. The test clicks "Update to …" in the real
// window and checks:
// - the old copy quit by itself (nothing here signals it);
// - the new one is installed and running: /health says its version, its window says "Updated to …";
// - the old copy is kept as a backup;
// - chats and settings in the data folder survived.
// Then the automatic path, with short timers: the window closed, BeeDazzle idle, the next version
// installs by itself, starts without its window, and only the newest backup is left.
//
// Everything lives in a temp folder: HOME, XDG_DATA_HOME and XDG_CONFIG_HOME (the installer writes the
// menu entry, the icon, ~/.local/bin/beedazzle there), the install folder, the data folder, a free port
// for the companion, its own X display and no D-Bus session (no tray, no notifications reach the
// person's desktop). Needs Linux, Xvfb, xauth and Electron's official zip; skipped otherwise:
//   BEEDAZZLE_ELECTRON_ZIP=dist/cache/electron-v45.6.1-linux-x64.zip node --test test/update-linux.e2e.mjs
//   BEEDAZZLE_SHOTS=<folder>   saves screenshots of the display
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connectX11, ATOM } from '../desktop/host/linux-x11.mjs';
import { BUNDLE, bundleFiles, electronPins, writeTarGz } from '../scripts/build-linux.mjs';
import { appFiles } from '../scripts/build-windows.mjs';
import { companionVersion } from '../scripts/companion-version.mjs';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const zipPath = process.env.BEEDAZZLE_ELECTRON_ZIP || path.join(repo, 'dist/cache/electron-v45.6.1-linux-x64.zip');
const shots = process.env.BEEDAZZLE_SHOTS || '';
const has = bin => { try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = process.platform !== 'linux' ? 'Linux only' : !existsSync(zipPath) ? 'set BEEDAZZLE_ELECTRON_ZIP to the official Electron zip' : !has('Xvfb') || !has('xauth') ? 'needs Xvfb and xauth' : false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = b => createHash('sha256').update(b).digest('hex');
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function until(what, check, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (e) { last = e; } await sleep(150); }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}
const bump = (v, n) => { const p = v.split('.').map(Number); p[2] += n; return p.join('.'); };

// The bundle as the build makes it, at another version: what a newer release would be.
function bundleAt(files, from, to) {
  const entry = new Map(appFiles(to).map(f => [`${BUNDLE}/${f.name}`, f.data]));
  return writeTarGz(files.map(f => {
    if (f.name === `${BUNDLE}/VERSION`) return { ...f, data: Buffer.from(`${to}\n`) };
    if (f.name === `${BUNDLE}/desktop/companion.mjs`) return { ...f, data: Buffer.from(f.data.toString('utf8').replace(`{ name: 'BeeDazzle', version: '${from}' }`, `{ name: 'BeeDazzle', version: '${to}' }`)) };
    if (entry.has(f.name)) return { ...f, data: entry.get(f.name) };
    return f;
  }));
}
// The manifest exactly as scripts/stage-linux-download.mjs writes it (the installer reads it line by line).
const manifestOf = (version, bytes) => JSON.stringify({ version, file: `BeeDazzle-linux-${version}-x64.tar.gz`, architecture: 'x64', sha256: sha(bytes) }, null, 2) + '\n';

test('Linux: “Update to …” in the window installs the next version in place, and the one after installs by itself', { skip, timeout: 600000 }, async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-update-'));
  const started = [];
  const home = path.join(tmp, 'home'), opt = path.join(tmp, 'opt'), data = path.join(tmp, 'data'), www = path.join(tmp, 'www');
  const app = path.join(opt, 'BeeDazzle');
  // Every BeeDazzle of this test runs from opt/: found by its executable, never by name.
  const ours = async () => {
    const out = [];
    for (const p of await fs.readdir('/proc').catch(() => [])) if (/^\d+$/.test(p) && (await fs.readlink(`/proc/${p}/exe`).catch(() => '')).startsWith(opt + '/')) out.push(Number(p));
    return out;
  };
  t.after(async () => {
    // BeeDazzle is asked to quit, as a person would; Xvfb and the server are this test's own.
    if (existsSync(path.join(app, 'BeeDazzle'))) await exec(path.join(app, 'BeeDazzle'), ['--quit'], { env: baseEnv, timeout: 20000 }).catch(() => {});
    for (let i = 0; i < 100 && (await ours()).length; i++) await sleep(100);
    for (const c of started.reverse()) if (c.exitCode === null && c.signalCode === null) { c.kill('SIGTERM'); await Promise.race([new Promise(r => c.once('exit', r)), sleep(5000)]); }
    server?.close();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  // Three builds: this one, the next patch version, and the one after.
  const zip = await fs.readFile(zipPath);
  const { version: v0, files } = bundleFiles(repo, zip, electronPins({ ...process.env, BEEDAZZLE_RELEASE: '' }));
  assert.equal(v0, companionVersion(repo));
  const v1 = bump(v0, 1), v2 = bump(v0, 2);
  const builds = { [v0]: writeTarGz(files), [v1]: bundleAt(files, v0, v1), [v2]: bundleAt(files, v0, v2) };
  await fs.mkdir(path.join(www, 'download'), { recursive: true });
  for (const [v, bytes] of Object.entries(builds)) await fs.writeFile(path.join(www, 'download', `BeeDazzle-linux-${v}-x64.tar.gz`), bytes);
  let served = v1;
  const requests = [];
  var server = http.createServer(async (req, res) => {
    requests.push(req.url);
    if (req.url === '/download/linux-release.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(manifestOf(served, builds[served])); }
    const m = /^\/download\/(BeeDazzle-linux-\d+\.\d+\.\d+-x64\.tar\.gz)$/.exec(req.url);
    if (!m || !existsSync(path.join(www, 'download', m[1]))) { res.writeHead(404); return res.end(); }
    const bytes = await fs.readFile(path.join(www, 'download', m[1]));
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': bytes.length }); res.end(bytes);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/download/`;

  // A display of our own, with its own cookie.
  let n = 90; while (existsSync(`/tmp/.X11-unix/X${n}`) || existsSync(`/tmp/.X${n}-lock`)) n++;
  const display = `:${n}`, xauthority = path.join(tmp, 'Xauthority');
  execFileSync('xauth', ['-f', xauthority, 'add', display, 'MIT-MAGIC-COOKIE-1', randomBytes(16).toString('hex')], { stdio: 'ignore' });
  const xvfb = spawn('Xvfb', [display, '-screen', '0', '1600x1000x24', '-nolisten', 'tcp', '-auth', xauthority], { stdio: 'ignore' });
  started.push(xvfb);
  const wm = await until('Xvfb', () => connectX11({ env: { DISPLAY: display, XAUTHORITY: xauthority } }).catch(() => null));
  t.after(() => wm.close());

  // Install the current one, as the website's installer does, into the temp folders.
  for (const d of [home, opt, data, path.join(tmp, 'share'), path.join(tmp, 'config')]) await fs.mkdir(d, { recursive: true });
  const port = await freePort(), devtools = await freePort();
  var baseEnv = { PATH: '/usr/bin:/bin', HOME: home, XDG_DATA_HOME: path.join(tmp, 'share'), XDG_CONFIG_HOME: path.join(tmp, 'config'), XDG_DATA_DIRS: path.join(tmp, 'system'),
    XDG_CURRENT_DESKTOP: 'Test', DISPLAY: display, XAUTHORITY: xauthority, DBUS_SESSION_BUS_ADDRESS: 'disabled:', LANG: 'C.UTF-8',
    BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(port), BEEDAZZLE_UPDATE_BASE: base, BEEDAZZLE_DEVTOOLS_PORT: String(devtools),
    // Short timers for the automatic path: check soon and every 2 s, idle after 3 s.
    BEEDAZZLE_UPDATE_FIRST_MS: '300', BEEDAZZLE_UPDATE_EVERY_MS: '2000', BEEDAZZLE_UPDATE_POLL_MS: '300', BEEDAZZLE_UPDATE_IDLE_MS: '3000' };
  await fs.writeFile(path.join(tmp, 'current.json'), manifestOf(v0, builds[v0]));
  await exec('bash', [path.join(repo, 'web/public/install-linux.sh'), '--archive', path.join(www, 'download', `BeeDazzle-linux-${v0}-x64.tar.gz`), '--manifest', path.join(tmp, 'current.json'), '--destination', opt, '--no-open'], { env: baseEnv, timeout: 120000 });
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v0);
  assert.ok(existsSync(path.join(app, 'installer/install-linux.sh')), 'the bundle carries its installer');
  assert.ok(existsSync(path.join(baseEnv.XDG_DATA_HOME, 'applications/beedazzle.desktop')), 'its menu entry, in the temp home');

  // Chats and settings from before, which must survive both updates.
  const chat = { id: '11111111-2222-4333-8444-555555555555', at: 1, updated: 2, messages: [{ id: 'm1', role: 'you', text: 'Make the sidebar darker', at: 1 }, { id: 'm2', role: 'bee', text: 'Done.', at: 2 }] };
  await fs.writeFile(path.join(data, 'chats.json'), JSON.stringify({ 'app:example': [chat] }));
  // "Update BeeDazzle by itself" off for now: the first update is the button's.
  await fs.writeFile(path.join(data, 'window.json'), JSON.stringify({ models: {}, efforts: { claude: 'low' }, sideBee: false, autoUpdate: false }));

  // Start it as the menu entry does (its launcher), with its window.
  const first = spawn(path.join(app, 'BeeDazzle'), [], { env: baseEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  started.push(first);
  let errors = ''; first.stderr.on('data', d => { errors = (errors + d).slice(-4000); });
  const firstExit = new Promise(r => first.once('exit', (code, signal) => r({ code, signal })));
  const health = async () => { try { return (await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).json()).version; } catch { return null; } };
  await until('BeeDazzle to start', async () => (await health()) === v0, 60000).catch(e => { throw new Error(`${e.message}\n${errors}`); });
  const firstPids = await ours();

  // The window's page, through DevTools (tests only: BEEDAZZLE_DEVTOOLS_PORT).
  const devtoolsPage = async () => {
    const page = await until('the window', async () => (await (await fetch(`http://127.0.0.1:${devtools}/json/list`, { signal: AbortSignal.timeout(3000) })).json()).find(p => p.type === 'page' && new URL(p.url).pathname === '/'));
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const evaluate = expression => new Promise((resolve, reject) => {
      const k = ++id;
      const on = e => { const m = JSON.parse(e.data); if (m.id !== k) return; socket.removeEventListener('message', on); m.result?.exceptionDetails ? reject(new Error(m.result.exceptionDetails.text)) : resolve(m.result?.result?.value); };
      socket.addEventListener('message', on);
      socket.send(JSON.stringify({ id: k, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    });
    return { socket, evaluate };
  };
  const titled = async title => { for (const w of (await wm.tree(wm.root)).children) if (await wm.text(w, ATOM.WM_NAME).catch(() => '') === title && (await wm.attributes(w)).viewable) return w; return 0; };
  const shoot = async name => { if (!shots) return; await fs.mkdir(shots, { recursive: true }); await sleep(300); try { execFileSync('sh', ['-c', `xwd -root -silent -display ${display} | convert xwd:- png:${path.join(shots, name)}`], { env: { ...process.env, DISPLAY: display, XAUTHORITY: xauthority }, stdio: 'ignore' }); } catch {} };

  let page = await devtoolsPage();
  const pill = () => page.evaluate(`(() => { const b = document.getElementById('update-pill'); return b.hidden ? null : { text: b.textContent.trim(), kind: b.dataset.kind }; })()`);
  await until(`"Update to ${v1}" by the version`, async () => (await pill())?.text === `Update to ${v1}`);
  assert.equal(await page.evaluate(`document.getElementById('brand-version').textContent`), `v${v0}`);
  await shoot('update-available.png');

  // A real click on it, in the real window.
  const win = await until('the main window on screen', () => titled('BeeDazzle'));
  const at = await wm.translate(win, wm.root), spot = await page.evaluate(`(() => { const r = document.getElementById('update-pill').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await wm.click(Math.round(at.x + spot.x), Math.round(at.y + spot.y));
  await until('the download to start', async () => /Downloading|Restarting/.test((await pill())?.text || ''), 20000).catch(() => {});
  page.socket.close();

  // The old copy quits by itself (the installer asked it to); the new one comes up with its window.
  const exit = await Promise.race([firstExit, sleep(90000).then(() => null)]);
  assert.ok(exit, `the old copy did not quit: ${errors}\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`);
  assert.deepEqual(exit, { code: 0, signal: null }, 'it quit normally');
  await until(`BeeDazzle ${v1} running`, async () => (await health()) === v1, 90000).catch(async e => { throw new Error(`${e.message}\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`); });
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v1);
  const secondPids = await ours();
  assert.ok(secondPids.length > 0 && !secondPids.some(p => firstPids.includes(p)), 'a new process, from the same folder');
  const backups = (await fs.readdir(opt)).filter(n => n.startsWith('BeeDazzle-backup-'));
  assert.equal(backups.length, 1);
  assert.equal((await fs.readFile(path.join(opt, backups[0], 'VERSION'), 'utf8')).trim(), v0, 'the old copy is kept');
  assert.ok(requests.includes(`/download/BeeDazzle-linux-${v1}-x64.tar.gz`), 'downloaded by the app');
  page = await devtoolsPage().catch(async e => {
    const lines = [];
    for (const pid of await ours()) {
      const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
      const cmd = (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).replace(/\0/g, ' ').slice(0, 90);
      const tasks = await fs.readdir(`/proc/${pid}/task`).catch(() => []);
      const waits = {};
      for (const k of tasks) { const w = `${(await fs.readFile(`/proc/${pid}/task/${k}/comm`, 'utf8').catch(() => '')).trim()}:${(await fs.readFile(`/proc/${pid}/task/${k}/wchan`, 'utf8').catch(() => '')).trim()}:${(await fs.readFile(`/proc/${pid}/task/${k}/stat`, 'utf8').catch(() => '')).split(') ')[1]?.[0]}`; waits[w] = (waits[w] || 0) + 1; }
      lines.push(`${pid} ${stat.split(') ')[1]?.slice(0, 1)} ${cmd}\n   ${JSON.stringify(waits)}`);
    }
    await shoot('debug-after-update.png');
    throw new Error(`${e.message}\n${lines.join('\n')}\n${execFileSync('ss', ['-ltnp']).toString().split('\n').filter(l => l.includes(String(devtools)) || l.includes(String(port))).join('\n')}`);
  });
  await until(`"Updated to ${v1}"`, async () => (await pill())?.text === `Updated to ${v1}`);
  assert.equal(await page.evaluate(`document.getElementById('brand-version').textContent`), `v${v1}`);
  await shoot('updated.png');
  // Chats and settings survived.
  assert.ok(await page.evaluate(`!!document.querySelector('#apps')`));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'chats.json'), 'utf8'))['app:example'][0].messages.map(m => m.text), ['Make the sidebar darker', 'Done.']);
  const prefs = JSON.parse(await fs.readFile(path.join(data, 'window.json'), 'utf8'));
  assert.deepEqual([prefs.efforts.claude, prefs.sideBee, prefs.autoUpdate], ['low', false, false]);

  // By itself: the next version is out; the window is closed (BeeDazzle keeps running in the
  // background) and nobody types; after the short idle time it installs and starts without its window.
  const session = await page.evaluate(`sessionStorage.getItem('bd-session')`);
  const ui = JSON.parse(await fs.readFile(path.join(data, 'ui.json'), 'utf8'));
  page.socket.close();
  served = v2;
  const command = async body => { const r = await fetch(`http://127.0.0.1:${ui.port}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': session }, body: JSON.stringify(body) }); assert.equal(r.status, 200, JSON.stringify(body)); };
  await command({ type: 'update-auto', on: true });
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'window.json'), 'utf8')).autoUpdate, true);
  await command({ type: 'window', op: 'close' });
  await until(`BeeDazzle ${v2} running`, async () => (await health()) === v2, 120000).catch(async e => { throw new Error(`${e.message}\n${await fs.readFile(path.join(data, 'update.log'), 'utf8').catch(() => '')}`); });
  assert.equal((await fs.readFile(path.join(app, 'VERSION'), 'utf8')).trim(), v2);
  assert.ok(!(await ours()).some(p => secondPids.includes(p)), `${v1} quit by itself`);
  await sleep(1500);
  assert.equal(await titled('BeeDazzle'), 0, 'started the way it ran: no window');
  const pages = await (await fetch(`http://127.0.0.1:${devtools}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
  assert.ok(!pages.some(p => p.type === 'page' && new URL(p.url).pathname === '/'), 'no window page');
  // Only the newest backup is kept (the copy it just replaced).
  const left = await until('the older backup to go', async () => { const l = (await fs.readdir(opt)).filter(n => n.startsWith('BeeDazzle-backup-')); return l.length === 1 ? l : null; });
  assert.equal((await fs.readFile(path.join(opt, left[0], 'VERSION'), 'utf8')).trim(), v1);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'chats.json'), 'utf8'))['app:example'][0].messages.length, 2);

  // Opened from the menu later, the window says what it updated to.
  await exec(path.join(app, 'BeeDazzle'), [], { env: baseEnv, timeout: 20000 });
  page = await devtoolsPage();
  await until(`"Updated to ${v2}"`, async () => (await pill())?.text === `Updated to ${v2}`);
  await shoot('updated-by-itself.png');
  page.socket.close();
});
