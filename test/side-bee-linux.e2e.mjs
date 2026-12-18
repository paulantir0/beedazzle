// The floating bee on a real X server, end to end: a private Xvfb display with its own cookie, BeeDazzle's
// real Electron shell (desktop/host/host.mjs) on a free port with a temp data folder, home and menu, a
// stand-in Electron app ("Fake Notes": a hard-linked copy of the same Electron with a tiny app of its
// own, listed by its menu entry like any Electron app) and fake Claude Code and Codex CLIs. The test
// plays the window manager: it says which window is active (_NET_ACTIVE_WINDOW) and moves windows. It
// checks that the bee floats at its own spot and never follows the app's window, that a real drag (XTEST)
// moves it and is remembered, that a real click opens the box beside it for the app last in front, that
// the box's app name switches to another app or websites, that its Restart connects the app, that a
// request sent from the box streams the agent's steps into it, that it steps aside for full screen, that
// its hide button hides it, that opening BeeDazzle again shows it, and that a restart keeps where it is and
// whether it is hidden.
//
// Needs Linux with Xvfb and xauth, and an Electron binary; skipped otherwise. Nothing reaches the
// person's own screen or session: its own display, no D-Bus session (no tray, no notifications).
//   BEEDAZZLE_ELECTRON=/path/to/electron node --test test/side-bee-linux.e2e.mjs
//   BEEDAZZLE_SHOTS=<folder>   also saves screenshots of the display (the bee, pointed at, its box, the switch, working, answered)
//   BEEDAZZLE_THEME=dark       as on a desktop set to dark
//   BEEDAZZLE_APP=<folder>/BeeDazzle   runs a built bundle's launcher (npm run build:linux) instead of desktop/host/host.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connectX11, ATOM } from '../desktop/host/linux-x11.mjs';
import { EFFORT_LABELS } from '../desktop/models.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = process.env.BEEDAZZLE_ELECTRON || '';
const shots = process.env.BEEDAZZLE_SHOTS || '';
const has = bin => { try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = process.platform !== 'linux' ? 'Linux only'
  : !electron || !existsSync(electron) ? 'set BEEDAZZLE_ELECTRON to an Electron binary'
  : !has('Xvfb') || !has('xauth') ? 'needs Xvfb and xauth' : false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const same = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every(k => a[k] === b[k]);
async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (e) { last = e; } await sleep(100); }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}

// The stand-in app's own code: one window, "Fake Notes".
const APP_MAIN = `
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.whenReady().then(() => {
  const win = new BrowserWindow({ x: 200, y: 150, width: 900, height: 600, title: 'Fake Notes', backgroundColor: '#313338' });
  win.on('page-title-updated', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
});
app.on('window-all-closed', () => app.quit());
`;
const APP_PAGE = '<!doctype html><title>Fake Notes</title><body style="margin:0;background:#313338;color:#dbdee1;font:15px sans-serif"><nav style="position:fixed;inset:0 auto 0 0;width:220px;background:#2b2d31"></nav><main style="margin-left:240px;padding:24px"><h1>Notes</h1><p>Groceries</p><p>Ideas</p></main></body>';

// Claude Code's stand-in: signed in, and a run that thinks out loud, calls BeeDazzle's tools through the
// MCP config it is given, waits while the hold file exists, then answers, with usage and cost.
const FAKE_CLAUDE = `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2);
if (a[0] === 'auth' && a[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' })); process.exit(0); }
if (a[0] === 'login' && a[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
const out = e => process.stdout.write(JSON.stringify(e) + '\\n');
const say = (id, text) => out({ type: 'assistant', message: { id, content: [{ type: 'text', text }], usage: { input_tokens: 1200, output_tokens: 80 } } });
let input = ''; process.stdin.on('data', d => { input += d; });
process.stdin.on('end', async () => {
  const server = JSON.parse(fs.readFileSync(a[a.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.beedazzle;
  let n = 1;
  const call = (name, args = {}) => fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: n++, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.text());
  out({ type: 'system', subtype: 'init' });
  await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: n++, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) });
  say('m1', 'Looking at the app first.');
  await call('get_page', { mode: 'outline' });
  await call('screenshot_app', {});
  await new Promise(r => setTimeout(r, 600));
  say('m2', 'Now the changes already saved for Fake Notes.');
  await call('list_mods', {});
  while (process.env.FAKE_AGENT_HOLD && fs.existsSync(process.env.FAKE_AGENT_HOLD)) await new Promise(r => setTimeout(r, 50));
  out({ type: 'result', subtype: 'success', result: 'Done. Fake Notes has no saved changes yet, so there was nothing to undo.', total_cost_usd: 0.0123, usage: { input_tokens: 2400, output_tokens: 160 } });
});
`;

