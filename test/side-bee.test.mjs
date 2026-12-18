// The floating bee (desktop/host/sidebee.mjs and its parts) on fakes: where the bee and its box go, which
// app the box opens for, dragging and remembering, hiding and showing, its setting and the box's commands
// in the shell, the pages the window server serves for it, and the Linux foreground watch (linux-x11.mjs,
// linux.mjs) against a stand-in X server and /proc. The real thing, on an X server: test/side-bee-linux.e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { SideBee, homeOf, onScreen, boxBeside, screenOf, setupOf, clamp, BEE, BOX, POLL } from '../desktop/host/sidebee.mjs';
import { Shell } from '../desktop/host/shell.mjs';
import { createUiServer } from '../desktop/host/ui-server.mjs';
import { createAdapter } from '../desktop/host/linux.mjs';
import { followForeground, parseDisplay, parseXauthority, pickCookie, parseSetup, EVENT, ATOM, X11 } from '../desktop/host/linux-x11.mjs';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../desktop/host/ui');
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const SCREEN = { x: 0, y: 0, width: 1920, height: 1080 };
const WORK = { x: 0, y: 32, width: 1920, height: 1048 }; // a top panel
const DISPLAYS = [{ bounds: SCREEN, workArea: WORK, primary: true }, { bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, workArea: { x: 1920, y: 0, width: 1280, height: 1024 }, primary: false }];

// ---- geometry ----
const SECOND = DISPLAYS[1].workArea;
test('the bee starts at the right edge of the main screen; the box opens beside it, on the side with room', () => {
  const home = homeOf(DISPLAYS);
  assert.deepEqual(home, { x: 1920 - 6 - BEE.width, y: Math.round(32 + 1048 / 2 - BEE.height / 2), ...BEE });
  // At the right edge: the box on its left, centred on it, 2 px from its window (10 px from the tile).
  assert.deepEqual(boxBeside(home, DISPLAYS), { x: home.x - 2 - BOX.width, y: home.y + 32 - 240, ...BOX });
  // At the left edge: on its right.
  const left = { x: 6, y: 500, ...BEE };
  assert.deepEqual(boxBeside(left, DISPLAYS), { x: 6 + 64 + 2, y: 500 + 32 - 240, ...BOX });
  // Near the top and bottom: kept 8 px inside the work area (below the top panel).
  assert.equal(boxBeside({ x: 1000, y: 40, ...BEE }, DISPLAYS).y, 32 + 8);
  assert.equal(boxBeside({ x: 1000, y: 1010, ...BEE }, DISPLAYS).y, 1080 - 8 - 480);
  // On the second screen, inside it.
  const there = boxBeside({ x: 1930, y: 400, ...BEE }, DISPLAYS);
  assert.ok(there.x >= SECOND.x + 8 && there.x + there.width <= SECOND.x + SECOND.width - 8, JSON.stringify(there));
  assert.equal(boxBeside(home, []), null);
  assert.deepEqual(clamp({ x: -50, y: 5000, width: 10, height: 10 }, { x: 0, y: 0, width: 100, height: 100 }), { x: 0, y: 90, width: 10, height: 10 });
});

test('the bee is kept on the screen it is mostly on, and comes back onto the nearest one when off every screen', () => {
  assert.deepEqual(onScreen({ x: 300, y: 400 }, DISPLAYS), { x: 300, y: 400, ...BEE });
  assert.deepEqual(onScreen({ x: 1900, y: 400 }, DISPLAYS), { x: 1920 + 6, y: 400, ...BEE }, 'mostly on the second screen: inside it');
  assert.deepEqual(onScreen({ x: 100, y: 10 }, DISPLAYS), { x: 100, y: 32 + 6, ...BEE }, 'never under the top panel');
  assert.deepEqual(onScreen({ x: 5000, y: 300 }, DISPLAYS), { x: 1920 + 1280 - 6 - 64, y: 300, ...BEE }, 'off to the right: the nearest screen');
  assert.deepEqual(onScreen({ x: -900, y: 300 }, DISPLAYS), { x: 6, y: 300, ...BEE });
  assert.deepEqual(screenOf({ x: 1800, y: 100, width: 600, height: 400 }, DISPLAYS), SECOND);
  assert.equal(onScreen({ x: 0, y: 0 }, []), null);
  // A screen setup is named by its screens and scales, in any order.
  assert.equal(setupOf(DISPLAYS), setupOf([...DISPLAYS].reverse()));
  assert.notEqual(setupOf(DISPLAYS), setupOf([DISPLAYS[0]]));
  assert.notEqual(setupOf(DISPLAYS), setupOf([{ ...DISPLAYS[0], scaleFactor: 2 }, DISPLAYS[1]]));
});

