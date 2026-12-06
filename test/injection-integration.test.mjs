import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { RuntimeInjection } from '../desktop/injection.mjs';
import { nativeRequestContext } from '../desktop/native-policy.mjs';
const exec = promisify(execFile);
test('real JVM attachment, class inspection, retransformation, persistence and Undo', { skip: !process.env.BEEDAZZLE_JAVA_HOME, timeout: 180000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-runtime-test-'));
  const java = path.join(process.env.BEEDAZZLE_JAVA_HOME, 'bin/java'), javac = path.join(process.env.BEEDAZZLE_JAVA_HOME, 'bin/javac');
  let child, runtime;
  try {
    await exec(javac, ['--release', '17', '-d', dir, 'test/RuntimeFixture.java']);
    child = spawn(java, [...(process.env.BEEDAZZLE_TEST_ATTACH_LISTENER ? ['-XX:+StartAttachListener'] : []), '-cp', dir, 'beedazzle.fixture.RuntimeFixture'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let errors = ''; child.stderr.on('data', b => { errors += b; });
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Fixture did not start: ' + errors)), 15000);
      child.once('error', e => { clearTimeout(timer); reject(e); });
      const lines = createInterface({ input: child.stdout }); lines.once('line', value => { clearTimeout(timer); lines.close(); resolve(value); });
    });
    const [pid, startedAt] = line.split(' ').map(Number);
    let processIdentity = { pid, startedAt, executable: java };
    if (process.platform === 'darwin') {
      // This JVM was launched directly, as Minecraft's launcher does. It has no
      // LaunchServices launchDate. Exercise the actual production identity reader.
      const probe = path.join(dir, 'identity-probe');
      await exec('swiftc', ['-swift-version', '5', '-parse-as-library', '-module-cache-path', path.join(dir, 'swift-cache'), 'desktop/ProcessIdentity.swift', 'test/ProcessIdentityProbe.swift', '-o', probe]);
      const observed = JSON.parse((await exec(probe, [String(pid)])).stdout);
      assert.equal(observed.launchServicesDateAvailable, false);
      assert.equal(observed.pid, pid);
      assert(observed.startedAt > 0 && Math.abs(observed.startedAt - startedAt) < 2000);
      assert.equal(observed.executable, await fs.realpath(java));
      processIdentity = observed;
      const invalid = await exec(probe, ['0']).then(() => null, error => error);
      assert(invalid, 'Invalid process IDs must be rejected');
    }
    const meta = { bundleID: 'process.fixture', path: java, ...processIdentity, runtime: 'jvm', version: 'test', build: '1', accessibility: false, accessibilityClient: { message: 'macOS denied Accessibility access' } };
    let saved = 0;
    runtime = new RuntimeInjection({ state: {}, persist: async () => { saved++; }, host: async () => meta, dataDir: dir });
    const call = async (name, args = {}) => JSON.parse((await runtime.invoke(name, { app: 'mac:process.fixture', ...args })).content);
    try {
      const context = await nativeRequestContext({ kind: 'native', key: 'mac:process.fixture' }, async () => meta, app => runtime.attach(app));
      assert.equal(context.attachment.pid, pid);
      assert.equal(context.attachment.in_process, true);
      assert.equal(context.accessibility_required, false);
    } catch (e) { throw new Error(e.message + '\nTarget JVM output: ' + errors); }
    assert((await call('list_runtime_classes', { filter: 'RuntimeFixture' })).includes('beedazzle.fixture.RuntimeFixture'));
    assert.equal((await call('inspect_runtime_class', { class_name: 'beedazzle.fixture.RuntimeFixture' })).modifiable, true);
    const read = 'return ctx.findClass("beedazzle.fixture.RuntimeFixture").getMethod("value").invoke(null);';
    assert.equal((await call('run_runtime_code', { code: read })).result, '7');
    const alternative = path.join(dir, 'alternate'); await fs.mkdir(alternative);
    await fs.writeFile(path.join(alternative, 'RuntimeFixture.java'), (await fs.readFile('test/RuntimeFixture.java', 'utf8')).replace('return 7;', 'return 42;'));
    await exec(javac, ['--release', '17', '-d', alternative, path.join(alternative, 'RuntimeFixture.java')]);
    const bytes = (await fs.readFile(path.join(alternative, 'beedazzle/fixture/RuntimeFixture.class'))).toString('base64');
    const code = `Class<?> target = ctx.findClass("beedazzle.fixture.RuntimeFixture");
      byte[] replacement = java.util.Base64.getDecoder().decode("${bytes}");
      ctx.transform(target, new java.lang.instrument.ClassFileTransformer() {
        public byte[] transform(ClassLoader loader, String name, Class<?> changed, java.security.ProtectionDomain domain, byte[] original) { return replacement; }
      }); return target.getMethod("value").invoke(null);`;
    assert.equal((await call('save_runtime_mod', { id: 'fixture', name: 'Real bytecode change', code, version: 0 })).version, 1);
    assert.equal((await call('run_runtime_code', { code: read })).result, '42');
    await assert.rejects(call('save_runtime_mod', { id: 'fixture', name: 'Broken', code: 'invalid Java', version: 1 }), /Compilation failed/);
    assert.equal((await call('run_runtime_code', { code: read })).result, '42');
    await call('undo_runtime_mod');
    assert.equal((await call('run_runtime_code', { code: read })).result, '7');
    assert.equal(saved, 2);
    const status = await call('runtime_status');
    assert.equal(status.session.inProcess, true); assert.equal(status.session.pid, pid);
    await call('detach_runtime');
    assert.equal((await call('runtime_status')).attached, false);
  } finally {
    if (runtime) await runtime.close();
    if (child) { child.stdin.end(); child.kill('SIGTERM'); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
