// The MCP endpoint (Streamable HTTP, stateless, JSON responses). Authenticates the agent, shows it
// the tools its token allows, checks arguments, and runs each call here or in the user's browser.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { capture } from './analytics.js';
import { config } from './config.js';
import { readBody, sendJson } from './http.js';
import { SERVER_INSTRUCTIONS, TOOLS, TOOL_BY_NAME } from './tools.js';
import { domainOf } from './util.js';

const VERSION = '0.4.0';
const MAX_TEXT = 300_000;

// Checks arguments against the subset of JSON Schema the tool definitions use.
export function validate(schema, value, path = 'arguments') {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
    for (const k of schema.required ?? []) if (value[k] === undefined) return `${path}.${k} is required`;
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties?.[k];
      if (!sub) {
        if (schema.additionalProperties === false) return `${path}.${k} is not a known parameter`;
        continue;
      }
      if (v === undefined || v === null) continue;
      const err = validate(sub, v, `${path}.${k}`);
      if (err) return err;
    }
    return null;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path} must be an array`;
    if (schema.minItems && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} item(s)`;
    if (schema.maxItems && value.length > schema.maxItems) return `${path} has more than ${schema.maxItems} items`;
    if (schema.items) for (let i = 0; i < value.length; i++) { const e = validate(schema.items, value[i], `${path}[${i}]`); if (e) return e; }
    return null;
  }
  if (schema.type === 'string' && typeof value !== 'string') return `${path} must be a string`;
  if (schema.type === 'boolean' && typeof value !== 'boolean') return `${path} must be true or false`;
  if (schema.type === 'integer' && !Number.isInteger(value)) return `${path} must be an integer`;
  if (schema.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return `${path} must be a number`;
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(', ')}`;
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
  if (typeof value === 'number' && schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
  return null;
}

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

function formatChat(m) {
  const parts = [
    `<page url=${JSON.stringify(m.url)} title=${JSON.stringify(m.title)} browser=${JSON.stringify(m.browserName)} browser_id=${JSON.stringify(m.browserId)}/>`,
    `<saved_mods_for_this_page>\n${m.mods.length ? m.mods.map((x) => JSON.stringify(x)).join('\n') : 'none'}\n</saved_mods_for_this_page>`,
  ];
  if (m.errors.length) parts.push(`<errors_since_last_message>\n${m.errors.join('\n')}\n</errors_since_last_message>`);
  parts.push(`<request>\n${m.text}\n</request>`);
  return parts.join('\n\n');
}

// What goes in the audit log about a call: never the arguments themselves, which can hold secrets.
function summarize(name, args, result) {
  const d = {};
  if (args.url) d.url_domain = domainOf(args.url) ?? String(args.url).slice(0, 40);
  if (name === 'save_mod' || name === 'toggle_mod' || name === 'delete_mod') d.mod = args.name ?? args.id;
  if (name === 'cdp') d.method = args.method;
  if (name === 'act') d.steps = args.steps?.length;
  if (name.startsWith('server_')) d.server = String(args.server ?? args.name ?? '').slice(0, 40);
  if (result?.meta?.tab_url) d.tab_domain = domainOf(result.meta.tab_url);
  return d;
}

export function createMcp({ sec, tokens, relay, limit, servers = null }) {
  // Server tools exist only while agent servers are on.
  const listed = (t) => t.scope !== 'servers' || !!servers?.enabled();
  // What to tell the agent (and through it, the user) about getting ready.
  function statusHint(browsers) {
    const setup = `${config.webUrl}/dashboard/setup`;
    const live = browsers.filter((b) => b.connected);
    if (!browsers.length) return `No browser is linked yet. Ask the user to add the BeeDazzle extension to Chrome and link it: the steps are at ${setup}.`;
    if (!live.length) return 'No linked browser is connected right now. Ask the user to open Chrome (the extension connects on its own).';
    if (live.every((b) => b.user_scripts === false)) return `Connected, but saved mods can't run: Chrome's "Allow User Scripts" switch is off for BeeDazzle. Reading and acting work. Tell the user to turn it on (chrome://extensions, BeeDazzle, Details); ${setup} shows how.`;
    return 'Ready. Page tools act on the user\'s current tab unless you pass tab_id.';
  }

  async function runTool(auth, name, args, ctx, depth = 0) {
    const tool = TOOL_BY_NAME.get(name);
    if (!tool || !listed(tool)) return text(`Unknown tool "${name}". Call tools/list to see what's available.`, true);
    if (!auth.scopes.includes(tool.scope)) return text(`This token isn't allowed to use ${name} (it needs the "${tool.scope}" permission). The user can create a token with it at ${config.webUrl}/dashboard/connect.`, true);
    const problem = validate(tool.inputSchema, args ?? {});
    if (problem) return text(`Invalid arguments for ${name}: ${problem}.`, true);
    args = args ?? {};
    const started = Date.now();
    let result;
    switch (name) {
      case 'status': {
        const browsers = relay.browsers(auth.userId);
        result = text(JSON.stringify({
          you: { actor: auth.actor.type, name: auth.actor.name, permissions: auth.scopes },
          browsers,
          ready: browsers.some((b) => b.connected),
          hint: statusHint(browsers),
        }));
        break;
      }
      case 'browsers':
        result = text(JSON.stringify(relay.browsers(auth.userId)));
        break;
      case 'wait_for_message': {
        const seconds = args.timeout_seconds ?? 60;
        const m = await relay.waitForMessage(auth.userId, seconds);
        result = text(m ? formatChat(m) : `No message in ${seconds}s. Call wait_for_message again to keep listening.`);
        break;
      }
      case 'batch': {
        if (depth > 0) return text('batch can\'t contain batch.', true);
        const content = [];
        let anyError = false;
        for (const [i, c] of args.calls.entries()) {
          const r = await runTool(auth, c.tool, c.args ?? {}, ctx, depth + 1);
          anyError ||= !!r.isError;
          content.push({ type: 'text', text: `### ${i + 1}. ${c.tool}${r.isError ? ' (error)' : ''}` }, ...r.content);
          if (r.isError && args.stop_on_error) {
            content.push({ type: 'text', text: `Stopped after call ${i + 1} (stop_on_error).` });
            break;
          }
        }
        return { content, ...(anyError ? { isError: true } : {}) };
      }
      default: {
        if (tool.scope === 'servers') {
          result = await servers.runTool(auth, name, args, ctx);
          break;
        }
        const { browser_id, ...input } = args;
        const r = await relay.call(auth.userId, browser_id, name, input);
        const body = r.content.length > MAX_TEXT ? `${r.content.slice(0, MAX_TEXT)}…(cut at ${MAX_TEXT} characters)` : r.content;
        result = { content: [{ type: 'text', text: body }], ...(r.isError ? { isError: true } : {}) };
        if (r.image) result.content.push({ type: 'image', data: r.image.data, mimeType: r.image.mimeType });
        result.meta = r.meta;
      }
    }
    if (name !== 'wait_for_message' && name !== 'status' && name !== 'browsers') {
      const ms = Date.now() - started;
      sec.record(auth.userId, {
        action: 'tool_call', ip: ctx.ip, actor: auth.actor, target: name, ua: ctx.ua, ok: !result.isError,
        detail: { tool: name, ms, ...summarize(name, args, result) },
      });
      // Analytics get the tool's name and outcome only, never its arguments or result.
      capture(auth.userId, 'mcp_tool_called', { tool: name, ok: !result.isError, ms, via: auth.kind === 'oauth' ? 'oauth' : 'agent' });
    }
    delete result.meta;
    return result;
  }

  async function handle(req, res, ip, ua) {
    const header = String(req.headers.authorization ?? '');
    const secret = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : null;
    const auth = secret ? tokens.resolve(secret, ip, ua, 'mcp') : null;
    // Only agent and OAuth tokens: browser and desktop tokens never reach the tools.
    if (!auth || (auth.kind !== 'agent' && auth.kind !== 'oauth')) {
      if (secret) limit(`mcp:bad:${ip}`, 30, 600_000) || (await new Promise((r) => setTimeout(r, 1000)));
      return sendJson(res, 401, { error: 'A BeeDazzle token is required.', code: 'unauthorized' }, {
        'www-authenticate': `Bearer realm="beedazzle", resource_metadata="${config.apiUrl}/.well-known/oauth-protected-resource"`,
      });
    }
    if (!limit(`mcp:${auth.actor.id}`, 1200, 60_000)) return sendJson(res, 429, { error: 'Too many requests for this token.', code: 'rate_limited' }, { 'retry-after': '10' });
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.', code: 'method_not_allowed' }, { allow: 'POST' });

    const raw = await readBody(req, 4 * 1024 * 1024);
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      return sendJson(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
    }

    const ctx = { ip, ua };
    const server = new Server({ name: 'beedazzle', version: VERSION }, { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: TOOLS.filter((t) => listed(t) && (t.name === 'batch' || auth.scopes.includes(t.scope))).map((t) => ({
        name: t.name, description: t.description, inputSchema: t.inputSchema,
        annotations: { readOnlyHint: (t.scope === 'read' && !['reply'].includes(t.name)) || t.name === 'server_list' || t.name === 'server_logs', openWorldHint: t.where === 'browser' || t.scope === 'servers' },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (r) => runTool(auth, r.params.name, r.params.arguments ?? {}, ctx));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  return { handle, runTool };
}
