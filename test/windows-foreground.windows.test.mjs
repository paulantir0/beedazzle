// The side bee on real Windows, in two parts, with pictures of the whole screen:
// 1. The foreground watch (desktop/host/windows.mjs, watchForeground, and its helper
//    windows-foreground.cs) of a built BeeDazzle, on its own: the fixture apps of
//    test/windows-native-e2e and a frameless Electron app are moved, sized, minimized and brought
//    forward the way a person would, and each time the watch must name the right app at the right frame,
//    or hide for refused and elevated apps, the desktop and the taskbar.
// 2. When the build has the bee (desktop/host/sidebee-electron.mjs): the shipped BeeDazzle.exe, headless
//    on its own port and data folder, must put its tab at the right edge of the app in front, follow a
//    move and a resize, hide for a refused app and for BeeDazzle's own window, and open the box on a click.
// CI: .github/workflows/side-bee-windows.yml; the test VM: ops/windows-test-vm. Windows only, and only
// with BEEDAZZLE_SIDE_BEE_E2E=1:
//   BEEDAZZLE_E2E_APP      the BeeDazzle folder (with BeeDazzle.exe and desktop\), e.g. the unzipped build
//   BEEDAZZLE_E2E_TARGETS  the fixtures, built by test/windows-native-e2e/targets/build.ps1 (win32, winforms, wpf)
//   BEEDAZZLE_E2E_OUT      screenshots, the helper's lines and results.json (default: a temp folder)
// It never touches 127.0.0.1:8798 or the person's data folder, adds a Start menu folder
// "BeeDazzle Side Bee Fixtures" while it runs, and only ever asks apps to close.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIXTURES, REFUSALS, AppWindow, appIdFor, compileProbe, compileRegistryGuard, exec, exists, freePort, makeProbe, makeShortcuts, ps, sleep, startBeeDazzle, until } from './windows-native-e2e/lib.mjs';

const env = process.env;
const live = process.platform === 'win32' && env.BEEDAZZLE_SIDE_BEE_E2E === '1';
const skip = !live && 'set BEEDAZZLE_SIDE_BEE_E2E=1 on Windows (see the top of this file)';
const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(env.BEEDAZZLE_E2E_APP || '.');
const TARGETS = path.resolve(env.BEEDAZZLE_E2E_TARGETS || '.');
const OUT = path.resolve(env.BEEDAZZLE_E2E_OUT || path.join(os.tmpdir(), 'beedazzle-side-bee-e2e'));
const START_MENU_FOLDER = 'BeeDazzle Side Bee Fixtures';
const KINDS = ['win32', 'winforms', 'wpf', 'electron'];
const ELECTRON = { kind: 'electron', title: 'BeeDazzle Fixture Electron', exe: 'BeeDazzleFixtureElectron.exe' };
// The tab and the box, as sidebee.mjs places them (in DIPs) and sidebee-electron.mjs titles them.
const BEE = { width: 42, height: 56, right: 50, title: 'BeeDazzle side bee' }, BOX = { width: 370, height: 480, title: 'BeeDazzle box' };

let probe, driver, self, medium, work, startMenu, watcher, bee, beePid, win, combined = false;
const fixtures = [...FIXTURES.filter(f => KINDS.includes(f.kind)), ELECTRON, ...REFUSALS.filter(r => !r.system)].map(f => ({ ...f }));
const events = [], results = [];
const record = (step, outcome, detail = '') => results.push({ step, outcome, detail: String(detail).slice(0, 1000) });
const fixture = kind => fixtures.find(f => f.kind === kind);
const latest = () => events.at(-1);
const shot = async name => { try { await driver('screen', path.join(OUT, 'screens', `${name}.png`)); } catch (e) { record(`screenshot ${name}`, 'fail', e.message); } };

// The watch's newest call, once it satisfies `test`; with how long it took from `since`.
async function seen(test, what, { since = Date.now(), ms = 15000 } = {}) {
  const event = await until(() => { const e = latest(); return e && test(e) ? e : null; }, ms, `${what}; last: ${JSON.stringify(latest())}`);
  return { ...event, after: Math.max(0, event.at - since) };
}
const same = (a, b, d = 1) => ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) <= d);
const at = (f, frame) => e => e.target?.app === f.app && e.target.window === frame.hwnd && same(e.target.bounds, frame);

