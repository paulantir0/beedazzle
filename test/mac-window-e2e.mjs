#!/usr/bin/env node
// The Mac window for real (MAC-WINDOW.md): the built BeeDazzle.app with a temp data folder and companion port,
// a fake Claude Code (test/mac-window-agent.mjs) and nothing installed. It asks the window's API for a change in
// Discord (turned on earlier, not installed), watches the steps arrive, and takes screenshots of the main window
// in light and dark: the home page, a chat while the agent works and after, and Settings' Mac sections.
// Then the side bee's box beside Calculator (a native Mac app, turned on with the bee): idle, while the agent works,
// and answered; and the main window on Calculator's chat, with Calculator in the sidebar.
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
// Calculator runs throughout, for the side bee (opening it twice just brings it forward).
await exec('open', ['-a', 'Calculator']);
const bin = path.join(dir, 'bin'), data = path.join(dir, 'data'), hold = path.join(dir, 'hold');
await fs.mkdir(bin); await fs.mkdir(data); await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path.join(root, 'test/mac-window-agent.mjs')}' "$@"\n`, { mode: 0o755 });
// Discord turned on earlier but not installed here: the agent's tools answer for it without the app.
// Two changes saved earlier, one off, for the home page and its switches.
const hour = 3600e3;
// Calculator, turned on with the side bee earlier: a Mac app changed through its own controls.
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
  const said = {}, waiters = [];
  readline.createInterface({ input: child.stdout }).on('line', line => {
    logFile.write(line + '\n');
    const m = /^BEEDAZZLE_(LINK|WINDOW|PROBE|BOX) (.+)$/.exec(line);
    if (m) { said[m[1]] = m[2]; for (const w of waiters.splice(0)) w(); }
  });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const heard = async (key, ms = 60000) => { for (const until = Date.now() + ms; !said[key]; ) { if (Date.now() > until) throw new Error(`BeeDazzle never printed ${key}.`); await Promise.race([new Promise(r => waiters.push(r)), sleep(500)]); } return said[key]; };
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
  const tell = line => child.stdin.write(line + '\n');
  const shot = async (name, of = window) => { await sleep(1500); await exec('screencapture', ['-x', '-o', `-l${of}`, path.join(out, `${name}.png`)]); log(`screenshot ${name}.png`); };
  // The side bee's box beside Calculator: its panel's number, once it has shown.
  const box = async () => { tell(`bee ${CALC}`); return heard('BOX', 20000); };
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
  return { child, view, command, tell, shot, probe, shown, quit, page, box };
}

// The box beside Calculator: idle, while the agent works (held), and answered; then Calculator's chat in the window.
async function boxFlow(run, look) {
  // Each look starts the box with no chat about Calculator.
  for (const chat of (await run.view(v => v.apps.some(a => a.id === CALC_APP && a.state === 'ready'), 'Calculator in the sidebar, open')).chats[CALC_APP] || []) await run.command({ type: 'delete-chat', app: CALC_APP, chat: chat.id });
  const panel = await run.box();
  await run.view(v => v.bee?.open && v.bee.app === CALC_APP, 'the bee’s box open at Calculator');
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
  await boxFlow(light, 'light');
  await light.quit();
  log('light: request, steps, answer, cost, the bee’s box and quit all right');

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
  await boxFlow(dark, 'dark');
  await dark.quit();
  log('dark: chats kept across a restart; quit all right');
} catch (e) {
  failed = true;
  console.error(`[mac-window] FAILED: ${e.stack || e.message}`);
  await current?.shot('failure').catch(() => {});
} finally {
  // A copy that didn't quit is asked to (SIGTERM; never a force-quit).
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await Promise.race([new Promise(r => child.once('exit', r)), sleep(10000)]); }
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
