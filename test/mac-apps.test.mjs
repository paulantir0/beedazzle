import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MacApps, AgentRequests, SAMPLE_PANEL, isMacApp } from '../desktop/mac-apps.mjs';
import { AgentConnections, connectedRequest, MAC_PINNED_TOOLS } from '../desktop/connected.mjs';
import { rpc } from '../desktop/core.mjs';

const app = 'mac:com.apple.TextEdit', other = 'mac:com.apple.Preview';
const call = (name, args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
function fixture(overrides = {}) {
  const state = {}, events = [], hostCalls = [], writes = [];
  const mac = new MacApps({ state, persist: async () => { writes.push(structuredClone(state)); }, host: async (name, input) => { hostCalls.push({ name, input }); return { ok: true }; }, emit: (name, input) => events.push({ name, input }), ...overrides });
  return { mac, state, events, hostCalls, writes };
}
async function withConnections(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-mac-'));
  try { await fn(await new AgentConnections(dir).load()); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
test('legacy designs stay recoverable but are never redisplayed after restart or Undo', async () => {
  const { mac, state, writes, hostCalls } = fixture();
  await mac.enable(app, 'TextEdit'); await mac.enable(other, 'Preview');
  await mac.invoke('save_panel', { app, version: 0, ...SAMPLE_PANEL });
  await mac.invoke('save_panel', { app: other, version: 0, ...SAMPLE_PANEL, name: 'Preview notes' });
  await mac.invoke('save_panel', { app, version: 1, ...SAMPLE_PANEL, name: 'New notes' });
  await mac.invoke('undo_panel', { app }); assert.equal(mac.get(app).panel.name, 'Quick notes');
  await mac.invoke('remove_panel', { app }); assert.equal(mac.get(app).panel, null);
  await mac.invoke('undo_panel', { app }); assert.equal(mac.get(app).panel.name, 'Quick notes');
  assert.equal(mac.get(other).panel.name, 'Preview notes');
  const persisted = structuredClone(writes.at(-1)), restored = fixture({ state: persisted });
  await restored.mac.sync(); assert.deepEqual(restored.hostCalls.at(-1).input.panels, {}); assert.equal(restored.mac.get(app).panel.name, 'Quick notes');
  await mac.disable(app); assert(!mac.list().some(a => a.app === app)); assert(!hostCalls.at(-1).input.panels[app]);
  await assert.rejects(mac.invoke('inspect_app', { app }), /Enable/);
  await mac.enable(app, 'TextEdit'); assert.equal(mac.get(app).panel.name, 'Quick notes');
  assert.equal(state.panels[other].name, 'Preview notes');
});
test('panel versions reject stale agent edits, including concurrent saves', async () => {
  const { mac } = fixture(); await mac.enable(app, 'TextEdit');
  const results = await Promise.allSettled([mac.invoke('save_panel', { app, version: 0, ...SAMPLE_PANEL }), mac.invoke('save_panel', { app, version: 0, ...SAMPLE_PANEL, name: 'Stale overwrite' })]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].status, 'rejected');
  assert.equal(mac.get(app).panel.name, 'Quick notes');
  await assert.rejects(mac.invoke('save_panel', { app, version: 1, ...SAMPLE_PANEL, js: 'if (' }), SyntaxError);
  assert.equal(mac.get(app).version, 1);
});
test('disk errors preserve the previous panel, version, history and enabled state', async () => {
  let fail = false;
  const { mac, state, hostCalls } = fixture({ persist: async () => { if (fail) throw new Error('disk full'); } });
  await mac.enable(app, 'TextEdit'); await mac.invoke('save_panel', { app, version: 0, ...SAMPLE_PANEL });
  const before = structuredClone(state), count = hostCalls.length; fail = true;
  await assert.rejects(mac.invoke('save_panel', { app, version: 1, ...SAMPLE_PANEL, name: 'Lost edit' }), /disk full/);
  assert.deepEqual(state, before); assert.equal(hostCalls.length, count);
  await assert.rejects(mac.disable(app), /disk full/); assert.deepEqual(state, before);
  await assert.rejects(mac.enable(other, 'Preview'), /disk full/); assert.deepEqual(state, before);
});
test('a temporary host outage does not discard a saved panel; later sync recovers', async () => {
  let fail = false;
  const { mac, state } = fixture({ host: async () => { if (fail) throw new Error('host offline'); return {}; } });
  await mac.enable(app, 'TextEdit'); fail = true;
  await assert.rejects(mac.invoke('save_panel', { app, version: 0, ...SAMPLE_PANEL }), /host offline/);
  assert.equal(state.panels[app].name, 'Quick notes'); fail = false; await mac.sync();
});
test('native tools are pinned, reject unsupported DOM operations and route to one enabled app', async () => {
  const { mac, hostCalls } = fixture(); await mac.enable(app, 'TextEdit');
  assert(isMacApp(app)); assert(!isMacApp('mac:../../secret')); assert(!isMacApp('discord')); assert(!isMacApp('mac:__proto__'));
  await assert.rejects(mac.enable('mac:../../secret', 'bad'));
  await assert.rejects(mac.invoke('run_js', { app, code: '1' }), /shared DOM/);
  await mac.invoke('inspect_app', { app, depth: 4 }); assert.deepEqual(hostCalls.at(-1), { name: 'mac-inspect_app', input: { app, depth: 4 } });
  const dispatch = (name, args) => mac.invoke(name, { ...args, app });
  const valid = await rpc(call('inspect_app', { depth: 2 }), dispatch, { tools: MAC_PINNED_TOOLS }); assert(!valid.result.isError);
  for (const args of [{ app: other }, { depth: 99 }, { max_elements: 100000 }]) assert((await rpc(call('inspect_app', args), dispatch, { tools: MAC_PINNED_TOOLS })).result.isError);
});
test('old agent credentials never silently gain native app access', async () => withConnections(async registry => {
  const old = await registry.create('Existing agent'), all = await registry.create('Mac agent', ['discord', 'notion', 'macos']); let called = false;
  const request = token => ({ method: 'POST', host: '127.0.0.1:8798', authorization: 'Bearer ' + token, message: call('inspect_app', { app }) });
  const dispatch = async () => { called = true; return { content: 'ok' }; };
  assert((await connectedRequest(request(old.token), registry, dispatch)).body.result.isError); assert(!called);
  assert(!(await connectedRequest(request(all.token), registry, dispatch)).body.result.isError); assert(called);
  const listings = token => connectedRequest({ ...request(token), message: call('list_apps', {}) }, registry, async () => ({ content: JSON.stringify([{ app: 'discord' }, { app }]) }));
  assert.equal(JSON.parse((await listings(old.token)).body.result.content[0].text).length, 1);
  assert.equal(JSON.parse((await listings(all.token)).body.result.content[0].text).length, 2);
}));
test('side requests stay pinned to the chosen agent and app, survive polling, and complete once', async () => withConnections(async registry => {
  const one = await registry.create('One', ['macos']), two = await registry.create('Two', ['macos']);
  const replies = [], queue = new AgentRequests(registry, (...args) => replies.push(args));
  const first = queue.enqueue(one.id, app, 'Add a notes panel', app);
  queue.enqueue(two.id, other, 'Add a timer', other);
  const c1 = registry.active(one.id), c2 = registry.active(two.id);
  const claimed = JSON.parse(queue.invoke('next_request', {}, c1).content);
  assert.equal(claimed.id, first.id); assert.equal(claimed.app, app); assert.equal(claimed.text, 'Add a notes panel');
  assert.equal(JSON.parse(queue.invoke('next_request', {}, c1).content).id, first.id);
  assert.throws(() => queue.invoke('complete_request', { id: first.id, text: 'hijack' }, c2), /matching/);
  queue.invoke('complete_request', { id: first.id, text: 'Panel saved and verified.' }, c1);
  assert.equal(replies.at(-1)[0], app); assert.equal(queue.invoke('next_request', {}, c1).content, 'null');
  assert.throws(() => queue.invoke('complete_request', { id: first.id, text: 'duplicate' }, c1), /matching/);
  await registry.revoke(two.id); queue.revoke(two.id); assert.equal(queue.items.length, 0);
  assert.throws(() => queue.invoke('next_request', {}, c2), /access/);
}));
test('cancellation and queue validation prevent a stale response from completing another request', async () => withConnections(async registry => {
  const one = await registry.create('One', ['macos']), old = await registry.create('Old');
  const queue = new AgentRequests(registry, () => {}), c = registry.active(one.id);
  assert.throws(() => queue.enqueue(old.id, app, 'Change', app), /access/);
  assert.throws(() => queue.enqueue(one.id, app, ' ', app), /request/);
  assert.throws(() => queue.enqueue(one.id, app, 'a'.repeat(8001), app), /8,000/);
  const first = queue.enqueue(one.id, app, 'First', app); queue.invoke('next_request', {}, c);
  assert.throws(() => queue.enqueue(one.id, app, 'Duplicate', app), /cancel/);
  queue.cancelTarget(app); queue.enqueue(one.id, app, 'Second', app);
  assert.throws(() => queue.invoke('complete_request', { id: first.id, text: 'Late result' }, c), /cancelled/);
}));