// csc.exe of the .NET Framework that every Windows 10 and 11 has.
async function compileDriver(dir) {
  const windir = env.SystemRoot || 'C:\\Windows';
  const out = path.join(dir, 'driver.exe');
  await exec(path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/optimize+', '/target:exe', `/out:${out}`, '/r:System.Drawing.dll', path.join(here, 'windows-foreground-driver.cs')], { windowsHide: true, timeout: 120000 });
  return async (...args) => {
    try { return JSON.parse((await exec(out, args.map(String), { windowsHide: true, timeout: 60000 })).stdout); }
    catch (e) { throw new Error(`driver ${args[0]} failed: ${(e.stderr || e.message || '').toString().trim()}`); }
  };
}

// A frameless Electron app (as Discord and Notion are), made from the Electron runtime the bundle ships:
// its files without BeeDazzle's (desktop\, extension\, frida\, resources\app), the exe renamed, and a
// resources\app of its own. BeeDazzle finds it as any Electron app: chrome_100_percent.pak beside the
// exe and resources\app\package.json.
async function makeElectronFixture(dir) {
  const folder = path.join(dir, 'electron');
  const skipped = new Set(['desktop', 'extension', 'frida', 'resources', 'beedazzle.ico', 'version', 'third_party_licenses.txt']);
  for (const name of await fs.readdir(APP)) {
    if (skipped.has(name.toLowerCase())) continue;
    await fs.cp(path.join(APP, name), path.join(folder, name.toLowerCase() === 'beedazzle.exe' ? ELECTRON.exe : name), { recursive: true });
  }
  const app = path.join(folder, 'resources', 'app');
  await fs.mkdir(app, { recursive: true });
  await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'beedazzle-fixture-electron', version: '1.0.0', main: 'main.js' }));
  await fs.writeFile(path.join(app, 'main.js'), `const { app, BrowserWindow } = require('electron');
const path = require('path'), os = require('os');
app.setPath('userData', path.join(os.tmpdir(), 'beedazzle-fixture-electron'));
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 640, height: 480, frame: false, title: ${JSON.stringify(ELECTRON.title)}, backgroundColor: '#1E3A5F' });
  w.loadURL('data:text/html,' + encodeURIComponent('<title>${ELECTRON.title}</title><body style="margin:0;height:100vh;background:#1E3A5F;-webkit-app-region:drag"></body>'));
});
app.on('window-all-closed', () => app.quit());
`);
  return path.join(folder, ELECTRON.exe);
}

// On the test VM this test runs on BeeDazzle.exe as Node (ELECTRON_RUN_AS_NODE=1): only the watch, run
// the same way, gets it; the apps (the Electron fixture) must not.
const asNode = env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_RUN_AS_NODE;

