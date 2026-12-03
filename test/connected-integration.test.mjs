import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AgentConnections, connectedRequest, AGENT_URL } from '../desktop/connected.mjs';
import { PORT } from '../desktop/core.mjs';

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
