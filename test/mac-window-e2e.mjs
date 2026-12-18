#!/usr/bin/env node
// The Mac window for real (MAC-WINDOW.md): the built BeeDazzle.app with a temp data folder and companion port,
// a fake Claude Code (test/mac-window-agent.mjs) and nothing installed. It asks the window's API for a change in
// Discord (turned on earlier, not installed), watches the steps arrive, and takes screenshots of the main window
// in light and dark: the home page, a chat while the agent works and after, and Settings' Mac sections.
// Then the floating bee: at its first spot (the right edge of the main screen), not moved by other apps coming to
// the front, put somewhere else with its box opening next to it on the screen, hidden and shown again at the same
// spot, and its box's list of open apps. Then its box for Calculator (a native Mac app, turned on with the bee): idle, while the agent works, and
// answered; and the main window on Calculator's chat, with Calculator in the sidebar. The bee's spot and its Show the
// bee setting live in a throwaway defaults suite under --window-test, never the Mac's own.
// macOS only (GitHub's macos runners: .github/workflows/mac-window.yml).
//   node test/mac-window-e2e.mjs [dist/BeeDazzle.app] [out-dir]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appPath = path.resolve(process.argv[2] || path.join(root, 'dist/BeeDazzle.app'));
const out = path.resolve(process.argv[3] || path.join(root, 'dist/mac-window-shots'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = text => console.log(`[mac-window] ${text}`);
if (process.platform !== 'darwin') { console.log('The Mac window test runs on macOS only.'); process.exit(0); }

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-mac-window-'));
// Calculator runs throughout, for the bee's box (opening it twice just brings it forward).
await exec('open', ['-a', 'Calculator']);
const bin = path.join(dir, 'bin'), data = path.join(dir, 'data'), hold = path.join(dir, 'hold');
await fs.mkdir(bin); await fs.mkdir(data); await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path.join(root, 'test/mac-window-agent.mjs')}' "$@"\n`, { mode: 0o755 });
// Discord turned on earlier but not installed here: the agent's tools answer for it without the app.
// Two changes saved earlier, one off, for the home page and its switches.
const hour = 3600e3;
// Calculator, turned on with the bee earlier: a Mac app changed through its own controls.
const CALC = 'com.apple.calculator', CALC_APP = `mac:${CALC}`;
await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({ macApps: { [CALC_APP]: { name: 'Calculator', enabled: true } }, installed: { discord: { enabled: true } }, mods: { 'discord:installed': [
  { id: 'quiet-members', name: 'Hide the member list', description: 'More room for messages', css: '[class*="membersWrap"] { display: none !important; }', js: '', enabled: true, updatedAt: Date.now() - 2 * hour },
  { id: 'big-text', name: 'Bigger message text', description: 'Messages at 16 px with more line spacing', css: '[class*="messageContent"] { font-size: 16px !important; }', js: '', enabled: false, updatedAt: Date.now() - 30 * hour },
] } }));
const children = [];
const freePort = () => new Promise((resolve, reject) => { const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

// One run of the app in a look (light or dark): its link, window number, the window's API and its state stream.
async function launch(look) {
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(await freePort()), BEEDAZZLE_APPEARANCE: look, FAKE_AGENT_HOLD: hold };
  delete env.BEEDAZZLE_LAUNCH;
  const child = spawn(path.join(appPath, 'Contents/MacOS/BeeDazzle'), ['--window-test'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  const logFile = await fs.open(path.join(out, `app-${look}.log`), 'w');
  child.stderr.on('data', d => logFile.write(d));
  // The latest of each kind of line, and how many came: BEE and BOX come each time the bee or its box shows or moves.
  const said = {}, counts = {}, waiters = [];
  readline.createInterface({ input: child.stdout }).on('line', line => {
    logFile.write(line + '\n');
    const m = /^BEEDAZZLE_(LINK|WINDOW|PROBE|BOX|BEE|SCREEN) (.+)$/.exec(line);
    if (m) { said[m[1]] = m[2]; counts[m[1]] = (counts[m[1]] || 0) + 1; for (const w of waiters.splice(0)) w(); }
  });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const count = key => counts[key] || 0;
  // The first line of a kind, or with `after`, the first one after that many.
  const heard = async (key, ms = 60000, after = 0) => { for (const until = Date.now() + ms; !said[key] || count(key) <= after; ) { if (Date.now() > until) throw new Error(`BeeDazzle never printed ${key}.`); await Promise.race([new Promise(r => waiters.push(r)), sleep(500)]); } return said[key]; };
  // A line asked for: the next one of that kind after `line` is told.
  const answer = (key, line, ms = 20000) => { const after = count(key); tell(line); return heard(key, ms, after); };
  const link = new URL(await heard('LINK'));
  const base = link.origin;
  const { session } = await (await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: link.hash.slice(1) }) })).json();
  const page = randomUUID(), views = [];
  const stream = await fetch(`${base}/api/events?page=${page}`, { headers: { 'x-beedazzle-session': session } });
  (async () => { let buffer = ''; for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) { buffer += chunk; let end; while ((end = buffer.indexOf('\n')) >= 0) { const l = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1); if (l) views.push(JSON.parse(l)); } } })().catch(() => {});
  const view = async (predicate, what, ms = 60000) => {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(100)) { const v = views.findLast(x => x.os); if (v && predicate(v)) return v; }
    throw new Error(`The window never showed ${what}.`);
  };
  const command = async body => { const r = await fetch(`${base}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': session }, body: JSON.stringify(body) }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d.value; };
  const window = await heard('WINDOW');
  function tell(line) { child.stdin.write(line + '\n'); }
  const shot = async (name, of = window) => { await sleep(1500); await exec('screencapture', ['-x', '-o', `-l${of}`, path.join(out, `${name}.png`)]); log(`screenshot ${name}.png`); };
  // The main screen (SCREEN: its frame, then its visible frame) and a part of it to capture, in AppKit's coordinates
  // (from its bottom left); without one, the whole main screen.
  const numbers = (await heard('SCREEN')).split(' '), full = frame(numbers.slice(0, 4).join(' '), true), screen = frame(numbers.slice(4).join(' '), true);
  const area = async (name, r) => {
    await sleep(1500);
    const x = Math.max(full.x, r?.x), y = Math.max(full.y, r?.y), w = Math.min(full.x + full.w, r?.x + r?.w) - x, h = Math.min(full.y + full.h, r?.y + r?.h) - y;
    await exec('screencapture', ['-x', ...(r ? [`-R${Math.round(x)},${Math.round(full.h - y - h)},${Math.round(w)},${Math.round(h)}`] : ['-m']), path.join(out, `${name}.png`)]);
    log(`screenshot ${name}.png`);
  };
  // The bee's box for Calculator: its panel's number, once it has shown.
  const box = async () => frame(await answer('BOX', `bee ${CALC}`)).number;
  const probe = async () => { delete said.PROBE; tell('probe'); return JSON.parse(await heard('PROBE', 15000)); };
  // The window's own page is up: its frame class is set and its state has arrived.
  const shown = async () => {
    let last = {};
    for (const until = Date.now() + 30000; Date.now() < until; await sleep(500)) { last = await probe(); if (/frame-mac/.test(last.frame) && last.ready === 'complete' && last.shown) return last; }
    throw new Error(`The window never showed its page: ${JSON.stringify(last)}`);
  };
  // Quit as a second launch would ask (the master token in ui.json): the app must end on its own, exit 0.
  const quit = async () => {
    const ui = JSON.parse(await fs.readFile(path.join(data, 'ui.json'), 'utf8'));
    await fetch(`http://127.0.0.1:${ui.port}/api/quit`, { method: 'POST', headers: { 'x-beedazzle-master': ui.master } });
    const end = await Promise.race([exited, sleep(20000).then(() => null)]);
    assert.ok(end, 'BeeDazzle did not quit within 20 s');
    assert.equal(end.code, 0, `BeeDazzle quit with ${JSON.stringify(end)}`);
    await assert.rejects(fs.access(path.join(data, 'ui.json')), 'ui.json is removed on quit');
    await logFile.close();
  };
  return { child, view, command, tell, shot, area, screen, answer, count, probe, shown, quit, page, box };
}
// A BEE or BOX line's window: { number, x, y, w, h }, or null for `hidden`. SCREEN's visible frame has no number.
function frame(text, bare = false) {
  if (text === 'hidden') return null;
  const n = text.split(' ').map(Number), [number, x, y, w, h] = bare ? [0, ...n] : n;
  assert.ok([x, y, w, h].every(Number.isFinite), `a frame: ${text}`);
  return { number, x, y, w, h };
}
const around = (r, pad) => ({ x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad });
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const inside = (r, s, inset) => r.x >= s.x + inset - 0.5 && r.y >= s.y + inset - 0.5 && r.x + r.w <= s.x + s.w - inset + 0.5 && r.y + r.h <= s.y + s.h - inset + 0.5;
const near = (a, b) => Math.abs(a - b) <= 1;

