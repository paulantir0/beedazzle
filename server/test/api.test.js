// End-to-end test of the API: a real server on a random port, a fake extension on a real
// WebSocket, and a real MCP client. Run with `npm test` in server/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';

const PORT = 18700 + Math.floor(Math.random() * 200);
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config } = await import('../src/config.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5197';

// A tiny HTTP client that keeps one cookie jar and can pretend to come from another address
// (the server trusts x-real-ip only from loopback, which is how Caddy talks to it).
function client(ip = '198.51.100.10') {
  let cookie = '';
  return async (method, path, body, extra = {}) => {
    const res = await fetch(BASE + path, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: WEB, ...(cookie ? { cookie } : {}), ...extra },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  };
}

async function signIn(api, email) {
  assert.equal((await api('POST', '/api/auth/start', { email })).status, 200);
  const mail = sentForTests.filter((m) => m.to === email).at(-1);
  const code = /code is (\d{6})/.exec(mail.text)[1];
  const r = await api('POST', '/api/auth/verify', { email, code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.user;
}

const web = client();
let user;
let agentSecret;
let browserToken;
let fakeBrowser;

test('sign in with an emailed code, and reuse is refused', async () => {
  user = await signIn(web, 'owner@example.com');
  assert.match(user.id, /^usr_/);
  const me = await web('GET', '/api/me');
  assert.equal(me.body.user.email, 'owner@example.com');
  const mail = sentForTests.at(-1);
  const link = /token=([^\s]+)/.exec(mail.text)[1];
  const again = await client()('POST', '/api/auth/verify', { token: decodeURIComponent(link) });
  assert.equal(again.status, 400, 'a used code or link is dead');
});

test('with sign-ups closed, existing accounts still sign in and new emails get nothing', async () => {
  config.signupsOpen = false;
  try {
    const before = sentForTests.length;
    const stranger = client('198.51.100.30');
    const r = await stranger('POST', '/api/auth/start', { email: 'new@example.com' });
    assert.equal(r.status, 200, 'same answer as for a real account');
    assert.equal(sentForTests.length, before, 'no email to an unknown address');
    assert.equal((await stranger('POST', '/api/auth/verify', { email: 'new@example.com', code: '123456' })).status, 400);
    const owner = client('198.51.100.31');
    assert.equal((await signIn(owner, 'owner@example.com')).id, user.id);
    assert.equal((await owner('POST', '/api/auth/signout', {})).status, 200);
  } finally {
    config.signupsOpen = true;
  }
});

test('wrong codes are counted and the origin check blocks cross-site writes', async () => {
  const other = client('198.51.100.20');
  await other('POST', '/api/auth/start', { email: 'other@example.com' });
  for (let i = 0; i < 5; i++) assert.equal((await other('POST', '/api/auth/verify', { email: 'other@example.com', code: '000000' })).status, 400);
  const mail = sentForTests.filter((m) => m.to === 'other@example.com').at(-1);
  const code = /code is (\d{6})/.exec(mail.text)[1];
  assert.equal((await other('POST', '/api/auth/verify', { email: 'other@example.com', code })).status, 400, 'burned after 5 tries');
  const evil = await web('POST', '/api/tokens', { name: 'x' }, { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
});

test('create an agent token; MCP needs it', async () => {
  const r = await web('POST', '/api/tokens', { name: 'Claude Code' });
  assert.equal(r.status, 200);
  agentSecret = r.body.secret;
  assert.match(agentSecret, /^bd_agent_[A-Za-z0-9]{40}$/);
  assert.match(r.body.setup.claude_code, /claude mcp add/);
  assert.ok(r.body.setup.agent_prompt.includes(r.body.setup.claude_code));
  assert.ok(r.body.setup.agent_prompt.includes('/dashboard/setup'));
  assert.ok(r.body.setup.agent_prompt.includes('/download/beedazzle-launcher.mjs'), 'the prompt installs the launcher');
  const noAuth = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noAuth.status, 401);
  assert.match(noAuth.headers.get('www-authenticate'), /resource_metadata=/);
});

test('link a browser with the device flow and connect it', async () => {
  const start = await (await fetch(`${BASE}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ browser_name: 'Chrome on Linux' }) })).json();
  assert.match(start.user_code, /^[A-Z]{4}-[A-Z]{4}$/);
  const poll = () => fetch(`${BASE}/v1/device/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: start.device_code }) }).then((r) => r.json());
  assert.equal((await poll()).status, 'pending');
  assert.equal((await web('GET', `/api/device/${start.user_code}`)).body.browser_name, 'Chrome on Linux');
  assert.equal((await web('POST', '/api/device/approve', { user_code: start.user_code })).status, 200);
  const done = await poll();
  assert.equal(done.status, 'approved');
  browserToken = done.token;
  assert.equal((await poll()).status, 'expired', 'the token is handed out once');

  // The fake extension: answers every call by echoing the tool and input.
  fakeBrowser = new WebSocket(`ws://127.0.0.1:${PORT}/v1/browser`);
  const ready = new Promise((resolve) => {
    fakeBrowser.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'ready') resolve(msg);
      if (msg.type === 'call') {
        const image = msg.tool === 'screenshot' ? { data: Buffer.from('jpeg').toString('base64'), mimeType: 'image/jpeg' } : undefined;
        fakeBrowser.send(JSON.stringify({ type: 'result', id: msg.id, content: JSON.stringify({ tool: msg.tool, input: msg.input }), meta: { tab_url: 'https://example.com/x' }, image }));
      }
    });
  });
  fakeBrowser.on('open', () => fakeBrowser.send(JSON.stringify({ type: 'hello', token: browserToken, version: 'test', user_scripts: false })));
  const msg = await ready;
  assert.equal(msg.user_email, 'owner@example.com');
  fakeBrowser.send(JSON.stringify({ type: 'mods', mods: [{ id: 'mod-1', name: 'Dark mode', description: 'Dark theme with a toggle', matches: ['https://news.ycombinator.com/*'], css: 'body{}', js: '', enabled: true, createdAt: 1, updatedAt: 2 }] }));
  await new Promise((r) => setTimeout(r, 100));
  const sites = await web('GET', '/api/sites');
  assert.equal(sites.body.sites[0].domain, 'news.ycombinator.com');
  assert.equal(sites.body.sites[0].mods[0].description, 'Dark theme with a toggle');
});