// ---- the bee and its box ----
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
    calls, bee: null, box: null, focused: false, trayState: undefined,
    showBee(rect, opts) { view.bee = { rect, ...opts }; calls.push(['showBee', rect, opts]); },
    hideBee() { view.bee = null; calls.push(['hideBee']); },
    showBox(rect, { focus = false } = {}) { view.box = rect; if (focus) view.focused = true; calls.push(['showBox', rect, focus]); },
    hideBox() { view.box = null; view.focused = false; calls.push(['hideBox']); },
    tray(state) { view.trayState = state; },
  };
  return view;
}
function fakeStore(spots) {
  const store = { saved: spots ? { spots } : null, load: () => store.saved ? JSON.parse(JSON.stringify(store.saved)) : {}, save: value => { store.saved = JSON.parse(JSON.stringify(value)); } };
  return store;
}
function fakeBee({ adapter, rows = ROWS, on = true, own, displays = () => DISPLAYS, store = fakeStore(), available } = {}) {
  const view = fakeView(), published = [], commands = [];
  let bee;
  const shell = { apps: () => rows, setBee: s => published.push(s), command: async body => { commands.push(body); if (body.type === 'side-bee') await bee.handle({ op: 'setting', on: body.on }); } };
  let watcher = null;
  adapter ||= { watchForeground: async (cb, opts) => { watcher = { cb, opts }; cb(null, 'none'); return () => { watcher = null; }; },
    listApps: async () => [{ id: 'discord', running: true }, { id: 'app:slack', running: true }, { id: 'app:obsidian', running: false }, { id: 'app:google-chrome', running: true }] };
  bee = new SideBee({ adapter, shell, view, displays, own: own || (pid => pid === 999), on, store, available });
  const fg = (target, why = 'focus') => watcher.cb(target, why);
  return { bee, view, published, commands, fg, store, watcher: () => watcher, last: () => published.at(-1) };
}
const DISCORD = { app: 'discord', name: 'Discord', pid: 10, window: '0x1', title: 'Discord', bounds: { x: 200, y: 150, width: 900, height: 600 }, fullscreen: false, minimized: false };
const SLACK = { ...DISCORD, app: 'app:slack', name: 'Slack', pid: 11, window: '0x2', bounds: { x: 400, y: 250, width: 800, height: 500 } };
const CHROME = { ...DISCORD, app: 'app:google-chrome', name: 'Google Chrome', pid: 12, window: '0x3' };

test('one bee, at its own spot: it shows at start and never moves, shows or hides when apps come and go', async () => {
  const { bee, view, fg, watcher, last } = fakeBee();
  await bee.start();
  const home = homeOf(DISPLAYS);
  assert.deepEqual(view.bee.rect, home, 'there before any app is in front');
  assert.deepEqual(watcher().opts.moves, false, 'the watch leaves out moves and resizes');
  assert.deepEqual(last(), { on: true, available: true, mode: 'float', app: null, open: false, opened: 0 });
  const drawn = view.calls.filter(c => c[0] === 'showBee').length;
  for (const [target, why] of [[DISCORD], [SLACK], [{ ...SLACK, bounds: { x: 0, y: 0, width: 300, height: 300 } }], [CHROME], [{ ...DISCORD, app: 'app:steam' }], [{ ...DISCORD, app: 'app:never-listed' }],
    [null, 'system'], [null, 'secure'], [null, 'none'], [null, 'self'], [{ ...DISCORD, pid: 999 }], [null, 'unknown'], [null, 'minimized']]) {
    fg(target, why);
    assert.deepEqual(view.bee?.rect, home, JSON.stringify([target, why]));
    assert.equal(view.box, null, 'the box never opens by itself');
  }
  assert.ok(view.calls.filter(c => c[0] === 'showBee').every(c => JSON.stringify(c[1]) === JSON.stringify(home)), 'never anywhere else');
  assert.ok(view.calls.filter(c => c[0] === 'showBee').length > drawn, 'drawn again on top of a new window (raise)');
  assert.ok(!view.calls.some(c => c[0] === 'hideBee' && view.calls.indexOf(c) > 0), 'never hidden');
});