// The floating bee on its own: its first spot, other apps coming to the front, a spot it is put at with its box
// beside it, and hiding and showing it again.
async function beeFlow(run, look) {
  const visible = run.screen, where = async () => frame(await run.answer('BEE', 'bee where'));
  let bee = await where();
  assert.ok(bee, 'the bee shows at launch');
  assert.deepEqual([bee.w, bee.h], [64, 64]);
  assert.ok(near(bee.x + bee.w, visible.x + visible.w - 6) && near(bee.y + bee.h / 2, visible.y + visible.h / 2), `the bee starts at the right edge of the main screen, centred: ${JSON.stringify({ bee, visible })}`);
  await run.area(`floating-bee-${look}`, around(bee, 100));
  await run.area(`floating-bee-screen-${look}`);
  // Other apps coming to the front never move or hide it.
  const lines = run.count('BEE');
  for (const app of ['Calculator', 'Finder', 'Calculator']) { await exec('open', ['-a', app]); await sleep(1500); }
  assert.equal(run.count('BEE'), lines, 'the bee neither moved nor hid as other apps came to the front');
  assert.deepEqual(await where(), bee, 'the bee is where it was');
  await run.view(v => !v.bee?.open, 'the box still closed');
  // Put somewhere else (as a drop puts it): exactly there; its box opens next to it, inside the screen.
  const spot = { x: Math.round(visible.x + 200), y: Math.round(visible.y + 300) };
  bee = frame(await run.answer('BEE', `bee move ${spot.x} ${spot.y}`));
  assert.deepEqual([bee.x, bee.y], [spot.x, spot.y], 'the bee stays exactly where it was put');
  const box = frame(await run.answer('BOX', `bee ${CALC}`));
  await run.view(v => v.bee?.open && v.bee.app === CALC_APP, 'the bee’s box open for Calculator');
  assert.ok(inside(box, visible, 8), `the box is on the screen: ${JSON.stringify({ box, visible })}`);
  assert.ok(box.x >= bee.x + bee.w - 8 - 0.5 || box.x + box.w <= bee.x + 8 + 0.5, `the box is beside the bee: ${JSON.stringify({ box, bee })}`);
  assert.ok(box.y <= bee.y + bee.h / 2 && bee.y + bee.h / 2 <= box.y + box.h, 'the box is level with the bee');
  await run.area(`floating-bee-box-${look}`, around(union(bee, box), 24));
  // The app's name in the box's head goes back to its list of open apps (mac.js), without Swift.
  await run.command({ type: 'bee', op: 'choose' });
  await run.view(v => v.bee?.open && v.bee.picking && !v.bee.app && v.mac.running.some(a => a.id === CALC), 'the box’s list of open apps');
  await run.shot(`floating-bee-list-${look}`, box.number);
  run.tell('bee close');
  await run.view(v => !v.bee?.open, 'the box closed');
  // The menu bar's Choose an open app…: the box opens on the list.
  run.tell('bee choose');
  await run.view(v => v.bee?.open && v.bee.picking && !v.bee.app, 'the box opened on its list');
  run.tell('bee close');
  await run.view(v => !v.bee?.open, 'the box closed again');
  // Hidden, then shown again at the same spot; Settings' switch follows.
  assert.equal(await run.answer('BEE', 'bee hide'), 'hidden');
  await run.view(v => v.mac.sideBee === false, 'Show the bee off');
  assert.deepEqual(frame(await run.answer('BEE', 'bee show')), bee, 'the bee is back where it was');
  await run.view(v => v.mac.sideBee === true, 'Show the bee on');
}

