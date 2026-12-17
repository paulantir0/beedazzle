// The side bee on real Windows: the foreground watch (desktop/host/windows.mjs, watchForeground, and
// its helper windows-foreground.cs) of a built BeeDazzle, against the fixture apps of
// test/windows-native-e2e, moved, sized, minimized and brought forward the way a person would, with
// pictures of the whole screen. CI: .github/workflows/side-bee-windows.yml; the test VM:
// ops/windows-test-vm. Windows only, and only with BEEDAZZLE_SIDE_BEE_E2E=1:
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
import { FIXTURES, REFUSALS, appIdFor, compileProbe, exec, exists, makeProbe, makeShortcuts, sleep, until } from './windows-native-e2e/lib.mjs';

const env = process.env;
const live = process.platform === 'win32' && env.BEEDAZZLE_SIDE_BEE_E2E === '1';
const skip = !live && 'set BEEDAZZLE_SIDE_BEE_E2E=1 on Windows (see the top of this file)';
const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(env.BEEDAZZLE_E2E_APP || '.');
const TARGETS = path.resolve(env.BEEDAZZLE_E2E_TARGETS || '.');
const OUT = path.resolve(env.BEEDAZZLE_E2E_OUT || path.join(os.tmpdir(), 'beedazzle-side-bee-e2e'));
const START_MENU_FOLDER = 'BeeDazzle Side Bee Fixtures';
const KINDS = ['win32', 'winforms', 'wpf'];

let probe, driver, self, medium, work, startMenu, watcher;
const fixtures = [...FIXTURES.filter(f => KINDS.includes(f.kind)), ...REFUSALS.filter(r => !r.system)].map(f => ({ ...f }));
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
const same = (a, b) => ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) <= 1);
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

test.before(async () => {
  if (!live) return;
  await fs.mkdir(path.join(OUT, 'screens'), { recursive: true });
  work = realpathSync.native(await fs.mkdtemp(path.join(os.tmpdir(), 'bee-side-')));
  probe = makeProbe(await compileProbe(work));
  driver = await compileDriver(work);
  self = await probe('elevation');
  // A person's BeeDazzle and apps run at medium integrity. Elevated here (CI), the watch and the
  // apps start with the normal-user token; the Elevated fixture keeps the full one.
  medium = self.integrity === 'High' || self.integrity === 'System';
  if (!await exists(path.join(APP, 'desktop', 'host', 'windows-foreground.cs'))) throw new Error(`No BeeDazzle with the foreground helper in ${APP}: set BEEDAZZLE_E2E_APP.`);
  for (const f of fixtures) {
    f.path = path.join(TARGETS, f.exe);
    f.built = await exists(f.path);
    f.app = await appIdFor(APP, f.title);
  }
  startMenu = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', START_MENU_FOLDER);
  await makeShortcuts(startMenu, fixtures.filter(f => f.built).map(f => ({ name: f.title, target: f.path, cwd: path.dirname(f.path) })));
  for (const f of fixtures.filter(f => f.built && (!f.elevated || medium))) {
    try {
      const { pid } = await probe('start', medium && !f.elevated ? 'medium' : 'normal', 'nowait', path.dirname(f.path), f.path);
      f.pid = pid;
      f.window = await until(() => driver('main', pid).catch(() => null), 60000, `${f.title} did not show its window`);
    } catch (e) { f.startError = e.message; }
  }
  // The watch, at a person's level: BeeDazzle's own adapter and helper, from the build under test.
  const raw = path.join(OUT, 'helper-lines.jsonl');
  const [file, args] = medium ? [path.join(work, 'probe.exe'), ['start', 'medium', 'wait', '-', process.execPath, path.join(here, 'windows-foreground-watch.mjs'), APP, raw]] : [process.execPath, [path.join(here, 'windows-foreground-watch.mjs'), APP, raw]];
  watcher = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
  let stderr = '';
  watcher.stderr.on('data', b => { stderr = (stderr + b).slice(-5000); });
  watcher.exited = new Promise(resolve => watcher.once('exit', code => resolve(code)));
  watcher.stderr.text = () => stderr;
  readline.createInterface({ input: watcher.stdout }).on('line', line => { try { events.push(JSON.parse(line)); } catch {} });
  // The first call comes once the helper is compiled and the app list read (without icons).
  await until(() => events.length || null, 180000, `The watch said nothing (stderr: ${stderr})`);
});