test('the floating bee stays where it is put, opens its box beside it on a click, hides and comes back', { skip, timeout: 240000 }, async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-side-bee-'));
  const children = [];
  t.after(async () => {
    for (const c of children.reverse()) if (c.exitCode === null && c.signalCode === null) { c.kill('SIGTERM'); await Promise.race([new Promise(r => c.once('exit', r)), sleep(5000)]); }
    // Chromium's helpers outlive BeeDazzle's main process for a moment and still write its cache: the
    // folder goes once no process names it any more.
    const using = async () => { for (const p of await fs.readdir('/proc').catch(() => [])) if (/^\d+$/.test(p) && (await fs.readFile(`/proc/${p}/cmdline`, 'utf8').catch(() => '')).includes(tmp)) return true; return false; };
    for (let i = 0; i < 50 && await using(); i++) await sleep(100);
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  // A display of our own, with its own cookie.
  let n = 90; while (existsSync(`/tmp/.X11-unix/X${n}`) || existsSync(`/tmp/.X${n}-lock`)) n++;
  const display = `:${n}`, xauthority = path.join(tmp, 'Xauthority');
  execFileSync('xauth', ['-f', xauthority, 'add', display, 'MIT-MAGIC-COOKIE-1', randomBytes(16).toString('hex')], { stdio: 'ignore' });
  const xvfb = spawn('Xvfb', [display, '-screen', '0', '1600x1000x24', '-nolisten', 'tcp', '-auth', xauthority], { stdio: 'ignore' });
  children.push(xvfb);
  const xenv = { DISPLAY: display, XAUTHORITY: xauthority };
  const wm = await until('Xvfb', () => connectX11({ env: xenv }).catch(() => null));
  t.after(() => wm.close());

  // The stand-in app, as the desktop's menu lists it.
  const appDir = path.join(tmp, 'apps/fakenotes'), share = path.join(tmp, 'share'), bin = path.join(tmp, 'bin'), home = path.join(tmp, 'home'), data = path.join(tmp, 'data');
  for (const d of [path.join(tmp, 'apps'), path.join(share, 'applications'), path.join(tmp, 'system'), bin, home, data]) await fs.mkdir(d, { recursive: true });
  try { execFileSync('cp', ['-al', path.dirname(electron), appDir]); } catch { execFileSync('cp', ['-a', path.dirname(electron), appDir]); }
  await fs.rename(path.join(appDir, path.basename(electron)), path.join(appDir, 'FakeNotes'));
  // The copy's files are hard links to the originals: its own app goes into new files only, after any
  // app the copied folder carried is unlinked (writing into a link would change the original).
  await fs.rm(path.join(appDir, 'resources/app'), { recursive: true, force: true });
  await fs.rm(path.join(appDir, 'resources/app.asar'), { force: true });
  await fs.mkdir(path.join(appDir, 'resources/app'), { recursive: true });
  await fs.writeFile(path.join(appDir, 'resources/app/package.json'), JSON.stringify({ name: 'fake-notes', main: 'main.js' }));
  await fs.writeFile(path.join(appDir, 'resources/app/main.js'), APP_MAIN);
  await fs.writeFile(path.join(appDir, 'resources/app/index.html'), APP_PAGE);
  await fs.writeFile(path.join(share, 'applications/fakenotes.desktop'), `[Desktop Entry]\nType=Application\nName=Fake Notes\nExec=${path.join(appDir, 'FakeNotes')} --no-sandbox --disable-gpu %U\n`);
  for (const name of ['claude', 'codex']) await fs.writeFile(path.join(bin, name), FAKE_CLAUDE, { mode: 0o755 });
  const hold = path.join(tmp, 'hold');

  const port = await freePort();
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ...xenv, XDG_DATA_HOME: share, XDG_DATA_DIRS: path.join(tmp, 'system'), XDG_CONFIG_HOME: path.join(tmp, 'config'),
    XDG_CURRENT_DESKTOP: 'Test', BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(port), BEEDAZZLE_NO_DETACH: '1', BEEDAZZLE_NO_ANALYTICS: '1', DBUS_SESSION_BUS_ADDRESS: 'disabled:', FAKE_AGENT_HOLD: hold,
  };
  // BEEDAZZLE_THEME=dark: as on a desktop set to dark (Electron reads that from the desktop portal over
  // D-Bus, which this test leaves out, so Chromium is told directly).
  const dark = process.env.BEEDAZZLE_THEME === 'dark' ? ['--force-dark-mode'] : [];
  const [program, ...script] = process.env.BEEDAZZLE_APP ? [process.env.BEEDAZZLE_APP] : [electron, path.join(repo, 'desktop/host/host.mjs')];
  // BeeDazzle, with no window of its own (--no-window prints the window's one-time link), its page stream and
  // its commands. Started again later on the same data folder, to see what it remembers.
  let bee, errors = '', base, session, state = null, devtools;
  async function startBeeDazzle() {
    devtools = await freePort();
    bee = spawn(program, [...script, '--no-window', '--no-sandbox', `--remote-debugging-port=${devtools}`, '--disable-gpu', ...dark], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(bee);
    bee.stderr.on('data', d => { errors = (errors + d).slice(-6000); });
    const ready = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('BeeDazzle did not start: ' + errors)), 30000);
      bee.once('exit', code => { clearTimeout(timer); reject(new Error(`BeeDazzle exited (${code}) before it was ready: ${errors}`)); });
      readline.createInterface({ input: bee.stdout }).on('line', line => { try { const m = JSON.parse(line); if (m.type === 'ready') { clearTimeout(timer); resolve(m); } } catch {} });
    });
    base = `http://127.0.0.1:${ready.port}`;
    ({ session } = await (await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(ready.link).hash.slice(1) }) })).json());
    // The window's state stream, as the box's page reads it.
    state = null;
    (async () => {
      const r = await fetch(`${base}/api/events`, { headers: { 'x-beedazzle-session': session } });
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) { const { value, done } = await reader.read(); if (done) return; buf += value; let end; while ((end = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, end).trim(); buf = buf.slice(end + 1); if (line) { const m = JSON.parse(line); if (m.type !== 'quit') state = m; } } }
    })().catch(() => {});
    await until('the app list', () => state?.apps?.some(a => a.id === 'app:fakenotes'), 30000);
  }
  // Quit as the system would ask; the next start waits until this one is gone (it holds the data folder's lock).
  async function stopBeeDazzle() {
    if (bee.exitCode !== null || bee.signalCode !== null) return;
    const exited = new Promise(r => bee.once('exit', r));
    bee.kill('SIGTERM');
    assert.notEqual(await Promise.race([exited, sleep(30000).then(() => 'still running')]), 'still running', 'BeeDazzle quits');
  }
  const command = async body => { const r = await fetch(`${base}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': session }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  await startBeeDazzle();
  assert.equal(state.bee?.available, true, 'Linux with an X display has the bee');
  assert.equal(state.sideBee, true, 'on by default');

  // BeeDazzle's windows, found by their titles.
  const titled = async title => {
    for (const w of (await wm.tree(wm.root)).children) {
      const name = (await wm.text(w, await wm.atom('_NET_WM_NAME')).catch(() => '')) || (await wm.text(w, ATOM.WM_NAME).catch(() => ''));
      if (name === title) return w;
    }
    return 0;
  };
  const where = async title => {
    const w = await titled(title);
    if (!w || !(await wm.attributes(w)).viewable) return null;
    const at = await wm.translate(w, wm.root), g = await wm.geometry(w);
    return { x: at.x, y: at.y, width: g.width, height: g.height };
  };
  const BEE_TITLE = 'BeeDazzle floating bee';
  // Screenshots are extra: a capture that races a window change is tried again, and never fails the test.
  const shoot = async name => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await sleep(400); // the last frame painted
    for (let i = 0; i < 3; i++) {
      try { execFileSync('sh', ['-c', `xwd -root -silent -display ${display} | convert xwd:- png:${path.join(shots, name)}`], { env: { ...process.env, ...xenv }, stdio: 'ignore' }); return; }
      catch { await sleep(300); }
    }
    t.diagnostic(`screenshot ${name} failed`);
  };

  // The bee is there before any app is in front: at the right edge of the screen, half way down (Xvfb has no
  // panels, so the work area is the whole screen).
  const HOME = { x: 1600 - 6 - 64, y: 500 - 32, width: 64, height: 64 };
  let spot = await until('the bee at home', async () => { const b = await where(BEE_TITLE); return b && b.x === HOME.x ? b : null; });
  assert.deepEqual(spot, HOME);
  assert.equal(await where('BeeDazzle box'), null, 'the box waits for a click');

  // The app, opened as from the menu, and its window made active by the "window manager". The bee doesn't
  // move: not when the app comes forward, nor when its window moves and resizes.
  const appEnv = { ...env }; delete appEnv.FAKE_AGENT_HOLD;
  const app = spawn(path.join(appDir, 'FakeNotes'), ['--no-sandbox', '--disable-gpu'], { env: appEnv, stdio: 'ignore' });
  children.push(app);
  const active = async w => { await wm.changeProperty(wm.root, await wm.atom('_NET_ACTIVE_WINDOW'), ATOM.WINDOW, 32, [w]); await wm.sync(); };
  const moveTo = async (w, x, y, width, height) => { await wm.configure(w, { x, y, width, height }); await wm.sync(); };
  let appWindow = await until('the app\'s window', async () => { const w = await titled('Fake Notes'); return w && (await wm.attributes(w)).viewable ? w : 0; });
  await active(appWindow);
  await until('the bee to know the app', () => state.bee?.app === 'app:fakenotes', 15000);
  await moveTo(appWindow, 400, 250, 800, 500);
  await sleep(500);
  assert.deepEqual(await where(BEE_TITLE), HOME, 'it never follows the window');
  await shoot('floating-bee.png');

  // Pointing at it shows its hide button.
  await wm.pointer(HOME.x + 32, HOME.y + 32);
  await shoot('floating-bee-hover.png');

  // A real drag (XTEST): pressed, moved in steps, released. It stays where it is dropped.
  await wm.press(HOME.x + 32, HOME.y + 32);
  for (let i = 1; i <= 10; i++) { await wm.pointer(HOME.x + 32 - i * 60, HOME.y + 32 - i * 20); await sleep(30); }
  await wm.release();
  const DROP = { x: HOME.x - 600, y: HOME.y - 200, width: 64, height: 64 };
  spot = await until('the bee where it was dropped', async () => { const b = await where(BEE_TITLE); return b && b.x === DROP.x && b.y === DROP.y ? b : null; });
  assert.equal(await where('BeeDazzle box'), null, 'a drag is not a click');
  const saved = await until('its place saved', async () => JSON.parse(await fs.readFile(path.join(data, 'bee.json'), 'utf8')));
  assert.deepEqual(Object.values(saved.spots), [{ x: DROP.x, y: DROP.y }]);

  // A real click opens the box beside it (on its left, where there is room, centred on it); the window manager
  // makes the box active, as it takes focus.
  await wm.click(spot.x + 32, spot.y + 32);
  const box = await until('the box', () => where('BeeDazzle box'));
  assert.deepEqual(box, { x: DROP.x - 2 - 370, y: DROP.y + 32 - 240, width: 370, height: 480 });
  await until('the box open in the state', () => state.bee.open === true && state.bee.app === 'app:fakenotes');
  await active(await titled('BeeDazzle box'));

  // The box's page, through DevTools: it is the window's page at /box, for this app.
  const pageOf = async pathname => (await (await fetch(`http://127.0.0.1:${devtools}/json/list`)).json()).find(p => p.type === 'page' && new URL(p.url).pathname === pathname);
  const connect = async pathname => {
    const page = await until(`the ${pathname} page`, () => pageOf(pathname));
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      const onMessage = e => { const m = JSON.parse(e.data); if (m.id !== n) return; socket.removeEventListener('message', onMessage); m.error ? reject(new Error(m.error.message)) : resolve(m.result); };
      socket.addEventListener('message', onMessage);
      socket.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async expression => { const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result?.value; };
    return { socket, call, evaluate };
  };
  let page = await connect('/box');
  t.after(() => page.socket.close());
  let evaluate = page.evaluate;
  await until('the box to show the app', async () => (await evaluate(`document.getElementById('box-name').textContent`)) === 'Fake Notes');
  assert.equal(await evaluate(`document.getElementById('box-title').textContent`), 'What do you want to change?');
  await shoot('floating-bee-box.png');
  const centre = selector => evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b || b.hidden || b.disabled) return null; const r = b.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);

  // The app's name switches to another app or websites: the list, and back to the app with a real click.
  await wm.click(...Object.values(await until('the switch', () => centre('#box-switch'))).map((v, i) => Math.round(v + (i ? box.y : box.x))));
  // (The open apps of the computer running the test are listed too.)
  const names = await until('the list in the box', async () => { const n = await evaluate(`[...document.querySelectorAll('#box-picker .row .name')].map(n => n.textContent)`); return n.includes('Fake Notes') && n.at(-1) === 'Websites in Chrome' ? n : null; });
  assert.equal(await evaluate(`document.querySelector('#box-picker .group-title').textContent`), 'Your open apps', names.join(' | '));
  assert.equal(state.bee.app, null);
  await shoot('floating-bee-box-switch.png');
  const row = await until('Fake Notes in the list', () => centre('#box-picker .row[data-id="app:fakenotes"]'));
  await wm.click(Math.round(box.x + row.x), Math.round(box.y + row.y));
  await until('back on the app', () => state.bee.app === 'app:fakenotes');

  // Not enabled yet: the box offers it, like the Mac's. A real click on Restart: BeeDazzle quits the app
  // and opens it again with its DevTools port, connected.
  const restart = await until('Restart in the box', () => evaluate(`(() => { const b = [...document.querySelectorAll('#thread .welcome .button.primary')].find(b => b.textContent === 'Restart Fake Notes'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  const before = await wm.clientPid(appWindow);
  await wm.click(Math.round(box.x + restart.x), Math.round(box.y + restart.y));
  // (The X server may give the new window the old one's id: it reuses a gone client's ids.)
  appWindow = await until('the app back, connected', async () => {
    const w = await titled('Fake Notes');
    return w && (await wm.attributes(w)).viewable && await wm.clientPid(w) !== before && state.apps.find(a => a.id === 'app:fakenotes')?.state === 'ready' ? w : 0;
  }, 60000).catch(e => { throw new Error(`${e.message}: ${JSON.stringify(state.apps.find(a => a.id === 'app:fakenotes'))} ${state.error} ${errors.slice(-1500)}`); });
  await active(appWindow);
  await sleep(300);
  assert.equal(state.bee.open, true, 'the box stays open, for its app');
  assert.deepEqual(await where('BeeDazzle box'), box, 'and where it was');
  await active(await titled('BeeDazzle box'));

  // A request typed in the box: its steps stream into the box while the agent works, then its answer.
  await command({ type: 'select-agent', name: 'claude' });
  await fs.writeFile(hold, '');
  await until('the box ready to type', async () => !(await evaluate(`document.getElementById('prompt').disabled`)));
  await evaluate(`document.getElementById('prompt').focus()`);
  await page.call('Input.insertText', { text: 'Make the sidebar darker' });
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until('steps in the box', async () => (await evaluate(`document.querySelectorAll('#working .trace-steps .step').length`)) >= 5, 30000)
    .catch(async e => { throw new Error(`${e.message}\nruns: ${JSON.stringify(state.runs)}\nchat: ${JSON.stringify(Object.values(state.messages || {}).flat().slice(-4))}\nbox: ${await evaluate(`document.getElementById('chat').innerText`)}\n${errors.slice(-1500)}`); });
  const live = await evaluate(`[...document.querySelectorAll('#working .step')].map(s => s.textContent.replace(/\\s+/g, ' ').trim())`);
  assert.ok(live.some(s => /Looking at the app first/.test(s)), live.join(' | '));
  // The agent's tool calls, each with its time, and the screenshot it took.
  await until('the screenshot in the box', async () => (await evaluate(`document.querySelectorAll('#working .shot img[src^="blob:"]').length`)) >= 1, 15000);
  assert.ok(await evaluate(`document.querySelectorAll('#working .step .tool-name').length`) >= 2, live.join(' | '));
  assert.equal(await evaluate(`!document.getElementById('stop').hidden`), true, 'Stop while it works');
  await shoot('floating-bee-box-working.png');
  await fs.rm(hold);
  await until('the answer in the box', async () => /nothing to undo/.test(await evaluate(`document.getElementById('thread').textContent`)), 30000);
  assert.equal(await evaluate(`document.getElementById('working').hidden`), true);
  assert.match(await evaluate(`document.querySelector('#thread .trace .title')?.textContent || ''`), /worked for/);
  await shoot('floating-bee-box-answered.png');

  // Escape closes the box; the window manager gives the app its focus back, and the bee stays where it is.
  await evaluate(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await until('the box to close', async () => !(await where('BeeDazzle box')) && state.bee.open === false);
  await active(appWindow);
  assert.deepEqual(await where(BEE_TITLE), spot);

  // Open in BeeDazzle: the main window opens on this app's chat and the box closes. The bee stays with
  // BeeDazzle's own window in front.
  await wm.click(spot.x + 32, spot.y + 32);
  await until('the box again', () => where('BeeDazzle box'));
  await active(await titled('BeeDazzle box'));
  const open = await until('Open in BeeDazzle', () => evaluate(`(() => { const b = [...document.querySelectorAll('#box-foot button')].find(b => b.textContent.includes('Open in BeeDazzle')); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  // A click whose press and release straddle a state update (a thinking level chosen elsewhere) still
  // lands: the page keeps the buttons whose content didn't change.
  const clickAcrossUpdate = async (x, y, read, effort) => {
    await wm.press(Math.round(x), Math.round(y));
    await command({ type: 'select-agent', name: 'claude', effort });
    await until(`the page to show the update (${effort})`, async () => (await read(`document.querySelector('#effort-bars [aria-checked=true]')?.getAttribute('aria-label')`)) === EFFORT_LABELS[effort]);
    await wm.release();
  };
  await clickAcrossUpdate(box.x + open.x, box.y + open.y, evaluate, 'low');
  const main = await connect('/');
  t.after(() => main.socket.close());
  const inMain = main.evaluate;
  await until('the app\'s chat in the main window', async () => (await inMain(`document.getElementById('head-name')?.textContent`)) === 'Fake Notes' && /nothing to undo/.test(await inMain(`document.getElementById('thread').textContent`)));
  await until('the box to close', async () => !(await where('BeeDazzle box')) && state.bee.open === false);
  await active(await until('the main window on screen', async () => { const w = await titled('BeeDazzle'); return w && (await wm.attributes(w)).viewable ? w : 0; }));
  await sleep(300);
  assert.deepEqual(await where(BEE_TITLE), spot, 'still there with BeeDazzle in front');
  // The same in the main window: its New chat, pressed across an update.
  const mainAt = await where('BeeDazzle');
  const fresh = await until('New chat in the main window', () => inMain(`(() => { const b = document.querySelector('#head-actions [aria-label="New chat"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  await clickAcrossUpdate(mainAt.x + fresh.x, mainAt.y + fresh.y, inMain, 'medium');
  await until('a new chat in the main window', async () => !!(await inMain(`!!document.querySelector('#thread .welcome')`)));
  // Settings says what the bee is.
  await inMain(`document.getElementById('open-settings').click()`);
  await until('Settings', async () => (await inMain(`!document.getElementById('settings').hidden && !document.getElementById('side-bee-row').hidden`)));
  assert.equal(await inMain(`document.getElementById('side-bee-row').textContent.trim()`), 'Show the floating bee');
  assert.match(await inMain(`document.getElementById('side-bee-note').textContent`), /floats above your apps/);
  if (shots) await inMain(`document.getElementById('side-bee-row').scrollIntoView({ block: 'center' })`);
  await shoot('floating-bee-settings.png');

  // An app full screen on its screen: the bee steps aside, and is back after.
  await active(appWindow);
  await wm.changeProperty(appWindow, await wm.atom('_NET_WM_STATE'), ATOM.ATOM, 32, [await wm.atom('_NET_WM_STATE_FULLSCREEN')]); await wm.sync();
  await until('the bee to step aside (full screen)', async () => !(await where(BEE_TITLE)));
  await wm.changeProperty(appWindow, await wm.atom('_NET_WM_STATE'), ATOM.ATOM, 32, []); await wm.sync();
  await until('the bee back', async () => same(await where(BEE_TITLE), spot));
  // Nothing in front: it stays.
  await active(0); await sleep(300);
  assert.deepEqual(await where(BEE_TITLE), spot);

  // Hidden with a real click on its hide button (it shows while the pointer is on the bee): kept as the
  // window's setting.
  await wm.pointer(spot.x + 32, spot.y + 32); await sleep(250);
  await wm.click(spot.x + 64 - 10, spot.y + 10);
  await until('the bee hidden', async () => !(await where(BEE_TITLE)) && state.sideBee === false);
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'window.json'), 'utf8')).sideBee, false, 'kept in the data folder');
  assert.match(await inMain(`document.getElementById('side-bee-note').textContent`), /hidden/);

  // Opening BeeDazzle again (the menu entry runs the same program): the running copy shows the bee, where it was.
  const again = spawn(program, [...script, '--no-sandbox', '--disable-gpu'], { env, stdio: 'ignore' });
  children.push(again);
  const code = await Promise.race([new Promise(r => again.once('exit', r)), sleep(20000).then(() => 'still running')]);
  assert.equal(code, 0, 'the second launch hands over and quits');
  await until('the bee shown again by the second launch', async () => same(await where(BEE_TITLE), spot) && state.sideBee === true);

  // Settings' switch, off and on.
  await command({ type: 'side-bee', on: false });
  await until('the bee hidden (setting off)', async () => !(await where(BEE_TITLE)));
  await command({ type: 'side-bee', on: true });
  await until('the bee back (setting on)', async () => same(await where(BEE_TITLE), spot));

  // A restart: the bee comes back where it was dropped; hidden, it stays hidden.
  page.socket.close(); main.socket.close();
  await stopBeeDazzle();
  await startBeeDazzle();
  await until('the bee where it was, after a restart', async () => same(await where(BEE_TITLE), spot));
  await command({ type: 'side-bee', on: false });
  await until('the bee hidden', async () => !(await where(BEE_TITLE)));
  await stopBeeDazzle();
  await startBeeDazzle();
  await sleep(1500);
  assert.equal(state.sideBee, false);
  assert.equal(await where(BEE_TITLE), null, 'hidden stays hidden across a restart');
  await stopBeeDazzle();
});
