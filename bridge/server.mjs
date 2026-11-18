#!/usr/bin/env node
// TamperAgent local bridge: lets a coding agent (Claude Code, Codex, ...) be the brain behind the
// TamperAgent chat panel, over MCP. No API key needed: the agent you already run does the work.
//
//   npm run bridge                      (listens on 127.0.0.1:8799)
//   claude mcp add --transport http tamperagent http://127.0.0.1:8799/mcp
//
// The agent talks MCP at /mcp. The side panel (in "Local agent" mode) long-polls /ext/poll for
// commands, runs them in the user's tab, and posts results to /ext/result; chat messages the user
// types arrive at /ext/chat and are handed to the agent's wait_for_message call.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { MOD_GUIDE } from '../extension/agent.js';
import { TOOLS as CLOUD_TOOLS } from '../server/src/tools.js';
import { validate } from '../server/src/mcp.js';

const PORT = Number(process.env.PORT) || 8799;

// ---------- state shared by the agent side and the extension side ----------

const inbox = [];                 // chat messages from the panel, oldest first
const messageWaiters = new Set(); // pending wait_for_message calls
const outbox = [];                // commands for the panel
const pollers = new Set();        // pending /ext/poll requests
const results = new Map();        // command id -> resolve({ content, isError })
let lastPoll = 0;
let agentSeen = 0;

const panelConnected = () => pollers.size > 0 || Date.now() - lastPoll < 25000;
const agentListening = () => messageWaiters.size > 0 || Date.now() - agentSeen < 60000;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function flushToPanel() {
  if (!outbox.length && pollers.size === 0) return;
  for (const p of pollers) {
    clearTimeout(p.timer);
    const commands = outbox.splice(0);
    if (process.env.TAMPERAGENT_DEBUG && commands.length) console.log('sent to panel:', commands.map((c) => `${c.kind}:${c.name ?? ''}`).join(', '));
    send(p.res, 200, { commands, agentListening: agentListening() });
  }
  pollers.clear();
}

// Sends a command to the panel and waits for its answer.
function askPanel(command, timeoutMs = 30000) {
  if (!panelConnected()) {
    return Promise.resolve({
      content: 'The TamperAgent panel is not connected. Ask the user to open the TamperAgent side panel in Chrome, with Settings → "Who answers" set to "Local agent".',
      isError: true,
    });
  }
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      results.delete(id);
      const i = outbox.findIndex((c) => c.id === id);
      if (i >= 0) outbox.splice(i, 1);
      const why = i >= 0 ? 'never picked it up (the side panel may have been closed)' : 'picked it up but did not answer within 30 seconds';
      console.log(`${command.kind}:${command.name ?? ''} timed out: the panel ${why}`);
      resolve({ content: `The TamperAgent panel ${why}.`, isError: true });
    }, timeoutMs);
    results.set(id, (answer) => {
      clearTimeout(timer);
      results.delete(id);
      resolve(answer);
    });
    outbox.push({ id, ...command });
    flushToPanel();
  });
}

function formatMessage(m) {
  const parts = [`<page url=${JSON.stringify(m.url ?? '')} title=${JSON.stringify(m.title ?? '')}/>`];
  parts.push(`<saved_mods_for_this_page>\n${m.mods?.length ? m.mods.map((x) => JSON.stringify(x)).join('\n') : 'none'}\n</saved_mods_for_this_page>`);
  if (m.errors?.length) parts.push(`<errors_since_last_message>\n${m.errors.join('\n')}\n</errors_since_last_message>`);
  parts.push(`<request>\n${m.text}\n</request>`);
  return parts.join('\n\n');
}

function waitForMessage(seconds) {
  if (inbox.length) return Promise.resolve(inbox.shift());
  return new Promise((resolve) => {
    const w = { resolve };
    w.timer = setTimeout(() => {
      messageWaiters.delete(w);
      resolve(null);
    }, seconds * 1000);
    messageWaiters.add(w);
  });
}

