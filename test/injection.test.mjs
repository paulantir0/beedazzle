import test from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeInjection, sameProcess, INJECTION_TOOLS } from '../desktop/injection.mjs';
import { SharedEngines } from '../desktop/engines.mjs';
import { MAC_PINNED_TOOLS, CONNECTED_TOOLS } from '../desktop/connected.mjs';
import { nativeRequestContext } from '../desktop/native-policy.mjs';

const metadata = { bundleID: 'process.42.1000', pid: 42, startedAt: 1000, executable: '/fixture/bin/java', path: '/fixture/bin/java', runtime: 'jvm', version: '25', build: '1' };
const make = (options = {}) => new RuntimeInjection({ state: {}, persist: async () => {}, host: async () => metadata, dataDir: '/tmp', ...options });
test('JVM runtime does not require Accessibility or create panels', async () => {
  const runtime = make();
  try {
    assert.equal((await runtime.capabilities(metadata)).available, true);
    runtime.native.available = async () => ({available: false, reason: 'Not installed'});
    assert.equal((await runtime.capabilities({ ...metadata, runtime: 'native' })).available, false);
    const context = await nativeRequestContext({ kind: 'native', key: 'mac:process.42.1000' }, async () => ({ ...metadata, accessibility: false }), async () => ({ pid: metadata.pid, inProcess: true }));
    assert.equal(context.runtime, 'jvm'); assert.equal(context.ui_mode, 'original_window');
  } finally { await runtime.close(); }
});
test('a recycled PID or replaced executable cannot reuse an injection session', async () => {
  let requests = 0;
  const runtime = make({ host: async () => ({ ...metadata, startedAt: 2000 }), request: async () => { requests++; } });
  runtime.sessions.set('mac:process.42.1000', { meta: metadata, port: 9999, token: 'secret' });
  try {
    await assert.rejects(runtime.call('mac:process.42.1000', 'status'), /process changed/);
    assert.equal(requests, 0);
    assert.equal(sameProcess(metadata, { ...metadata, executable: '/another/java' }), false);
  } finally { await runtime.close(); }
});
test('missing Java identity is reported before attach, without claiming a JVM policy refusal', async () => {
  let calls = 0;
  const runtime = make({ host: async () => ({ ...metadata, startedAt: 0 }), execute: async () => { calls++; } });
  try {
    const status = await runtime.status('mac:process.42.0');
    assert.equal(status.available, false);
    assert.equal(status.code, 'process_identity_unavailable');
    assert.equal(status.attach_attempted, false);
    assert.deepEqual(status.missing, ['process start time']);
    await assert.rejects(runtime.attach('mac:process.42.0'), /process start time.*Attachment has not been attempted/);
    assert.equal(calls, 0);
  } finally { await runtime.close(); }
});
test('injection tools obey target access and expose no arbitrary PID parameter', async () => {
  const engines = new SharedEngines({ state: {}, persist: async () => {}, host: async () => metadata,
    macApps: { assert() { throw Error('App is not enabled'); } }, installed: {}, mods: {}, injection: { invoke() { throw Error('Should not run'); } } });
  await assert.rejects(engines.invoke('attach_runtime', { app: 'mac:process.42.1000' }), /not enabled/);
  for (const tool of INJECTION_TOOLS) {
    assert(CONNECTED_TOOLS.some(t => t.name === tool.name));
    const pinned = MAC_PINNED_TOOLS.find(t => t.name === tool.name);
    assert(pinned); assert(!('app' in pinned.inputSchema.properties)); assert(!('pid' in tool.inputSchema.properties));
  }
});
test('invalid code and stale versions are rejected before changing the running process', async () => {
  let calls = 0;
  const runtime = make(); runtime.call = async () => { calls++; };
  runtime.sessions.set('mac:process.42.1000', { meta: metadata });
  try {
    await assert.rejects(runtime.invoke('save_runtime_mod', { app: 'mac:process.42.1000', id: 'example', name: 'Example', code: 'return 1;', version: 1 }), /changed/);
    await assert.rejects(runtime.invoke('run_runtime_code', { app: 'mac:process.42.1000', code: ' ' }), /Provide source/);
    assert.equal(calls, 0);
  } finally { await runtime.close(); }
});