test('the setup checklist reflects the linked browser, its user-scripts switch and the agent', async () => {
  let setup = (await web('GET', '/api/setup')).body;
  assert.equal(setup.extension.linked, true);
  assert.equal(setup.extension.connected, true);
  assert.equal(setup.extension.user_scripts, false);
  assert.equal(setup.mods, 1);
  assert.equal(setup.agent.tokens, 1);
  const c = await mcpClient(agentSecret);
  const status = JSON.parse((await c.callTool({ name: 'status', arguments: {} })).content[0].text);
  assert.match(status.hint, /Allow User Scripts/);
  fakeBrowser.send(JSON.stringify({ type: 'state', user_scripts: true }));
  await new Promise((r) => setTimeout(r, 50));
  const ready = JSON.parse((await c.callTool({ name: 'status', arguments: {} })).content[0].text);
  assert.match(ready.hint, /^Ready/);
  await c.close();
  setup = (await web('GET', '/api/setup')).body;
  assert.equal(setup.extension.user_scripts, true);
  assert.equal(setup.agent.used, true);
  assert.equal(setup.done, true);
});

async function mcpClient(secret) {
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${secret}`, 'x-real-ip': '198.51.100.10' } } }));
  return c;
}

test('agents call tools in the browser, in batches, with scopes enforced', async () => {
  const c = await mcpClient(agentSecret);
  const names = (await c.listTools()).tools.map((t) => t.name);
  for (const n of ['get_page', 'act', 'run_js', 'network_log', 'save_mod', 'batch', 'wait_for_message']) assert.ok(names.includes(n), n);
  const status = JSON.parse((await c.callTool({ name: 'status', arguments: {} })).content[0].text);
  assert.equal(status.ready, true);
  const r = await c.callTool({ name: 'get_page', arguments: { mode: 'text' } });
  assert.deepEqual(JSON.parse(r.content[0].text), { tool: 'get_page', input: { mode: 'text' } });
  const bad = await c.callTool({ name: 'get_page', arguments: { mode: 'html' } });
  assert.ok(bad.isError && /must be one of/.test(bad.content[0].text));
  const shot = await c.callTool({ name: 'screenshot', arguments: {} });
  assert.equal(shot.content[1].type, 'image');
  const b = await c.callTool({ name: 'batch', arguments: { calls: [{ tool: 'list_tabs' }, { tool: 'find', args: { text: 'Subscribe' } }] } });
  assert.equal(b.content.filter((x) => x.type === 'text' && x.text.startsWith('###')).length, 2);
  await c.close();

  const limited = await web('POST', '/api/tokens', { name: 'Read only', scopes: ['read'] });
  const rc = await mcpClient(limited.body.secret);
  const ln = (await rc.listTools()).tools.map((t) => t.name);
  assert.ok(!ln.includes('run_js') && ln.includes('get_page'));
  const denied = await rc.callTool({ name: 'run_js', arguments: { code: 'return 1' } });
  assert.ok(denied.isError && /needs the "code" permission/.test(denied.content[0].text));
  await rc.close();
});

test('chat: a message typed in the extension reaches wait_for_message', async () => {
  const c = await mcpClient(agentSecret);
  const waiting = c.callTool({ name: 'wait_for_message', arguments: { timeout_seconds: 5 } });
  await new Promise((r) => setTimeout(r, 200));
  fakeBrowser.send(JSON.stringify({ type: 'chat', text: 'hide the sidebar', url: 'https://example.com/', title: 'Example', mods: [], errors: [] }));
  const r = await waiting;
  assert.match(r.content[0].text, /hide the sidebar/);
  await c.close();
});

test('a token used from a new address triggers an email alert', async () => {
  const before = sentForTests.length;
  const c = new Client({ name: 'thief', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${agentSecret}`, 'x-real-ip': '203.0.113.99' } } }));
  await c.callTool({ name: 'list_tabs', arguments: {} });
  await c.close();
  await new Promise((r) => setTimeout(r, 50));
  const alert = sentForTests.slice(before).find((m) => /New IP address/.test(m.subject));
  assert.ok(alert, 'alert emailed');
  assert.match(alert.text, /203\.0\.113\.99/);
  assert.match(alert.text, /By: the agent token "[^"]+", using a tool/);
  assert.match(alert.text, /mark the IP address as known\. If it wasn't, revoke it in Security/);
  const ips = (await web('GET', '/api/ips')).body.ips.map((i) => i.ip);
  assert.ok(ips.includes('203.0.113.99') && ips.includes('198.51.100.10'));
  const acts = (await web('GET', '/api/activity?kind=agents')).body.events;
  assert.ok(acts.some((e) => e.action === 'tool_call' && e.detail.tab_domain === 'example.com'));
});

