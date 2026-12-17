// The side bee (desktop/host/sidebee.mjs and its parts) on fakes: where the tab and the box go, when they
// show, its setting and the box's commands in the shell, the pages the window server serves for it, and
// the Linux foreground watch (linux-x11.mjs, linux.mjs) against a stand-in X server and /proc. The real
// thing, on an X server: test/side-bee-linux.e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { SideBee, beeRect, boxRect, screenOf, place, clamp, BEE, BOX } from '../desktop/host/sidebee.mjs';
import { Shell } from '../desktop/host/shell.mjs';
import { createUiServer } from '../desktop/host/ui-server.mjs';
import { createAdapter } from '../desktop/host/linux.mjs';
import { followForeground, parseDisplay, parseXauthority, pickCookie, parseSetup, EVENT, ATOM, X11 } from '../desktop/host/linux-x11.mjs';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../desktop/host/ui');
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const SCREEN = { x: 0, y: 0, width: 1920, height: 1080 };
const WORK = { x: 0, y: 32, width: 1920, height: 1048 }; // a top panel
const DISPLAYS = [{ bounds: SCREEN, workArea: WORK, primary: true }, { bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, workArea: { x: 1920, y: 0, width: 1280, height: 1024 }, primary: false }];

// ---- geometry (DesktopGeometry.toggle and .composer) ----
test('the tab sits 8 px inside the window’s right edge, centred, and the box beside it inside the window', () => {
  const win = { x: 200, y: 150, width: 900, height: 600 };
  const bee = beeRect(win, WORK);
  assert.deepEqual(bee, { x: 1050, y: 422, ...BEE });
  assert.deepEqual(boxRect(bee, win, WORK), { x: 670, y: 210, ...BOX });
  // Mac's numbers: toggle x = maxX - 50, y = midY - 28; composer x = toggle.minX - 380, y = toggle.midY - 240.
  assert.equal(bee.x, win.x + win.width - 50);
  assert.equal(bee.y, win.y + win.height / 2 - 28);
});

test('near the screen’s edges the tab stays 6 px inside it and the box 8 px', () => {
  // A window running off the right edge: the tab is kept on screen.
  const off = { x: 1700, y: 100, width: 800, height: 700 };
  assert.deepEqual(beeRect(off, WORK), { x: 1920 - 6 - 42, y: 422, ...BEE });
  // A window under the top panel: kept below it.
  assert.equal(beeRect({ x: 0, y: -400, width: 600, height: 500 }, WORK).y, WORK.y + 6);
  // A window too small for the box: the box goes by the screen instead, still left of the tab.
  const small = { x: 1300, y: 500, width: 300, height: 200 };
  const bee = beeRect(small, WORK), box = boxRect(bee, small, WORK);
  assert.deepEqual(box, { x: bee.x - 380, y: bee.y + 28 - 240, ...BOX });
  // At the left edge of the screen the box stays on it.
  const left = beeRect({ x: 0, y: 300, width: 320, height: 300 }, WORK);
  assert.equal(boxRect(left, { x: 0, y: 300, width: 320, height: 300 }, WORK).x, 8);
  assert.deepEqual(clamp({ x: -50, y: 5000, width: 10, height: 10 }, { x: 0, y: 0, width: 100, height: 100 }), { x: 0, y: 90, width: 10, height: 10 });
});

test('the screen is the one the window is mostly on; docked, the right edge of the main screen', () => {
  assert.deepEqual(screenOf({ x: 1800, y: 100, width: 600, height: 400 }, DISPLAYS), DISPLAYS[1].workArea);
  assert.deepEqual(screenOf({ x: 100, y: 100, width: 600, height: 400 }, DISPLAYS), WORK);
  assert.deepEqual(screenOf({ x: -9000, y: 0, width: 10, height: 10 }, DISPLAYS), WORK, 'off every screen: the main one');
  const docked = place({ app: null, bounds: null }, DISPLAYS);
  assert.deepEqual(docked.bee, { x: 1920 - 50, y: Math.round(32 + 1048 / 2 - 28), ...BEE });
  assert.equal(docked.box.x, docked.bee.x - 380);
  assert.equal(place({ app: 'discord', bounds: { x: 0, y: 0, width: 10, height: 10 } }, []), null);
});

