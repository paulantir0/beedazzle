import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeRequestContext, assertOriginalWindowTool, OVERLAY_TOOLS } from '../desktop/native-policy.mjs';
import { MAC_PINNED_TOOLS, CONNECTED_TOOLS } from '../desktop/connected.mjs';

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

test('side-toggle agents cannot substitute an overlay for an original-window change', () => {
  for (const name of OVERLAY_TOOLS) {
    assert(!MAC_PINNED_TOOLS.some(t => t.name === name));
    assert.throws(() => assertOriginalWindowTool(name), /original app window/);
    assert(CONNECTED_TOOLS.some(t => t.name === name), 'explicitly requested external previews remain a separate capability');
  }
  for (const name of ['inspect_app', 'perform_action', 'set_value', 'save_mod', 'undo_panel', 'remove_panel']) {
    assert(MAC_PINNED_TOOLS.some(t => t.name === name));
    assert.doesNotThrow(() => assertOriginalWindowTool(name));
  }
});