// The bee's box for Calculator: idle, while the agent works (held), and answered; then Calculator's chat in the window.
async function boxFlow(run, look) {
  // Each look starts the box with no chat about Calculator.
  for (const chat of (await run.view(v => v.apps.some(a => a.id === CALC_APP && a.state === 'ready'), 'Calculator in the sidebar, open')).chats[CALC_APP] || []) await run.command({ type: 'delete-chat', app: CALC_APP, chat: chat.id });
  const panel = await run.box();
  await run.view(v => v.bee?.open && v.bee.app === CALC_APP, 'the bee’s box open for Calculator');
  await run.shot(`box-idle-${look}`, panel);
  await fs.writeFile(hold, '');
  const asked = await run.command({ type: 'ask', app: CALC_APP, text: 'Make the display bigger', page: run.page });
  await run.view(v => v.runs.some(r => r.app === CALC_APP && r.steps.some(s => s.tool === 'discover_app')), 'Calculator’s first step');
  await run.shot(`box-working-${look}`, panel);
  await fs.rm(hold);
  const done = await run.view(v => (v.messages[asked.chat] || []).some(m => m.role === 'bee'), 'Calculator’s answer');
  assert.deepEqual(done.messages[asked.chat].map(m => m.role), ['you', 'work', 'bee']);
  await run.shot(`box-answered-${look}`, panel);
  run.tell('bee close');
  await run.view(v => !v.bee?.open, 'the box closed');
  run.tell(`show ${CALC_APP}`);
  await run.shot(`mac-app-${look}`);
}

