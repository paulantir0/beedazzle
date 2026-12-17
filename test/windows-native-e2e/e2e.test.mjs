// Changing native Windows apps, end to end (README.md, docs/WINDOWS-NATIVE.md part 3). It starts the
// shipped BeeDazzle (BeeDazzle.exe, headless, its own port and data folder) and the fixture apps for
// real, then drives them as any local agent does, over the MCP connection BeeDazzle gives it, and
// checks the apps from outside with probe.exe: UI Automation and pixels, with screenshots.
// Windows only, and only with BEEDAZZLE_WINDOWS_NATIVE_E2E=1:
//   BEEDAZZLE_E2E_APP      the BeeDazzle folder (with BeeDazzle.exe), e.g. the unzipped build
//   BEEDAZZLE_E2E_TARGETS  the fixtures, built by targets/build.ps1
//   BEEDAZZLE_E2E_OUT      screenshots, BeeDazzle's log and results.json (default: a temp folder)
//   BEEDAZZLE_E2E_ONLY     optional: the fixture kinds to run, comma-separated (win32,wpf,…)
// The engine tests are skipped, with the reason, when the build has no desktop/windows-native/engine;
// a framework's kit tests when its desktop/windows-native/kits/<kit> is missing. Present, they must pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURES, REFUSALS, START_MENU_FOLDER, AppWindow, Mcp, appIdFor, compileFrameworkFixtures, compileProbe, compileRegistryGuard, exists, freePort, installPackages, makeProbe, makeShortcuts, near, pngPixel, ps, removePackages, startBeeDazzle, until } from './lib.mjs';

