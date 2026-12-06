import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeRequestContext, assertOriginalWindowTool, OVERLAY_TOOLS } from '../desktop/native-policy.mjs';
import { MAC_PINNED_TOOLS, CONNECTED_TOOLS, pinnedMacTools } from '../desktop/connected.mjs';
import { rpc } from '../desktop/core.mjs';

test('native request preflight rechecks the running app permission and returns exact repair instructions', async () => {
  const target = { kind: 'native', key: 'mac:com.apple.Notes' };
  let granted = false, checks = 0;
  const discover = async app => {
    assert.equal(app, target.key); checks++;
    return { runtime: 'native', accessibility: granted, accessibilityClient: { message: 'Re-add this exact app at /Applications/BeeDazzle.app, then reopen.' } };
  };
  await assert.rejects(nativeRequestContext(target, discover), /Re-add this exact app/);
  granted = true;
  const context = await nativeRequestContext(target, discover);
  assert.equal(checks, 2); assert.equal(context.ui_mode, 'original_window');
  assert(context.instructions.includes('unsupported'));
  granted = false;
  await assert.rejects(nativeRequestContext(target, discover), /Re-add this exact app/);
});

test('DOM and browser requests do not acquire an Accessibility requirement', async () => {
  const never = () => { throw Error('Unexpected native discovery'); };
  assert.equal(await nativeRequestContext({ kind: 'browser', key: 'tab' }, never), null);
  assert.equal(await nativeRequestContext({ kind: 'native', key: 'discord:installed' }, never), null);
  const context = await nativeRequestContext({ kind: 'native', key: 'mac:dev.electron.App' }, async () => ({ runtime: 'electron', accessibility: false }));
  assert.equal(context.runtime, 'electron');
});

test('Java preflight connects and verifies the JVM without checking Accessibility', async () => {
  const target = { kind: 'native', key: 'mac:process.minecraft' }, calls = [];
  const context = await nativeRequestContext(target, async app => {
    calls.push(['discover', app]);
    return { runtime: 'jvm', pid: 123, get accessibility() { throw Error('Accessibility must not gate Java attachment'); } };
  }, async app => { calls.push(['attach', app]); return { pid: 123, inProcess: true, reapplied: 1 }; });
  assert.deepEqual(calls, [['discover', target.key], ['attach', target.key]]);
  assert.equal(context.accessibility_required, false);
  assert.equal(context.engine, 'injection');
  assert.deepEqual(context.attachment, { provider: 'jvm-attach', pid: 123, in_process: true, verified: true, reapplied: 1 });
});

test('Java preflight preserves actual attach failures and rejects a mismatched process', async () => {
  const target = { kind: 'native', key: 'mac:process.minecraft' };
  const discover = async () => ({ runtime: 'jvm', pid: 123, accessibility: false, accessibilityClient: { message: 'Accessibility denied' } });
  const denied = new Error('JVM disabled the Attach mechanism');
  await assert.rejects(nativeRequestContext(target, discover, async () => { throw denied; }), error => error === denied);
  await assert.rejects(nativeRequestContext(target, discover, async () => ({ pid: 456, inProcess: true })), /selected process/);
  await assert.rejects(nativeRequestContext(target, discover, async () => ({ pid: 123, inProcess: false })), /selected process/);
});

test('Java requests expose runtime tools and reject Accessibility and DOM calls before dispatch', async () => {
  const options = { tools: pinnedMacTools('jvm') };
  let invoked = 0;
  const call = async () => { invoked++; return { content: 'ok' }; };
  const list = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, call, options);
  for (const name of ['discover_app', 'runtime_status', 'attach_runtime', 'list_runtime_classes', 'inspect_runtime_class', 'run_runtime_code', 'save_runtime_mod', 'undo_runtime_mod']) assert(list.result.tools.some(t => t.name === name));
  for (const name of ['inspect_app', 'perform_action', 'set_value', 'run_js', 'save_mod', 'run_native_code']) {
    const response = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } }, call, options);
    assert.equal(response.result.isError, true);
  }
  assert.equal(invoked, 0);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'runtime_status', arguments: {} } }, call, options)).result.isError, false);
  assert.equal(invoked, 1);
  assert(pinnedMacTools('native').some(t => t.name === 'inspect_app'));
});

test('side-toggle agents cannot substitute an overlay for an original-window change', () => {
  for (const name of OVERLAY_TOOLS) {
    assert(!MAC_PINNED_TOOLS.some(t => t.name === name));
    assert.throws(() => assertOriginalWindowTool(name), /original app window/);
    assert(!CONNECTED_TOOLS.some(t => t.name === name), 'external clients must not bypass the original-window policy');
  }
  for (const name of ['inspect_app', 'perform_action', 'set_value', 'save_mod', 'undo_panel', 'remove_panel']) {
    assert(MAC_PINNED_TOOLS.some(t => t.name === name));
    assert.doesNotThrow(() => assertOriginalWindowTool(name));
  }
});