// ---- when it shows ----
const ROWS = [
  { id: 'discord', name: 'Discord', group: 'ready', state: 'ready' },
  { id: 'app:slack', name: 'Slack', group: 'ready', state: 'enable' },
  { id: 'app:google-chrome', name: 'Google Chrome', group: 'other', state: 'unsupported' },
  { id: 'app:steam', name: 'Steam', group: 'other', state: 'unsupported', note: 'Steam runs games' },
  { id: 'web', name: 'Websites in Chrome', group: 'web', state: 'ready' },
];
function fakeView() {
  const calls = [];
  const view = {
    calls, bee: null, box: null, focused: false, main: false, trayState: undefined,
    showBee(rect, opts) { view.bee = { rect, ...opts }; calls.push(['showBee', rect, opts]); },
    hideBee() { view.bee = null; calls.push(['hideBee']); },
    showBox(rect, { focus = false } = {}) { view.box = rect; if (focus) view.focused = true; calls.push(['showBox', rect, focus]); },
    hideBox() { view.box = null; view.focused = false; calls.push(['hideBox']); },
    mainFocused: () => view.main,
    tray(state) { view.trayState = state; },
  };
  return view;
}
function fakeBee({ adapter, rows = ROWS, on = true, own } = {}) {
  const view = fakeView(), published = [], commands = [];
  const shell = { apps: () => rows, setBee: s => published.push(s), command: async body => { commands.push(body); } };
  let watcher = null;
  adapter ||= { watchForeground: async (cb, opts) => { watcher = { cb, opts }; cb(null, 'none'); return () => { watcher = null; }; },
    listApps: async () => [{ id: 'discord', running: true }, { id: 'app:slack', running: true }, { id: 'app:obsidian', running: false }, { id: 'app:google-chrome', running: true }] };
  const bee = new SideBee({ adapter, shell, view, displays: () => DISPLAYS, own: own || (pid => pid === 999), on });
  const fg = (target, why = 'focus') => watcher.cb(target, why);
  return { bee, view, published, commands, fg, watcher: () => watcher, last: () => published.at(-1) };
}
const DISCORD = { app: 'discord', name: 'Discord', pid: 10, window: '0x1', title: 'Discord', bounds: { x: 200, y: 150, width: 900, height: 600 }, fullscreen: false, minimized: false };

test('the bee shows for an app BeeDazzle can change, enabled or not, at its window', async () => {
  const { bee, view, fg, last } = fakeBee();
  await bee.start();
  assert.equal(view.bee, null);
  fg(DISCORD);
  assert.deepEqual(view.bee.rect, { x: 1050, y: 422, ...BEE });
  assert.equal(view.bee.name, 'Discord');
  assert.deepEqual(last(), { on: true, available: true, mode: 'follow', app: 'discord', docked: false, open: false, opened: 0 });
  // Slack isn't enabled yet: it still gets the bee (its box offers Enable).
  fg({ ...DISCORD, app: 'app:slack', window: '0x2' });
  assert.ok(view.bee);
  assert.equal(last().app, 'app:slack');
  // It follows the window.
  fg({ ...DISCORD, app: 'app:slack', window: '0x2', bounds: { x: 400, y: 250, width: 800, height: 500 } });
  assert.deepEqual(view.bee.rect, { x: 1150, y: 472, ...BEE });
});

test('it never shows for browsers, refused apps, unknown windows, full screen, minimized or BeeDazzle itself', async () => {
  const { bee, view, fg } = fakeBee();
  await bee.start();
  for (const [target, why] of [[{ ...DISCORD, app: 'app:google-chrome' }], [{ ...DISCORD, app: 'app:steam' }], [{ ...DISCORD, app: 'app:never-listed' }], [{ ...DISCORD, app: 'web' }],
    [{ ...DISCORD, fullscreen: true }, 'fullscreen'], [{ ...DISCORD, minimized: true }], [null, 'system'], [null, 'secure'], [null, 'none'], [null, 'self'], [{ ...DISCORD, pid: 999 }]]) {
    fg(DISCORD); assert.ok(view.bee, 'shown before');
    fg(target, why);
    assert.equal(view.bee, null, JSON.stringify([target, why]));
  }
});

test('the box opens on a click, keeps the app while it has focus, and closes on Escape, X or another app', async () => {
  const { bee, view, fg, last } = fakeBee();
  await bee.start();
  fg(DISCORD);
  bee.toggle();
  assert.deepEqual(view.box, { x: 670, y: 210, ...BOX });
  assert.equal(view.focused, true);
  assert.equal(view.bee.open, true, 'the tab shows an X');
  assert.deepEqual([last().open, last().opened], [true, 1]);
  // The box took focus: BeeDazzle's own window in front keeps it (and a file chooser it opened).
  fg(null, 'self');
  assert.ok(view.box); assert.ok(view.bee);
  // Back in the app: still open. A second window of the same app (or the app restarted): still open, moved.
  fg(DISCORD); assert.ok(view.box);
  fg({ ...DISCORD, window: '0x9', bounds: { x: 400, y: 250, width: 800, height: 500 } });
  assert.deepEqual(view.box, { x: 770, y: 260, ...BOX });
  // Its X, Escape (both the `bee` command's close) or the tab again: closed, the bee stays.
  await bee.handle({ op: 'close' });
  assert.equal(view.box, null); assert.ok(view.bee); assert.equal(view.bee.open, false);
  bee.toggle(); assert.ok(view.box);
  bee.toggle(); assert.equal(view.box, null);
  // Another app: the box closes.
  bee.toggle(); fg({ ...DISCORD, app: 'app:slack', window: '0x2' });
  assert.equal(view.box, null); assert.equal(last().app, 'app:slack');
  // BeeDazzle's main window in front: both hide.
  bee.toggle(); view.main = true; fg(null, 'self');
  assert.equal(view.bee, null); assert.equal(view.box, null);
});

