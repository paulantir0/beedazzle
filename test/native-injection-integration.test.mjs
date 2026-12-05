import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { RuntimeInjection } from '../desktop/injection.mjs';
const exec = promisify(execFile);
test('native provider changes real function execution and Undo restores it', { skip: !process.env.BEEDAZZLE_NATIVE_TEST, timeout: 60000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-native-test-'));
  const executable = path.join(dir, 'native-fixture');
  let child, runtime, latest = '';
  const waitFor = async expected => { for (let n = 0; n < 100; n++) { if (latest === expected) return; await delay(50); } assert.equal(latest, expected); };
  try {
    await exec('cc', ['-O0', '-rdynamic', 'test/NativeRuntimeFixture.c', '-o', executable]);
    child = spawn(executable, [], { stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = readline.createInterface({ input: child.stdout }); lines.on('line', line => { latest = line; });
    await waitFor('7');
    const meta = { bundleID: 'process.native-fixture', pid: child.pid, startedAt: Date.now(), path: executable, executable, runtime: 'native', version: 'test', build: '1' };
    runtime = new RuntimeInjection({ state: {}, persist: async () => {}, host: async () => meta, dataDir: dir });
    const call = async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app: 'mac:process.native-fixture', ...args })).content);
    assert.equal((await call('attach_runtime')).pid, child.pid);
    assert((await call('list_runtime_modules')).some(m => m.name === 'native-fixture'));
    assert((await call('inspect_runtime_module', { module: 'native-fixture' })).some(m => m.name === 'counter_value'));
    const code = `const address = Process.getModuleByName('native-fixture').getExportByName('counter_value');
      ctx.onCleanup(() => Interceptor.revert(address));
      Interceptor.replace(address, new NativeCallback(() => 42, 'int', []));
      Interceptor.flush(); return {pid:Process.id};`;
    await call('save_runtime_mod', { id: 'fixture', name: 'Native function change', code, version: 0 });
    await waitFor('42');
    await call('undo_runtime_mod'); await waitFor('7');
    await call('detach_runtime');
  } finally {
    if (runtime) await runtime.close();
    if (child) child.kill('SIGTERM');
    await fs.rm(dir, { recursive: true, force: true });
  }
});