test('a click opens the box next to the bee, for the last app in front that isn’t BeeDazzle', async () => {
  const { bee, view, fg, last } = fakeBee();
  await bee.start();
  const home = homeOf(DISPLAYS), beside = boxBeside(home, DISPLAYS);
  fg(DISCORD);
  fg(null, 'self'); // BeeDazzle's main window came forward
  fg(null, 'system'); // then the taskbar
  bee.toggle();
  assert.deepEqual(view.box, beside);
  assert.equal(view.focused, true);
  assert.equal(view.bee.open, true, 'the bee shows an X');
  assert.equal(view.bee.name, 'Discord');
  assert.deepEqual([last().app, last().open, last().opened], ['discord', true, 1]);
  // Open, the box keeps its app: clicking into the app, or another one, changes nothing.
  fg(null, 'self'); fg(DISCORD); fg(SLACK);
  assert.deepEqual(view.box, beside); assert.equal(last().app, 'discord');
  // Its X, Escape (the `bee` command's close) or the bee again: closed, the bee stays.
  await bee.handle({ op: 'close' });
  assert.equal(view.box, null); assert.deepEqual(view.bee.rect, home); assert.equal(view.bee.open, false);
  bee.toggle();
  assert.equal(last().app, 'app:slack', 'now the last app in front is Slack (not enabled yet: its box offers Restart)');
  bee.toggle(); assert.equal(view.box, null);
  // A browser: websites. An app BeeDazzle can't change, or one it can't name: the list to choose from.
  fg(CHROME); bee.toggle();
  assert.equal(last().app, 'web'); bee.toggle();
  fg({ ...DISCORD, app: 'app:steam' }); bee.toggle();
  assert.equal(last().app, null); await tick();
  assert.deepEqual(last().running, ['discord', 'app:slack'], 'the open apps it can change (not Chrome, not Obsidian, which is closed)');
  bee.toggle();
  fg(null, 'unknown'); bee.toggle();
  assert.equal(last().app, null); bee.toggle();
  // Nothing in front yet at all: the list too.
  const fresh = fakeBee();
  await fresh.bee.start();
  fresh.bee.toggle();
  assert.deepEqual([fresh.last().app, fresh.last().open], [null, true]);
});

test('the box’s app name goes back to the list; an app or websites chosen there stays until it closes', async () => {
  const { bee, view, fg, last } = fakeBee();
  await bee.start();
  fg(DISCORD); bee.toggle();
  await bee.handle({ op: 'choose' });
  assert.equal(last().app, null);
  await tick();
  assert.deepEqual(last().running, ['discord', 'app:slack']);
  await bee.handle({ op: 'pick', app: 'web' });
  assert.deepEqual([last().app, last().open], ['web', true]);
  await bee.handle({ op: 'pick', app: 'app:slack' });
  assert.equal(last().app, 'app:slack');
  assert.equal(view.bee.name, 'Slack');
  fg(DISCORD);
  assert.equal(last().app, 'app:slack', 'whatever comes in front');
  await bee.handle({ op: 'pick', app: 'app:google-chrome' });
  assert.equal(last().app, 'app:slack', 'not an app BeeDazzle can change');
  await bee.handle({ op: 'close' });
  await bee.handle({ op: 'pick', app: 'discord' });
  assert.equal(last().open, false, 'only while the box is open');
});