test('the setting turns the bee off and on, and stops the watch while off', async () => {
  const t = fakeBee();
  await t.bee.start();
  t.fg(DISCORD);
  await t.bee.handle({ op: 'setting', on: false });
  assert.equal(t.view.bee, null);
  assert.equal(t.watcher(), null, 'no watch while off');
  assert.equal(t.last().on, false);
  await t.bee.handle({ op: 'setting', on: true });
  assert.ok(t.watcher());
  t.fg(DISCORD);
  assert.ok(t.view.bee);
  // Off from the start: no watch at all.
  const off = fakeBee({ on: false });
  await off.bee.start();
  assert.equal(off.watcher(), null);
});

test('where windows can’t be read the bee docks at the screen’s edge and the box asks which open app', async () => {
  const { bee, view, fg, last } = fakeBee();
  await bee.start();
  fg({ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false, minimized: false }, 'docked');
  assert.deepEqual(view.bee.rect, place({ bounds: null }, DISPLAYS).bee);
  assert.equal(last().mode, 'docked');
  bee.toggle();
  await tick();
  // Running apps it can change (not Chrome, not Obsidian, which is closed).
  assert.deepEqual(last().running, ['discord', 'app:slack']);
  assert.equal(last().app, null);
  await bee.handle({ op: 'pick', app: 'app:slack' });
  assert.deepEqual([last().app, last().docked, last().open], ['app:slack', true, true]);
  // The choice stays while the box is open, whatever the watch says.
  fg({ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false, minimized: false }, 'docked');
  assert.equal(last().app, 'app:slack');
  await bee.handle({ op: 'pick', app: 'app:google-chrome' });
  assert.equal(last().app, 'app:slack', 'not an app BeeDazzle can change');
  await bee.handle({ op: 'choose' });
  assert.equal(last().app, null);
  await tick();
  assert.deepEqual(last().running, ['discord', 'app:slack']);
  await bee.handle({ op: 'close' });
  assert.equal(last().app, null);
});

test('the tray changes or undoes in the app last in front', async () => {
  const { bee, view, fg, commands } = fakeBee();
  await bee.start();
  assert.deepEqual(view.trayState, { on: true, available: true, app: null, name: '' });
  await bee.undoCurrent();
  assert.deepEqual(commands, [], 'nothing to undo in yet');
  fg(DISCORD);
  fg(null, 'system'); // the tray took the focus
  assert.deepEqual(view.trayState, { on: true, available: true, app: 'discord', name: 'Discord' });
  await bee.undoCurrent();
  assert.deepEqual(commands, [{ type: 'undo', app: 'discord' }]);
  bee.openCurrent();
  assert.equal(view.focused, true);
  assert.deepEqual(view.box, { x: 670, y: 210, ...BOX }, 'at Discord’s window');
  fg(null, 'self');
  assert.ok(view.box);
});

test('until the window’s app list is in, the adapter’s word is taken (browsers still left out)', async () => {
  const rows = [];
  const t = fakeBee({ rows });
  const shell = { apps: () => rows, setBee() {}, appsLoaded: false };
  const bee = new SideBee({ adapter: { watchForeground: async cb => { t.fg = (x, why = 'focus') => cb(x, why); cb(null, 'none'); return () => {}; } }, shell, view: t.view, displays: () => DISPLAYS });
  await bee.start();
  t.fg({ ...DISCORD, app: 'app:slack', name: 'Slack' });
  assert.ok(t.view.bee, 'shown before the list is in');
  assert.equal(t.view.bee.name, 'Slack');
  t.fg({ ...DISCORD, app: 'app:google-chrome', name: 'Google Chrome', window: '0x5' });
  assert.equal(t.view.bee, null, 'a browser, even before the list');
  t.fg({ ...DISCORD, app: 'app:slack', name: 'Slack', window: '0x6' });
  assert.ok(t.view.bee);
  // The list comes in without Slack among the apps it can change: the bee goes.
  rows.push({ id: 'app:slack', name: 'Slack', group: 'other' }); shell.appsLoaded = true;
  await bee.handle({ op: 'apps' });
  assert.equal(t.view.bee, null);
});

