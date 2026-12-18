// Server-side analytics (analytics.js) against a fake PostHog: batching, the opt-out, what props may
// hold, failures, and the events the API sends end to end. Nothing here reaches the real PostHog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

process.env.BD_DEV = '1';
process.env.WEB_URL = 'http://localhost:5197';

const { createAnalytics, useAnalytics, capture } = await import('../src/analytics.js');
const { createApp } = await import('../src/main.js');
const { MIGRATIONS, helpers, openDb } = await import('../src/db.js');
const { sentForTests } = await import('../src/email.js');
const { config } = await import('../src/config.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const HOST = 'http://posthog.test';
const WEB = 'http://localhost:5197';
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// The stand-in for PostHog's /batch/ endpoint: records every request.
function fakePostHog() {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response('{"status":"Ok"}', { status: 200 });
  };
  return { calls, fetch, events: () => calls.flatMap((c) => c.body.batch) };
}

// A database with one account that shares analytics and one that doesn't.
const h = helpers(openDb(':memory:'));
h.run("INSERT INTO users (id, email, created_at) VALUES ('usr_on', 'on@example.com', 1)");
h.run("INSERT INTO users (id, email, created_at, share_analytics) VALUES ('usr_off', 'off@example.com', 1, 0)");

test('the migration adds share_analytics, on for new accounts and for existing ones', () => {
  assert.equal(h.get("SELECT share_analytics FROM users WHERE id = 'usr_on'").share_analytics, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-analytics-'));
  try {
    const file = path.join(dir, 'old.db');
    const old = new DatabaseSync(file);
    for (const sql of MIGRATIONS.slice(0, 3)) old.exec(sql);
    old.exec('CREATE TABLE migrations (n INTEGER PRIMARY KEY, at INTEGER NOT NULL); INSERT INTO migrations VALUES (1, 0), (2, 0), (3, 0);');
    old.exec("INSERT INTO users (id, email, created_at) VALUES ('usr_1', 'a@example.com', 0)");
    old.close();
    const db = openDb(file);
    assert.equal(db.prepare("SELECT share_analytics FROM users WHERE id = 'usr_1'").get().share_analytics, 1);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('off without a key: nothing is queued or sent', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: '', host: HOST, fetch: ph.fetch, batchSize: 1 });
  assert.equal(a.enabled, false);
  a.capture('usr_on', 'signed_in', { method: 'code' });
  await a.stop();
  assert.equal(ph.calls.length, 0);
});

test('under node --test the app\'s own instance is off even with POSTHOG_KEY set', async () => {
  const saved = { ...config.posthog };
  Object.assign(config.posthog, { key: 'phc_from_the_shell', host: 'http://127.0.0.1:9' }); // the discard port, in case
  try {
    const plain = createApp({ dbFile: ':memory:' });
    assert.equal(plain.analytics.enabled, false);
    await plain.analytics.stop();
  } finally {
    Object.assign(config.posthog, saved);
  }
});

test('events are batched into one POST to /batch/ with the key, $lib, no GeoIP and person properties', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, flushMs: 60_000 });
  a.capture('usr_on', 'signed_up', { method: 'code' }, { set: { email: 'on@example.com' }, setOnce: { signed_up_at: '2026-01-01T00:00:00.000Z' } });
  a.capture('usr_on', 'signed_in', { method: 'code' });
  a.capture('usr_on', 'mod_saved', { domain: 'example.com' });
  assert.equal(ph.calls.length, 0, 'queued until a flush');
  await a.flush();
  assert.equal(ph.calls.length, 1);
  const [call] = ph.calls;
  assert.equal(call.url, `${HOST}/batch/`);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['content-type'], 'application/json');
  assert.ok(call.init.signal instanceof AbortSignal);
  assert.equal(call.body.api_key, 'phc_test');
  assert.deepEqual(call.body.batch.map((e) => e.event), ['signed_up', 'signed_in', 'mod_saved']);
  const [up, inn] = call.body.batch;
  assert.equal(up.distinct_id, 'usr_on');
  assert.match(up.uuid, /^[0-9a-f-]{36}$/);
  assert.ok(!Number.isNaN(Date.parse(up.timestamp)));
  assert.deepEqual(up.properties, {
    method: 'code', $lib: 'beedazzle-server', $geoip_disable: true,
    $set: { email: 'on@example.com' }, $set_once: { signed_up_at: '2026-01-01T00:00:00.000Z' },
  });
  assert.deepEqual(inn.properties, { method: 'code', $lib: 'beedazzle-server', $geoip_disable: true });
  await a.flush();
  assert.equal(ph.calls.length, 1, 'an empty queue sends nothing');
  await a.stop();
});