let failed = false, current = null;
try {
  // ---- light: a request from the window, watched live, then Settings ----
  const light = await launch('light');
  const ready = await light.view(v => v.agents.some(a => a.name === 'claude' && a.ready) && v.apps.some(a => a.id === 'discord'), 'Claude Code signed in and Discord listed');
  assert.equal(ready.os, 'macOS'); assert.ok(ready.mac, 'the Mac state reaches the window');
  await light.view(v => v.mac.accessibility.path.endsWith('.app'), 'Swift’s Mac state');
  current = light;
  const probe = await light.shown();
  await fs.writeFile(path.join(out, 'webkit.json'), JSON.stringify(probe, null, 2));
  log(`WebKit: ${JSON.stringify(probe)}`);
  assert.ok(probe.secure && probe.uuid, 'the page is a secure context with crypto.randomUUID');
  await light.view(v => (v.mods.discord || []).length === 2, 'the saved changes on the home page');
  await light.shot('home-light');
  // A switch on the home page: the change is kept for when Discord opens.
  await light.command({ type: 'toggle-mod', app: 'discord', id: 'big-text', on: true });
  await light.view(v => v.mods.discord.every(m => m.enabled), 'the change switched on');
  await fs.writeFile(hold, '');
  const asked = await light.command({ type: 'ask', app: 'discord', text: 'A calmer sidebar', page: light.page });
  light.tell('show discord');
  await light.view(v => v.runs.some(r => r.app === 'discord' && r.steps.some(s => s.tool === 'list_mods' && s.ok === true)), 'the first step while the agent works');
  await light.shot('chat-live-light');
  await fs.rm(hold);
  const done = await light.view(v => (v.messages[asked.chat] || []).some(m => m.role === 'bee'), 'the answer');
  assert.deepEqual(done.messages[asked.chat].map(m => m.role), ['you', 'work', 'bee']);
  assert.equal(done.spend.today.usd, 0.0421);
  await light.shot('chat-light');
  light.tell('show mac');
  await light.shot('settings-light');
  light.tell('show home');
  await light.shot('home-cost-light');
  await beeFlow(light, 'light');
  await boxFlow(light, 'light');
  await light.quit();
  log('light: request, steps, answer, cost, the floating bee, its box and quit all right');

  // ---- dark: the same chats after a restart ----
  const dark = await launch('dark');
  current = dark;
  await dark.shown();
  await dark.view(v => (v.chats.discord || []).length === 1 && (v.mods.discord || []).every(m => m.enabled), 'the Discord chat and the switched change kept from the last run');
  await dark.shot('home-dark');
  dark.tell('show discord');
  await dark.shot('chat-dark');
  dark.tell('show mac');
  await dark.shot('settings-dark');
  await beeFlow(dark, 'dark');
  await boxFlow(dark, 'dark');
  await dark.quit();
  log('dark: chats kept across a restart; quit all right');
} catch (e) {
  failed = true;
  console.error(`[mac-window] FAILED: ${e.stack || e.message}`);
  await current?.shot('failure').catch(() => {});
  await current?.area('failure-screen').catch(() => {});
} finally {
  // A copy that didn't quit is asked to (SIGTERM; never a force-quit).
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await Promise.race([new Promise(r => child.once('exit', r)), sleep(10000)]); }
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
