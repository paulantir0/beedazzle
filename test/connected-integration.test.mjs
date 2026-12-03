import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { AgentConnections, connectedRequest, AGENT_URL } from '../desktop/connected.mjs';
import { PORT } from '../desktop/core.mjs';
import { SAMPLE_PANEL } from '../desktop/mac-apps.mjs';

test('independent MCP SDK clients connect over HTTP and stdio without a BeeDazzle-launched agent job', { skip: process.env.BEEDAZZLE_MCP_TEST !== '1', timeout: 30000 }, async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-mcp-'));
  const registry = await new AgentConnections(dir).load();
  const first = await registry.create('Generic HTTP client'), second = await registry.create('Generic stdio client');
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const data of req) raw += data;
    const result = await connectedRequest({ method: req.method, host: req.headers.host, authorization: req.headers.authorization, origin: req.headers.origin, protocol: req.headers['mcp-protocol-version'], message: raw ? JSON.parse(raw) : undefined }, registry, async (name, args) => { calls.push({ name, args }); return name === 'list_apps' ? { content: JSON.stringify([{ app: 'notion', status: 'ready' }, { app: 'discord', status: 'ready' }]) } : { content: 'Applied in ' + args.app }; });
    res.writeHead(result.code, { 'content-type': 'application/json' }); res.end(result.body ? JSON.stringify(result.body) : '');
  });
  const one = new Client({ name: 'unaffiliated-one', version: '1.0' }), two = new Client({ name: 'unaffiliated-two', version: '1.0' });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
    await one.connect(new StreamableHTTPClientTransport(new URL(AGENT_URL), { requestInit: { headers: { authorization: 'Bearer ' + first.token } } }));
    await two.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../desktop/mcp-stdio.mjs', import.meta.url)), '--connection', second.id, '--data-dir', dir], stderr: 'pipe' }));
    const tools = await one.listTools(); assert(tools.tools.some(t => t.name === 'run_js')); assert(tools.tools.some(t => t.name === 'act'));
    for (const [client, app] of [[one, 'discord'], [two, 'notion']]) {
      const result = await client.callTool({ name: 'save_mod', arguments: { app, name: 'Feature', world: 'main', js: 'onCleanup(()=>{});' } }); assert(!result.isError);
    }
    assert.deepEqual(calls.map(c => c.args.app), ['discord', 'notion']);
    await registry.revoke(first.id); await assert.rejects(one.listTools());
    assert((await two.listTools()).tools.length > 10);
    const cli = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../desktop/mcp-stdio.mjs', import.meta.url)), '--connection', second.id, '--data-dir', dir, '--call', 'list_apps', '--arguments', '{}'], { timeout: 10000 });
    const listed = JSON.parse(JSON.parse(cli.stdout).result.content[0].text);
    assert.deepEqual(listed.map(a => a.app), ['notion', 'discord']);
  } finally {
    await one.close().catch(() => {}); await two.close().catch(() => {});
    await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the real companion routes side-toggle requests, native panels, revocation and restart persistence', { skip: process.env.BEEDAZZLE_MCP_TEST !== '1', timeout: 30000 }, async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-side-'));
  let child, client, errors = ''; const messages = [], waiters = [], hostCalls = [];
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  const wait = predicate => {
    const existing = messages.find(predicate); if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Companion event did not arrive. ' + errors)), 12000);
      waiters.push({ predicate, resolve: value => { clearTimeout(timer); resolve(value); } });
    });
  };
  async function start() {
    messages.length = 0;
    child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env: { ...process.env, BEEDAZZLE_DATA_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.on('data', d => { errors += d; });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      const m = JSON.parse(line); messages.push(m);
      if (m.type === 'host') {
        hostCalls.push(m);
        send({ type: 'host-result', id: m.id, result: m.name === 'inventory' ? { apps: [] } : m.name === 'engine-discover' ? { bundleID: 'com.apple.TextEdit', runtime: 'native', version: '1', build: '1', path: '/Applications/TextEdit.app', pid: 123, accessibility: true } : m.name === 'mac-inspect_app' ? { app: m.input.app, elements: [{ id: 'fixture', role: 'AXButton', identifier: 'search', title: 'Search', actions: ['AXPress'] }], truncated: false } : { ok: true } });
      }
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) { const w = waiters.splice(i, 1)[0]; w.resolve(m); }
    });
    await wait(m => m.type === 'listening');
  }
  async function stop() {
    await client?.close().catch(() => {}); client = null;
    if (child && child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.stdin.end(); await exited; }
  }
  async function connect(token) {
    client = new Client({ name: 'side-toggle-agent', version: '1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(AGENT_URL), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  }
  const tool = async (name, args = {}) => client.callTool({ name, arguments: args });
  const target = 'mac:com.apple.TextEdit';
  try {
    await start(); send({ type: 'create-connection', name: 'Independent side agent', macos: true });
    const connection = await wait(m => m.type === 'agent-export'); await connect(connection.token);
    assert((await tool('inspect_app', { app: target })).isError, 'native app requires local enablement');
    send({ type: 'enable-mac-app', app: target, name: 'TextEdit' }); await wait(m => m.type === 'mac-apps' && m.apps.some(a => a.app === target));
    const inspected = await tool('inspect_app', { app: target }); assert(!inspected.isError);
    assert.equal(JSON.parse(inspected.content[0].text).app, target);
    const discovered = JSON.parse((await tool('discover_app', { app: target })).content[0].text); assert.equal(discovered.runtime, 'native');
    const mapping = { schema: 1, bindings: [{ key: 'search', engine: 'accessibility', operation: 'press', action: 'AXPress', locator: { identifier: 'search' } }, { key: 'search_label', engine: 'accessibility', operation: 'read', locator: { identifier: 'search' } }] };
    assert(!(await tool('save_mapping', { app: target, version: 0, mapping: JSON.stringify(mapping) })).isError);
    send({ type: 'panel-tool', id: 'panel-read', app: target, name: 'read_mapping', input: { key: 'search_label' } });
    const panelRead = await wait(m => m.type === 'panel-result' && m.id === 'panel-read'); assert.equal(panelRead.value.title, 'Search');
    send({ type: 'panel-tool', id: 'no-read-action', app: target, name: 'read_mapping', input: { key: 'search' } });
    assert((await wait(m => m.type === 'panel-result' && m.id === 'no-read-action')).error.includes('cannot perform'));
    send({ type: 'queue-request', connection: connection.id, target, text: 'Add a notes panel' });
    await wait(m => m.type === 'reply' && m.target === target && m.text.startsWith('Queued'));
    const request = JSON.parse((await tool('next_request')).content[0].text); assert.equal(request.app, target);
    const saved = await tool('save_panel', { app: target, version: 0, ...SAMPLE_PANEL }); assert(!saved.isError);
    assert.equal(hostCalls.filter(m => m.name === 'mac-sync').at(-1).input.panels[target].name, 'Quick notes');
    assert(!(await tool('complete_request', { id: request.id, text: 'Saved the custom panel.' })).isError);
    await wait(m => m.type === 'reply' && m.text === 'Saved the custom panel.');
    await stop(); await start(); await connect(connection.token);
    assert(!(await tool('run_mapping', { app: target, key: 'search' })).isError);
    assert(hostCalls.some(m => m.name === 'mac-perform_action' && m.input.element_id === 'fixture'));
    const restored = JSON.parse((await tool('get_panel', { app: target })).content[0].text); assert.equal(restored.panel.name, 'Quick notes');
    assert(!(await tool('undo_panel', { app: target })).isError);
    assert.equal(JSON.parse((await tool('get_panel', { app: target })).content[0].text).panel, null);
    send({ type: 'disable-mac-app', app: target }); await wait(m => m.type === 'mac-apps' && !m.apps.some(a => a.app === target));
    assert((await tool('inspect_app', { app: target })).isError);
    send({ type: 'revoke-connection', id: connection.id }); await wait(m => m.type === 'connections' && m.connections.some(c => c.id === connection.id && c.revoked));
    await assert.rejects(client.listTools());
  } finally {
    await stop(); await fs.rm(dir, { recursive: true, force: true });
  }
});