test('an adapter without a foreground member: no bee, no errors; one that can only look once is polled', async () => {
  const none = fakeBee({ adapter: { listApps: async () => [] } });
  await none.bee.start();
  assert.equal(none.bee.available, false);
  assert.equal(none.last().available, false);
  assert.equal(none.last().mode, 'unavailable');
  none.bee.toggle(); none.bee.openCurrent();
  assert.equal(none.view.bee, null);
  let answer = null, asked = 0;
  const intervals = [];
  const polled = new SideBee({ adapter: { foreground: async () => { asked++; return answer; } }, shell: { apps: () => ROWS, setBee() {} }, view: fakeView(), displays: () => DISPLAYS,
    clock: { setInterval: (fn, ms) => { intervals.push([fn, ms]); return 1; }, clearInterval: () => intervals.pop() } });
  await polled.start();
  assert.equal(intervals[0][1], 250);
  answer = DISCORD; await intervals[0][0]();
  assert.ok(polled.view.bee);
  const shown = polled.view.calls.length;
  await intervals[0][0]();
  assert.equal(polled.view.calls.length, shown, 'nothing changed: nothing redrawn');
  assert.equal(asked, 3);
  await polled.setEnabled(false);
  assert.equal(intervals.length, 0, 'the poll stops');
});

// ---- the shell: the setting, the box's commands, "Open in BeeDazzle" ----
function fakeCompanion() {
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => child.emit('exit', 0);
  child.stdin.on('finish', () => setImmediate(() => child.emit('exit', 0)));
  return child;
}
async function shellWith(prefs) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-side-bee-'));
  if (prefs) await fs.writeFile(path.join(dataDir, 'window.json'), JSON.stringify(prefs));
  const adapter = { os: 'linux', label: 'Linux', agentPath: async () => [], listApps: async () => [{ id: 'discord', name: 'Discord', engine: 'electron', running: true }],
    inventory: async () => [], autostart: { enabled: async () => false }, focus: async () => {}, openExternal: async () => {} };
  const shell = new Shell({ adapter, desktopDir: '/b/desktop', bundleDir: '/b', dataDir, env: { PATH: '/usr/bin' }, spawn: () => fakeCompanion() });
  await shell.start();
  await tick();
  return { shell, dataDir };
}

test('the shell keeps “Show the side bee in my apps” in the data folder, on by default', async () => {
  const { shell, dataDir } = await shellWith();
  try {
    assert.equal(shell.view().sideBee, true);
    const seen = [];
    await assert.rejects(shell.command({ type: 'bee', op: 'toggle' }), /isn’t available/);
    shell.onBee = body => { seen.push(body); };
    await shell.command({ type: 'side-bee', on: false });
    assert.equal(shell.view().sideBee, false);
    assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'window.json'), 'utf8')).sideBee, false);
    assert.deepEqual(seen.at(-1), { op: 'setting', on: false });
    // Choosing a model keeps it.
    await shell.command({ type: 'select-agent', name: 'claude' }).catch(() => {});
    assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'window.json'), 'utf8')).sideBee, false);
    // The box's commands, checked before they reach the bee.
    await shell.command({ type: 'bee', op: 'toggle' });
    await shell.command({ type: 'bee', op: 'pick', app: 'discord' });
    await shell.command({ type: 'bee', op: 'choose' });
    assert.deepEqual(seen.slice(1), [{ op: 'toggle' }, { op: 'pick', app: 'discord' }, { op: 'choose' }]);
    await assert.rejects(shell.command({ type: 'bee', op: 'pick', app: 'app:not-listed' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'bee', op: 'explode' }), /Unknown side bee action/);
    // What the bee publishes reaches every page.
    shell.setBee({ on: false, app: 'discord', open: true, opened: 2 });
    assert.deepEqual(shell.view().bee, { on: false, app: 'discord', open: true, opened: 2 });
  } finally { await shell.quit().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }); }
  const off = await shellWith({ sideBee: false, models: {} });
  try { assert.equal(off.shell.view().sideBee, false); } finally { await off.shell.quit().catch(() => {}); await fs.rm(off.dataDir, { recursive: true, force: true }); }
});