test.after(async () => {
  if (!live) return;
  if (watcher) {
    watcher.stdin.end();
    const code = await Promise.race([watcher.exited, sleep(15000).then(() => 'still running')]);
    record('the watch ends with its input', code === 0 ? 'pass' : 'fail', `exit ${code}; ${watcher.stderr.text()}`);
  }
  for (const f of fixtures) if (f.pid) await probe('close', f.pid, 15000).catch(() => {});
  if (startMenu) await fs.rm(startMenu, { recursive: true, force: true }).catch(() => {});
  if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  await fs.writeFile(path.join(OUT, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n').catch(() => {});
  await fs.writeFile(path.join(OUT, 'results.json'), JSON.stringify({ when: new Date().toISOString(), app: APP, self, medium, fixtures: fixtures.map(({ kind, app, built, startError, window }) => ({ kind, app, built, startError, window })), results }, null, 2));
  if (env.GITHUB_STEP_SUMMARY) {
    const icon = { pass: '✅', fail: '❌', skip: '⏭️' };
    await fs.appendFile(env.GITHUB_STEP_SUMMARY, ['## The side bee on Windows', '', `Test token: ${self?.integrity}${medium ? ' (the watch and apps at medium)' : ''}`, '', '| Step | | Detail |', '| --- | --- | --- |',
      ...results.map(r => `| ${r.step} | ${icon[r.outcome] || r.outcome} | ${r.detail.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 300)} |`)].join('\n') + '\n');
  }
});

// A step: recorded for the summary and the artifacts.
async function step(name, fn) {
  try { const detail = await fn(); record(name, 'pass', detail || ''); }
  catch (e) { record(name, 'fail', e.message); await shot(`failed-${name.replace(/[^\w-]+/g, '-').slice(0, 60)}`); throw e; }
}

test('the watch starts at a person\'s level and reports the window in front', { skip }, async () => {
  await step('the watch starts', async () => {
    assert.ok(events.length > 0);
    return `first: ${JSON.stringify(events[0])}`;
  });
});

for (const kind of KINDS) {
  test(`follows the ${kind} fixture: its app, its frame, a move, a resize`, { skip }, async t => {
    const f = fixture(kind);
    if (!f.built || f.startError) { t.skip(f.startError || `${f.exe} was not built`); return; }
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
      await shot(`${kind}-moved`);
      return `followed after ${e.after} ms`;
    });
    await step(`${kind}: resized`, async () => {
      const since = Date.now();
      const frame = await driver('place', hwnd, 200, 140, f.window.width + 240, f.window.height + 120);
      const e = await seen(at(f, frame), `${f.title} resized to ${JSON.stringify(frame)} was not followed`, { since });
      await shot(`${kind}-resized`);
      return `followed after ${e.after} ms`;
    });
  });
}

test('minimizing the window in front hides the bee; restoring brings it back', { skip }, async t => {
  const f = fixture('win32');
  if (!f.window) { t.skip('the Win32 fixture did not start'); return; }
  await driver('activate', f.window.hwnd);
  await seen(e => e.target?.window === f.window.hwnd, `${f.title} is not in front`);
  await step('minimized: hidden', async () => {
    await driver('minimize', f.window.hwnd);
    // Windows then brings another window forward, which may be another fixture's.
    const e = await seen(e => e.why === 'minimized' || e.target?.window !== f.window.hwnd, 'the bee stayed on the minimized window');
    await shot('win32-minimized');
    return `${e.why || e.target?.app}`;
  });
  await step('restored: back', async () => {
    const frame = await driver('restore', f.window.hwnd);
    await seen(at(f, frame), `${f.title} restored was not reported`);
  });
});

test('the bee stays away from a refused app, one running as administrator, the desktop and the taskbar', { skip }, async t => {
  const cheat = fixture('anticheat');
  if (cheat.window) await step('anti-cheat app: refused', async () => {
    await driver('activate', cheat.window.hwnd);
    await seen(e => e.why === 'refused', `${cheat.title} in front did not hide the bee`, { ms: 60000 });
    await shot('anticheat-hidden');
  });
  const elevated = fixture('elevated');
  if (elevated.window) await step('administrator app: elevated', async () => {
    await driver('activate', elevated.window.hwnd);
    await seen(e => e.why === 'elevated', `${elevated.title} in front did not hide the bee`);
    await shot('elevated-hidden');
  });
  else t.diagnostic('the Elevated fixture needs an elevated test run');
  await step('the desktop: none', async () => {
    await driver('desktop');
    await seen(e => e.why === 'none', 'the desktop did not hide the bee');
    await shot('desktop-hidden');
  });
  await step('the taskbar: system', async () => {
    await driver('taskbar');
    await seen(e => e.why === 'system', 'the taskbar did not hide the bee');
  });
  assert.ok(cheat.window, cheat.startError || 'the AntiCheat fixture did not start');
});
