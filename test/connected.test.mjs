import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AgentConnections, connectedRequest, CONNECTED_TOOLS, PINNED_TOOLS, appCall, AGENT_URL } from '../desktop/connected.mjs';
import { rpc, NativeMods } from '../desktop/core.mjs';
import { readCredential, forward } from '../desktop/mcp-stdio.mjs';
import { keyEvent } from '../desktop/cdp.mjs';

async function fixture(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-connect-'));
  try { await fn(await new AgentConnections(dir).load(), dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
const message = (method, params) => ({ jsonrpc: '2.0', id: 1, method, params });
const request = (token, body, extra = {}) => ({ method: 'POST', host: '127.0.0.1:8798', authorization: 'Bearer ' + token, message: body, ...extra });

test('independent agent connections persist, export without inline stdio secrets, and revoke separately', async () => fixture(async (registry, dir) => {
  const first = await registry.create('Agent A'), second = await registry.create('Agent B');
  assert.notEqual(first.token, second.token); assert.equal(registry.list().length, 2);
  assert(!first.config.includes(first.token)); assert(!first.setup.includes(first.token));
  assert.equal(JSON.parse(first.config).mcpServers.beedazzle.command, process.execPath);
  const saved = await fs.readFile(path.join(dir, 'agent-connections.json'), 'utf8'); assert(!saved.includes(first.token));
  assert.equal((await fs.stat(registry.credentialPath(first.id))).mode & 0o777, 0o600);
  const rebooted = await new AgentConnections(dir).load(); assert.equal(rebooted.authorize('Bearer ' + first.token).name, 'Agent A');
  await rebooted.revoke(first.id); assert.equal(rebooted.authorize('Bearer ' + first.token), null);
  assert.equal(rebooted.authorize('Bearer ' + second.token).name, 'Agent B'); await assert.rejects(readCredential(dir, first.id), /ENOENT/);
  const credential = await readCredential(dir, second.id); assert.equal(credential.url, AGENT_URL);
}));

test('persistent MCP checks authentication, host, origin, protocol and explicit app access', async () => fixture(async registry => {
  const connection = await registry.create('Notion only', ['notion']); let invoked = 0;
  const call = async () => { invoked++; return { content: 'ok' }; };
  for (const [extra, code] of [[{ host: 'evil.test:8798' }, 403], [{ origin: 'https://example.com' }, 403], [{ authorization: 'Bearer bad' }, 401], [{ protocol: 'invalid' }, 400], [{ method: 'GET' }, 405]]) {
    assert.equal((await connectedRequest(request(connection.token, message('tools/list'), extra), registry, call)).code, code);
  }
  let result = await connectedRequest(request(connection.token, message('tools/call', { name: 'run_js', arguments: { app: 'discord', code: 'return 1' } })), registry, call);
  assert(result.body.result.isError); assert.equal(invoked, 0);
  result = await connectedRequest(request(connection.token, message('tools/call', { name: 'run_js', arguments: { app: 'notion', code: 'return 1' } })), registry, call);
  assert(!result.body.result.isError); assert.equal(invoked, 1);
  result = await connectedRequest(request(connection.token, message('tools/call', { name: 'list_apps', arguments: {} })), registry, async () => ({ content: JSON.stringify([{ app: 'notion' }, { app: 'discord' }]) }));
  assert.deepEqual(JSON.parse(result.body.result.content[0].text), [{ app: 'notion' }]);
  await registry.revoke(connection.id);
  assert.equal((await connectedRequest(request(connection.token, message('tools/list')), registry, call)).code, 401);
}));

test('generic MCP has arbitrary reconstruction, world selection, interaction, screenshots and Undo on both apps', async () => {
  const seen = [], state = { mods: {}, history: {} };
  const installed = { info: { notion: { app: 'notion' }, discord: { app: 'discord' } }, invoke: async (target, name, args) => { seen.push({ target, name, args }); return { content: 'ok' }; }, host: async () => ({}) };
  const mods = new NativeMods(state, async () => {}, installed.invoke);
  const call = (name, args) => appCall(installed, mods, name, args);
  const tool = (name, args) => rpc(message('tools/call', { name, arguments: args }), call, { tools: CONNECTED_TOOLS });
  for (const app of ['notion', 'discord']) {
    let result = await tool('save_mod', { app, name: 'Custom feature', world: 'main', js: 'onCleanup(()=>{});' }); assert(!result.result.isError);
    assert.equal(state.mods[app + ':installed'][0].world, 'main');
    await tool('run_js', { app, code: 'return 7;', world: 'main', window_id: 'one' }); assert.equal(seen.at(-1).target, app + ':installed'); assert.equal(seen.at(-1).args.window_id, 'one');
    await tool('undo', { app }); assert.equal(state.mods[app + ':installed'].length, 0);
  }
  for (const args of [{ code: 'return 1' }, { app: 'discord', code: 'return 1', world: 'node' }, { app: 'discord', code: 'return 1', token: 'unexpected' }]) assert((await tool('run_js', args)).result.isError);
  assert(PINNED_TOOLS.every(t => !('app' in t.inputSchema.properties))); assert(PINNED_TOOLS.some(t => t.name === 'screenshot_app'));
  const screenshot = await rpc(message('tools/call', { name: 'screenshot_app', arguments: { app: 'discord' } }), async () => ({ content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }), { tools: CONNECTED_TOOLS });
  assert.equal(screenshot.result.content[0].type, 'image');
});

test('stdio proxy forwards protocol messages with authentication, no redirects, and no console output', async () => {
  const credential = { token: 'a'.repeat(64), url: AGENT_URL }; let captured;
  const result = await forward(message('tools/list'), credential, async (url, options) => { captured = { url, options }; return { ok: true, status: 200, json: async () => ({ result: 'yes' }) }; });
  assert.equal(result.result, 'yes'); assert.equal(captured.url, AGENT_URL); assert.equal(captured.options.redirect, 'error'); assert.equal(captured.options.headers.authorization, 'Bearer ' + credential.token);
  assert.equal(await forward({ jsonrpc: '2.0', method: 'notifications/initialized' }, credential, async () => ({ ok: true, status: 202 })), null);
  await assert.rejects(forward(message('tools/list'), credential, async () => ({ ok: false, status: 401 })), /revoked/);
});

test('connection files reject path traversal and remote token destinations', async () => fixture(async (registry, dir) => {
  await assert.rejects(readCredential(dir, '../state'), /valid/);
  const c = await registry.create('One'); await fs.writeFile(registry.credentialPath(c.id), JSON.stringify({ token: c.token, url: 'https://example.com/mcp' }));
  await assert.rejects(readCredential(dir, c.id), /Invalid/);
}));

test('reconstruction storage is per-mod and survives cleanup', async () => {
  const data = new Map(); const context = vm.createContext({ document: {}, localStorage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) } });
  vm.runInContext(await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8'), context);
  const js = 'storage.set("count",storage.get("count",0)+1);onCleanup(()=>{});';
  await context.BeeDazzleHarness.invoke('apply_mods', { mods: [{ id: 'a', js }, { id: 'b', js }] });
  assert.equal(data.get('beedazzle:mod:a:count'), '1'); assert.equal(data.get('beedazzle:mod:b:count'), '1');
  await context.BeeDazzleHarness.invoke('apply_mods', { mods: [] });
  await context.BeeDazzleHarness.invoke('apply_mods', { mods: [{ id: 'a', js }] });
  assert.equal(data.get('beedazzle:mod:a:count'), '2'); assert.equal(data.get('beedazzle:mod:b:count'), '1');
  assert.equal(keyEvent('Meta+Shift+a').modifiers, 12); assert.equal(keyEvent('Enter').text, '\r'); assert.throws(() => keyEvent('Unknown+q'));
});
test('upgrading an already-open app replaces its old runtime after cleaning up old changes', async () => {
  let cleaned = false, disposed = false;
  const context = vm.createContext({ document: {}, BeeDazzleHarness: { async invoke(name, input) { assert.equal(name, 'apply_mods'); assert.equal(input.mods.length, 0); cleaned = true; return {content:'ok'}; }, dispose() { disposed = true; } } });
  const runtime = await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');
  await vm.runInContext(runtime, context);
  assert(cleaned && disposed); assert.equal(context.BeeDazzleHarness.version, '0.10.0');
  const same = context.BeeDazzleHarness; await vm.runInContext(runtime, context); assert.equal(context.BeeDazzleHarness, same);
});
