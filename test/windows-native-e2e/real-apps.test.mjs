// The real-PC part of the native-apps check (README.md "On a person's own PC"), after e2e.test.mjs:
//  1. discovery, read-only: every app BeeDazzle lists, with what it found (discover-apps.mjs), run at
//     a person's level. Names and frameworks only.
//  2. Windows' own inbox apps (Calculator: UWP XAML in an AppContainer; Notepad; Paint), the full
//     flow through BeeDazzle's MCP: attach, a visible change from the framework's kit, screenshot_app,
//     undo (the app must look exactly as before), close normally. An app that is already open is not
//     touched. Screenshots are compared in memory and never saved: these windows may show the
//     person's own documents.
// Windows only, with BEEDAZZLE_WINDOWS_NATIVE_REAL=1 and the same BEEDAZZLE_E2E_APP / _OUT variables.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppWindow, Mcp, appIdFor, compileProbe, compileRegistryGuard, countNear, exists, freePort, here, imageDiff, makeProbe, pngImage, ps, startBeeDazzle, until } from './lib.mjs';

const env = process.env;
const live = process.platform === 'win32' && env.BEEDAZZLE_WINDOWS_NATIVE_REAL === '1';
const skip = !live && 'set BEEDAZZLE_WINDOWS_NATIVE_REAL=1 on Windows (test/windows-native-e2e/README.md)';
const APP = path.resolve(env.BEEDAZZLE_E2E_APP || '.');
const OUT = path.resolve(env.BEEDAZZLE_E2E_OUT || path.join(os.tmpdir(), 'beedazzle-native-real'));
const BLUE = '#1E3A5F';
// BEEDAZZLE_REAL_ONLY: which apps to run (calculator,notepad,paint,ise); all by default.
const ONLY = (env.BEEDAZZLE_REAL_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);

