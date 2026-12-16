// The native engine end to end with the real Frida it bundles, on Linux: frida-host.mjs runs Frida
// 17's Node-API build (linux-x64, laid out exactly as the Windows bundle lays out win32-x64) inside a
// disposable C process. Checks attach, saved changes, their return when the app starts again, the
// crash-loop guard and a normal exit. Windows itself is covered by the test rig's CI.
//   BEEDAZZLE_NATIVE_TEST=1 node --test test/windows-native-engine-frida.test.mjs
// (downloads the pinned Frida into dist/cache once; BEEDAZZLE_FRIDA_DIR=<dir> uses a laid-out copy)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { RuntimeInjection, CRASH_WINDOW } from '../desktop/injection.mjs';
import { NativeInjection } from '../desktop/native-injection.mjs';
import { layoutFrida } from '../scripts/build-windows.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const run = !!process.env.BEEDAZZLE_NATIVE_TEST && process.platform === 'linux' && process.arch === 'x64';

test('the bundled Frida attaches, saves, reapplies on start, guards against a crash loop and tells a normal exit apart', { skip: !run, timeout: 300000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-native-engine-'));
  // Laid out as the bundle carries it (the binary compressed; quality 1 here, for speed): the first
  // availability check unpacks it.
  const fridaDir = process.env.BEEDAZZLE_FRIDA_DIR || await layoutFrida(root, path.join(dir, 'frida'), 'linux-x64', { compressed: { quality: 1 } });
  const executable = path.join(dir, 'fixture');
  await exec('cc', ['-O0', '-rdynamic', 'test/NativeRuntimeFixture.c', '-o', executable], { cwd: root });
  const children = [];
  const start = () => {
    const child = spawn(executable, [], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.latest = '';
    readline.createInterface({ input: child.stdout }).on('line', line => { child.latest = line; });
    child.ended = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    children.push(child);
    return child;
  };
  const until = async (fn, what, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await delay(50)) if (await fn()) return; assert.fail(`Timed out waiting for ${what}`); };
  // What host/windows.mjs reports for an enabled app:<slug> with no web engine.
  let current = start();
  const meta = () => ({ bundleID: 'app:fixture', name: 'Fixture', path: dir, executable, version: '1', build: '1', runtime: 'native', engine: null,
    pid: current.exitCode == null && current.signalCode == null ? current.pid : 0, startedAt: current.exitCode == null ? current.pid : 0,
    framework: 'win32', arch: 'x64', elevated: false, kits: [], native: { available: true, note: 'Windows app · changed while it runs' } });
  const notes = [];
  const state = { installed: { 'app:fixture': { enabled: true, native: true, name: 'Fixture' } } };
  const runtime = new RuntimeInjection({ state, persist: async () => {}, host: async () => meta(), dataDir: dir, native: new NativeInjection({ env: { ...process.env, BEEDAZZLE_FRIDA_DIR: fridaDir } }), notify: (app, text) => notes.push(text) });
  const call = async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app: 'app:fixture', ...args })).content);
  const watch = () => runtime.watchApp('app:fixture', { pid: meta().pid });
  const counter = `const address = Process.getModuleByName('fixture').getExportByName('counter_value');
    ctx.onCleanup(() => Interceptor.revert(address));
    Interceptor.replace(address, new NativeCallback(() => VALUE, 'int', []));
    Interceptor.flush(); return { pid: Process.id };`;
  try {
    await until(() => current.latest === '7', 'the fixture');
    assert.equal((await runtime.native.available()).provider, 'bundled');
    // Attach: the process is checked from inside; nothing is applied yet.
    const attached = await call('attach_runtime');
    assert.equal(attached.pid, current.pid); assert.equal(attached.inProcess, true); assert.equal(attached.executable, executable); assert.equal(attached.reapplied, 0);
    assert.ok((await call('list_runtime_modules')).some(m => m.name === 'fixture'));
    // An experiment, then a saved change and a second one on top; undo takes the second away.
    const experiment = await call('run_native_code', { code: 'console.log("hello"); return 5;' });
    assert.equal(experiment.result, 5); assert.match(experiment.log, /hello/);
    await call('save_runtime_mod', { id: 'answer', name: 'Answer', code: counter.replace('VALUE', '42'), version: 0 });
    await until(() => current.latest === '42', '42');
    // Stacked on the same function: a listener around the replacement (Frida replaces a function once).
    const bigger = `const address = Process.getModuleByName('fixture').getExportByName('counter_value');
      const listener = Interceptor.attach(address, { onLeave(retval) { retval.replace(ptr(retval.toInt32() + 57)); } });
      ctx.onCleanup(() => listener.detach()); Interceptor.flush(); return 1;`;
    await call('save_runtime_mod', { id: 'bigger', name: 'Bigger', code: bigger, version: 1 });
    await until(() => current.latest === '99', '99');
    await call('undo_runtime_mod');
    await until(() => current.latest === '42', 'undo back to 42');
    assert.deepEqual((await call('runtime_status')).session.changes, ['answer']);

    // The app quits normally (its own exit(0), from a saved change): no change is turned off.
    await call('save_runtime_mod', { id: 'quit', name: 'Quit soon', code: `setTimeout(() => new NativeFunction(Module.findGlobalExportByName('exit'), 'void', ['int'])(0), 300); return 1;`, version: 3 });
    assert.deepEqual(await current.ended, { code: 0, signal: null });
    await until(() => !runtime.sessions.has('app:fixture'), 'the session to end');
    await delay(300);
    assert.deepEqual(state.runtimeMods['app:fixture'].mods.map(m => m.id), ['answer', 'quit']);
    assert.deepEqual(notes, []);
    await call('undo_runtime_mod'); // closed app: the saved set changes and comes back at the next start
    assert.deepEqual(state.runtimeMods['app:fixture'].mods.map(m => m.id), ['answer']);

    // Started again: the watcher attaches by itself and the saved change is back.
    current = start();
    await until(() => current.latest === '7' || current.latest === '42', 'the second fixture');
    assert.equal(watch().status, 'connecting');
    await until(() => watch().status === 'ready', 'the watcher to attach');
    await until(() => current.latest === '42', 'the change to come back');
    const status = await call('runtime_status');
    assert.equal(status.session.pid, current.pid); assert.deepEqual(status.session.changes, ['answer']); assert.equal(status.watch.reapplied, 1);

    // It crashes (ended from outside) soon after: the newest change is turned off, and said so.
    current.kill('SIGKILL');
    await current.ended;
    await until(() => notes.length === 1, 'the crash-loop note');
    assert.match(notes[0], /Fixture closed unexpectedly less than a minute after “Answer” was applied, so BeeDazzle turned that change off\. Undo brings it back\./);
    assert.deepEqual(state.runtimeMods['app:fixture'].mods, []);
    assert.equal((await call('runtime_status')).watch.disabled, 'answer');
    assert.equal(watch().status, 'closed');
    await call('undo_runtime_mod');
    assert.deepEqual(state.runtimeMods['app:fixture'].mods.map(m => m.id), ['answer']);
    assert.ok(CRASH_WINDOW >= 60000);
  } finally {
    await runtime.close();
    for (const child of children) if (child.exitCode == null && child.signalCode == null) child.kill('SIGTERM');
    await fs.rm(dir, { recursive: true, force: true });
  }
});