test('a full batch goes out at once, and the timer sends the rest', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, batchSize: 3, flushMs: 50 });
  for (let i = 0; i < 3; i++) a.capture('usr_on', 'mcp_tool_called', { tool: 'get_page', ok: true, ms: i });
  assert.equal(ph.calls.length, 1, 'sent as soon as the batch is full');
  a.capture('usr_on', 'mod_saved', { domain: 'example.com' });
  await tick(150);
  assert.equal(ph.calls.length, 2);
  assert.deepEqual(ph.calls[1].body.batch.map((e) => e.event), ['mod_saved']);
  await a.stop();
});

test('accounts that opted out, unknown accounts and missing ids are skipped', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, flushMs: 60_000 });
  a.capture('usr_off', 'signed_in', { method: 'code' });
  a.capture('usr_nobody', 'signed_in', { method: 'code' });
  a.capture(null, 'signed_in', { method: 'code' });
  a.capture('', 'signed_in', { method: 'code' });
  await a.stop();
  assert.equal(ph.calls.length, 0);
});

test('props keep only strings (clipped), numbers, booleans, null and lists of strings', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, flushMs: 60_000 });
  a.capture('usr_on', 'x_happened', {
    long: 'y'.repeat(500), n: 3, b: false, z: null, list: ['read', 'z'.repeat(300)],
    obj: { secret: 'bd_agent_x' }, mixed: ['a', 1], fn: () => 1, nan: NaN, undef: undefined, big: 10n, date: new Date(),
  }, { set: { email: null, nested: { a: 1 } } });
  await a.stop();
  const p = ph.events()[0].properties;
  assert.equal(p.long.length, 200);
  assert.deepEqual(p.list, ['read', 'z'.repeat(200)]);
  assert.equal(p.n, 3);
  assert.equal(p.b, false);
  assert.equal(p.z, null);
  for (const k of ['obj', 'mixed', 'fn', 'nan', 'undef', 'big', 'date']) assert.ok(!(k in p), `${k} dropped`);
  assert.deepEqual(p.$set, { email: null });
  assert.ok(!JSON.stringify(ph.calls).includes('bd_agent_x'));
});

test('a failing, erroring or hanging PostHog never throws, flush resolves, and warnings are rare and bare', async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  try {
    let tries = 0;
    const rejecting = createAnalytics({ h, key: 'phc_secret_key', host: HOST, flushMs: 60_000, fetch: async () => { tries++; throw new TypeError('fetch failed'); } });
    rejecting.capture('usr_on', 'signed_in', { method: 'code' }, { set: { email: 'on@example.com' } });
    await rejecting.flush();
    rejecting.capture('usr_on', 'signed_in', { method: 'code' });
    await rejecting.flush();
    assert.equal(tries, 2);
    assert.equal(warnings.length, 1, 'one warning a minute at most');
    assert.ok(!/phc_secret_key|on@example\.com|signed_in/.test(warnings[0]), 'never the payload');

    const erroring = createAnalytics({ h, key: 'phc_test', host: HOST, flushMs: 60_000, fetch: async () => new Response('no', { status: 500 }) });
    erroring.capture('usr_on', 'signed_in', {});
    await erroring.flush();

    // Honours the abort signal, as the real fetch does.
    const hanging = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    const slow = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: hanging, flushMs: 60_000, timeoutMs: 100 });
    slow.capture('usr_on', 'signed_in', {});
    const t0 = Date.now();
    await slow.stop();
    assert.ok(Date.now() - t0 < 1000, 'gave up at the timeout');

    const throwingDb = createAnalytics({ h: { get: () => { throw new Error('database is closed'); } }, key: 'phc_test', host: HOST, fetch: async () => assert.fail('nothing to send') });
    assert.doesNotThrow(() => throwingDb.capture('usr_on', 'signed_in', {}));
    await throwingDb.stop();
  } finally {
    console.warn = warn;
  }
});