test('dragged, the box goes along; dropped, it stays there, kept on screen and remembered for this screen setup', async () => {
  let displays = DISPLAYS;
  const { bee, view, store } = fakeBee({ displays: () => displays });
  await bee.start();
  bee.toggle();
  // While dragging the bee's window is moved by the view; the box follows each step, the bee isn't redrawn.
  const drawn = view.calls.length;
  bee.moved({ x: 700, y: 500, ...BEE });
  assert.deepEqual(view.box, boxBeside({ x: 700, y: 500, ...BEE }, DISPLAYS));
  assert.ok(!view.calls.slice(drawn).some(c => c[0] === 'showBee'));
  bee.moved({ x: 300, y: 1050, ...BEE });
  // Dropped half off the bottom: kept 6 px inside the screen, and remembered.
  bee.moved({ x: 300, y: 1050, ...BEE }, true);
  const spot = { x: 300, y: 1080 - 6 - 64, ...BEE };
  assert.deepEqual(view.bee.rect, spot);
  assert.deepEqual(view.box, boxBeside(spot, DISPLAYS));
  assert.deepEqual(store.saved, { spots: { [setupOf(DISPLAYS)]: { x: 300, y: 1010 } } });
  // A restart: the same spot.
  const again = fakeBee({ displays: () => displays, store });
  await again.bee.start();
  assert.deepEqual(again.view.bee.rect, spot);
  // The second screen unplugged, with the bee on it: it comes back onto the main screen.
  bee.moved({ x: 2500, y: 300, ...BEE }, true);
  assert.equal(view.bee.rect.x, 2500);
  displays = [DISPLAYS[0]];
  bee.screens();
  assert.deepEqual(view.bee.rect, { x: 1920 - 6 - 64, y: 300, ...BEE });
  assert.deepEqual(view.box, boxBeside(view.bee.rect, displays), 'the box with it');
  // Moved there, then plugged in again: back where it was on that setup.
  bee.moved({ x: 100, y: 100, ...BEE }, true);
  displays = DISPLAYS;
  bee.screens();
  assert.deepEqual(view.bee.rect, { x: 2500, y: 300, ...BEE });
  displays = [DISPLAYS[0]];
  bee.screens();
  assert.deepEqual(view.bee.rect, { x: 100, y: 100, ...BEE });
  assert.deepEqual(Object.keys(store.saved.spots).length, 2);
  // A new screen setup with nothing saved: it stays where it is.
  displays = [{ ...DISPLAYS[0], scaleFactor: 2 }];
  bee.screens();
  assert.deepEqual(view.bee.rect, { x: 100, y: 100, ...BEE });
  // A store that can't be read: home.
  const broken = fakeBee({ store: { load: () => { throw new Error('bad JSON'); }, save() {} } });
  await broken.bee.start();
  assert.deepEqual(broken.view.bee.rect, homeOf(DISPLAYS));
});

test('hidden from the bee, the tray or Settings it stays hidden, with no watch, until shown again', async () => {
  const t = fakeBee();
  await t.bee.start();
  t.fg(DISCORD); t.bee.toggle();
  await t.bee.setShown(false);
  assert.deepEqual(t.commands.at(-1), { type: 'side-bee', on: false }, 'the window’s setting, kept in window.json');
  assert.equal(t.view.bee, null); assert.equal(t.view.box, null);
  assert.equal(t.watcher(), null, 'no watch while hidden');
  assert.deepEqual([t.last().on, t.last().open], [false, false]);
  assert.equal(t.view.trayState.on, false);
  t.bee.toggle(); t.bee.openCurrent();
  assert.equal(t.view.box, null, 'nothing opens while hidden');
  await t.bee.setShown(true);
  assert.deepEqual(t.view.bee.rect, homeOf(DISPLAYS), 'back where it was');
  assert.ok(t.watcher());
  // Hidden from the start: no bee, no watch.
  const off = fakeBee({ on: false });
  await off.bee.start();
  assert.equal(off.watcher(), null); assert.equal(off.view.bee, null);
  assert.equal(off.last().on, false);
});