test.before(async () => {
  if (!live) return;
  await fs.mkdir(path.join(OUT, 'screens'), { recursive: true });
  work = realpathSync.native(await fs.mkdtemp(path.join(os.tmpdir(), 'bee-side-')));
  probe = makeProbe(await compileProbe(work));
  driver = await compileDriver(work);
  self = await probe('elevation');
  // A person's BeeDazzle and apps run at medium integrity. Elevated here (CI, the VM's runner), the
  // watch, BeeDazzle and the apps start with the normal-user token; the Elevated fixture keeps the full one.
  medium = self.integrity === 'High' || self.integrity === 'System';
  if (!await exists(path.join(APP, 'desktop', 'host', 'windows-foreground.cs'))) throw new Error(`No BeeDazzle with the foreground helper in ${APP}: set BEEDAZZLE_E2E_APP.`);
  combined = await exists(path.join(APP, 'desktop', 'host', 'sidebee-electron.mjs'));
  for (const f of fixtures) {
    f.path = f === fixture('electron') ? await makeElectronFixture(work).catch(e => { f.startError = `building it failed: ${e.message}`; return path.join(work, 'none.exe'); }) : path.join(TARGETS, f.exe);
    f.built = await exists(f.path);
    f.app = await appIdFor(APP, f.title);
  }
  startMenu = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', START_MENU_FOLDER);
  await makeShortcuts(startMenu, fixtures.filter(f => f.built).map(f => ({ name: f.title, target: f.path, cwd: path.dirname(f.path) })));
  for (const f of fixtures.filter(f => f.built && !f.startError && (!f.elevated || medium))) {
    try {
      const { pid } = await probe('start', medium && !f.elevated ? 'medium' : 'normal', 'nowait', path.dirname(f.path), f.path);
      f.pid = pid;
      f.window = await until(() => driver('main', pid).catch(() => null), 60000, `${f.title} did not show its window`);
    } catch (e) { f.startError = e.message; }
  }
  // The watch, at a person's level: BeeDazzle's own adapter and helper, from the build under test.
  const raw = path.join(OUT, 'helper-lines.jsonl');
  const script = [path.join(here, 'windows-foreground-watch.mjs'), APP, raw];
  const [file, args] = medium ? [path.join(work, 'probe.exe'), ['start', 'medium', 'wait', '-', process.execPath, ...script]] : [process.execPath, script];
  watcher = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...env, ...(asNode ? { ELECTRON_RUN_AS_NODE: asNode } : {}) } });
  let stderr = '';
  watcher.stderr.on('data', b => { stderr = (stderr + b).slice(-5000); });
  watcher.exited = new Promise(resolve => watcher.once('exit', code => resolve(code)));
  watcher.errors = () => stderr;
  readline.createInterface({ input: watcher.stdout }).on('line', line => { try { events.push(JSON.parse(line)); } catch {} });
  // The first call comes once the helper is compiled and the app list read (without icons).
  await until(() => events.length || null, 180000, `The watch said nothing (stderr: ${stderr})`);
});