test('the queue keeps the newest events up to its cap', async () => {
  const ph = fakePostHog();
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, maxQueue: 5, batchSize: 100, flushMs: 60_000 });
  for (let i = 0; i < 8; i++) a.capture('usr_on', 'mcp_tool_called', { ms: i });
  await a.stop();
  assert.deepEqual(ph.events().map((e) => e.properties.ms), [3, 4, 5, 6, 7]);
});

test('one request at a time: a flush during one waits, then sends what is left', async () => {
  const calls = [];
  let release;
  const fetch = (url, init) => {
    calls.push(JSON.parse(init.body).batch.map((e) => e.properties.ms));
    return calls.length === 1 ? new Promise((r) => (release = () => r(new Response('{}')))) : Promise.resolve(new Response('{}'));
  };
  const a = createAnalytics({ h, key: 'phc_test', host: HOST, fetch, batchSize: 2, flushMs: 60_000 });
  a.capture('usr_on', 'e', { ms: 1 });
  const first = a.flush();
  for (let i = 2; i <= 5; i++) a.capture('usr_on', 'e', { ms: i }); // the batch fills while the first request hangs
  const second = a.flush();
  await tick();
  assert.equal(calls.length, 1, 'still one request in flight');
  release();
  await Promise.all([first, second]);
  await a.stop();
  assert.deepEqual(calls, [[1], [2, 3, 4, 5]]);
});

test('the module-level capture goes to the registered instance, and does nothing without one', async () => {
  useAnalytics(null);
  assert.doesNotThrow(() => capture('usr_on', 'signed_in', {}));
  const ph = fakePostHog();
  const a = useAnalytics(createAnalytics({ h, key: 'phc_test', host: HOST, fetch: ph.fetch, flushMs: 60_000 }));
  capture('usr_on', 'signed_in', { method: 'google' });
  await a.stop();
  assert.equal(ph.events()[0].properties.method, 'google');
  useAnalytics(null);
});

// ---- end to end: the real API with its analytics pointed at the fake ----
let BASE;