test('an app full screen on the bee’s screen: the bee steps aside until it isn’t', async () => {
  const { bee, view, fg } = fakeBee();
  await bee.start();
  fg({ ...DISCORD, fullscreen: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }, 'fullscreen');
  assert.equal(view.bee, null);
  fg({ ...DISCORD, fullscreen: true, bounds: { x: 1920, y: 0, width: 1280, height: 1024 } }, 'fullscreen');
  assert.ok(view.bee, 'full screen on the other screen');
  fg(null, 'fullscreen');
  assert.equal(view.bee, null, 'no frame known');
  fg(DISCORD);
  assert.ok(view.bee);
  // With its box open it stays.
  bee.toggle();
  fg({ ...DISCORD, fullscreen: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }, 'fullscreen');
  assert.ok(view.bee); assert.ok(view.box);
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
  assert.deepEqual(view.box, boxBeside(homeOf(DISPLAYS), DISPLAYS), 'next to the bee');
  fg(CHROME);
  assert.deepEqual(view.trayState.app, null, 'nothing to undo for websites here');
});

test('until the window’s app list is in, the adapter’s word is taken (browsers still left out)', async () => {
  const rows = [];
  const t = fakeBee({ rows });
  const shell = { apps: () => rows, setBee: s => t.published.push(s), appsLoaded: false };
  const bee = new SideBee({ adapter: { watchForeground: async cb => { t.fg = (x, why = 'focus') => cb(x, why); cb(null, 'none'); return () => {}; } }, shell, view: t.view, displays: () => DISPLAYS });
  await bee.start();
  t.fg(SLACK);
  bee.toggle();
  assert.equal(t.last().app, 'app:slack', 'before the list is in');
  assert.equal(t.view.bee.name, 'Slack');
  bee.toggle();
  t.fg(CHROME); bee.toggle();
  assert.equal(t.last().app, 'web', 'a browser, even before the list');
  bee.toggle();
  // The list comes in without Slack among the apps it can change.
  t.fg(SLACK);
  rows.push({ id: 'app:slack', name: 'Slack', group: 'other' }); shell.appsLoaded = true;
  await bee.handle({ op: 'apps' });
  bee.toggle();
  assert.equal(t.last().app, null);
});