test.after(async () => {
  if (!live) return;
  if (watcher) {
    watcher.stdin.end();
    const code = await Promise.race([watcher.exited, sleep(15000).then(() => 'still running')]);
    record('the watch ends with its input', code === 0 ? 'pass' : 'fail', `exit ${code}; ${watcher.errors()}`);
  }
  win?.close();
  if (bee) {
    const code = await bee.quit();
    record('BeeDazzle quits when asked', code === 0 ? 'pass' : 'fail', `exit ${code}`);
    await fs.writeFile(path.join(OUT, 'beedazzle-stderr.log'), bee.stderr()).catch(() => {});
  }
  for (const f of fixtures) if (f.pid) await probe('close', f.pid, 15000).catch(() => {});
  if (CALCULATOR.pid) await probe('close-frame', CALCULATOR.pid, 20000).catch(() => {});
  if (startMenu) await fs.rm(startMenu, { recursive: true, force: true }).catch(() => {});
  if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  await fs.writeFile(path.join(OUT, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n').catch(() => {});
  await fs.writeFile(path.join(OUT, 'results.json'), JSON.stringify({ when: new Date().toISOString(), app: APP, self, medium, combined, fixtures: fixtures.map(({ kind, app, built, startError, window }) => ({ kind, app, built, startError, window })), results }, null, 2));
  if (env.GITHUB_STEP_SUMMARY) {
    const icon = { pass: '✅', fail: '❌', skip: '⏭️' };
    await fs.appendFile(env.GITHUB_STEP_SUMMARY, ['## The side bee on Windows', '', `Test token: ${self?.integrity}${medium ? ' (the watch, BeeDazzle and apps at medium)' : ''} · the bee in this build: ${combined ? 'yes' : 'no (watch only)'}`, '', '| Step | | Detail |', '| --- | --- | --- |',
      ...results.map(r => `| ${r.step} | ${icon[r.outcome] || r.outcome} | ${r.detail.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 300)} |`)].join('\n') + '\n');
  }
});

// A step: recorded for the summary and the artifacts.
async function step(name, fn) {
  try { const detail = await fn(); record(name, 'pass', detail || ''); }
  catch (e) { record(name, 'fail', e.message); await shot(`failed-${name.replace(/[^\w-]+/g, '-').slice(0, 60)}`); throw e; }
}
const usable = (t, f) => { if (f.window) return true; t.skip(f.startError || `${f.exe} was not built`); return false; };

// ---- 1. the watch ----

test('the watch starts at a person\'s level and reports the window in front', { skip }, async () => {
  await step('the watch starts', async () => {
    assert.ok(events.length > 0);
    return `first: ${JSON.stringify(events[0])}`;
  });
});

for (const kind of KINDS) {
  test(`the watch follows the ${kind} fixture: its app, its frame, a move, a resize`, { skip }, async t => {
    const f = fixture(kind);
    if (!usable(t, f)) return;
    const hwnd = f.window.hwnd;
    await step(`${kind}: in front`, async () => {
      const since = Date.now();
      await driver('activate', hwnd);
      const frame = await driver('frame', hwnd);
      const e = await seen(at(f, frame), `${f.title} in front was not reported as ${f.app} at its frame`, { since, ms: 120000 });
      await shot(`${kind}-front`);
      return `${f.app} at ${JSON.stringify(e.target.bounds)} after ${e.after} ms`;
    });
    await step(`${kind}: moved`, async () => {
      const since = Date.now();
      const frame = await driver('place', hwnd, 160, 120, f.window.width, f.window.height);
      const e = await seen(at(f, frame), `${f.title} moved to ${JSON.stringify(frame)} was not followed`, { since });
      return `followed after ${e.after} ms`;
    });
    await step(`${kind}: resized`, async () => {
      const since = Date.now();
      const frame = await driver('place', hwnd, 200, 140, f.window.width + 240, f.window.height + 120);
      const e = await seen(at(f, frame), `${f.title} resized to ${JSON.stringify(frame)} was not followed`, { since });
      await shot(`${kind}-resized`);
      return `followed after ${e.after} ms`;
    });
    // A frameless window over its whole monitor is full screen (a video, a game, F11); one with a title bar never is.
    if (kind === 'electron') await step('electron: full screen', async () => {
      const { monitor: m } = await driver('frame', hwnd);
      await driver('place', hwnd, m.x, m.y, m.width, m.height);
      await seen(e => e.target?.window === hwnd && e.target.fullscreen === true, `${f.title} over its whole monitor was not full screen`);
      await shot('electron-fullscreen');
      const frame = await driver('place', hwnd, 200, 140, f.window.width, f.window.height);
      await seen(e => at(f, frame)(e) && e.target.fullscreen === false, `${f.title} back from full screen was not followed`);
    });
  });
}

// A UWP app: its window is ApplicationFrameHost's frame, its app the CoreWindow's process inside. Windows 11
// has Calculator (the VM); Windows Server (CI) has none.
const CALCULATOR = { family: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe', image: 'CalculatorApp.exe' };
test('the watch names a UWP app (Calculator) through its ApplicationFrameHost frame', { skip }, async t => {
  const installed = (await ps(`Get-StartApps | Where-Object { $_.AppID -like ($env:BEE_FAMILY + '!*') } | Select-Object -First 1 | ConvertTo-Json -Compress`, { BEE_FAMILY: CALCULATOR.family })).trim();
  if (!installed) { t.skip('Calculator is not installed'); return; }
  if ((await probe('pids', CALCULATOR.image)).length) { t.skip('Calculator is already open: not touched'); return; }
  const { Name: name, AppID: aumid } = JSON.parse(installed);
  const app = await appIdFor(APP, name);
  await step('calculator: its frame, its app', async () => {
    await probe('start', medium ? 'medium' : 'normal', 'nowait', '-', path.join(env.SystemRoot || 'C:\\Windows', 'explorer.exe'), `shell:AppsFolder\\${aumid}`);
    const found = await until(async () => { for (const pid of await probe('pids', CALCULATOR.image)) { const frames = await probe('frames', pid); if (frames.length) return { pid, frame: String(frames[0]) }; } return null; }, 60000, 'Calculator did not open');
    CALCULATOR.pid = found.pid;
    await driver('activate', found.frame);
    const frame = await driver('frame', found.frame);
    const e = await seen(e => e.target?.app === app && e.target.window === found.frame && e.target.pid === found.pid && same(e.target.bounds, frame), `Calculator in front was not reported as ${app} (pid ${found.pid}) at its frame ${JSON.stringify(frame)}`, { ms: 60000 });
    await shot('calculator-front');
    return `${app} pid ${e.target.pid} at ${JSON.stringify(e.target.bounds)}`;
  });
});

test('the watch hides for a minimized window and is back when it is restored', { skip }, async t => {
  const f = fixture('win32');
  if (!usable(t, f)) return;
  await driver('activate', f.window.hwnd);
  await seen(e => e.target?.window === f.window.hwnd, `${f.title} is not in front`);
  await step('minimized: hidden', async () => {
    await driver('minimize', f.window.hwnd);
    // Windows then brings another window forward, which may be another fixture's.
    const e = await seen(e => e.why === 'minimized' || e.target?.window !== f.window.hwnd, 'the watch stayed on the minimized window');
    return `${e.why || e.target?.app}`;
  });
  await step('restored: back', async () => {
    const frame = await driver('restore', f.window.hwnd);
    await seen(at(f, frame), `${f.title} restored was not reported`);
  });
});

test('the watch hides for a refused app, one running as administrator, the desktop and the taskbar', { skip }, async t => {
  const cheat = fixture('anticheat');
  if (cheat.window) await step('anti-cheat app: refused', async () => {
    await driver('activate', cheat.window.hwnd);
    await seen(e => e.why === 'refused', `${cheat.title} in front was not refused`, { ms: 60000 });
  });
  const elevated = fixture('elevated');
  if (elevated.window) await step('administrator app: elevated', async () => {
    await driver('activate', elevated.window.hwnd);
    await seen(e => e.why === 'elevated', `${elevated.title} in front was not reported as elevated`);
  });
  else t.diagnostic('the Elevated fixture needs an elevated test run');
  await step('the desktop: none', async () => {
    await driver('desktop');
    await seen(e => e.why === 'none', 'the desktop did not hide the bee');
    await shot('desktop');
  });
  await step('the taskbar: system', async () => {
    await driver('taskbar');
    await seen(e => e.why === 'system', 'the taskbar did not hide the bee');
  });
  assert.ok(cheat.window, cheat.startError || 'the AntiCheat fixture did not start');
});

// ---- 2. the bee of the shipped app ----

const skipBee = t => { if (combined) return false; t.skip('this build has no side bee (desktop/host/sidebee-electron.mjs)'); return true; };
// BeeDazzle's windows with a title: { bee, box, main } (visible ones only).
async function beeWindows() {
  const list = await driver('windows', beePid);
  return { bee: list.find(w => w.title === BEE.title) || null, box: list.find(w => w.title === BOX.title) || null, main: list.find(w => w.title === 'BeeDazzle') || null, all: list };
}
// Where the tab must be for a window frame: 50 DIPs left of its right edge, centred on its height, kept
// 6 DIPs inside the monitor's work area (sidebee.mjs, beeRect). Physical pixels: scale = the monitor's DPI / 96.
function beeFits(tab, frame) {
  const k = (frame.dpi || 96) / 96, d = Math.ceil(2 * k), w = frame.work, width = BEE.width * k, height = BEE.height * k;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const want = { x: clamp(frame.x + frame.width - BEE.right * k, w.x + 6 * k, w.x + w.width - 6 * k - width), y: clamp(frame.y + frame.height / 2 - height / 2, w.y + 6 * k, w.y + w.height - 6 * k - height), width, height };
  return !!tab && same(tab, want, d);
}
// A spot for a fixture inside its monitor's work area: the fraction (fx, fy) of the room left, and a
// size of at most (width, height).
async function placeIn(f, fx, fy, width, height) {
  const { work: w } = await driver('frame', f.window.hwnd);
  const cw = Math.min(width, w.width - 80), ch = Math.min(height, w.height - 80);
  return driver('place', f.window.hwnd, Math.round(w.x + (w.width - cw) * fx), Math.round(w.y + (w.height - ch) * fy), cw, ch);
}
async function beeAt(f, what, since = Date.now()) {
  const frame = await driver('frame', f.window.hwnd);
  const found = await until(async () => { const w = await beeWindows(); return beeFits(w.bee, frame) ? w : null; }, 20000, `${what}: the tab is not at ${f.title}'s right edge (frame ${JSON.stringify(frame)}; BeeDazzle's windows ${JSON.stringify((await beeWindows().catch(() => ({}))).all)})`);
  return { ...found, frame, after: Date.now() - since };
}
const beeGone = what => until(async () => !(await beeWindows()).bee || null, 15000, `${what}: the tab is still shown`);

test('the shipped app starts with the bee on', { skip }, async t => {
  if (skipBee(t)) return;
  await step('BeeDazzle starts with the side bee', async () => {
    const dataDir = path.join(work, 'data');
    bee = await startBeeDazzle({ app: APP, dataDir, port: await freePort(), probeExe: path.join(work, 'probe.exe'), medium, guardDir: await compileRegistryGuard(work) });
    beePid = JSON.parse(await fs.readFile(path.join(dataDir, 'ui.json'), 'utf8')).pid;
    win = await new AppWindow(bee.ready.link).open();
    const state = await win.waitFor(s => s.bee?.on && s.bee?.available, 60000, 'The window does not say the bee is on');
    // The bee shows only for apps in the window's list, which is ready once the Start menu is scanned.
    const started = Date.now(), wanted = fixtures.filter(f => f.window && KINDS.includes(f.kind)).map(f => f.app);
    await win.waitFor(s => wanted.every(app => s.apps?.some(a => a.id === app)), 180000, `The window's app list does not have ${wanted.join(', ')}`);
    return `pid ${beePid}, bee ${JSON.stringify(state.bee)}, app list ready ${Date.now() - started} ms after the bee`;
  });
});

for (const kind of KINDS) {
  test(`the bee sits at the ${kind} fixture's right edge and follows it`, { skip }, async t => {
    if (skipBee(t)) return;
    const f = fixture(kind);
    if (!usable(t, f) || !bee) { if (!bee) t.skip('BeeDazzle did not start'); return; }
    await step(`bee ${kind}: at its right edge`, async () => {
      const since = Date.now();
      await placeIn(f, 0.3, 0.3, 720, 520);
      await driver('activate', f.window.hwnd);
      const { bee: tab, after } = await beeAt(f, `${f.title} in front`, since);
      assert.ok(tab.toolwindow && tab.noactivate && tab.topmost, `the tab must be a topmost tool window that never activates: ${JSON.stringify(tab)}`);
      await shot(`bee-${kind}-front`);
      return `tab ${JSON.stringify(tab)} after ${after} ms`;
    });
    await step(`bee ${kind}: follows a move`, async () => {
      const since = Date.now();
      await placeIn(f, 0.1, 0.15, 720, 520);
      const { after } = await beeAt(f, `${f.title} moved`, since);
      await shot(`bee-${kind}-moved`);
      return `after ${after} ms`;
    });
    await step(`bee ${kind}: follows a resize`, async () => {
      const since = Date.now();
      await placeIn(f, 0.1, 0.15, 900, 640);
      const { after } = await beeAt(f, `${f.title} resized`, since);
      await shot(`bee-${kind}-resized`);
      return `after ${after} ms`;
    });
    if (kind === 'electron') await step('bee electron: hidden in full screen, back after', async () => {
      const { monitor: m } = await driver('frame', f.window.hwnd);
      await driver('place', f.window.hwnd, m.x, m.y, m.width, m.height);
      await beeGone(`${f.title} full screen`);
      await shot('bee-electron-fullscreen');
      await placeIn(f, 0.1, 0.15, 720, 520);
      await beeAt(f, `${f.title} back from full screen`);
    });
  });
}

test('the bee hides for a refused app and for BeeDazzle\'s own window', { skip }, async t => {
  if (skipBee(t) || !bee) return;
  const f = fixture('win32'), cheat = fixture('anticheat');
  if (!usable(t, f)) return;
  if (cheat.window) await step('bee: hidden for the anti-cheat app', async () => {
    await driver('activate', f.window.hwnd);
    await beeAt(f, `${f.title} in front`);
    await driver('activate', cheat.window.hwnd);
    await beeGone(`${cheat.title} in front`);
    await shot('bee-anticheat-hidden');
  });
  await step('bee: hidden for BeeDazzle\'s own window', async () => {
    await driver('activate', f.window.hwnd);
    await beeAt(f, `${f.title} in front`);
    const ui = JSON.parse(await fs.readFile(path.join(work, 'data', 'ui.json'), 'utf8'));
    await fetch(`http://127.0.0.1:${ui.port}/api/open`, { method: 'POST', headers: { 'x-beedazzle-master': ui.master } });
    const main = await until(async () => (await beeWindows()).main, 30000, 'BeeDazzle\'s window did not open');
    await driver('activate', main.hwnd);
    await beeGone('BeeDazzle\'s own window in front');
    await shot('bee-self-hidden');
  });
});

test('a click on the bee opens the box, and a second one closes it', { skip }, async t => {
  if (skipBee(t) || !bee) return;
  const f = fixture('win32');
  if (!usable(t, f)) return;
  await step('bee: a click opens the box', async () => {
    await driver('activate', f.window.hwnd);
    const { bee: tab } = await beeAt(f, `${f.title} in front`);
    await driver('click', Math.round(tab.x + tab.width / 2), Math.round(tab.y + tab.height / 2));
    const box = await until(async () => (await beeWindows()).box, 15000, 'the box did not open');
    await win.waitFor(s => s.bee?.open && s.bee?.app === f.app, 15000, 'the window does not say the box is open for the app');
    // Left of the tab, and the tab stays while the box has the focus.
    const k = (box.width / BOX.width) || 1;
    assert.ok(box.x + box.width <= tab.x + 2 * k, `the box is not left of the tab: ${JSON.stringify({ box, tab })}`);
    // It takes the focus, so you can type: Windows lets BeeDazzle take the foreground because the click was its input.
    const front = await until(async () => { const fg = await driver('foreground'); return fg.hwnd === box.hwnd ? fg : null; }, 10000, `the box did not get the keyboard focus (in front: ${JSON.stringify(await driver('foreground'))})`);
    assert.ok((await beeWindows()).bee, 'the tab went away when the box took the focus');
    await shot('bee-box-open');
    return `box ${JSON.stringify(box)}, in front ${front.hwnd}`;
  });
  await step('bee: a second click closes it', async () => {
    const { bee: tab } = await beeWindows();
    await driver('click', Math.round(tab.x + tab.width / 2), Math.round(tab.y + tab.height / 2));
    await until(async () => !(await beeWindows()).box || null, 15000, 'the box did not close');
    await shot('bee-box-closed');
  });
});

// ---- 3. another scale ----

// The monitor at 150 % (Settings > Display > Scale; raised to 1920x1080 first where Windows offers 150 %
// only on a larger screen): the watch still reports physical pixels, and the bee, placed in DIPs, lands
// at the window's right edge in physical pixels, 1.5 times as large. Put back as it was afterwards.
test('at 150 % scale the watch reports physical pixels and the bee still fits', { skip, timeout: 300000 }, async t => {
  const f = fixture('win32');
  if (!usable(t, f)) return;
  const { monitor } = await driver('frame', f.window.hwnd);
  const displays = await driver('displays');
  const d = displays.find(x => x.x === monitor.x && x.y === monitor.y) || displays.find(x => x.primary);
  if (!d) { t.skip('no display found'); return; }
  const was = { width: d.width, height: d.height, scale: d.scale };
  let now = d, moded = false, scaled = false;
  try {
    if (!now.scales.includes(150)) {
      now = (await driver('mode', d.name, 1920, 1080).then(list => { moded = true; return list; }, e => { t.diagnostic(e.message); return displays; })).find(x => x.name === d.name);
    }
    if (!now?.scales?.includes(150)) { t.skip(`Windows offers ${JSON.stringify(now?.scales)} % on ${d.width}x${d.height}`); return; }
    now = (await driver('scale', d.name, 150)).find(x => x.name === d.name);
    scaled = true;
    assert.equal(now.dpi, 144, `the display is at ${now.dpi} dpi`);
    await step('150 %: the watch reports physical pixels', async () => {
      await driver('activate', f.window.hwnd);
      const frame = await driver('place', f.window.hwnd, now.x + 300, now.y + 200, 900, 600);
      const e = await seen(at(f, frame), `${f.title} at 150 % was not reported at its physical frame ${JSON.stringify(frame)}`);
      return `${JSON.stringify(e.target.bounds)} at ${frame.dpi} dpi`;
    });
    if (combined && bee) await step('150 %: the bee at the right edge, 1.5 times as large', async () => {
      const { bee: tab, frame } = await beeAt(f, `${f.title} at 150 %`);
      assert.equal(frame.dpi, 144);
      await shot('bee-150-percent');
      return `tab ${JSON.stringify(tab)} for frame ${JSON.stringify(frame)}`;
    });
  } finally {
    if (scaled && was.scale) await driver('scale', d.name, was.scale).catch(e => record('scale put back', 'fail', e.message));
    if (moded) await driver('mode', d.name, was.width, was.height).catch(e => record('resolution put back', 'fail', e.message));
  }
});

// Two monitors at different scales (the test VM with a second virtual screen; CI has one): a window
// moved from one to the other is still reported at its physical frame, and the bee follows it across,
// sized for each (Electron converts with screen.screenToDipRect, per monitor). Put back afterwards.
test('across two monitors at 100 % and 150 % the watch and the bee follow a window from one to the other', { skip, timeout: 300000 }, async t => {
  const f = fixture('win32');
  if (!usable(t, f)) return;
  // A second screen the host switches on may take a moment to arrive.
  const displays = await until(async () => { const list = await driver('displays'); return list.length >= 2 ? list : null; }, env.BEEDAZZLE_E2E_SECOND_SCREEN === '1' ? 180000 : 1000, 'a second display').catch(() => null);
  if (!displays) { t.skip('one display only'); return; }
  const a = displays.find(x => x.primary) || displays[0], b0 = displays.find(x => x !== a);
  const was = displays.map(d => ({ name: d.name, width: d.width, height: d.height, scale: d.scale }));
  const changed = { modes: new Set(), scales: new Set() };
  try {
    let b = b0;
    if (!b.scales.includes(150)) { b = (await driver('mode', b.name, 1920, 1080)).find(x => x.name === b.name); changed.modes.add(b.name); }
    if (!b?.scales?.includes(150)) { t.skip(`Windows offers ${JSON.stringify(b?.scales)} % on the second display`); return; }
    if (a.scale !== 100) { await driver('scale', a.name, 100); changed.scales.add(a.name); }
    const list = await driver('scale', b.name, 150); changed.scales.add(b.name);
    const A = list.find(x => x.name === a.name), B = list.find(x => x.name === b.name);
    assert.equal(A.dpi, 96); assert.equal(B.dpi, 144);
    for (const [where, d] of [['150 % screen', B], ['100 % screen', A], ['150 % screen again', B]]) {
      await step(`two screens: the watch on the ${where}`, async () => {
        await driver('activate', f.window.hwnd);
        const frame = await driver('place', f.window.hwnd, d.x + 200, d.y + 150, Math.round(600 * d.dpi / 96), Math.round(400 * d.dpi / 96));
        assert.equal(frame.dpi, d.dpi, `the window is not on the ${where}`);
        const e = await seen(at(f, frame), `${f.title} on the ${where} was not reported at ${JSON.stringify(frame)}`);
        return JSON.stringify(e.target.bounds);
      });
      if (combined && bee) await step(`two screens: the bee on the ${where}`, async () => {
        const { bee: tab, frame } = await beeAt(f, `${f.title} on the ${where}`);
        await shot(`bee-two-screens-${where.replace(/\W+/g, '-')}`);
        return `tab ${JSON.stringify(tab)} for ${JSON.stringify(frame)}`;
      });
    }
  } finally {
    for (const w of was) {
      if (changed.scales.has(w.name) && w.scale) await driver('scale', w.name, w.scale).catch(e => record('scale put back', 'fail', e.message));
      if (changed.modes.has(w.name)) await driver('mode', w.name, w.width, w.height).catch(e => record('resolution put back', 'fail', e.message));
    }
  }
});
