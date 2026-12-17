// The kits on real Windows apps: small fixture programs (test/windows-kits/targets/) are started,
// a Frida host builds scripts the way the engine does (ctx, the kits' prelude, the code) and the
// results are checked from outside the app: UI Automation (the uia kit) for text and states,
// PrintWindow pixels for colours, with screenshots kept as CI artifacts.
// Runs on Windows only, with BEEDAZZLE_KITS_WINDOWS=1 (.github/workflows/windows-kits.yml):
//   BEEDAZZLE_KITS_TARGETS  folder with BeeDazzleFixtureWin32.exe, BeeDazzleFixtureWin32x86.exe, …
//   BEEDAZZLE_KITS_SHOTS    folder for screenshots (optional)
//   BEEDAZZLE_KITS_PYTHON   Python with frida, PySide6 and PyQt5 (default: python)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { kitPrelude } from '../desktop/windows-native/kits/index.mjs';
import { createUia, powershellRunner } from '../desktop/windows-native/kits/uia/uia.mjs';

const on = process.platform === 'win32' && process.env.BEEDAZZLE_KITS_WINDOWS === '1';
const targets = process.env.BEEDAZZLE_KITS_TARGETS || '';
const shots = process.env.BEEDAZZLE_KITS_SHOTS || '';
const python = process.env.BEEDAZZLE_KITS_PYTHON || (process.env.pythonLocation ? path.join(process.env.pythonLocation, 'python.exe') : 'python');
const testrig = process.env.BEEDAZZLE_KITS_TESTRIG || ''; // win-testrig's fixtures: winforms\, wpf\, winui\
const helperDir = process.env.BEEDAZZLE_KITS_HELPERS || '';
const here = import.meta.dirname;
if (on && shots) fs.mkdirSync(shots, { recursive: true });
const ps = powershellRunner();
// UI Automation calls get 25 s each, so a window that stops answering fails the test instead of hanging it.
const uia = createUia({ run: (script, vars) => ps(script, vars, 25000) });
const flatten = (nodes, out = []) => { for (const n of nodes || []) { out.push(n); flatten(n.children, out); } return out; };
const center = b => ({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });

async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (e) { last = e; } await delay(250); }
  throw new Error(`Timed out waiting for ${what}. Last: ${last instanceof Error ? last.message : JSON.stringify(last)}`);
}

class Host {
  static async start({ shipped = false } = {}) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bd-kits-'));
    const files = {};
    for (const arch of ['x64', 'ia32']) {
      // The helpers the workflow just built from source (its helpers job says whether they are
      // byte for byte the committed, pinned ones); without that folder, the committed ones.
      const bin = arch === 'ia32' ? 'x86' : arch;
      const helpers = helperDir && !shipped ? { xaml: path.join(helperDir, 'xaml', 'bin', bin, 'beedazzle-xaml.dll'), dotnet: path.join(helperDir, 'dotnet', 'bin', 'BeeDazzle.DotnetKit.dll') } : {};
      files[arch] = path.join(dir, `prelude-${arch}.js`);
      await fsp.writeFile(files[arch], await kitPrelude({ arch, helpers }));
    }
    await fsp.writeFile(path.join(dir, 'preludes.json'), JSON.stringify(files));
    return new Host(path.join(dir, 'preludes.json'));
  }
  constructor(preludes) {
    this.child = spawn(python, ['-I', path.join(here, 'windows-kits', 'host.py'), preludes], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.seq = 0; this.pending = new Map();
    readline.createInterface({ input: this.child.stdout }).on('line', line => {
      const reply = JSON.parse(line); const p = this.pending.get(reply.seq); this.pending.delete(reply.seq);
      if (reply.error) p.reject(new Error(reply.error)); else p.resolve(reply.result);
    });
  }
  send(request) {
    const seq = ++this.seq;
    const what = request.op + (request.id ? ' ' + request.id : '') + (request.code ? ': ' + request.code.slice(0, 80) : '');
    console.log(`  frida ${what}`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(seq); reject(new Error(`The Frida host did not answer in 90 s: ${what}`)); }, 90000);
      this.pending.set(seq, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
      this.child.stdin.write(JSON.stringify({ ...request, seq }) + '\n');
    });
  }
  run(id, code) { return this.send({ op: 'run', id, code }); }
  async close() { try { await this.send({ op: 'reset' }); } finally { this.child.stdin.end(); } }
}