const INBOX = [
  { kind: 'calculator', family: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe', image: 'CalculatorApp.exe', uwp: true },
  { kind: 'notepad', family: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe', image: 'Notepad.exe' },
  { kind: 'paint', family: 'Microsoft.Paint_8wekyb3d8bbwe', image: 'mspaint.exe' },
];

let probe, probeExe, work, bee, win, mcp, medium;
const results = [];
const record = (kind, step, outcome, detail = '') => results.push({ kind, step, outcome, detail: String(detail).slice(0, 1500) });

test.before(async () => {
  if (!live) return;
  await fs.mkdir(OUT, { recursive: true });
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-native-real-'));
  probeExe = await compileProbe(work);
  probe = makeProbe(probeExe);
  medium = ['High', 'System'].includes((await probe('elevation')).integrity);
  const port = await freePort();
  bee = await startBeeDazzle({ app: APP, dataDir: path.join(work, 'data'), port, probeExe, medium, guardDir: await compileRegistryGuard(work) });
  win = await new AppWindow(bee.ready.link).open();
  await win.waitFor((s) => s.companion === 'running', 60000, 'The companion did not start');
  await win.command({ type: 'create-connection', name: 'Real apps check' });
  const s = await win.waitFor((s) => s.connectionExport?.token, 30000, 'BeeDazzle did not hand out the connection');
  mcp = new Mcp(s.connectionExport.url, s.connectionExport.token);
  await mcp.init();
});

test.after(async () => {
  if (!live) return;
  win?.close();
  if (bee) { const code = await bee.quit(); record('beedazzle', 'quits when asked', code === 0 ? 'pass' : 'fail', `exit ${code}`); await fs.writeFile(path.join(OUT, 'real-apps-beedazzle-stderr.log'), bee.stderr()).catch(() => {}); }
  // Anything this test started and that is still open is asked to close (never terminated).
  for (const a of [...INBOX, ISE]) if (a.pid && !(await probe('wait', a.pid, 0)).exited) {
    const r = await probe(a.uwp ? 'close-frame' : 'close', a.pid, 20000).catch((e) => ({ error: e.message }));
    record(a.kind, 'closed at the end', r.exited ? 'pass' : 'fail', JSON.stringify(r));
  }
  if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  await fs.writeFile(path.join(OUT, 'real-apps.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
});

test('discovery: every app BeeDazzle lists, read-only', { skip }, async () => {
  const out = path.join(work, 'discovery.json');
  // At a person's level, like BeeDazzle itself, with the test's data folder.
  const runEnv = { ...env, ELECTRON_RUN_AS_NODE: '1', BEEDAZZLE_DATA_DIR: path.join(work, 'discovery-data') };
  const { execFile } = await import('node:child_process');
  await new Promise((resolve, reject) => execFile(probeExe, ['start', medium ? 'medium' : 'normal', 'wait', '-', path.join(APP, 'BeeDazzle.exe'), path.join(here, 'discover-apps.mjs'), APP, out],
    { env: runEnv, windowsHide: true, timeout: 600000, maxBuffer: 1 << 20 }, (e, stdout, stderr) => (e ? reject(new Error(`${e.message} ${stderr}`)) : resolve(stdout))));
  const rows = JSON.parse(await fs.readFile(out, 'utf8'));
  await fs.writeFile(path.join(OUT, 'discovery.json'), JSON.stringify(rows, null, 2));
  const count = (f) => rows.filter(f).length;
  const frameworks = {};
  for (const r of rows.filter((r) => r.framework)) frameworks[r.framework] = (frameworks[r.framework] || 0) + 1;
  const summary = { apps: rows.length, electron: count((r) => r.engine === 'electron'), chromium: count((r) => r.engine === 'chromium'), native: count((r) => r.framework), refused: count((r) => r.refused), undescribed: count((r) => !r.engine && !r.framework && !r.refused), frameworks };
  assert(rows.length > 0, 'BeeDazzle listed no apps');
  record('discovery', 'listed and described', 'pass', JSON.stringify(summary));
});

for (const a of INBOX) {
  test(`${a.kind}: attach, a visible change, screenshot_app, undo, close`, { skip, timeout: 300000 }, async (t) => {
    if (ONLY.length && !ONLY.includes(a.kind)) { record(a.kind, 'skipped', 'skip', 'not selected'); return t.skip('not selected'); }
    const installed = (await ps(`Get-StartApps | Where-Object { $_.AppID -like ($env:BEE_FAMILY + '!*') } | Select-Object -First 1 | ConvertTo-Json -Compress`, { BEE_FAMILY: a.family })).trim();
    if (!installed) { record(a.kind, 'skipped', 'skip', 'not installed'); return t.skip('not installed'); }
    const { Name: name, AppID: aumid } = JSON.parse(installed);
    if ((await probe('pids', a.image)).length) { record(a.kind, 'skipped', 'skip', 'already open: not touched'); return t.skip('already open: not touched'); }
    a.app = await appIdFor(APP, name);
    const steps = [];
    let changed = false;
    try {
      // Opened the way the Start menu and BeeDazzle open it: through the shell, at a person's level.
      // Its process is whichever one of this program shows the window (a UWP app's sits in an
      // ApplicationFrameHost frame).
      await probe('start', medium ? 'medium' : 'normal', 'nowait', '-', path.join(env.SystemRoot || 'C:\\Windows', 'explorer.exe'), `shell:AppsFolder\\${aumid}`);
      a.pid = await until(async () => {
        for (const pid of await probe('pids', a.image)) if (a.uwp ? (await probe('frames', pid)).length : (await probe('windows', pid)).some((w) => w.title)) return pid;
        return 0;
      }, 60000, `${name} did not show its window`).catch(async (e) => {
        const all = [];
        for (const pid of await probe('pids', a.image)) all.push({ pid, windows: (await probe('windows', pid).catch(() => [])).length, frames: (await probe('frames', pid).catch(() => [])).length, integrity: (await probe('elevation', pid).catch(() => ({}))).integrity });
        throw new Error(`${e.message}; every ${a.image}: ${JSON.stringify(all)}`);
      });
      a.started = await probe('pids', a.image); // all of them are this test's: it only runs when none was open
      steps.push(`started ${a.pid} (${(await probe('elevation', a.pid)).integrity}), ${a.image} processes ${a.started.length}`);

      await win.command({ type: 'dismiss-error' });
      await win.waitFor((s) => !s.error, 10000, 'The window kept its previous error');
      await win.command({ type: 'enable-app', app: a.app });
      const found = await until(async () => {
        if (win.state?.error) throw Object.assign(new Error(`refused: ${win.state.error}`), { fatal: true });
        const r = await mcp.call('discover_app', { app: a.app });
        if (!r.isError) return r.json;
        if (!/Enable this app/i.test(r.text)) throw Object.assign(new Error(`discover_app: ${r.text}`), { fatal: true });
        return null;
      }, 60000, `${a.app} was not enabled`);
      steps.push(`framework ${found.framework}, arch ${found.arch}, elevated ${found.elevated}, kits ${JSON.stringify(found.kits)}`);
      const attached = await mcp.ok('attach_runtime', { app: a.app });
      assert.equal(attached.pid, a.pid, 'attached to another process');
      // Which XAML is loaded (for the xaml kit): module names of this Windows app, nothing else.
      if (found.framework === 'xaml') {
        const modules = await ps(`(Get-Process -Id ([int]$env:BEE_PID)).Modules | Where-Object ModuleName -match 'xaml|FrameworkUdk|WindowsAppRuntime' | ForEach-Object { $_.ModuleName + ' ' + $_.FileVersion }`, { BEE_PID: String(a.pid) }).catch((e) => e.message);
        steps.push(`XAML modules: ${modules.trim().split(/\r?\n/).join(', ')}`);
      }

      const screenshot = async () => {
        const r = await mcp.call('screenshot_app', { app: a.app });
        if (r.isError || !r.images.length) throw new Error(`screenshot_app: ${r.text.slice(0, 300)}`);
        return pngImage(Buffer.from(r.images[0].data, 'base64'));
      };
      const before = await until(screenshot, 30000, 'screenshot_app gave no image');
      steps.push(`screenshot_app ${before.width}×${before.height}`);

      const kit = ['xaml', 'win32', 'dotnet', 'qt'].find((k) => found.kits?.includes(k));
      assert(kit, `discover_app offers no kit for ${found.framework}`);
      const { version } = await mcp.ok('runtime_status', { app: a.app });
      await mcp.ok('save_runtime_mod', { app: a.app, id: 'visible', name: 'Background', code: `ctx.kit.${kit}.style({ background: '${BLUE}' }); return true;`, version });
      changed = true;
      const after = await until(async () => { const s = await screenshot(); return countNear(s, BLUE) > 500 && s; }, 20000, `screenshot_app never showed ${BLUE}`);
      const d1 = imageDiff(before, after);
      steps.push(`${kit} style: ${(d1.fraction * 100).toFixed(1)} % of pixels changed, ${countNear(after, BLUE)} px of ${BLUE}`);

      await mcp.ok('undo_runtime_mod', { app: a.app });
      changed = false;
      let d2;
      await until(async () => { d2 = imageDiff(before, await screenshot()); return d2.sameSize && d2.fraction <= 0.001; }, 20000, `${name} does not look as before after undo`)
        .catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(d2)}`); });
      steps.push(`undo: ${d2.changed} px differ from before (${(d2.fraction * 100).toFixed(3)} %, max channel delta ${d2.maxDelta})`);
      record(a.kind, 'attach, change, screenshot_app, undo', 'pass', steps.join('; '));
    } catch (e) {
      record(a.kind, 'attach, change, screenshot_app, undo', 'fail', `${steps.join('; ')} -> ${e.message}`);
      throw e;
    } finally {
      // Never leave the app changed or watched, then close it as a person would.
      if (changed) await mcp.call('undo_runtime_mod', { app: a.app }).catch(() => {});
      if (a.app) await win.command({ type: 'disable-app', app: a.app }).catch(() => {});
      if (a.pid) {
        const closed = await probe(a.uwp ? 'close-frame' : 'close', a.pid, 20000).catch((e) => ({ error: e.message }));
        // Any other process of it this test started (without a window) must end with it.
        const left = [];
        for (const pid of a.started || []) if (pid !== a.pid && !(await probe('wait', pid, 20000)).exited) left.push(pid);
        record(a.kind, 'closes normally', closed.exited && !left.length ? 'pass' : 'fail', JSON.stringify({ ...closed, stillRunning: left }));
        if (closed.exited) a.pid = 0;
      }
    }
  });
}

// A .NET Framework 4.x app, read only: Windows PowerShell ISE (Windows' own; nothing signed in),
// started by the test if it isn't open already. The dotnet kit's tree is read and only its size and
// element types are kept: ISE may show the person's scripts, so no text leaves this process.
const ISE = { kind: 'ise', image: 'powershell_ise.exe' };
test('PowerShell ISE (.NET Framework): read-only tree', { skip, timeout: 300000 }, async (t) => {
  const why = (reason) => { record(ISE.kind, 'skipped', 'skip', reason); t.skip(reason); };
  if (ONLY.length && !ONLY.includes(ISE.kind)) return why('not selected');
  const exe = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', ISE.image);
  if (!await exists(exe)) return why('not installed');
  if ((await probe('pids', ISE.image)).length) return why('already open: not touched');
  const row = (win.state?.apps || []).find((r) => /PowerShell ISE/i.test(r.name) && !/x86/i.test(r.name));
  if (!row) return why('not in BeeDazzle\'s app list');
  ISE.app = row.id;
  const steps = [];
  try {
    ({ pid: ISE.pid } = await probe('start', medium ? 'medium' : 'normal', 'nowait', path.dirname(exe), exe));
    await until(async () => (await probe('windows', ISE.pid)).some((w) => w.title), 60000, 'ISE did not show its window');
    await win.command({ type: 'dismiss-error' });
    await win.waitFor((s) => !s.error, 10000, 'The window kept its previous error');
    await win.command({ type: 'enable-app', app: ISE.app });
    const found = await until(async () => {
      if (win.state?.error) throw Object.assign(new Error(`refused: ${win.state.error}`), { fatal: true });
      const r = await mcp.call('discover_app', { app: ISE.app });
      if (!r.isError) return r.json;
      if (!/Enable this app/i.test(r.text)) throw Object.assign(new Error(`discover_app: ${r.text}`), { fatal: true });
      return null;
    }, 60000, `${ISE.app} was not enabled`);
    steps.push(`framework ${found.framework}, arch ${found.arch}, kits ${JSON.stringify(found.kits)}`);
    assert.equal((await mcp.ok('attach_runtime', { app: ISE.app })).pid, ISE.pid, 'attached to another process');
    assert(found.kits?.includes('dotnet'), 'discover_app does not offer the dotnet kit');
    const tree = (await mcp.ok('run_native_code', { app: ISE.app, code: 'return ctx.kit.dotnet.tree({ depth: 12, limit: 2000 });' })).result;
    const types = {};
    let count = 0;
    const walk = (nodes) => { for (const n of nodes || []) { count++; types[n.type] = (types[n.type] || 0) + 1; walk(n.children); } };
    walk(Array.isArray(tree) ? tree : [tree]);
    assert(count > 0, 'the tree is empty');
    const top = Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ');
    steps.push(`tree: ${count} elements, ${Object.keys(types).length} types (${top})`);
    record(ISE.kind, 'read-only tree', 'pass', steps.join('; '));
  } catch (e) {
    // BeeDazzle refusing it (ISE lives in System32) is its answer, not a failure of the test.
    if (/^refused: /.test(e.message)) { record(ISE.kind, 'read-only tree', 'skip', `BeeDazzle refuses it: ${e.message.slice(9)}`); return t.skip('refused by BeeDazzle'); }
    record(ISE.kind, 'read-only tree', 'fail', `${steps.join('; ')} -> ${e.message}`);
    throw e;
  } finally {
    if (ISE.app) await win.command({ type: 'disable-app', app: ISE.app }).catch(() => {});
    if (ISE.pid) {
      const closed = await probe('close', ISE.pid, 20000).catch((e) => ({ error: e.message }));
      record(ISE.kind, 'closes normally', closed.exited ? 'pass' : 'fail', JSON.stringify(closed));
      if (closed.exited) ISE.pid = 0;
    }
  }
});