test('the shell sends a window’s state only when it changed', async () => {
  const { shell, dataDir } = await shellWith();
  try {
    const lines = [];
    const off = shell.subscribe(line => lines.push(line));
    assert.equal(lines.length, 1, 'a new window gets the state at once');
    // The companion's status every second or two, with nothing new: nothing sent.
    for (let i = 0; i < 4; i++) { shell.publish(); await tick(5); }
    shell.change({ error: '' });
    await tick(5);
    assert.equal(lines.length, 1, 'the same state again: not sent');
    shell.change({ error: 'Something changed' });
    await tick(5);
    assert.equal(lines.length, 2);
    assert.match(lines.at(-1), /Something changed/);
    shell.publish(); await tick(5);
    assert.equal(lines.length, 2);
    off();
  } finally { await shell.quit().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }); }
});

test('“Open in BeeDazzle” opens the main window on that app’s chat', async () => {
  const { shell, dataDir } = await shellWith();
  try {
    let opened = 0;
    shell.openWindow = async () => { opened++; };
    const chat = shell.newChat('discord');
    shell.push('discord', chat.id, { role: 'you', text: 'Hide the member list' });
    await shell.command({ type: 'show-chat', app: 'discord', chat: chat.id });
    const show = shell.view().show;
    assert.equal(show.app, 'discord'); assert.equal(show.chat, chat.id); assert.ok(show.nonce); assert.ok(Date.now() - show.at < 1000);
    assert.equal(opened, 1);
    await shell.command({ type: 'show-chat', app: 'discord' });
    assert.equal(shell.view().show.chat, undefined);
    assert.notEqual(shell.view().show.nonce, show.nonce);
    await assert.rejects(shell.command({ type: 'show-chat', app: 'discord', chat: 'gone' }), /deleted/);
    await assert.rejects(shell.command({ type: 'show-chat', app: 'app:nope' }), /Choose an app/);
  } finally { await shell.quit().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }); }
});

// ---- the pages ----
test('the window server serves the box (/box) and the tab’s page under the same rules', async () => {
  const server = createUiServer({ shell: { subscribe: () => () => {} }, uiDir: ui, assets: {} });
  const port = await server.listen();
  try {
    const box = await fetch(`http://127.0.0.1:${port}/box`);
    assert.equal(box.status, 200);
    assert.match(box.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(await box.text(), /What do you want to change\?/);
    for (const [route, type] of [['/bee.html', 'text/html'], ['/bee.css', 'text/css']]) {
      const r = await fetch(`http://127.0.0.1:${port}${route}`);
      assert.equal(r.status, 200, route); assert.match(r.headers.get('content-type'), new RegExp(type));
      if (type === 'text/html') assert.ok(r.headers.get('content-security-policy'));
    }
    assert.match(server.link('/box'), new RegExp(`^http://127\\.0\\.0\\.1:${port}/box#[0-9a-f]{64}$`));
    assert.match(server.link(), new RegExp(`^http://127\\.0\\.0\\.1:${port}/#[0-9a-f]{64}$`));
    assert.match(server.link('/elsewhere'), /\/#/, 'only known views');
    // The box's one-time code is a window code like any other.
    const code = server.link('/box').split('#')[1];
    const session = await fetch(`http://127.0.0.1:${port}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
    assert.equal(session.status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/bee-preload.cjs`)).status, 404, 'the preload is never served');
  } finally { await server.close(); }
});