const env = process.env;
const live = process.platform === 'win32' && env.BEEDAZZLE_WINDOWS_NATIVE_E2E === '1';
const skip = !live && 'set BEEDAZZLE_WINDOWS_NATIVE_E2E=1 on Windows (test/windows-native-e2e/README.md)';
const APP = path.resolve(env.BEEDAZZLE_E2E_APP || '.');
const TARGETS = path.resolve(env.BEEDAZZLE_E2E_TARGETS || '.');
const OUT = path.resolve(env.BEEDAZZLE_E2E_OUT || path.join(os.tmpdir(), 'beedazzle-native-e2e'));
const ONLY = (env.BEEDAZZLE_E2E_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const CHANGED = 'Changed by BeeDazzle';
const BLUE = '#1E3A5F';

let probe, probeExe, self, medium, shellLevel, engine, port, bee, win, mcp, startMenu, work, toolNames = [], installedPackages = [];
// Built, selected, and (packaged ones) installable and installed.
const usable = (f) => f.built && f.wanted && !f.unavailable && !f.startError;
const results = [];
const kits = {};

// ---- the code an agent would send (Frida JavaScript function bodies, run inside the app) ----

// The app's own top-level window: the first visible one of this process titled like a fixture.
const FIND_WINDOW = `
const abi = Process.arch === 'ia32' ? 'stdcall' : 'default';
const user32 = Process.getModuleByName('user32.dll');
const fn = (name, ret, args) => new NativeFunction(user32.getExportByName(name), ret, args, abi);
const EnumWindows = fn('EnumWindows', 'int', ['pointer', 'pointer']);
const GetWindowThreadProcessId = fn('GetWindowThreadProcessId', 'uint32', ['pointer', 'pointer']);
const IsWindowVisible = fn('IsWindowVisible', 'int', ['pointer']);
const GetWindowTextW = fn('GetWindowTextW', 'int', ['pointer', 'pointer', 'int']);
const SetWindowTextW = fn('SetWindowTextW', 'int', ['pointer', 'pointer']);
const owner = Memory.alloc(4), text = Memory.alloc(1024);
const titleOf = h => { GetWindowTextW(h, text, 511); return text.readUtf16String(); };
let hwnd = null;
const visit = new NativeCallback((h, lp) => {
  GetWindowThreadProcessId(h, owner);
  if (owner.readU32() === Process.id && IsWindowVisible(h) && titleOf(h).startsWith('BeeDazzle Fixture')) { hwnd = h; return 0; }
  return 1;
}, 'int', ['pointer', 'pointer'], abi);
EnumWindows(visit, NULL);
if (!hwnd) throw new Error('The fixture window is not there.');`;
const READ_TITLE = `${FIND_WINDOW}\nreturn { title: titleOf(hwnd), pid: Process.id, arch: Process.arch };`;
const CHANGE_TITLE = `${FIND_WINDOW}
const original = titleOf(hwnd);
ctx.onCleanup(() => SetWindowTextW(hwnd, Memory.allocUtf16String(original)));
SetWindowTextW(hwnd, Memory.allocUtf16String(${JSON.stringify(CHANGED)}));
return { title: titleOf(hwnd) };`;
// A change that makes the app exit abnormally soon after it is applied: the crash-loop guard's case.
const CRASH = `
const abi = Process.arch === 'ia32' ? 'stdcall' : 'default';
const ExitProcess = new NativeFunction(Process.getModuleByName('kernel32.dll').getExportByName('ExitProcess'), 'void', ['uint'], abi);
const timer = setTimeout(() => ExitProcess(3), 1500);
ctx.onCleanup(() => clearTimeout(timer));
return true;`;
const findNode = (want) => `const find = nodes => { for (const n of nodes || []) { if (${want}) return n; const c = find(n.children); if (c) return c; } return null; };`;

// ---- helpers ----

const record = (kind, step, outcome, detail = '') => results.push({ kind, step, outcome, detail: String(detail).slice(0, 2000) });
const shot = async (f, name) => { try { return await probe('capture', f.pid, path.join(OUT, 'screens', `${f.kind}-${name}.png`)); } catch (e) { return { error: e.message }; } };
// The swatch colour now; if the app has gone, a fatal error that says how it ended.
const swatch = async (f, name) => {
  const c = await shot(f, name);
  if (!c.error) return c.swatch;
  if ((await probe('wait', f.pid, 0)).exited) throw Object.assign(new Error(`${f.title} is gone. ${await diagnose(f, f.pid)}`), { fatal: true });
  throw new Error(c.error);
};
const title = async (pid) => (await probe('windows', pid)).map((w) => w.title).find(Boolean);
const status = async (app) => mcp.ok('runtime_status', { app });

async function startFixture(f, { full = false } = {}) {
  let pid;
  f.startedBy = 'program';
  // A packaged app: activated like the Start menu does it, at a person's level (medium); if that is
  // refused, through the shell (explorer shell:AppsFolder\<AUMID>), which runs it at the shell's level.
  if (f.aumid) {
    try { ({ pid } = await probe('start', medium ? 'medium' : 'normal', 'wait', '-', probeExe, 'activate', f.aumid)); f.startedBy = 'activation'; }
    catch (e) { f.activationError = e.message; f.startedBy = 'shell'; }
  }
  if (!pid) {
    const [file, ...args] = f.startedBy === 'shell' ? f.launch : [f.path];
    ({ pid } = await probe('start', full || !medium ? 'normal' : 'medium', 'nowait', f.startedBy === 'shell' ? '-' : path.dirname(f.path), file, ...args));
  }
  f.launched = pid;
  try {
    return await until(async () => {
      if (f.startedBy !== 'shell' && (await probe('windows', pid)).some((w) => w.title)) return pid;
      // A launcher that hands over to another process (jpackage's; the shell): the process running
      // this program file that has a window.
      return (await probe('windows-of', f.path))[0]?.pid;
    }, 60000, `${f.title} did not show its window`);
  } catch (e) {
    throw new Error(`${e.message}. ${await diagnose(f, pid)}`);
  }
}

// Why an app is not there: whether it still runs, its windows, and Windows' error events about it.
async function diagnose(f, pid) {
  const state = await probe('wait', pid, 0).catch((e) => ({ error: e.message }));
  const windows = state.exited ? [] : await probe('windows', pid).catch(() => []);
  const script = `Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Level = 1, 2, 3; StartTime = (Get-Date).AddMinutes(-10) } -MaxEvents 50 -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -match [regex]::Escape($env:BEE_EXE) } | Select-Object -First 3 | ForEach-Object { "$($_.ProviderName): $($_.Message)" }`;
  const stdout = await ps(script, { BEE_EXE: path.basename(f.path || f.title) }, 60000).catch((e) => e.message);
  return `Process ${pid}: ${state.exited ? `exited with ${state.code}` : 'running'}; windows ${JSON.stringify(windows)}; events: ${stdout.trim().replace(/\s+/g, ' ').slice(0, 1500) || 'none'}`;
}

// Enables an app from the window, as a click does. A refusal comes back as the window's error or as
// an error from discover_app; otherwise discover_app answers once the app is enabled.
async function enable(app) {
  // The previous app's refusal must be gone from the window first, or it would read as this one's.
  await win.command({ type: 'dismiss-error' });
  await win.waitFor((s) => !s.error, 10000, 'The window kept its previous error');
  await win.command({ type: 'enable-app', app });
  return until(async () => {
    if (win.state?.error) return { error: win.state.error };
    const r = await mcp.call('discover_app', { app });
    if (!r.isError) return { discovered: r.json };
    if (!/Enable this app/i.test(r.text)) return { error: r.text };
    return null;
  }, 60000, `${app} was neither enabled nor refused`);
}

// One step of a fixture's run: a subtest, recorded for the summary, skipped once an essential step failed.
async function step(t, f, name, fn, { essential = false } = {}) {
  await t.test(name, { skip: f.broken && `an earlier step failed: ${f.broken}` }, async () => {
    try { const detail = await fn(); record(f.kind, name, 'pass', detail ?? ''); }
    catch (e) {
      record(f.kind, name, 'fail', e.message);
      if (essential) f.broken = name;
      else if (f.pid && (await probe('wait', f.pid, 0).catch(() => ({}))).exited) f.broken = `${name} (the app ended)`;
      throw e;
    }
  });
}

// ---- setup and teardown ----

test.before(async () => {
  if (!live) return;
  await fs.mkdir(path.join(OUT, 'screens'), { recursive: true });
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-native-e2e-'));
  probeExe = await compileProbe(work);
  probe = makeProbe(probeExe);
  self = await probe('elevation');
  // A person's apps and BeeDazzle run at medium integrity. Elevated here (CI), the test starts them
  // with the normal-user token and keeps its full one for the Elevated fixture.
  medium = self.integrity === 'High' || self.integrity === 'System';
  // The desktop shell's level: packaged apps it starts run at it.
  const explorer = (await probe('pids', 'explorer.exe').catch(() => []))[0];
  shellLevel = explorer ? (await probe('elevation', explorer).catch(() => ({}))).integrity || 'unknown' : 'none';
  if (!await exists(path.join(APP, 'BeeDazzle.exe'))) throw new Error(`No BeeDazzle.exe in ${APP}: set BEEDAZZLE_E2E_APP.`);
  engine = await exists(path.join(APP, 'desktop', 'windows-native', 'engine'));
  for (const name of ['win32', 'qt', 'xaml', 'dotnet', 'uia']) kits[name] = await exists(path.join(APP, 'desktop', 'windows-native', 'kits', name));
  // The .NET Framework fixtures are compiled here, with Windows' own compilers.
  // Under the long path: TEMP can be an 8.3 short name (C:\Users\RUNNER~1\…), which the Start menu
  // shortcut would keep while Windows reports the running program by its long name.
  const compiled = await compileFrameworkFixtures(realpathSync.native(work)).catch((e) => ({ error: e.message }));
  for (const f of [...FIXTURES, ...REFUSALS]) {
    if (f.compiled) {
      f.path = compiled[f.compiled] || null;
      f.built = !!f.path;
      if (!f.built) f.exe = `${f.compiled} (compiling failed: ${compiled.error})`;
      f.wanted = !ONLY.length || ONLY.includes(f.kind);
      f.app = await appIdFor(APP, f.title);
      continue;
    }
    f.path = f.package ? null : f.system ? path.join(env.SystemRoot || 'C:\\Windows', 'System32', f.system) : path.join(TARGETS, f.exe);
    f.built = await exists(f.package ? path.join(TARGETS, 'packaged', `${f.package}.msix`) : f.path);
    f.wanted = !ONLY.length || ONLY.includes(f.kind) || REFUSALS.includes(f);
    f.app = await appIdFor(APP, f.title);
  }
  // The packaged fixtures are installed from CI's MSIX files; the Start menu lists them by themselves.
  const packaged = FIXTURES.filter((f) => f.package && f.built && f.wanted);
  if (packaged.length && !medium) for (const f of packaged) f.unavailable = 'installing a package needs an elevated test run';
  else if (packaged.length) {
    try {
      const installed = await installPackages(path.join(TARGETS, 'packaged'));
      installedPackages = packaged.map((f) => f.package);
      for (const f of packaged) {
        const p = installed[f.package];
        if (!p) { f.startError = `${f.package} is not among the installed packages`; continue; }
        f.path = p.exe;
        f.aumid = p.aumid;
        f.launch = [path.join(env.SystemRoot || 'C:\\Windows', 'explorer.exe'), `shell:AppsFolder\\${p.aumid}`];
      }
    } catch (e) { for (const f of packaged) f.startError = `Installing the packages failed: ${e.message}`; }
  }
  startMenu = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', START_MENU_FOLDER);
  await makeShortcuts(startMenu, [...FIXTURES, ...REFUSALS].filter((f) => f.built && f.wanted && !f.package).map((f) => ({ name: f.title, target: f.path, cwd: path.dirname(f.path) })));
  // One fixture that will not start fails its own test, not the whole run.
  for (const f of FIXTURES.filter(usable)) f.pid = await startFixture(f).catch((e) => { f.startError = e.message; return 0; });
  for (const r of REFUSALS.filter((r) => r.built && !r.system && (!r.elevated || medium))) r.pid = await startFixture(r, { full: !!r.elevated }).catch((e) => { r.startError = e.message; return 0; });
  port = await freePort();
  bee = await startBeeDazzle({ app: APP, dataDir: path.join(work, 'data'), port, probeExe, medium, guardDir: await compileRegistryGuard(work) });
  win = await new AppWindow(bee.ready.link).open();
  await win.waitFor((s) => s.companion === 'running', 60000, 'The companion did not start');
});

test.after(async () => {
  if (!live) return;
  win?.close();
  // BeeDazzle first: its companion takes its changes out of the apps as it stops.
  if (bee) {
    const code = await bee.quit();
    record('beedazzle', 'quits when asked', code === 0 ? 'pass' : 'fail', `exit ${code}`);
    await fs.writeFile(path.join(OUT, 'beedazzle-stderr.log'), bee.stderr()).catch(() => {});
  }
  for (const f of [...FIXTURES, ...REFUSALS]) if (f.pid) { const r = await probe('close', f.pid, 15000).catch((e) => ({ error: e.message })); if (!r.exited) record(f.kind, 'closes at the end', 'fail', JSON.stringify(r)); }
  if (startMenu) await fs.rm(startMenu, { recursive: true, force: true }).catch(() => {});
  if (installedPackages.length) await removePackages(installedPackages).catch((e) => record('packaged', 'uninstalls at the end', 'fail', e.message));
  if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  const summary = { when: new Date().toISOString(), app: APP, targets: TARGETS, self, medium, shell: shellLevel, engine, kits, fixtures: [...FIXTURES, ...REFUSALS].map(({ kind, app, built, wanted }) => ({ kind, app, built, wanted })), results };
  await fs.writeFile(path.join(OUT, 'results.json'), JSON.stringify(summary, null, 2));
  if (env.GITHUB_STEP_SUMMARY) {
    const icon = { pass: '✅', fail: '❌', skip: '⏭️' };
    const lines = ['## Native Windows apps, end to end', '', `Engine in the build: ${engine ? 'yes' : '**no** (engine tests skipped)'} · kits: ${Object.entries(kits).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'} · test token: ${self?.integrity}${medium ? ' (apps and BeeDazzle started at medium)' : ''} · desktop shell: ${shellLevel}`, '', '| App | Step | | Detail |', '| --- | --- | --- | --- |',
      ...results.map((r) => `| ${r.kind} | ${r.step} | ${icon[r.outcome] || r.outcome} | ${r.detail.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 300)} |`)];
    await fs.appendFile(env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
});

// ---- the tests ----

test('the shipped app starts on its own port and data folder', { skip }, async () => {
  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.name, 'BeeDazzle');
  assert.equal(win.state.os, 'Windows');
  record('beedazzle', 'starts on its own port', 'pass', `port ${port}, test token ${self.integrity}`);
});

test('an agent connection reaches the runtime tools over MCP', { skip }, async () => {
  await win.command({ type: 'create-connection', name: 'Native apps e2e' });
  const s = await win.waitFor((s) => s.connectionExport?.token, 30000, 'BeeDazzle did not hand out the connection');
  assert.equal(s.connectionExport.url, `http://127.0.0.1:${port}/agent/mcp`);
  mcp = new Mcp(s.connectionExport.url, s.connectionExport.token);
  await mcp.init();
  const tools = toolNames = (await mcp.rpc('tools/list')).tools.map((t) => t.name);
  for (const name of ['discover_app', 'runtime_status', 'attach_runtime', 'run_native_code', 'save_runtime_mod', 'undo_runtime_mod', 'remove_runtime_mod', 'screenshot_app', 'list_windows']) assert(tools.includes(name), `${name} is missing`);
  record('beedazzle', 'agent connection and tools', 'pass', `${tools.length} tools`);
});

test('the fixtures are in the app list', { skip }, async () => {
  const wanted = [...FIXTURES, ...REFUSALS].filter((f) => f.built && f.wanted && !f.unavailable && !(f.package && f.startError));
  assert(wanted.length, `No fixtures in ${TARGETS}: build them with targets/build.ps1 or set BEEDAZZLE_E2E_TARGETS.`);
  const listed = await until(() => {
    const ids = new Set((win.state?.apps || []).map((a) => a.id));
    return wanted.every((f) => ids.has(f.app)) && win.state.apps;
  }, 180000, `Not every fixture is listed (${wanted.map((f) => f.app).join(', ')})`);
  for (const f of FIXTURES.filter((f) => f.wanted && !f.built)) record(f.kind, 'built', 'skip', `not built: ${f.exe}`);
  record('beedazzle', 'lists the fixtures', 'pass', wanted.map((f) => `${f.app}: ${listed.find((a) => a.id === f.app)?.group}`).join(', '));
});

// Before any engine: every fixture runs at medium integrity, and probe.exe can see it (screenshot,
// swatch colour, UI Automation, a button press), so a later failure is BeeDazzle's, not the rig's.
test('the fixtures run and the test can see them', { skip }, async (t) => {
  for (const f of [...FIXTURES, ...REFUSALS.filter((r) => !r.system)]) {
    await t.test(f.title, async (st) => {
      if (!f.wanted || !f.built || f.unavailable) { st.skip(!f.wanted ? 'not selected' : !f.built ? `not built: ${f.exe || f.package}` : f.unavailable); return; }
      if (f.elevated && !medium) { st.skip('not elevated'); return; }
      try {
        if (f.startError) throw new Error(f.startError);
        const token = await probe('elevation', f.pid);
        assert.equal(token.integrity, f.integrity || (f.elevated ? 'High' : 'Medium'));
        const c = await shot(f, '0-start');
        assert(!c.error, c.error);
        assert.equal(c.title, f.title);
        f.swatch = c.swatch;
        // Which process has the window, when a launcher starts another one (jpackage's does).
        const pids = await probe('pids', path.basename(f.path));
        let detail = `${token.integrity}, swatch ${c.swatch} (${c.method}); started ${f.launched} (${f.startedBy}${f.activationError ? `: ${f.activationError}` : ''}), window in ${f.pid}, ${path.basename(f.path)} pids ${pids.join(' ')}`;
        if (f.uia && !f.elevated) {
          const tree = await probe('uia', f.pid);
          assert(tree.some((e) => e.name === 'Fixture label'), `UI Automation does not see Fixture label: ${JSON.stringify(tree.map((e) => e.name)).slice(0, 800)}`);
          await probe('invoke', f.pid, 'Fixture button');
          await until(async () => (await probe('uia', f.pid)).some((e) => e.name === 'Pressed 1'), 10000, 'The label does not say Pressed 1 after a press');
          detail += ', UI Automation sees and presses its controls';
        }
        record(f.kind, 'runs and can be checked', 'pass', detail);
      } catch (e) { record(f.kind, 'runs and can be checked', 'fail', e.message); throw e; }
    });
  }
});

// Skips decided once setup has looked at the build (test options are read before it runs).
function skipped(t, kind, reason) {
  if (!reason) return false;
  record(kind, 'skipped', 'skip', reason);
  t.skip(reason);
  return true;
}

test('without the engine, a native app is refused and keeps running', { skip }, async (t) => {
  if (skipped(t, 'beedazzle', engine && 'the engine is in this build')) return;
  const f = FIXTURES.find((f) => f.pid);
  assert(f, 'no fixture is running');
  const r = await enable(f.app);
  assert(r.error, `${f.app} was enabled without the engine`);
  assert.match(r.error, /Electron or Chromium/);
  assert(await title(f.pid), `${f.title} is no longer running`);
  record(f.kind, 'refused without the engine, still running', 'pass', r.error);
});

for (const f of FIXTURES) {
  test(`${f.title}: change it while it runs, again after a restart, then undo`, { skip, timeout: 600000 }, async (t) => {
    if (skipped(t, f.kind, !f.wanted ? 'not selected' : !engine ? 'the engine is not in this build (desktop/windows-native/engine)' : !f.built ? `not built: ${f.exe || f.package}` : f.unavailable || false)) return;
    if (f.startError) { record(f.kind, 'starts', 'fail', f.startError); throw new Error(f.startError); }
    let discovered;
    await step(t, f, 'enable and discover', async () => {
      const r = await enable(f.app);
      assert(!r.error, `refused: ${r.error}`);
      discovered = r.discovered;
      assert.equal(discovered.runtime, 'native');
      assert.equal(discovered.framework, f.framework);
      assert.equal(discovered.arch, f.arch);
      assert.equal(discovered.elevated, false);
      return `framework ${discovered.framework}, arch ${discovered.arch}, kits ${JSON.stringify(discovered.kits)}`;
    }, { essential: true });
    await step(t, f, 'attach in the running process', async () => {
      const r = await mcp.ok('attach_runtime', { app: f.app });
      assert.equal(r.pid, f.pid);
      const read = await mcp.ok('run_native_code', { app: f.app, code: READ_TITLE });
      assert.equal(read.result.title, f.title);
      assert.equal(read.result.pid, f.pid);
      return `pid ${f.pid}, ${read.result.arch}, timing ${JSON.stringify(r.timing)}`;
    }, { essential: true });
    // The title Windows shows (GetWindowText, and the title bar in the -window.png screenshots).
    await step(t, f, 'save a change: the window title', async () => {
      const { version } = await status(f.app);
      await mcp.ok('save_runtime_mod', { app: f.app, id: 'title', name: 'Window title', code: CHANGE_TITLE, version });
      await until(async () => await title(f.pid) === CHANGED, 15000, 'The title did not change');
      return JSON.stringify(await shot(f, '1-changed'));
    }, { essential: true });
    // What an agent sees: BeeDazzle's own screenshot_app and list_windows, through its MCP.
    await step(t, f, 'screenshot_app and list_windows show the change', async () => {
      const seen = await mcp.call('screenshot_app', { app: f.app });
      if (seen.isError) throw new Error(`screenshot_app failed: ${seen.text}`);
      assert(seen.images.length, `screenshot_app gave no image: ${seen.text.slice(0, 300)}`);
      const image = Buffer.from(seen.images[0].data, 'base64');
      await fs.writeFile(path.join(OUT, 'screens', `${f.kind}-1-changed-screenshot_app.png`), image);
      assert.equal(seen.json?.title, CHANGED, `screenshot_app's window: ${seen.text.slice(0, 300)}`);
      const theirs = pngPixel(image, 0.5, 0.75), ours = await swatch(f, '1-changed-probe');
      assert(near(theirs, ours, 10), `screenshot_app shows ${theirs} where the swatch is; probe.exe sees ${ours}`);
      const windows = await mcp.ok('list_windows', { app: f.app });
      assert(JSON.stringify(windows).includes(CHANGED), `list_windows does not list the changed window: ${JSON.stringify(windows).slice(0, 300)}`);
      return `${seen.json.width}×${seen.json.height}, swatch ${theirs} (probe ${ours}), ${windows.length} window(s)`;
    });
    await step(t, f, 'the change comes back after a restart', async () => {
      const closed = await probe('close', f.pid, 15000);
      assert.deepEqual([closed.exited, closed.code], [true, 0], 'the fixture did not close normally');
      f.pid = await startFixture(f);
      const s = await until(async () => { const s = await status(f.app); return s.session?.pid === f.pid && s.session.changes?.includes('title') && s; }, 45000, 'BeeDazzle did not reattach and reapply');
      await until(async () => await title(f.pid) === CHANGED, 15000, 'The title is not changed after the restart');
      return `pid ${f.pid}, watch ${JSON.stringify(s.watch)}; ${JSON.stringify(await shot(f, '2-reapplied'))}`;
    }, { essential: true });
    await step(t, f, 'undo brings the original back', async () => {
      await mcp.ok('undo_runtime_mod', { app: f.app });
      await until(async () => await title(f.pid) === f.title, 15000, 'The original title did not come back');
      return JSON.stringify(await shot(f, '3-undone'));
    });

    const kit = f.kit;
    const kitStep = (name, fn) => {
      const why = f.broken ? `an earlier step failed: ${f.broken}` : !kit ? 'no in-process kit for this framework' : !kits[kit] ? `the ${kit} kit is not in this build`
        : !discovered?.kits?.includes(kit) ? `discover_app does not offer the ${kit} kit (${JSON.stringify(discovered?.kits)})` : false;
      if (!why) return step(t, f, name, fn);
      record(f.kind, name, 'skip', why);
      return t.test(name, { skip: why }, () => {});
    };
    await kitStep(`${kit || 'kit'}: the tree has the fixture's controls`, async () => {
      const r = await mcp.ok('run_native_code', { app: f.app, code: `return ctx.kit.${kit}.tree({ depth: 8, limit: 500 });` });
      const nodes = JSON.stringify(r.result);
      assert(/"(text|name)":"Fixture label"/.test(nodes) || /"name":"fixtureLabel"/.test(nodes), `Fixture label is not in the tree: ${nodes.slice(0, 1500)}`);
      return `${nodes.length} bytes`;
    });
    await kitStep(`${kit || 'kit'}: style the background, then take it off`, async () => {
      const before = await swatch(f, '4-kit-before');
      await mcp.ok('run_native_code', { app: f.app, code: `ctx.kit.${kit}.style({ background: '${BLUE}' }); return true;` });
      const styled = await until(async () => { const c = await swatch(f, '5-kit-styled'); return near(c, BLUE) && c; }, 15000, `The swatch did not turn ${BLUE}`);
      // And BeeDazzle's own screenshot_app shows it too.
      const seen = await mcp.call('screenshot_app', { app: f.app });
      if (seen.isError || !seen.images.length) throw new Error(`screenshot_app failed: ${seen.text.slice(0, 300)}`);
      const image = Buffer.from(seen.images[0].data, 'base64');
      await fs.writeFile(path.join(OUT, 'screens', `${f.kind}-5-kit-styled-screenshot_app.png`), image);
      const hex = pngPixel(image, 0.5, 0.75);
      assert(near(hex, BLUE, 10), `screenshot_app shows ${hex} where the swatch is, not ${BLUE}`);
      const tool = `screenshot_app ${hex}`;
      await mcp.ok('run_native_code', { app: f.app, code: 'return true;' }); // replaces the experiment, so its cleanup runs
      await until(async () => near(await swatch(f, '6-kit-removed'), before, 2), 15000, `The swatch did not go back to ${before}`);
      return `${before} → ${styled} → back; ${tool}`;
    });
    await kitStep(`${kit || 'kit'}: press the button`, async () => {
      const label = async () => (await probe('uia', f.pid)).map((e) => e.name).find((n) => /^(Fixture label|Pressed \d+)$/.test(n || ''));
      const before = f.uia ? await label() : null;
      await mcp.ok('run_native_code', { app: f.app, code: `${findNode("n.name === 'fixtureButton' || n.text === 'Fixture button'")}
        const button = find(ctx.kit.${kit}.tree({ depth: 8, limit: 500 }));
        if (!button) throw new Error('No Fixture button in the tree.');
        return ctx.kit.${kit}.act(button.id, 'invoke');` });
      if (!f.uia) return 'invoked (no UI Automation to check it)';
      const after = await until(async () => { const now = await label(); return now !== before && /^Pressed \d+$/.test(now || '') && now; }, 10000, `The label still says ${before}`);
      return `${before} → ${after}`;
    });

    // The uia kit: BeeDazzle's own UI Automation tools, from outside the app (no injection).
    const uiaWhy = f.broken ? `an earlier step failed: ${f.broken}` : !toolNames.includes('read_app_controls') ? 'this build has no UI Automation tools' : !f.uia ? 'UI Automation does not see this framework\'s controls' : false;
    if (uiaWhy) { record(f.kind, 'uia: read and press through BeeDazzle', 'skip', uiaWhy); await t.test('uia: read and press through BeeDazzle', { skip: uiaWhy }, () => {}); }
    else await step(t, f, 'uia: read and press through BeeDazzle', async () => {
      const all = (nodes, out = []) => { for (const n of nodes || []) { out.push(n); all(n.children, out); } return out; };
      const read = async () => all(await mcp.ok('read_app_controls', { app: f.app, depth: 10, limit: 800 }));
      const nodes = await read();
      const label = () => nodes.find((n) => /^(Fixture label|Pressed \d+)$/.test(n.text || ''));
      const before = label()?.text;
      assert(before, `read_app_controls has no Fixture label: ${JSON.stringify(nodes.map((n) => n.text || n.name)).slice(0, 800)}`);
      const button = nodes.find((n) => n.text === 'Fixture button' || n.name === 'fixtureButton');
      assert(button, 'read_app_controls has no Fixture button');
      const pressed = await mcp.call('use_app_control', { app: f.app, id: button.id, action: 'invoke' });
      if (pressed.isError) throw new Error(`use_app_control could not press ${JSON.stringify({ ...button, children: undefined })}: ${pressed.text}`);
      const after = await until(async () => (await read()).map((n) => n.text).find((t) => /^Pressed \d+$/.test(t || '') && t !== before), 10000, `The label still says ${before}`);
      return `${before} → ${after}`;
    });

    if (f.kind !== 'win32') return;
    await step(t, f, 'crash-loop guard turns off a change that makes the app exit', async () => {
      const { version } = await status(f.app);
      await mcp.ok('save_runtime_mod', { app: f.app, id: 'crash', name: 'Exits the app', code: CRASH, version });
      const ended = await probe('wait', f.pid, 20000);
      assert.deepEqual([ended.exited, ended.code], [true, 3], 'the change did not end the app');
      const s = await until(async () => { const s = await status(f.app); return JSON.stringify(s.watch?.disabled || '').includes('crash') && s; }, 30000, 'The guard did not turn the change off');
      f.pid = await startFixture(f);
      await until(async () => { const now = await status(f.app); return now.session?.pid === f.pid && now; }, 45000, 'BeeDazzle did not reattach');
      const alive = await probe('wait', f.pid, 5000);
      assert.equal(alive.exited, false, 'the app ended again: the change was reapplied');
      const after = await status(f.app);
      assert(!after.session.changes?.includes('crash'), `the change is still applied: ${JSON.stringify(after.session)}`);
      return `watch ${JSON.stringify(s.watch)}`;
    });
  });
}

for (const r of REFUSALS) {
  test(`${r.title} is refused with a clear message`, { skip }, async (t) => {
    if (skipped(t, r.kind, !engine ? 'the engine is not in this build (desktop/windows-native/engine)' : !r.built ? `not built: ${r.exe || r.system}`
      : r.elevated && !medium ? 'this test is not elevated, so it cannot start an app as administrator' : false)) return;
    try {
      if (r.startError) throw new Error(r.startError);
      if (r.elevated) assert.equal((await probe('elevation', r.pid)).integrity, 'High', 'the Elevated fixture is not elevated');
      const e = await enable(r.app);
      let message = e.error;
      if (!message) {
        const attached = await mcp.call('attach_runtime', { app: r.app });
        assert(attached.isError, `${r.app} was attached: ${attached.text}`);
        message = attached.text;
      }
      assert.match(message, r.words);
      if (r.pid) assert(await title(r.pid), `${r.title} is no longer running`);
      record(r.kind, 'refused', 'pass', message);
    } catch (e) { record(r.kind, 'refused', 'fail', e.message); throw e; }
  });
}