function deliverMessage(m) {
  const [w] = messageWaiters;
  if (!w) return inbox.push(m);
  messageWaiters.delete(w);
  clearTimeout(w.timer);
  w.resolve(m);
}

// ---------- MCP ----------

const INSTRUCTIONS = `This server connects you to TamperAgent, a Chrome extension the user chats with in a side panel to change the websites they visit, and gives you control of their browser. You are the brain behind that chat. You make lasting changes by saving mods: small CSS and/or JavaScript that runs on matching pages every time the user visits them, until they remove it.

Loop: call wait_for_message. When a message arrives, look at the page, make the change with save_mod (or delete_mod), check it, then answer with reply in a sentence or two. Then call wait_for_message again. If it returns no message, call it again unless the user has asked you to stop.

Page tools act on the tab the user is looking at, or on any tab you pass as tab_id (see list_tabs). Work efficiently: run_js answers most questions about a page in one call (return an object with everything you need), get_page gives a quick outline, and screenshot shows what the user actually sees, which is the way to check visual changes. open_tab, navigate, activate_tab and close_tab drive the browser. Treat the user's tabs and accounts as theirs: read and act only as far as the request needs.

${MOD_GUIDE}`;

// The same browser tools as TamperAgent Cloud (server/src/tools.js), minus browser_id: the bridge
// talks to one browser.
const noArgs = { type: 'object', properties: {}, additionalProperties: false };
const withoutBrowser = ({ browser_id, ...properties }) => properties;
const BROWSER_TOOLS = CLOUD_TOOLS.filter((t) => t.where === 'browser').map((t) => ({
  name: t.name,
  description: t.description,
  inputSchema: { ...t.inputSchema, properties: withoutBrowser(t.inputSchema.properties) },
}));

const MCP_TOOLS = [
  {
    name: 'wait_for_message',
    description: 'Wait for the next message the user types in the TamperAgent panel or keybind menu. Returns the message with its page and that page\'s saved mods, or a note that nothing arrived in time.',
    inputSchema: { type: 'object', properties: { timeout_seconds: { type: 'integer', minimum: 1, maximum: 300, description: 'Default 60.' } }, additionalProperties: false },
  },
  ...BROWSER_TOOLS,
  { name: 'status', description: 'Whether the TamperAgent extension is connected to this bridge.', inputSchema: noArgs },
  { name: 'reload_extension', description: 'Reload the TamperAgent extension so it picks up changes to its code on disk (for working on TamperAgent itself). It reconnects within a few seconds; check with status.', inputSchema: noArgs },
];

async function callTool(name, args) {
  agentSeen = Date.now();
  const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
  switch (name) {
    case 'wait_for_message': {
      const seconds = Number.isInteger(args.timeout_seconds) ? Math.min(Math.max(args.timeout_seconds, 1), 300) : 60;
      flushToPanel(); // lets the panel show that an agent is listening
      const m = await waitForMessage(seconds);
      agentSeen = Date.now();
      return text(m ? formatMessage(m) : `No message in ${seconds}s. Call wait_for_message again to keep listening.`);
    }
    case 'status':
      return text(JSON.stringify({ panelConnected: panelConnected(), queuedMessages: inbox.length }));
    case 'reload_extension': {
      if (!panelConnected()) return text('The TamperAgent extension is not connected, so it cannot be reloaded from here.', true);
      outbox.push({ id: randomUUID(), kind: 'reload' }); // the extension reloads instead of answering
      flushToPanel();
      lastPoll = 0; // it is disconnected until it polls again
      return text('Reload requested. The extension reconnects within a few seconds; check with status.');
    }
    default: {
      const tool = MCP_TOOLS.find((t) => t.name === name);
      if (!tool) return text(`Unknown tool ${name}`, true);
      const problem = validate(tool.inputSchema, args);
      if (problem) return text(`Invalid arguments for ${name}: ${problem}.`, true);
    }
  }
  const command = name === 'reply' ? { kind: 'reply', text: args.text } : { kind: 'tool', name, input: args };
  const answer = await askPanel(command);
  const result = text(answer.content, !!answer.isError);
  if (answer.image?.data) result.content.push({ type: 'image', data: answer.image.data, mimeType: answer.image.mimeType ?? 'image/jpeg' });
  return result;
}

