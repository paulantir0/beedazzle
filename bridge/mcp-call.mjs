#!/usr/bin/env node
// Calls the bridge's MCP tools from a shell, for testing or for agents without MCP support.
//   npm run mcp -- list
//   npm run mcp -- get_page
//   npm run mcp -- run_js '{"code": "return document.title"}'
//   npm run mcp -- batch '[{"tool": "list_tabs"}, {"tool": "screenshot"}]'   (one connection, in order)
// TamperAgent Cloud instead of the local bridge:
//   TAMPERAGENT_MCP_URL=https://api.tamperagent.com/mcp TAMPERAGENT_TOKEN=ta_agent_… npm run mcp -- status
// Screenshots are saved as JPEG files and their paths printed (set TAMPERAGENT_OUT to choose the folder).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [tool = 'list', args = '{}'] = process.argv.slice(2);
const url = new URL(process.env.TAMPERAGENT_MCP_URL || 'http://127.0.0.1:8799/mcp');
const outDir = process.env.TAMPERAGENT_OUT || os.tmpdir();
const client = new Client({ name: 'tamperagent-cli', version: '0.3.0' });
const token = process.env.TAMPERAGENT_TOKEN;
await client.connect(new StreamableHTTPClientTransport(url, token ? { requestInit: { headers: { authorization: `Bearer ${token}` } } } : undefined));

async function call(name, input) {
  const result = await client.callTool({ name, arguments: input }, undefined, { timeout: 310000 });
  const lines = [];
  for (const c of result.content) {
    if (c.type === 'text') lines.push(c.text);
    else if (c.type === 'image') {
      const file = path.join(outDir, `tamperagent-${Date.now()}.${c.mimeType === 'image/png' ? 'png' : 'jpg'}`);
      fs.writeFileSync(file, Buffer.from(c.data, 'base64'));
      lines.push(`[screenshot saved: ${file}]`);
    } else lines.push(JSON.stringify(c));
  }
  return { text: lines.join('\n'), isError: !!result.isError };
}

if (tool === 'list') {
  for (const t of (await client.listTools()).tools) console.log(`${t.name}: ${t.description}`);
} else if (tool === 'batch') {
  for (const [i, step] of JSON.parse(args).entries()) {
    const r = await call(step.tool, step.args ?? {});
    console.log(`### ${i + 1}. ${step.tool}${r.isError ? ' (error)' : ''}\n${r.text}`);
    if (r.isError) process.exitCode = 1;
  }
} else {
  const r = await call(tool, JSON.parse(args));
  console.log(r.text);
  if (r.isError) process.exitCode = 1;
}
await client.close();