test('without a foreground watch the bee still floats and its box asks; where nothing can float there is no bee', async () => {
  const none = fakeBee({ adapter: { listApps: async () => [{ id: 'discord', running: true }] } });
  await none.bee.start();
  assert.ok(none.view.bee);
  assert.equal(none.last().mode, 'ask');
  none.bee.toggle(); await tick();
  assert.deepEqual([none.last().app, none.last().running], [null, ['discord']]);
  // The watch couldn't start or stopped for good: the same.
  const gone = fakeBee();
  await gone.bee.start();
  gone.fg(DISCORD); gone.fg(null, 'unavailable');
  assert.equal(gone.last().mode, 'ask');
  // Wayland: apps it can't see are docked.
  gone.fg({ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false, minimized: false }, 'docked');
  assert.equal(gone.last().mode, 'ask');
  gone.bee.toggle();
  assert.equal(gone.last().app, null);
  // Not available on this desktop: nothing at all.
  const off = fakeBee({ available: false });
  await off.bee.start();
  assert.deepEqual([off.last().available, off.last().mode], [false, 'unavailable']);
  off.bee.toggle(); off.bee.openCurrent();
  assert.equal(off.view.bee, null); assert.equal(off.view.box, null); assert.equal(off.watcher(), null);
  // An adapter that can only look once is asked every POLL ms.
  let answer = null, asked = 0;
  const intervals = [];
  const polled = new SideBee({ adapter: { foreground: async () => { asked++; return answer; } }, shell: { apps: () => ROWS, setBee() {} }, view: fakeView(), displays: () => DISPLAYS,
    clock: { setInterval: (fn, ms) => { intervals.push([fn, ms]); return 1; }, clearInterval: () => intervals.pop() } });
  await polled.start();
  assert.equal(intervals[0][1], POLL);
  answer = DISCORD; await intervals[0][0]();
  polled.toggle();
  assert.equal(polled.target().app, 'discord');
  await intervals[0][0]();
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

test('the shell keeps “Show the floating bee” in the data folder, on by default', async () => {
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
    await shell.command({ type: 'bee', op: 'pick', app: 'web' });
    await shell.command({ type: 'bee', op: 'choose' });
    assert.deepEqual(seen.slice(1), [{ op: 'toggle' }, { op: 'pick', app: 'discord' }, { op: 'pick', app: 'web' }, { op: 'choose' }]);
    await assert.rejects(shell.command({ type: 'bee', op: 'pick', app: 'app:not-listed' }), /Choose an app/);
    await assert.rejects(shell.command({ type: 'bee', op: 'explode' }), /Unknown bee action/);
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
test('the window server serves the box (/box) and the bee’s page under the same rules', async () => {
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

test('a second launch (/api/open?bee=1) opens the window and shows the bee; a link only opens the window', async () => {
  const calls = [];
  const server = createUiServer({ shell: { subscribe: () => () => {}, openWindow: async () => { calls.push('window'); }, showBee: async () => { calls.push('bee'); } }, uiDir: ui, assets: {} });
  const port = await server.listen();
  try {
    const open = query => fetch(`http://127.0.0.1:${port}/api/open${query}`, { method: 'POST', headers: { 'x-beedazzle-master': server.master } });
    assert.equal((await open('?bee=1')).status, 200);
    assert.deepEqual(calls, ['window', 'bee']);
    assert.equal((await open('')).status, 200);
    assert.deepEqual(calls, ['window', 'bee', 'window']);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/open?bee=1`, { method: 'POST' })).status, 403, 'only with the master token');
    assert.deepEqual(calls.length, 3);
  } finally { await server.close(); }
});

test('the box view keeps to the window’s own code: one page, one composer', async () => {
  const html = await fs.readFile(path.join(ui, 'index.html'), 'utf8'), app = await fs.readFile(path.join(ui, 'app.js'), 'utf8');
  assert.equal((html.match(/id="composer"/g) || []).length, 1);
  assert.match(html, /id="box-head"/); assert.match(html, /What do you want to change\?/);
  assert.match(html, /Show the floating bee/);
  assert.match(html, /id="box-switch"/, 'the app’s name switches to another app or websites');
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

test('with moves: false the X11 watch says only which app is in front, not where its window goes', async () => {
  const windows = { 10: { pid: 100, x: 0, y: 0, width: 800, height: 600, props: {} }, 20: { pid: 200, x: 0, y: 0, width: 800, height: 600 } };
  const x = fakeX(windows, { active: 10 });
  const seen = [];
  const stop = await followForeground(x, { appOf: async pid => ({ 100: { app: 'discord', name: 'Discord' }, 200: { app: 'app:slack', name: 'Slack' } })[pid], onChange: (t, why) => seen.push([t?.app, why]), moves: false, frame: 1 });
  assert.deepEqual(seen, [['discord', 'focus']]);
  windows[10].x = 300; x.onEvent({ type: EVENT.ConfigureNotify, event: 1, window: 10 }); await tick(10);
  assert.equal(seen.length, 1, 'a move: nothing');
  x.setActive(20); await tick(10);
  assert.deepEqual(seen.at(-1), ['app:slack', 'focus']);
  // Full screen is a state, not a move: still reported.
  windows[20].props = { _NET_WM_STATE: ['_NET_WM_STATE_FULLSCREEN'] };
  x.onEvent({ type: EVENT.PropertyNotify, window: 20, atom: await x.atom('_NET_WM_STATE') }); await tick(10);
  assert.deepEqual(seen.at(-1), ['app:slack', 'fullscreen']);
  stop();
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
  assert.match(logs.at(-1), /X11 \(GNOME\): watching which app is in front/);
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
  assert.match(logs.at(-1), /GNOME on Wayland: the bee knows apps that run through XWayland, and asks which app for the others/);
  x.setActive(0); await tick(30);
  assert.equal(docked.at(-1), 'docked');
  stop2();
});