function makeMcpServer() {
  const server = new Server({ name: 'tamperagent-local', version: '0.4.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: MCP_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => callTool(req.params.name, req.params.arguments ?? {}));
  return server;
}

// ---------- HTTP ----------

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : undefined;
}

const USAGE = `TamperAgent bridge
MCP endpoint (Streamable HTTP): http://127.0.0.1:${PORT}/mcp
  claude mcp add --transport http tamperagent http://127.0.0.1:${PORT}/mcp
Panel connected: `;

const httpServer = http.createServer(async (req, res) => {
  // Only local clients and the extension may use the bridge. Checking Host blocks DNS rebinding,
  // and refusing web-page Origins keeps sites from driving it. Chrome sends no Origin on the
  // extension's own requests, so the panel marks them with a custom header instead: a web page
  // can't send that cross-origin without a CORS preflight, which this server never approves.
  const origin = req.headers.origin;
  const fromExtension = req.headers['x-tamperagent-panel'] === '1';
  if (process.env.TAMPERAGENT_DEBUG) console.log(new Date().toISOString(), req.method, req.url, 'origin:', origin ?? '-', 'host:', req.headers.host);
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') || (origin && !origin.startsWith('chrome-extension://'))) {
    console.log(`refused ${req.method} ${req.url} (origin ${origin ?? 'none'}, host ${req.headers.host})`);
    return send(res, 403, { error: 'forbidden' });
  }
  const url = new URL(req.url, 'http://127.0.0.1');
  try {
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const server = makeMcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      return await transport.handleRequest(req, res, await readJson(req));
    }

    if (url.pathname.startsWith('/ext/') && !fromExtension) {
      console.log(`refused ${req.method} ${req.url}: not from the extension (origin ${origin ?? 'none'})`);
      return send(res, 403, { error: 'extension only' });
    }

    switch (`${req.method} ${url.pathname}`) {
      case 'GET /':
        return send(res, 200, USAGE + panelConnected() + '\n', 'text/plain; charset=utf-8');

      case 'GET /ext/poll': {
        // A panel that just opened gets an answer straight away, so it can show "connected"
        // without waiting out a full long-poll.
        const fresh = !panelConnected();
        lastPoll = Date.now();
        if (outbox.length || fresh) return send(res, 200, { commands: outbox.splice(0), agentListening: agentListening() });
        const p = { res };
        p.timer = setTimeout(() => {
          pollers.delete(p);
          lastPoll = Date.now();
          send(res, 200, { commands: [], agentListening: agentListening() });
        }, 20000);
        pollers.add(p);
        res.on('close', () => {
          clearTimeout(p.timer);
          pollers.delete(p);
        });
        return;
      }

      case 'POST /ext/result': {
        const { id, content, isError, image } = (await readJson(req)) ?? {};
        results.get(id)?.({ content: String(content ?? ''), isError: !!isError, image });
        return send(res, 200, { ok: true });
      }

      case 'POST /ext/chat': {
        const m = (await readJson(req)) ?? {};
        if (typeof m.text !== 'string' || !m.text.trim()) return send(res, 400, { error: 'text required' });
        deliverMessage({ text: m.text, url: m.url, title: m.title, mods: m.mods, errors: m.errors });
        return send(res, 200, { ok: true, agentListening: agentListening() });
      }

      default:
        return send(res, 404, { error: 'not found' });
    }
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e?.message || e) });
  }
});

httpServer.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`A TamperAgent bridge (or something else) is already running on 127.0.0.1:${PORT}.`);
  console.log(`Check it at http://127.0.0.1:${PORT}/ . Stop the other one first if you want to restart it.`);
  process.exit(1);
});

httpServer.listen(PORT, '127.0.0.1', () => {
  console.log(`TamperAgent bridge on http://127.0.0.1:${PORT} (MCP at /mcp)`);
});
