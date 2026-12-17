#!/usr/bin/env node
// A stand-in for Claude Code in the Mac window tests (test/mac-host.test.mjs on any OS, test/mac-window-e2e.mjs
// in BeeDazzle.app on macOS). `claude auth status` answers as a subscription sign-in; `claude -p` does a short
// piece of work through BeeDazzle's MCP server and prints stream-json as Claude Code does, so the window has
// steps (one that works, one that doesn't), what the agent said and thought, and a cost to show.
// While the file named by FAKE_AGENT_HOLD exists, it waits before its last step (the live view).
import fs from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }));
  process.exit(0);
}
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
// A Mac app (mac:<bundle id>) is looked at through its own controls; anything else through its saved changes.
const mac = /"key":"mac:/.test(prompt);
const server = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.beedazzle;
let id = 0;
const rpc = async (method, params) => {
  const response = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...server.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  return response.status === 202 ? null : response.json();
};
const line = value => console.log(JSON.stringify(value));
const said = (content, tokens) => line({ type: 'assistant', message: { id: `msg_${id}_${tokens}`, role: 'assistant', content, usage: { input_tokens: tokens, output_tokens: 140 } } });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

line({ type: 'system', subtype: 'init' });
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude', version: '1' } });
said([{ type: 'text', text: mac ? 'I’ll look at how this app is built and what it offers first.' : 'I’ll check what is already saved for this app before changing anything.' }], 1800);
await rpc('tools/call', mac ? { name: 'discover_app', arguments: {} } : { name: 'list_mods', arguments: {} });
said([{ type: 'thinking', thinking: mac ? 'It runs natively, so its own controls are what I can use. A bigger display would have to be one of its settings.' : 'Nothing is saved yet. A calmer sidebar is a small CSS change: softer background, less contrast on the channel names.' }], 2600);
await pause(300);
while (process.env.FAKE_AGENT_HOLD && fs.existsSync(process.env.FAKE_AGENT_HOLD)) await pause(100);
await rpc('tools/call', mac ? { name: 'inspect_app', arguments: { depth: 3, max_elements: 40 } } : { name: 'save_mod', arguments: { name: 'Calmer sidebar', description: 'A softer sidebar with quieter channel names', css: '[class*="sidebar"] { background: #20232a !important; }' } });
said([{ type: 'text', text: mac ? 'Its controls don’t include a text size.' : 'The app isn’t open here, so the change couldn’t be applied.' }], 3400);
line({ type: 'result', subtype: 'success', result: mac ? 'This app doesn’t offer a larger display among its own controls or settings, so I left it as it is.' : 'I tried to save a calmer sidebar, but the app isn’t open on this computer, so nothing changed yet. Open it and ask again.', usage: { input_tokens: 7800, output_tokens: 420, cache_read_input_tokens: 12000 }, total_cost_usd: 0.0421 });