function client(ip) {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: WEB, ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

async function signIn(api, email) {
  assert.equal((await api('POST', '/api/auth/start', { email })).status, 200);
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const r = await api('POST', '/api/auth/verify', { email, code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.user;
}

async function callTool(secret, name, args) {
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${secret}`, 'x-real-ip': '198.51.100.40' } } }));
  const r = await c.callTool({ name, arguments: args });
  await c.close();
  return r;
}

test('end to end: sign-up, sign-in, a token, a linked browser, a tool call, the opt-out and deleting the account', async (t) => {
  // Created here, so it is the instance the module-level capture() goes to.
  const ph = fakePostHog();
  const app = createApp({ dbFile: ':memory:', analytics: (appH) => createAnalytics({ h: appH, key: 'phc_test', host: HOST, fetch: ph.fetch, flushMs: 60_000 }) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    await app.analytics.stop();
    app.server.close();
  });

  const web = client('198.51.100.40');
  const user = await signIn(web, 'owner@example.com');
  const me = await web('GET', '/api/me');
  assert.equal(me.body.settings.share_analytics, true, 'on for a new account');

  const tok = await web('POST', '/api/tokens', { name: 'Claude Code', scopes: ['read', 'act'] });
  assert.equal(tok.status, 200);

  // A browser linked from another address: browser_linked, and the alert email that goes with it.
  const start = await (await fetch(`${BASE}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7' }, body: JSON.stringify({ browser_name: 'Chrome on Linux' }) })).json();
  assert.equal((await web('POST', '/api/device/approve', { user_code: start.user_code })).status, 200);
  await tick();

  // No browser is connected, so the call fails, and is counted as one that failed.
  const r = await callTool(tok.body.secret, 'get_page', { mode: 'text' });
  assert.ok(r.isError);

  await signIn(client('198.51.100.40'), 'owner@example.com');
  await app.analytics.flush();

  const events = ph.events();
  assert.deepEqual(events.map((e) => e.event), ['signed_up', 'signed_in', 'agent_token_created', 'browser_linked', 'security_alert_sent', 'mcp_tool_called', 'signed_in']);
  assert.ok(events.every((e) => e.distinct_id === user.id && /^usr_/.test(e.distinct_id)));
  assert.ok(ph.calls.every((c) => c.url === `${HOST}/batch/` && c.body.api_key === 'phc_test'));
  const [up, first, token, linked, alerted, tool, again] = events;
  assert.equal(up.properties.method, 'code');
  assert.deepEqual(up.properties.$set, { email: 'owner@example.com' });
  assert.equal(up.properties.$set_once.signed_up_at, new Date(user.created_at).toISOString());
  assert.deepEqual(first.properties.$set, { email: 'owner@example.com', last_sign_in_method: 'code' });
  assert.deepEqual(token.properties.scopes, ['read', 'act']);
  assert.equal(token.properties.scope_count, 2);
  assert.equal(linked.properties.$lib, 'beedazzle-server');
  assert.equal(alerted.properties.kind, 'browser_linked');
  assert.deepEqual({ ...tool.properties, ms: 0 }, { tool: 'get_page', ok: false, ms: 0, via: 'agent', $lib: 'beedazzle-server', $geoip_disable: true });
  assert.equal(typeof tool.properties.ms, 'number');
  assert.equal(again.properties.method, 'code', 'signing in again is not a sign-up');

  // Nothing sent holds an address, a secret or a tool's arguments.
  const sent = JSON.stringify(ph.calls.map((c) => c.body));
  for (const bad of ['198.51.100.40', '203.0.113.7', '127.0.0.1', tok.body.secret, 'bd_agent_', 'bd_browser_', 'ses_', '"mode"', 'Claude Code', 'Chrome on Linux']) {
    assert.ok(!sent.includes(bad), `no ${bad} in what was sent`);
  }

  // Turning analytics off: one last $set removes the email from the person, then nothing more is sent.
  const before = ph.events().length;
  const off = await web('PATCH', '/api/settings', { share_analytics: false });
  assert.equal(off.body.settings.share_analytics, false);
  assert.equal((await web('GET', '/api/me')).body.settings.share_analytics, false);
  await app.analytics.flush();
  assert.equal(ph.events().length, before + 1);
  const cleared = ph.events().at(-1);
  assert.equal(cleared.event, '$set');
  assert.equal(cleared.distinct_id, user.id);
  assert.deepEqual(cleared.properties.$set, { email: null });
  await web('PATCH', '/api/settings', { share_analytics: false });
  await callTool(tok.body.secret, 'get_page', { mode: 'text' });
  await web('POST', '/api/tokens', { name: 'Another' });
  await app.analytics.flush();
  assert.equal(ph.events().length, before + 1, 'nothing about an account that opted out');

  // Back on, then deleting the account clears the email on the PostHog person, without waiting for a flush.
  assert.equal((await web('PATCH', '/api/settings', { share_analytics: true })).body.settings.share_analytics, true);
  assert.equal((await web('DELETE', '/api/account', { confirm: 'owner@example.com' })).status, 200);
  await tick();
  const last = ph.events().at(-1);
  assert.equal(last.event, 'account_deleted');
  assert.equal(last.distinct_id, user.id);
  assert.deepEqual(last.properties.$set, { email: null });
});