test('OAuth 2.1: register, consent, PKCE, refresh rotation and reuse detection', async () => {
  const meta = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
  const reg = await (await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.example/callback'], token_endpoint_auth_method: 'client_secret_post' }) })).json();
  assert.equal(reg.token_endpoint_auth_method, 'none', 'registered as a public PKCE client whatever it asked for');
  const badReg = await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) });
  assert.equal(badReg.status, 400, 'plain-http redirects are refused except on localhost');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const authz = new URL(meta.authorization_endpoint);
  Object.entries({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://chatgpt.example/callback', code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'read act' })
    .forEach(([k, v]) => authz.searchParams.set(k, v));
  const go = await fetch(authz, { redirect: 'manual' });
  assert.equal(go.status, 302);
  const requestId = new URL(go.headers.get('location')).searchParams.get('request');
  const desc = await web('GET', `/api/oauth/request/${requestId}`);
  assert.equal(desc.body.client.name, 'ChatGPT');
  const ok = await web('POST', '/api/oauth/approve', { id: requestId });
  const cb = new URL(ok.body.redirect);
  assert.equal(cb.searchParams.get('state'), 'xyz');
  const code = cb.searchParams.get('code');
  const tokenReq = (params) => fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const badPkce = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43), client_id: reg.client_id });
  assert.equal(badPkce.status, 400);
  // The code was consumed by the failed attempt; go through consent again.
  const go2 = await fetch(authz, { redirect: 'manual' });
  const id2 = new URL(go2.headers.get('location')).searchParams.get('request');
  const code2 = new URL((await web('POST', '/api/oauth/approve', { id: id2 })).body.redirect).searchParams.get('code');
  const tok = await tokenReq({ grant_type: 'authorization_code', code: code2, code_verifier: verifier, client_id: reg.client_id, redirect_uri: 'https://chatgpt.example/callback' });
  assert.equal(tok.status, 200, JSON.stringify(tok.body));
  assert.equal(tok.body.scope, 'read act');
  const c = await mcpClient(tok.body.access_token);
  const names = (await c.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes('act') && !names.includes('run_js'));
  await c.close();
  const r1 = await tokenReq({ grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: reg.client_id });
  assert.equal(r1.status, 200);
  const reuse = await tokenReq({ grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: reg.client_id });
  assert.equal(reuse.status, 400, 'reusing a rotated refresh token is refused');
  const r2 = await tokenReq({ grant_type: 'refresh_token', refresh_token: r1.body.refresh_token, client_id: reg.client_id });
  assert.equal(r2.status, 400, 'and the whole grant is revoked');
  assert.ok(sentForTests.some((m) => /token was reused/.test(m.subject)));
});

test('panic revokes every token and disconnects the browser', async () => {
  const closed = new Promise((r) => fakeBrowser.on('close', r));
  const p = await web('POST', '/api/panic', {});
  assert.equal(p.status, 200);
  await closed;
  assert.equal((await web('GET', '/api/tokens')).body.tokens.length, 0);
  const c = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${agentSecret}`, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(c.status, 401);
  const sessions = (await web('GET', '/api/sessions')).body.sessions;
  assert.equal(sessions.length, 1);
  assert.ok(sessions[0].current);
});

test('deleting the account removes it and everything stored for it', async () => {
  assert.equal((await web('DELETE', '/api/account', { confirm: 'someone@example.com' })).status, 400, 'the email must match');
  const d = await web('DELETE', '/api/account', { confirm: 'Owner@Example.com' });
  assert.equal(d.status, 200);
  assert.equal((await web('GET', '/api/me')).status, 401, 'the session went with it');
  for (const table of ['sessions', 'tokens', 'mods', 'events', 'known_ips', 'oauth_grants']) {
    assert.equal(app.h.get(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, user.id).n, 0, `${table} is empty`);
  }
  const again = await signIn(web, 'owner@example.com');
  assert.notEqual(again.id, user.id, 'signing in again starts a new account');
});

test.after(() => app.server.close());