async function probe(pid, point, shot) {
  const script = await fsp.readFile(path.join(here, 'windows-kits', 'probe.ps1'), 'utf8');
  const file = shot && shots ? path.join(shots, shot + '.png') : '';
  return JSON.parse(await ps(script, { PROBE_PID: String(pid), PROBE_X: String(point.x), PROBE_Y: String(point.y), PROBE_SHOT: file }, 30000));
}
function near(hex, want, tolerance = 10) {
  if (!hex) return false;
  const a = parseInt(hex.slice(1), 16), b = parseInt(want.slice(1), 16);
  return [16, 8, 0].every(s => Math.abs(((a >> s) & 255) - ((b >> s) & 255)) <= tolerance);
}

// The CI runner is elevated; a person's apps run at medium integrity, so fixtures start through
// win-testrig's probe.exe (test/windows-native-e2e/probe.cs) with the normal-user token when it is
// there, else directly.
const testrigProbe = process.env.BEEDAZZLE_KITS_PROBE_CS || '';
let probeExe = null;
async function probeTool() {
  if (!testrigProbe) return null;
  if (probeExe) return probeExe;
  const windir = process.env.SystemRoot || 'C:\\Windows';
  const framework = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const ref = name => [path.join(framework, 'WPF', name), path.join(windir, 'Microsoft.NET', 'assembly', 'GAC_MSIL', name.replace(/\.dll$/, ''), 'v4.0_4.0.0.0__31bf3856ad364e35', name)].find(f => fs.existsSync(f));
  const out = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'bd-probe-')), 'probe.exe');
  await new Promise((resolve, reject) => execFile(path.join(framework, 'csc.exe'), ['/nologo', '/optimize+', '/target:exe', `/out:${out}`, '/r:System.Drawing.dll',
    ...['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map(n => `/r:${ref(n)}`), testrigProbe], { windowsHide: true }, (e, so, se) => e ? reject(new Error(String(so) + se)) : resolve()));
  return probeExe = out;
}
async function startFixture(command, args, env, title) {
  const probe = await probeTool();
  let pid;
  if (probe) {
    const stdout = await new Promise((resolve, reject) => execFile(probe, ['start', 'medium', 'nowait', '-', command, ...args], { env: { ...process.env, ...env }, windowsHide: true }, (e, so, se) => e ? reject(new Error(String(se) || e.message)) : resolve(so)));
    pid = JSON.parse(stdout).pid;
  } else {
    pid = spawn(command, args, { env: { ...process.env, ...env }, stdio: 'ignore' }).pid;
  }
  console.log(`  started ${title}: pid ${pid}`);
  await until(`the window "${title}"`, async () => (await uia.tree(pid, { depth: 0, limit: 5 })).some(n => n.text === title), 45000);
  console.log(`  ${title} has its window`);
  return { pid };
}
async function closeFixture(child) {
  // Asked to close like a person would (WM_CLOSE); never force-quit.
  const probe = await probeTool().catch(() => null);
  if (probe) return new Promise(resolve => execFile(probe, ['close', String(child.pid), '10000'], { windowsHide: true }, () => resolve()));
  return new Promise(resolve => execFile('taskkill', ['/PID', String(child.pid)], () => resolve()));
}

const win32Fixtures = [['BeeDazzleFixtureWin32.exe', 'BeeDazzle Fixture Win32'], ['BeeDazzleFixtureWin32x86.exe', 'BeeDazzle Fixture Win32 x86']];
for (const [exe, title] of win32Fixtures) {
  test(`win32 kit: ${title}`, { skip: !on, timeout: 240000 }, async () => {
    const child = await startFixture(path.join(targets, exe), [], {}, title);
    const host = await Host.start();
    const slug = exe.replace(/\.exe$/, '');
    try {
      const info = await host.send({ op: 'attach', pid: child.pid });
      assert.equal(info.arch, exe.includes('x86') ? 'ia32' : 'x64');
      assert.deepEqual(await host.run('probe', 'return ctx.kit.available();'), ['win32']);

      const tree = await host.run('probe', 'return ctx.kit.win32.tree({ depth: 8, limit: 500 });');
      const nodes = flatten(tree);
      assert.equal(tree[0].text, title);
      const label = nodes.find(n => n.text === 'Fixture label'), button = nodes.find(n => n.text === 'Fixture button');
      const edit = nodes.find(n => n.type === 'Edit'), check = nodes.find(n => n.text === 'Fixture check');
      const swatch = nodes.find(n => n.type === 'BeeDazzleSwatch');
      assert.ok(label && button && edit && check && swatch, JSON.stringify(tree));
      assert.equal(label.name, '101');
      assert.equal(edit.text, 'Fixture text');
      assert.ok(swatch.bounds.width >= 150 && swatch.bounds.height >= 90, JSON.stringify(swatch.bounds));

      // Acting, checked through UI Automation from outside the app.
      await host.run('probe', `return ctx.kit.win32.act(${JSON.stringify(button.id)}, 'invoke');`);
      await until('Pressed 1', async () => (await uia.find(child.pid, { text: 'Pressed 1' })).length);
      const toggled = await host.run('probe', `return ctx.kit.win32.act(${JSON.stringify(check.id)}, 'toggle');`);
      assert.equal(toggled.checked, true);
      assert.equal(flatten(await host.run('probe', 'return ctx.kit.win32.tree();')).find(n => n.text === 'Fixture check').checked, true);
      await until('the check box checked in UI Automation', async () => {
        const seen = await uia.find(child.pid, { text: 'Fixture check' });
        if (seen[0]?.checked !== true) throw new Error(JSON.stringify(seen));
        return true;
      });
      await host.run('probe', `return ctx.kit.win32.act(${JSON.stringify(edit.id)}, 'set-value', 'Typed by BeeDazzle');`);
      await until('the typed text', async () => (await uia.find(child.pid, { type: 'Edit' }))[0]?.text === 'Typed by BeeDazzle');

      // background: the swatch (a plain child window) and the window around the controls.
      const spot = center(swatch.bounds), side = { x: label.bounds.x + label.bounds.width + 60, y: label.bounds.y + 8 };
      const before = await probe(child.pid, spot, `${slug}-before`), sideBefore = await probe(child.pid, side);
      assert.ok(!near(before.color, '#1E3A5F'));
      const styled = await host.run('style', `return ctx.kit.win32.style({ background: '#1E3A5F', foreground: '#FFFFFF' });`);
      assert.equal(styled.kind, 'win32.style');
      await until('the swatch to turn #1E3A5F', async () => near((await probe(child.pid, spot)).color, '#1E3A5F'));
      await until('the window to turn #1E3A5F', async () => near((await probe(child.pid, side)).color, '#1E3A5F'));
      await probe(child.pid, spot, `${slug}-background`);
      await host.send({ op: 'remove', id: 'style' });
      await until('the original swatch colour', async () => near((await probe(child.pid, spot)).color, before.color, 3));
      await until('the original window colour', async () => near((await probe(child.pid, side)).color, sideBefore.color, 3));

      // dark: dark defaults reach the window; removing puts the light look back.
      await host.run('dark', `return ctx.kit.win32.style({ dark: true });`);
      await until('the dark background', async () => near((await probe(child.pid, side)).color, '#202020'));
      await probe(child.pid, spot, `${slug}-dark`);
      await host.send({ op: 'remove', id: 'dark' });
      await until('the light window again', async () => near((await probe(child.pid, side)).color, sideBefore.color, 3));

      // font, and controls: hide one.
      const fontOf = `const hwnd = ptr(${JSON.stringify(label.id)});
        const user32 = Process.getModuleByName('user32.dll'), gdi32 = Process.getModuleByName('gdi32.dll');
        const send = new NativeFunction(user32.getExportByName('SendMessageW'), 'pointer', ['pointer', 'uint', 'pointer', 'pointer'], { abi: Process.arch === 'ia32' ? 'stdcall' : 'default' });
        const getObject = new NativeFunction(gdi32.getExportByName('GetObjectW'), 'int', ['pointer', 'int', 'pointer'], { abi: Process.arch === 'ia32' ? 'stdcall' : 'default' });
        const lf = Memory.alloc(92); getObject(send(hwnd, 0x31, ptr(0), ptr(0)), 92, lf); return lf.add(28).readUtf16String();`;
      const face = await host.run('check', fontOf);
      await host.run('font', `return ctx.kit.win32.style({ font: { face: 'Courier New', size: 14 }, controls: [{ match: { text: 'Fixture check' }, hide: true }] });`);
      assert.equal(await host.run('check', fontOf), 'Courier New');
      assert.ok(!flatten(await host.run('check', 'return ctx.kit.win32.tree();')).some(n => n.text === 'Fixture check'));
      await probe(child.pid, spot, `${slug}-font`);
      await host.send({ op: 'remove', id: 'font' });
      assert.equal(await host.run('check', fontOf), face);
      assert.ok(flatten(await host.run('check', 'return ctx.kit.win32.tree();')).some(n => n.text === 'Fixture check'));

      // Two changes stacked, removed newest first (the engine's reset order).
      await host.run('a', `return ctx.kit.win32.style({ background: '#1E3A5F' });`);
      await host.run('b', `return ctx.kit.win32.style({ background: '#5F1E3A' });`);
      await until('the newest colour on top', async () => near((await probe(child.pid, spot)).color, '#5F1E3A'));
      await host.send({ op: 'reset' });
      await until('the original colour after reset', async () => near((await probe(child.pid, spot)).color, before.color, 3));
      // The app still works after everything was removed.
      await host.run('probe', `return ctx.kit.win32.act(${JSON.stringify(button.id)}, 'invoke');`);
      await until('Pressed 2', async () => (await uia.find(child.pid, { text: 'Pressed 2' })).length);
    } finally {
      await host.close().catch(() => {});
      await closeFixture(child);
    }
  });
}

const qtFixtures = [['6', 'BeeDazzle Fixture Qt'], ['5', 'BeeDazzle Fixture Qt 5']];
for (const [qt, title] of qtFixtures) {
  test(`qt kit: ${title}`, { skip: !on, timeout: 240000 }, async () => {
    // pythonw: a windowed program, no console for the medium-integrity launcher to wait on.
    const child = await startFixture(python.replace(/python\.exe$/i, 'pythonw.exe'), [path.join(here, 'windows-kits', 'targets', 'qt_fixture.py')], { BEEDAZZLE_QT: qt }, title);
    const host = await Host.start();
    const slug = 'qt' + qt;
    try {
      await host.send({ op: 'attach', pid: child.pid });
      assert.deepEqual(await host.run('probe', 'return ctx.kit.available();'), ['qt', 'win32']);
      assert.equal(await host.run('probe', 'return ctx.kit.qt.version();'), Number(qt));
      const tree = await host.run('probe', 'return ctx.kit.qt.tree({ depth: 8, limit: 500 });');
      const nodes = flatten(tree);
      assert.equal(tree[0].text, title);
      const byName = name => nodes.find(n => n.name === name);
      const label = byName('fixtureLabel'), button = byName('fixtureButton'), edit = byName('fixtureText'), check = byName('fixtureCheck'), swatch = byName('fixtureSwatch');
      assert.ok(label && button && edit && check && swatch, JSON.stringify(tree));
      assert.equal(label.text, 'Fixture label');
      assert.equal(label.type, 'QLabel');
      assert.equal(edit.text, 'Fixture text');

      await host.run('probe', `return ctx.kit.qt.act(${JSON.stringify(button.id)}, 'invoke');`);
      await until('Pressed 1', async () => flatten(await host.run('probe', 'return ctx.kit.qt.tree();')).some(n => n.name === 'fixtureLabel' && n.text === 'Pressed 1'));
      await until('Pressed 1 in UI Automation', async () => (await uia.find(child.pid, { text: 'Pressed 1' })).length);
      assert.equal((await host.run('probe', `return ctx.kit.qt.act(${JSON.stringify(check.id)}, 'toggle');`)).checked, true);
      await host.run('probe', `return ctx.kit.qt.act(${JSON.stringify(edit.id)}, 'set-value', 'Typed by BeeDazzle');`);
      assert.ok(flatten(await host.run('probe', 'return ctx.kit.qt.tree();')).some(n => n.name === 'fixtureText' && n.text === 'Typed by BeeDazzle'));

      const spot = center(swatch.bounds);
      const before = await probe(child.pid, spot, `${slug}-before`);
      await host.run('style', `return ctx.kit.qt.style({ background: '#1E3A5F', foreground: '#FFFFFF' });`);
      assert.match(await host.run('probe', 'return ctx.kit.qt.styleSheet();'), /beedazzle:bd/);
      await until('the swatch to turn #1E3A5F', async () => near((await probe(child.pid, spot)).color, '#1E3A5F'));
      await probe(child.pid, spot, `${slug}-background`);
      const buttonSpot = { x: button.bounds.x + 6, y: Math.round(button.bounds.y + button.bounds.height / 2) };
      await host.run('css', `return ctx.kit.qt.style({ css: 'QPushButton { background-color: #C0392B; border: none; }' });`);
      await until('the red button', async () => near((await probe(child.pid, buttonSpot)).color, '#C0392B'));
      await probe(child.pid, spot, `${slug}-css`);
      await host.send({ op: 'reset' });
      assert.doesNotMatch(await host.run('probe', 'return ctx.kit.qt.styleSheet();'), /beedazzle/);
      await until('the original swatch colour', async () => near((await probe(child.pid, spot)).color, before.color, 3));

      // A style sheet on matching widgets only.
      await host.run('only', `return ctx.kit.qt.style({ match: { name: 'fixtureSwatch' }, css: 'background-color: #2E7D32;' });`);
      await until('the green swatch', async () => near((await probe(child.pid, spot)).color, '#2E7D32'));
      await host.send({ op: 'remove', id: 'only' });
      await until('the swatch back', async () => near((await probe(child.pid, spot)).color, before.color, 3));
    } finally {
      await host.close().catch(() => {});
      await closeFixture(child);
    }
  });
}

test('xaml kit: BeeDazzle Fixture WinUI', { skip: !on || !testrig, timeout: 300000 }, async () => {
  const title = 'BeeDazzle Fixture WinUI';
  const child = await startFixture(path.join(testrig, 'winui', 'BeeDazzleFixtureWinUI.exe'), [], {}, title);
  const host = await Host.start();
  try {
    await host.send({ op: 'attach', pid: child.pid });
    const available = await host.run('probe', 'return ctx.kit.available();');
    assert.equal(available[0], 'xaml', JSON.stringify(available));
    assert.equal(await host.run('probe', 'return ctx.kit.xaml.framework();'), 'winui3');
    const tree = await host.run('probe', 'return ctx.kit.xaml.tree({ depth: 40, limit: 2000 });');
    const nodes = flatten(tree);
    const byName = name => nodes.find(n => n.name === name);
    const label = byName('fixtureLabel'), button = byName('fixtureButton'), check = byName('fixtureCheck'), swatch = byName('fixtureSwatch');
    assert.ok(label && button && check && swatch, JSON.stringify(nodes.map(n => [n.type, n.name, n.text])));
    assert.equal(label.type, 'TextBlock');
    assert.equal(label.text, 'Fixture label');

    await host.run('probe', `return ctx.kit.xaml.act(${JSON.stringify(button.id)}, 'invoke');`);
    await until('Pressed 1', async () => (await uia.find(child.pid, { text: 'Pressed 1' })).length);
    const toggled = await host.run('probe', `return ctx.kit.xaml.act(${JSON.stringify(check.id)}, 'toggle');`);
    console.log('  IsChecked now:', JSON.stringify(await host.run('probe', `return ctx.kit.xaml.props(${JSON.stringify(check.id)}, ['IsChecked']);`)));
    assert.equal(toggled.checked, true);

    // The swatch is a Grid with no automation peer; it sits 136 px below the label (the fixture's Canvas layout).
    const seen = (await uia.find(child.pid, { text: 'Pressed 1' }))[0];
    const spot = { x: seen.bounds.x + 224, y: seen.bounds.y + 136 + 96 };
    const before = await probe(child.pid, spot, 'winui-before');
    console.log('  xaml style:', JSON.stringify(await host.run('style', `return ctx.kit.xaml.style({ background: '#1E3A5F' });`)));
    await until('the swatch to turn #1E3A5F', async () => near((await probe(child.pid, spot)).color, '#1E3A5F'));
    await probe(child.pid, spot, 'winui-background');
    await host.run('size', `return ctx.kit.xaml.style({ set: [{ match: { name: 'fixtureLabel' }, props: { FontSize: 24 } }] });`);
    assert.equal((await host.run('probe', `return ctx.kit.xaml.props(${JSON.stringify(label.id)}, ['FontSize']);`)).FontSize, '24');
    await host.send({ op: 'reset' });
    await until('the original swatch colour', async () => near((await probe(child.pid, spot)).color, before.color, 3));
    assert.notEqual((await host.run('probe', `return ctx.kit.xaml.props(${JSON.stringify(label.id)}, ['FontSize']);`)).FontSize, '24');
  } finally {
    await host.close().catch(() => {});
    await closeFixture(child);
  }
});

for (const [kind, title, framework] of [['winforms', 'BeeDazzle Fixture WinForms', 'winforms'], ['wpf', 'BeeDazzle Fixture WPF', 'wpf']]) {
  test(`dotnet kit: ${title}`, { skip: !on || !testrig, timeout: 240000 }, async () => {
    const exe = path.join(testrig, kind, kind === 'wpf' ? 'BeeDazzleFixtureWpf.exe' : 'BeeDazzleFixtureWinForms.exe');
    const child = await startFixture(exe, [], {}, title);
    const host = await Host.start();
    try {
      await host.send({ op: 'attach', pid: child.pid });
      const available = await host.run('probe', 'return ctx.kit.available();');
      assert.deepEqual(available, ['dotnet', 'win32']);
      assert.equal(await host.run('probe', 'return ctx.kit.dotnet.runtime();'), 'core');
      assert.deepEqual(await host.run('probe', 'return ctx.kit.dotnet.frameworks();'), [framework]);
      const tree = await host.run('probe', 'return ctx.kit.dotnet.tree({ depth: 30, limit: 1000 });');
      const nodes = flatten(tree);
      const byName = name => nodes.find(n => n.name === name);
      const label = byName('fixtureLabel'), button = byName('fixtureButton'), edit = byName('fixtureText'), check = byName('fixtureCheck'), swatch = byName('fixtureSwatch');
      assert.ok(label && button && edit && check && swatch, JSON.stringify(nodes.map(n => [n.type, n.name, n.text])));
      assert.equal(label.text, 'Fixture label');
      assert.equal(tree[0].text, title);
      assert.ok(swatch.bounds && swatch.bounds.width >= 400, JSON.stringify(swatch.bounds));

      await host.run('probe', `return ctx.kit.dotnet.act(${JSON.stringify(button.id)}, 'invoke');`);
      await until('Pressed 1', async () => (await uia.find(child.pid, { text: 'Pressed 1' })).length);
      assert.equal((await host.run('probe', `return ctx.kit.dotnet.act(${JSON.stringify(check.id)}, 'toggle');`)).checked, true);
      await host.run('probe', `return ctx.kit.dotnet.act(${JSON.stringify(edit.id)}, 'set-value', 'Typed by BeeDazzle');`);
      assert.equal((await host.run('probe', `return ctx.kit.dotnet.props(${JSON.stringify(edit.id)}, ['Text']);`)).Text, 'Typed by BeeDazzle');

      const spot = center(swatch.bounds);
      const before = await probe(child.pid, spot, `${kind}-before`);
      await host.run('style', `return ctx.kit.dotnet.style({ background: '#1E3A5F', foreground: '#FFFFFF' });`);
      await until('the swatch to turn #1E3A5F', async () => near((await probe(child.pid, spot)).color, '#1E3A5F'));
      await probe(child.pid, spot, `${kind}-background`);
      const size = kind === 'wpf' ? 'FontSize' : 'Font';
      const value = kind === 'wpf' ? 24 : 'Segoe UI, 18pt';
      const was = (await host.run('probe', `return ctx.kit.dotnet.props(${JSON.stringify(label.id)}, [${JSON.stringify(size)}]);`))[size];
      await host.run('size', `return ctx.kit.dotnet.style({ set: [{ match: { name: 'fixtureLabel' }, props: { ${size}: ${JSON.stringify(value)} } }] });`);
      assert.notEqual((await host.run('probe', `return ctx.kit.dotnet.props(${JSON.stringify(label.id)}, [${JSON.stringify(size)}]);`))[size], was);
      if (kind === 'wpf') {
        await host.run('xaml', `return ctx.kit.dotnet.style({ xaml: '<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"><SolidColorBrush x:Key="BeeBrush" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Color="#FFB000"/></ResourceDictionary>', resources: { BeeAccent: '#2E7D32' } });`);
      }
      await host.send({ op: 'reset' });
      await until('the original swatch colour', async () => near((await probe(child.pid, spot)).color, before.color, 3));
      assert.equal((await host.run('probe', `return ctx.kit.dotnet.props(${JSON.stringify(label.id)}, [${JSON.stringify(size)}]);`))[size], was);
      await host.run('probe', `return ctx.kit.dotnet.act(${JSON.stringify(button.id)}, 'invoke');`);
      await until('Pressed 2', async () => (await uia.find(child.pid, { text: 'Pressed 2' })).length);
    } finally {
      await host.close().catch(() => {});
      await closeFixture(child);
    }
  });
}

// Windows' own XAML apps, on runners that have them (windows-latest is Windows Server: the workflow
// installs Store Calculator and Notepad with winget; Paint stays absent, so it skips and says so).
// Calculator is UWP in an AppContainer with WinUI 2 on system XAML; Paint is a packaged desktop app
// with XAML Islands (system XAML + WinUI 2); Notepad is WinUI 3 or islands, by version; Settings is
// system XAML too. The helper
// folders are opened to AppContainers exactly the way the engine's prepareHelpers() does it.
const inboxApps = [
  { name: 'Calculator', vars: { APP_PACKAGE: 'Microsoft.WindowsCalculator', APP_EXE: 'CalculatorApp' }, framework: 'system' },
  // Notepad's framework depends on its version (WinUI 3 since 11.2609, which needs WindowsAppRuntime 2).
  { name: 'Notepad', vars: { APP_PACKAGE: 'Microsoft.WindowsNotepad', APP_EXE: 'Notepad' }, pixels: true },
  { name: 'Paint', vars: { APP_PACKAGE: 'Microsoft.Paint', APP_EXE: 'mspaint' }, framework: 'system', pixels: true },
  { name: 'Settings', vars: { APP_URI: 'ms-settings:', APP_EXE: 'SystemSettings' }, framework: 'system' },
];
// What paints the window: the largest elements with a Background, biggest first.
const SURFACES = `const out = [];
  for (const n of ctx.kit.xaml.find(() => true)) {
    let p; try { p = ctx.kit.xaml.props(n.id, ['ActualWidth', 'ActualHeight', 'Background'], true); } catch (e) { continue; }
    if (p.Background === undefined) continue;
    const w = Math.round(Number(p.ActualWidth) || 0), h = Math.round(Number(p.ActualHeight) || 0);
    if (w * h > 0) out.push({ id: n.id, what: n.type + (n.name ? '#' + n.name : ''), w, h, background: p.Background, type: p['Background@type'], source: p['Background@source'] });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 30);`;
async function count(pid, shot, compare) {
  const script = await fsp.readFile(path.join(here, 'windows-kits', 'probe.ps1'), 'utf8');
  const file = shots ? path.join(shots, shot + '.png') : path.join(os.tmpdir(), shot + '.png');
  const out = JSON.parse(await ps(script, { PROBE_PID: String(pid), PROBE_X: '-1', PROBE_Y: '-1', PROBE_SHOT: file, PROBE_COUNT: '#1E3A5F', PROBE_COMPARE: compare || '' }, 60000));
  return { ...out, file };
}
let opened = null;
// prepareHelpers()'s icacls, on the folders the helpers are loaded from in this test.
async function openHelpers() {
  const { prepareHelpers } = await import('../desktop/windows-native/kits/index.mjs');
  const dirs = await prepareHelpers();
  const icacls = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
  for (const sub of helperDir ? ['xaml\\bin\\x64', 'xaml\\bin\\x86', 'xaml\\bin\\arm64', 'dotnet\\bin'] : []) {
    const dir = path.join(helperDir, sub);
    await new Promise(resolve => execFile(icacls, [dir, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '/Q'], { windowsHide: true }, () => resolve()));
    dirs.push(dir);
  }
  return dirs;
}
for (const app of inboxApps) {
  test(`xaml kit on Windows' ${app.name}`, { skip: !on, timeout: 300000 }, async (t) => {
    opened ||= openHelpers();
    console.log(`  helper folders opened to AppContainers: ${(await opened).length}`);
    const started = JSON.parse(await ps(await fsp.readFile(path.join(here, 'windows-kits', 'inbox-app.ps1'), 'utf8'), app.vars, 60000));
    if (!started) { console.log(`  ${app.name} is not installed on this runner`); t.skip(`${app.name} is not installed on this runner`); return; }
    console.log(`  ${app.name} ${started.version}: pid ${started.pid}`);
    const host = await Host.start();
    try {
      await host.send({ op: 'attach', pid: started.pid });
      await until(`${app.name} to load XAML`, async () => (await host.run('probe', 'return ctx.kit.available();')).includes('xaml'), 30000);
      // The tree arrives once the window shows; wait for named elements.
      const tree = await until(`${app.name}'s XAML tree`, async () => {
        const nodes = flatten(await host.run('probe', 'return ctx.kit.xaml.tree({ depth: 64, limit: 3000, text: false });'));
        return nodes.filter(n => n.name).length >= 3 ? nodes : false;
      }, 45000);
      const framework = await host.run('probe', 'return ctx.kit.xaml.framework();');
      console.log(`  ${app.name}: ${framework} XAML, ${tree.length} elements, e.g. ${tree.filter(n => n.name).slice(0, 8).map(n => n.type + '#' + n.name).join(', ')}`);
      if (app.framework) assert.equal(framework, app.framework);
      for (const s of await host.run('probe', SURFACES)) console.log(`    ${s.what} ${s.w}x${s.h} Background=${s.background} (${s.type}, ${s.source})`);
      const before = app.pixels ? await count(started.pid, `${app.name.toLowerCase()}-before`) : null;
      if (before) console.log(`  ${app.name} before: ${before.near} of ${before.pixels} px are #1E3A5F`);
      const styled = await host.run('style', `return ctx.kit.xaml.style({ background: '#1E3A5F' });`);
      console.log(`  ${app.name}: coloured ${JSON.stringify(styled.coloured)}`);
      assert.ok(styled.changes >= 1, JSON.stringify(styled));
      if (before) {
        // Most of the window, not a strip: Notepad's text area is a RichEdit window between XAML islands.
        const after = await until(`${app.name} to show #1E3A5F over most of its window`, async () => { const c = await count(started.pid, `${app.name.toLowerCase()}-styled`); return c.near > c.pixels * 0.3 ? c : (console.log(`    ${c.near} px #1E3A5F`), false); }, 20000);
        console.log(`  ${app.name} styled: ${after.near} px #1E3A5F (${(100 * after.near / after.pixels).toFixed(1)} %)`);
      }
      await host.send({ op: 'remove', id: 'style' });
      if (before) {
        const back = await until(`${app.name} to look as before`, async () => { const c = await count(started.pid, `${app.name.toLowerCase()}-undone`, before.file); return c.differ <= c.pixels * 0.001 ? c : false; }, 20000);
        console.log(`  ${app.name} undone: ${back.differ} px differ from before`);
      }
    } finally {
      await host.close().catch(() => {});
      await closeFixture(started);
    }
  });
}