test('the box view keeps to the window’s own code: one page, one composer', async () => {
  const html = await fs.readFile(path.join(ui, 'index.html'), 'utf8'), app = await fs.readFile(path.join(ui, 'app.js'), 'utf8');
  assert.equal((html.match(/id="composer"/g) || []).length, 1);
  assert.match(html, /id="box-head"/); assert.match(html, /What do you want to change\?/);
  assert.match(html, /Show the side bee in my apps/);
  assert.match(app, /location\.pathname === '\/box'/);
  // It never moves the main window's choices.
  assert.match(app, /const savePicks = \(\) => \{ if \(!boxMode\)/);
});

// ---- the Linux foreground watch ----
test('X11 basics: DISPLAY, the session cookie and the server’s setup', () => {
  assert.deepEqual(parseDisplay(':1'), { host: '', number: '1', screen: 0 });
  assert.deepEqual(parseDisplay('unix:0.1'), { host: '', number: '0', screen: 1 });
  assert.deepEqual(parseDisplay('localhost:10.0'), { host: 'localhost', number: '10', screen: 0 });
  assert.equal(parseDisplay('wayland-0'), null); assert.equal(parseDisplay(''), null);
  const entry = (family, address, number, name, data) => {
    const field = s => { const b = Buffer.from(s, 'latin1'), n = Buffer.alloc(2); n.writeUInt16BE(b.length); return Buffer.concat([n, b]); };
    const f = Buffer.alloc(2); f.writeUInt16BE(family);
    return Buffer.concat([f, field(address), field(number), field(name), field(data)]);
  };
  const file = Buffer.concat([entry(256, 'other-host', '1', 'MIT-MAGIC-COOKIE-1', 'aaaaaaaaaaaaaaaa'), entry(256, 'here', '1', 'MIT-MAGIC-COOKIE-1', 'bbbbbbbbbbbbbbbb'), entry(65535, '', '', 'MIT-MAGIC-COOKIE-1', 'cccccccccccccccc')]);
  const entries = parseXauthority(file);
  assert.equal(entries.length, 3);
  assert.equal(pickCookie(entries, { number: '1', hostname: 'here' }).data.toString(), 'bbbbbbbbbbbbbbbb');
  assert.equal(pickCookie(entries, { number: '2', hostname: 'elsewhere' }).data.toString(), 'cccccccccccccccc', 'the wildcard');
  assert.deepEqual(parseXauthority(file.subarray(0, 7)), [], 'a cut file');
  // A setup reply with one screen and no formats.
  const setup = Buffer.alloc(40 + 4 + 40);
  setup.writeUInt32LE(0x200000, 12); setup.writeUInt32LE(0x1fffff, 16); setup.writeUInt16LE(4, 24); setup[28] = 1; setup[29] = 0;
  setup.write('Test', 40); setup.writeUInt32LE(0x3a7, 44); setup.writeUInt16LE(1600, 64); setup.writeUInt16LE(1000, 66); setup.writeUInt32LE(0x21, 76); setup[82] = 24;
  assert.deepEqual(parseSetup(setup), { base: 0x200000, mask: 0x1fffff, roots: [{ root: 0x3a7, visual: 0x21, depth: 24, width: 1600, height: 1000 }] });
});

test('the X11 client matches replies, errors and events to its requests', async () => {
  const written = [];
  const socket = new EventEmitter(); socket.write = b => written.push(b); socket.destroy = () => {};
  const x = new X11(socket, { base: 0x400000, mask: 0x1fffff, roots: [{ root: 0x100 }] });
  const events = []; x.onEvent = e => events.push(e);
  const geometry = x.geometry(0x123), translate = x.translate(0x123, 0x100);
  assert.equal(written.length, 2);
  assert.deepEqual([written[0][0], written[0].readUInt16LE(2)], [14, 2], 'GetGeometry, two words');
  const reply = (seq, fill) => { const b = Buffer.alloc(32); b[0] = 1; b.writeUInt16LE(seq, 2); fill(b); return b; };
  const event = Buffer.alloc(32); event[0] = EVENT.ConfigureNotify; event.writeUInt32LE(0x100, 4); event.writeUInt32LE(0x55, 8); event.writeInt16LE(-5, 16);
  const error = Buffer.alloc(32); error[0] = 0; error[1] = 3; error.writeUInt16LE(2, 2);
  // Split across chunks, with an event between the two answers.
  const all = Buffer.concat([reply(1, b => { b.writeInt16LE(10, 12); b.writeInt16LE(20, 14); b.writeUInt16LE(300, 16); b.writeUInt16LE(200, 18); }), event, error]);
  socket.emit('data', all.subarray(0, 40)); socket.emit('data', all.subarray(40));
  assert.deepEqual(await geometry, { root: 0, x: 10, y: 20, width: 300, height: 200, border: 0 });
  await assert.rejects(translate, e => e.code === 3);
  assert.deepEqual(events[0], { type: EVENT.ConfigureNotify, event: 0x100, window: 0x55, above: 0, x: -5, y: 0, width: 0, height: 0, override: false });
  const pending = x.tree(0x1);
  socket.emit('close');
  await assert.rejects(pending, /closed/);
  await assert.rejects(x.geometry(1), /closed/);
});

// A stand-in X server for the watch: windows with properties and geometry, and events to send.
function fakeX(windows, { active = 0 } = {}) {
  const atoms = new Map();
  const x = {
    root: 1, closed: false, selected: new Map(), raised: [],
    onEvent: () => {}, onClose: () => {},
    atom: async name => { if (!atoms.has(name)) atoms.set(name, 1000 + atoms.size); return atoms.get(name); },
    async atomsOf(names) { const out = {}; for (const n of names) out[n] = await x.atom(n); return out; },
    win(id) { const w = windows[id]; if (!w) throw Object.assign(new Error('BadWindow'), { code: 3 }); return w; },
    async cardinals(window, prop) {
      if (window === 1) return prop === atoms.get('_NET_ACTIVE_WINDOW') ? [active] : [];
      const w = x.win(window), name = [...atoms].find(([, a]) => a === prop)?.[0] || (prop === ATOM.WM_TRANSIENT_FOR ? 'WM_TRANSIENT_FOR' : '');
      const v = w.props?.[name];
      return Array.isArray(v) ? v.map(a => typeof a === 'string' ? atoms.get(a) ?? 0 : a) : [];
    },
    async text(window) { return x.win(window).title || ''; },
    async translate(window) { const w = x.win(window); return { x: w.x, y: w.y, child: 0 }; },
    async geometry(window) { const w = x.win(window); return { x: 0, y: 0, width: w.width, height: w.height, border: 0 }; },
    async tree(window) { return { root: 1, parent: x.win(window).parent || 1, children: [] }; },
    async clientPid(window) { return x.win(window).pid || 0; },
    async selectInput(window, mask) { x.selected.set(window, mask); },
    close() { x.closed = true; },
    setActive(id) { active = id; x.onEvent({ type: EVENT.PropertyNotify, window: 1, atom: atoms.get('_NET_ACTIVE_WINDOW') }); },
  };
  return x;
}

test('the X11 watch reports the window in front: its app, frame, state, and changes as they happen', async () => {
  const windows = {
    10: { pid: 100, x: 200, y: 180, width: 900, height: 568, title: 'Discord', props: { _NET_FRAME_EXTENTS: [0, 0, 32, 0] } },
    11: { pid: 100, x: 400, y: 300, width: 300, height: 200, title: 'Settings', props: { WM_TRANSIENT_FOR: [10] } },
    20: { pid: 200, x: 0, y: 0, width: 1600, height: 1000, props: { _GTK_FRAME_EXTENTS: [20, 20, 10, 30], _NET_WM_STATE: ['_NET_WM_STATE_FULLSCREEN'] } },
    30: { pid: 300, x: 0, y: 0, width: 1600, height: 40, props: { _NET_WM_WINDOW_TYPE: ['_NET_WM_WINDOW_TYPE_DOCK'] } },
    40: { pid: 7, x: 10, y: 10, width: 42, height: 56 },
    50: { pid: 400, x: 10, y: 10, width: 400, height: 300, props: { _NET_WM_STATE: ['_NET_WM_STATE_HIDDEN'] } },
    60: { pid: 500, x: 10, y: 10, width: 400, height: 300 },
  };
  const x = fakeX(windows, { active: 10 });
  const owners = { 100: { app: 'discord', name: 'Discord' }, 200: { app: 'app:code', name: 'Visual Studio Code' }, 300: null, 7: { self: true }, 400: { app: 'app:slack', name: 'Slack' }, 500: { refused: 'A game' } };
  const seen = [];
  const stop = await followForeground(x, { appOf: async pid => owners[pid] ?? null, onChange: (t, why) => seen.push([t, why]), toDip: r => ({ x: r.x / 2, y: r.y / 2, width: r.width / 2, height: r.height / 2 }), frame: 1 });
  // The title bar the window manager draws (frame extents) is part of the window; toDip applies.
  assert.deepEqual(seen.at(-1), [{ app: 'discord', name: 'Discord', pid: 100, window: '0xa', title: 'Discord', bounds: { x: 100, y: 74, width: 450, height: 300 }, fullscreen: false, minimized: false }, 'focus']);
  assert.ok(x.selected.get(1), 'focus changes and moves on the root'); assert.ok(x.selected.get(10), 'its own changes');
  const step = async fn => { fn(); await tick(10); };
  // A move: one call; the same again: none.
  await step(() => { windows[10].x = 300; x.onEvent({ type: EVENT.ConfigureNotify, event: 1, window: 10 }); });
  assert.equal(seen.at(-1)[0].bounds.x, 150);
  const count = seen.length;
  await step(() => x.onEvent({ type: EVENT.ConfigureNotify, event: 1, window: 10 }));
  assert.equal(seen.length, count, 'nothing changed: no call');
  // A dialog stands for its window.
  await step(() => x.setActive(11));
  assert.equal(seen.at(-1)[0].window, '0xa');
  // A client-side-decorated window without its shadow margin, full screen.
  await step(() => x.setActive(20));
  assert.deepEqual(seen.at(-1)[0].bounds, { x: 10, y: 5, width: 780, height: 480 });
  assert.equal(seen.at(-1)[0].fullscreen, true); assert.equal(seen.at(-1)[1], 'fullscreen');
  for (const [id, why] of [[30, 'system'], [40, 'self'], [50, 'minimized'], [60, 'refused'], [0, 'none']]) {
    await step(() => x.setActive(id));
    assert.deepEqual(seen.at(-1), [null, why], `window ${id}`);
  }
  // The window in front closes before the window manager names another: nothing, then the next one.
  await step(() => x.setActive(10));
  delete windows[10];
  await step(() => x.onEvent({ type: EVENT.DestroyNotify, event: 10, window: 10 }));
  assert.deepEqual(seen.at(-1), [null, 'none']);
  windows[10] = { pid: 100, x: 0, y: 0, width: 800, height: 600 };
  await tick(600);
  assert.equal(seen.at(-1)[0]?.app, 'discord', 'looked again (the id came back: X servers reuse them)');
  // The X server goes away: one call, then nothing.
  x.onClose();
  assert.deepEqual(seen.at(-1), [null, 'unavailable']);
  stop();
  assert.equal(x.closed, true);
});

test('on Wayland the watch docks for anything it can’t see, and follows XWayland windows it can', async () => {
  const windows = { 10: { pid: 100, x: 0, y: 0, width: 800, height: 600 } };
  const x = fakeX(windows, { active: 0 });
  const seen = [];
  const stop = await followForeground(x, { appOf: async pid => pid === 100 ? { app: 'discord', name: 'Discord' } : null, onChange: (t, why) => seen.push([t, why]), docked: true, frame: 1 });
  assert.deepEqual(seen.at(-1), [{ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false, minimized: false }, 'docked']);
  x.setActive(10); await tick(10);
  assert.equal(seen.at(-1)[0].app, 'discord');
  stop();
});

test('the Linux adapter: whose window a process’s is, and what it says without an X display', async () => {
  // A fake /proc: Discord (42) with a child (43), BeeDazzle (7) and something else (50).
  const procs = { 42: { exe: '/usr/share/discord/Discord', ppid: 1 }, 43: { exe: '/usr/share/discord/chrome_crashpad_handler', ppid: 42 }, 7: { exe: '/opt/BeeDazzle/beedazzle', ppid: 1 }, 50: { exe: '/usr/bin/gedit', ppid: 1 }, 51: { exe: '/usr/bin/xterm', ppid: 7 } };
  const fsFake = {
    readdir: async () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); },
    readFile: async file => { const m = /^\/proc\/(\d+)\/stat$/.exec(file); if (m && procs[m[1]]) return `${m[1]} (x) S ${procs[m[1]].ppid} 0 0`; throw Object.assign(new Error('no'), { code: 'ENOENT' }); },
    readlink: async file => { const m = /^\/proc\/(\d+)\/exe$/.exec(file); if (m && procs[m[1]]) return procs[m[1]].exe; throw new Error('gone'); },
    access: async () => { throw new Error('no'); }, stat: async () => { throw new Error('no'); },
  };
  const install = { kind: 'native', id: '/usr/share/discord/Discord', command: ['/usr/share/discord/Discord'], owns: async exe => exe === '/usr/share/discord/Discord' };
  const logs = [];
  const windows = { 1: {}, 100: { pid: 42, x: 0, y: 0, width: 800, height: 600 }, 101: { pid: 43, x: 0, y: 0, width: 800, height: 600 }, 102: { pid: 7, x: 0, y: 0, width: 42, height: 56 }, 103: { pid: 50, x: 0, y: 0, width: 400, height: 300 }, 104: { pid: 51, x: 0, y: 0, width: 400, height: 300 } };
  let x;
  const make = env => createAdapter({ env, home: '/home/a', fs: fsFake, installs: async app => app === 'discord' ? [install] : [], pid: 7, log: line => logs.push(line), x11: async () => (x = fakeX(windows, { active: 100 })) });
  const a = make({ DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' });
  assert.equal((await a.foreground()).app, 'discord');
  assert.match(logs.at(-1), /X11 \(GNOME\): following the window in front/);
  const seen = [];
  const stop = await a.watchForeground((t, why) => seen.push([t?.app ?? null, why]));
  for (const [id, expect] of [[101, ['discord', 'focus']], [102, [null, 'self']], [103, [null, 'unknown']], [104, [null, 'self']]]) {
    x.setActive(id); await tick(30);
    assert.deepEqual(seen.at(-1), expect, `window ${id}`);
  }
  stop();
  // No display: the watch says so once and stops.
  const none = make({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' });
  const out = [];
  await none.watchForeground((t, why) => out.push([t, why]));
  assert.deepEqual(out, [[null, 'unavailable']]);
  assert.match(logs.at(-1), /no XWayland/);
  // Wayland with XWayland: docked where it can't see, and it says which case it is in.
  const wayland = make({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME' });
  const docked = [];
  const stop2 = await wayland.watchForeground((t, why) => docked.push(why));
  assert.match(logs.at(-1), /GNOME on Wayland: where a window can't be read, the bee waits at the right edge of the screen/);
  x.setActive(0); await tick(30);
  assert.equal(docked.at(-1), 'docked');
  stop2();
});
