// The desktop app: linking it with the device flow, what its token can't do, and the dictation
// relay against a fake Deepgram. Run with `npm test` in server/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket, { WebSocketServer } from 'ws';

process.env.BD_DEV = '1';
process.env.WEB_URL = 'http://localhost:5197';
process.env.DEEPGRAM_API_KEY = 'test-deepgram-key';

// Nothing about audio or transcripts may reach the server's log: capture it all and check at the end.
const logged = [];
for (const k of ['log', 'warn', 'error', 'info']) {
  const orig = console[k];
  console[k] = (...a) => {
    logged.push(a.map(String).join(' '));
    if (k !== 'log') orig(...a);
  };
}

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config, LIMITS } = await import('../src/config.js');
const { MIGRATIONS, openDb } = await import('../src/db.js');

// ---- a fake Deepgram: checks the key, records what arrives, answers like the real one ----
const dg = { conns: [], onAudio: null };
const fakeDeepgram = new WebSocketServer({
  port: 0,
  host: '127.0.0.1',
  verifyClient: (info, cb) => (info.req.headers.authorization === 'Token test-deepgram-key' ? cb(true) : cb(false, 401, 'Unauthorized')),
});
await new Promise((r) => fakeDeepgram.on('listening', r));
config.deepgramUrl = `ws://127.0.0.1:${fakeDeepgram.address().port}/v1/listen`;

const results = (transcript, extra = {}) => ({
  type: 'Results', channel_index: [0, 1], duration: 1.0, start: 0.0, is_final: false, speech_final: false,
  channel: { alternatives: [{ transcript, confidence: 0.98, words: [{ word: 'x', start: 0, end: 1, confidence: 0.9 }] }] },
  metadata: { request_id: 'req-1', model_info: { name: 'nova-3' } }, from_finalize: false, ...extra,
});

fakeDeepgram.on('connection', (ws, req) => {
  const c = { ws, url: new URL(req.url, 'http://x'), headers: req.headers, frames: [], texts: [], closed: false };
  dg.conns.push(c);
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      c.frames.push(Buffer.from(data));
      dg.onAudio?.(c, data);
      return;
    }
    const m = JSON.parse(String(data));
    c.texts.push(m);
    if (m.type === 'CloseStream') {
      ws.send(JSON.stringify(results('the final words', { start: 1.0, duration: 1.5, is_final: true, speech_final: true })));
      ws.send(JSON.stringify({ type: 'Metadata', transaction_key: 'deprecated', request_id: 'req-1', sha256: 'x', created: 'now', duration: 2.5, channels: 1 }));
      ws.close(1000);
    }
  });
  ws.on('close', () => (c.closed = true));
});

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
const PORT = app.server.address().port;
const BASE = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5197';

function client(ip = '198.51.100.10') {
  let cookie = '';
  return async (method, p, body, extra = {}) => {
    const res = await fetch(BASE + p, {
      method,
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: WEB, ...(cookie ? { cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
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
  await api('POST', '/api/auth/start', { email });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const r = await api('POST', '/api/auth/verify', { email, code });
  assert.equal(r.status, 200);
  return r.body.user;
}

const post = (p, body, ip = '198.51.100.40') =>
  fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

async function link(web, startBody) {
  const start = await post('/v1/device/start', startBody);
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.equal((await web('POST', '/api/device/approve', { user_code: start.body.user_code })).status, 200);
  const done = await post('/v1/device/poll', { device_code: start.body.device_code });
  assert.equal(done.body.status, 'approved');
  return done.body;
}

// A dictation client like the desktop app's: Node `ws` with the token in a header.
// A browser's (the extension's) passes `ticket` instead, with no token.
function dictate(token, { language, ticket, ip = '198.51.100.40' } = {}) {
  const query = new URLSearchParams({ ...(language ? { language } : {}), ...(ticket ? { ticket } : {}) }).toString();
  const url = `ws://127.0.0.1:${PORT}/v1/dictation${query ? `?${query}` : ''}`;
  const ws = new WebSocket(url, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-real-ip': ip } });
  const messages = [];
  ws.on('message', (d) => messages.push(JSON.parse(String(d))));
  ws.on('error', () => {});
  const opened = new Promise((resolve) => {
    ws.on('open', () => resolve({ status: 101 }));
    ws.on('unexpected-response', (req, res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        resolve({ status: res.statusCode, body: JSON.parse(body), headers: res.headers });
        ws.terminate();
      });
    });
  });
  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  const until = async (pred, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = pred(messages);
      if (v) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out; got ${JSON.stringify(messages)}`);
  };
  const waitFor = (type) => until((m) => m.find((x) => x.type === type));
  return { ws, messages, opened, closed, until, waitFor, audio: (n = 2000, fill = 1) => ws.send(Buffer.alloc(n, fill)), json: (o) => ws.send(JSON.stringify(o)) };
}

const lastDg = () => dg.conns.at(-1);
const waitDg = async (count, ms = 3000) => {
  const end = Date.now() + ms;
  while (dg.conns.length < count && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.equal(dg.conns.length, count, 'Deepgram connections');
  return lastDg();
};
const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms));

const web = client();
let user;
let desktop; // { token, desktop_id }
let browserToken;
let agentSecret;

test('the desktop app links with the device flow and gets a dictation-only token, once', async () => {
  user = await signIn(web, 'desk@example.com');
  assert.equal((await post('/v1/device/start', { client: 'toaster', name: 'x' })).status, 400, 'unknown clients are refused');

  const start = await post('/v1/device/start', { client: 'desktop', name: 'BeeDazzle on Linux' });
  assert.equal(start.status, 200);
  assert.match(start.body.user_code, /^[A-Z]{4}-[A-Z]{4}$/);
  assert.equal(start.body.verification_uri, `${WEB}/link?code=${start.body.user_code}`);
  assert.equal(start.body.interval, 3);
  assert.equal(start.body.expires_in, 900);
  const poll = () => post('/v1/device/poll', { device_code: start.body.device_code });
  assert.deepEqual((await poll()).body, { status: 'pending' });

  const desc = await web('GET', `/api/device/${start.body.user_code}`);
  assert.equal(desc.body.client, 'desktop');
  assert.equal(desc.body.name, 'BeeDazzle on Linux');
  assert.equal(desc.body.ip, '198.51.100.40');

  const mails = sentForTests.length;
  assert.equal((await web('POST', '/api/device/approve', { user_code: start.body.user_code })).status, 200);
  const done = (await poll()).body;
  assert.equal(done.status, 'approved');
  assert.match(done.token, /^bd_desktop_[A-Za-z0-9]{40}$/);
  assert.match(done.desktop_id, /^dsk_/);
  assert.equal(done.browser_id, undefined);
  desktop = done;
  assert.deepEqual((await poll()).body, { status: 'expired' }, 'handed out once');
  assert.equal((await post('/v1/device/poll', { device_code: 'bd_device_nope' })).status, 404);

  const row = app.h.get('SELECT * FROM tokens WHERE id = ?', done.desktop_id);
  assert.equal(row.kind, 'desktop');
  assert.notEqual(row.token_hash, done.token, 'stored hashed');
  assert.equal(row.prefix, done.token.slice(0, 15));
  assert.deepEqual(JSON.parse(row.scopes), ['dictation']);

  await settle(20);
  const alert = sentForTests.slice(mails).find((m) => /A computer signed in to your BeeDazzle account/.test(m.subject));
  assert.ok(alert, 'the owner is emailed');
  assert.match(alert.text, /add, edit and delete your changes, which run in every browser signed in to your account, use dictation and BeeDazzle AI, and install mods you pick on beedazzle\.app\/mods\. If this wasn't you, sign it out in Security/);

  const list = (await web('GET', '/api/desktops')).body;
  assert.equal(list.desktops.length, 1);
  assert.equal(list.desktops[0].name, 'BeeDazzle on Linux');
  assert.equal(list.desktops[0].dictating, false);
  assert.equal(list.dictation.limit_seconds, LIMITS.dictationDailyMinutes * 60);
  assert.equal((await web('GET', '/api/tokens')).body.tokens.length, 0, 'not an agent token');
  assert.equal((await web('GET', '/api/browsers')).body.browsers.length, 0, 'not a browser');
  const setup = (await web('GET', '/api/setup')).body;
  assert.equal(setup.extension.linked, false);
  // Signed in to the app: the dashboard stops sending this account to the checklist.
  assert.deepEqual(setup.app, { linked: true, name: 'BeeDazzle on Linux' });
  const acts = (await web('GET', '/api/activity?kind=desktop')).body.events.map((e) => e.action);
  assert.ok(acts.includes('desktop_linked'));

  // Denying works the same way.
  const s2 = await post('/v1/device/start', { client: 'desktop', name: 'BeeDazzle on Windows' });
  assert.equal((await web('POST', '/api/device/deny', { user_code: s2.body.user_code })).status, 200);
  assert.deepEqual((await post('/v1/device/poll', { device_code: s2.body.device_code })).body, { status: 'denied' });
  assert.ok((await web('GET', '/api/activity?kind=desktop')).body.events.some((e) => e.action === 'desktop_link_denied'));
});

test('the extension\'s link flow is unchanged', async () => {
  const start = await post('/v1/device/start', { browser_name: 'Chrome on Linux' });
  assert.equal((await web('GET', `/api/device/${start.body.user_code}`)).body.client, 'browser');
  await web('POST', '/api/device/approve', { user_code: start.body.user_code });
  const done = (await post('/v1/device/poll', { device_code: start.body.device_code })).body;
  assert.match(done.token, /^bd_browser_/);
  assert.match(done.browser_id, /^brw_/);
  browserToken = done.token;
  agentSecret = (await web('POST', '/api/tokens', { name: 'Agent' })).body.secret;
});

test('approving your own device from the same address sends no email, only a log entry', async () => {
  const home = client('198.51.100.70');
  await signIn(home, 'home@example.com');
  const mails = sentForTests.length;
  for (const c of ['desktop', 'browser']) {
    const start = await post('/v1/device/start', { client: c, name: `Same network ${c}` }, '198.51.100.70');
    assert.equal((await home('POST', '/api/device/approve', { user_code: start.body.user_code })).status, 200);
    assert.equal((await post('/v1/device/poll', { device_code: start.body.device_code }, '198.51.100.70')).body.status, 'approved');
  }
  await settle(20);
  assert.equal(sentForTests.slice(mails).filter((m) => /linked to your|sign-in was added to your/.test(m.subject)).length, 0);
  const acts = (await home('GET', '/api/activity')).body.events.map((e) => e.action);
  assert.ok(acts.includes('desktop_linked') && acts.includes('browser_linked'));
});

// The bug this came from: the panel asked for { client: 'desktop' }, the server ignored it and made a
// browser link ("Browser linked" on the website), and the panel, which only keeps a dictation token,
// threw the browser token away and said the code expired.
test('the extension\'s side panel signs in for dictation, not as a browser link', async () => {
  const other = client('198.51.100.60');
  await signIn(other, 'panel@example.com');
  const start = await post('/v1/device/start', { client: 'desktop', name: 'BeeDazzle in Chrome on Linux' }, '198.51.100.61');
  assert.equal(start.status, 200);
  const desc = (await other('GET', `/api/device/${start.body.user_code}`)).body;
  assert.equal(desc.client, 'desktop', 'the approval page is told it is a dictation sign-in');
  assert.equal(desc.name, 'BeeDazzle in Chrome on Linux');
  assert.equal((await other('POST', '/api/device/approve', { user_code: start.body.user_code })).status, 200);
  const done = (await post('/v1/device/poll', { device_code: start.body.device_code }, '198.51.100.61')).body;
  assert.equal(done.status, 'approved');
  assert.match(done.token, /^bd_desktop_[A-Za-z0-9]{40}$/, 'a dictation token, which the panel keeps');
  assert.match(done.desktop_id, /^dsk_/);
  assert.equal(done.browser_id, undefined);
  assert.equal((await other('GET', '/api/browsers')).body.browsers.length, 0, 'no browser was linked');
  assert.deepEqual((await other('GET', '/api/desktops')).body.desktops.map((d) => d.name), ['BeeDazzle in Chrome on Linux']);
  const acts = (await other('GET', '/api/activity')).body.events.map((e) => e.action);
  assert.ok(acts.includes('desktop_linked') && !acts.includes('browser_linked'));

  // What the panel does next: trade the token for a dictation ticket.
  const ticket = await fetch(`${BASE}/v1/dictation/ticket`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.61', authorization: `Bearer ${done.token}` }, body: '{}',
  });
  assert.equal(ticket.status, 200);
  assert.match((await ticket.json()).ticket, /^dtk_/);
});

test('a desktop token works nowhere but dictation', async () => {
  const mcp = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${desktop.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(mcp.status, 401, 'the MCP endpoint refuses it');

  const relay = new WebSocket(`ws://127.0.0.1:${PORT}/v1/browser`);
  const bye = new Promise((resolve) => {
    const got = [];
    relay.on('message', (d) => got.push(JSON.parse(String(d))));
    relay.on('close', (code) => resolve({ code, got }));
  });
  relay.on('open', () => relay.send(JSON.stringify({ type: 'hello', token: desktop.token, version: 'test' })));
  const r = await bye;
  assert.equal(r.code, 4004, 'the browser relay refuses it');
  assert.deepEqual(r.got, [{ type: 'bye', reason: 'unlinked' }]);

  assert.equal((await web('DELETE', `/api/tokens/${desktop.desktop_id}`)).status, 400, 'unlinked from its own list');
  assert.equal((await web('DELETE', `/api/browsers/${desktop.desktop_id}`)).status, 404);
});

test('GET /v1/me names the account of a browser or app token, for usage analytics', async () => {
  for (const token of [desktop.token, browserToken]) {
    const r = await fetch(`${BASE}/v1/me`, { headers: { authorization: `Bearer ${token}`, 'x-real-ip': '198.51.100.61' } });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.match(body.user_id, /^usr_/);
    assert.equal(body.share_analytics, true, 'on unless the account turned it off');
  }
  for (const token of [null, 'bd_desktop_wrong', agentSecret]) {
    const r = await fetch(`${BASE}/v1/me`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).code, 'unauthorized');
  }
});

test('dictation refuses anything but a desktop token, before upgrading', async () => {
  for (const [token, why] of [[null, 'no token'], ['bd_desktop_wrong', 'wrong token'], [agentSecret, 'agent token'], [browserToken, 'browser token']]) {
    const d = dictate(token);
    const r = await d.opened;
    assert.equal(r.status, 401, why);
    assert.equal(r.body.code, 'unauthorized');
    assert.match(r.headers['www-authenticate'], /Bearer/);
  }
  const plain = await fetch(`${BASE}/v1/dictation`);
  assert.equal(plain.status, 426);
  const lang = await dictate(desktop.token, { language: 'xx' }).opened;
  assert.equal(lang.status, 400);
  assert.equal(lang.body.code, 'bad_language');
  assert.equal(dg.conns.length, 0, 'Deepgram was never called');
});

test('without DEEPGRAM_API_KEY dictation answers 503', async () => {
  const key = config.deepgramKey;
  config.deepgramKey = '';
  try {
    const r = await dictate(desktop.token).opened;
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, { error: 'Dictation isn\'t set up on this server.', code: 'not_configured' });
  } finally {
    config.deepgramKey = key;
  }
});

test('audio goes to Deepgram with the server\'s key and results come back reduced', async () => {
  const d = dictate(desktop.token, { language: 'en' });
  assert.equal((await d.opened).status, 101);
  d.audio(3000, 7); // sent before Deepgram is open: buffered, then relayed in order
  const c = await waitDg(1);
  assert.equal(c.headers.authorization, 'Token test-deepgram-key');
  assert.deepEqual(Object.fromEntries(c.url.searchParams), {
    model: 'nova-3', language: 'en', smart_format: 'true', punctuate: 'true', interim_results: 'true',
    endpointing: '300', utterance_end_ms: '1000', vad_events: 'true',
  });
  assert.equal(c.url.pathname, '/v1/listen');
  assert.ok(!c.url.searchParams.has('encoding') && !c.url.searchParams.has('sample_rate'));
  assert.equal((await web('GET', '/api/desktops')).body.desktops[0].dictating, true);

  d.audio(4000, 9);
  d.json({ type: 'KeepAlive' });
  d.json({ type: 'Finalize' });
  d.json({ type: 'Configure', processors: [] });
  d.ws.send('not json');
  await settle();
  assert.deepEqual(c.frames.map((f) => [f.length, f[0]]), [[3000, 7], [4000, 9]], 'frames relayed as they came');
  assert.deepEqual(c.texts, [{ type: 'KeepAlive' }], 'only KeepAlive and CloseStream pass');

  c.ws.send(JSON.stringify({ type: 'SpeechStarted', channel: [0], timestamp: 0.4 }));
  c.ws.send(JSON.stringify(results('hello wor')));
  c.ws.send(JSON.stringify(results('hello world', { is_final: true, speech_final: true })));
  c.ws.send(JSON.stringify({ type: 'UtteranceEnd', channel: [0, 1], last_word_end: 1.2 }));
  await d.waitFor('UtteranceEnd');
  assert.deepEqual(d.messages, [
    { type: 'SpeechStarted', timestamp: 0.4 },
    { type: 'Results', transcript: 'hello wor', is_final: false, speech_final: false },
    { type: 'Results', transcript: 'hello world', is_final: true, speech_final: true },
    { type: 'UtteranceEnd', last_word_end: 1.2 },
  ]);

  d.json({ type: 'CloseStream' });
  const closed = await d.waitFor('Closed');
  assert.deepEqual(d.messages.slice(4, 5), [{ type: 'Results', transcript: 'the final words', is_final: true, speech_final: true }]);
  assert.ok(!d.messages.some((m) => m.type === 'Metadata'), 'Metadata stays on the server');
  assert.ok(closed.seconds >= 2.5, 'counts the audio Deepgram reports');
  assert.equal(await d.closed, 1000);
  assert.deepEqual(c.texts.at(-1), { type: 'CloseStream' });

  const events = (await web('GET', '/api/activity?kind=desktop')).body.events;
  const end = events.find((e) => e.action === 'dictation.end');
  assert.ok(events.some((e) => e.action === 'dictation.start' && e.detail.language === 'en'));
  assert.equal(end.detail.seconds, closed.seconds);
  assert.equal(end.detail.reason, 'done');
  assert.equal(end.actor.type, 'desktop');
  const usage = app.h.get('SELECT * FROM dictation_usage WHERE user_id = ?', user.id);
  assert.equal(usage.seconds, closed.seconds);
  assert.equal(usage.streams, 1);
});

test('one stream per account: the same app replaces its own, another computer waits', async () => {
  const second = await link(web, { client: 'desktop', name: 'BeeDazzle on Windows' });
  const a = dictate(desktop.token);
  assert.equal((await a.opened).status, 101);
  await waitDg(2);
  const b = await dictate(second.token).opened;
  assert.equal(b.status, 409);
  assert.equal(b.body.code, 'busy');

  const a2 = dictate(desktop.token);
  assert.equal((await a2.opened).status, 101);
  const err = await a.waitFor('Error');
  assert.equal(err.code, 'replaced');
  await a.waitFor('Closed');
  await a.closed;
  a2.json({ type: 'CloseStream' });
  await a2.waitFor('Closed');
  assert.equal(app.dictation.openStreams(), 0);
});

test('a browser asks for a one-time ticket first, and the checks come back as JSON', async () => {
  const ticketFor = (token, body = {}) => fetch(`${BASE}/v1/dictation/ticket`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.40', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  for (const [token, why] of [[null, 'no token'], [browserToken, 'browser token'], [agentSecret, 'agent token']]) {
    const r = await ticketFor(token);
    assert.equal(r.status, 401, why);
    assert.equal(r.body.code, 'unauthorized');
  }
  assert.equal((await ticketFor(desktop.token, { language: 'xx' })).body.code, 'bad_language');
  const before = dg.conns.length;

  const t = await ticketFor(desktop.token, { language: 'en' });
  assert.equal(t.status, 200);
  assert.match(t.body.ticket, /^dtk_/);
  assert.deepEqual([t.body.language, t.body.expires_in], ['en', 60]);
  const d = dictate(null, { ticket: t.body.ticket });
  assert.equal((await d.opened).status, 101);
  const c = await waitDg(before + 1);
  assert.equal(c.url.searchParams.get('language'), 'en', 'the ticket carries the language');
  d.json({ type: 'CloseStream' });
  await d.waitFor('Closed');
  await d.closed;
  const reused = await dictate(null, { ticket: t.body.ticket }).opened;
  assert.equal(reused.status, 401, 'a ticket opens one stream');

  const older = await ticketFor(desktop.token);
  const newer = await ticketFor(desktop.token);
  assert.equal((await dictate(null, { ticket: older.body.ticket }).opened).status, 401, 'a new ticket replaces the old one');
  assert.equal((await dictate(null, { ticket: 'dtk_madeup' }).opened).status, 401);
  const d2 = dictate(null, { ticket: newer.body.ticket });
  assert.equal((await d2.opened).status, 101);
  await waitDg(before + 2);
  d2.json({ type: 'CloseStream' });
  await d2.waitFor('Closed');
  await d2.closed;
});

test('streams close after 15 s without audio or KeepAlive', async () => {
  const idle = LIMITS.dictationIdleSeconds;
  LIMITS.dictationIdleSeconds = 0.4;
  try {
    const d = dictate(desktop.token);
    await d.opened;
    for (let i = 0; i < 3; i++) {
      await settle(200);
      d.json({ type: 'KeepAlive' }); // keeps it open past the idle time
    }
    assert.ok(!d.messages.length);
    const err = await d.waitFor('Error');
    assert.equal(err.code, 'idle');
    assert.match(err.message, /No audio/);
    await d.waitFor('Closed');
    assert.equal(await d.closed, 1000);
    // While the app was quiet the server kept Deepgram from timing out on its own.
    const keepAlives = lastDg().texts.filter((t) => t.type === 'KeepAlive').length;
    assert.ok(keepAlives > 3, `the server added KeepAlives of its own (${keepAlives})`);
  } finally {
    LIMITS.dictationIdleSeconds = idle;
  }
});

test('a stream stops at its time limit, by the clock or by the audio Deepgram reports', async () => {
  const minutes = LIMITS.dictationStreamMinutes;
  LIMITS.dictationStreamMinutes = 0.5 / 60;
  try {
    const d = dictate(desktop.token);
    await d.opened;
    d.audio();
    const err = await d.waitFor('Error');
    assert.equal(err.code, 'stream_limit');
    await d.waitFor('Closed');
  } finally {
    LIMITS.dictationStreamMinutes = minutes;
  }

  // Audio sent faster than real time is counted as Deepgram measures it.
  dg.onAudio = (c) => c.ws.send(JSON.stringify(results('zebra crossing', { start: 0, duration: LIMITS.dictationStreamMinutes * 60 + 1, is_final: true })));
  try {
    const d = dictate(desktop.token);
    await d.opened;
    d.audio();
    const err = await d.waitFor('Error');
    assert.equal(err.code, 'stream_limit');
    const closed = await d.waitFor('Closed');
    assert.ok(closed.seconds >= LIMITS.dictationStreamMinutes * 60 + 1);
  } finally {
    dg.onAudio = null;
  }
});

test('the daily limit refuses new streams and cuts one short', async () => {
  const used = app.h.get('SELECT seconds FROM dictation_usage WHERE user_id = ?', user.id).seconds;
  const daily = LIMITS.dictationDailyMinutes;
  try {
    LIMITS.dictationDailyMinutes = used / 60;
    const r = await dictate(desktop.token).opened;
    assert.equal(r.status, 429);
    assert.equal(r.body.code, 'daily_limit');

    LIMITS.dictationDailyMinutes = (used + 1.2) / 60; // streams need at least a second left
    const d = dictate(desktop.token);
    assert.equal((await d.opened).status, 101);
    d.audio();
    assert.equal((await d.waitFor('Error')).code, 'daily_limit');
    await d.waitFor('Closed');
  } finally {
    LIMITS.dictationDailyMinutes = daily;
  }
});

test('oversized frames and audio faster than real time are cut off', async () => {
  const big = dictate(desktop.token);
  await big.opened;
  big.audio(LIMITS.dictationMaxFrameBytes + 1);
  assert.equal(await big.closed, 1009);

  const rate = LIMITS.dictationBytesPerSecond;
  LIMITS.dictationBytesPerSecond = 1000;
  try {
    const d = dictate(desktop.token);
    await d.opened;
    d.audio(8000);
    d.audio(8000);
    assert.equal((await d.waitFor('Error')).code, 'too_fast');
    await d.waitFor('Closed');
  } finally {
    LIMITS.dictationBytesPerSecond = rate;
  }
});

test('Deepgram trouble reaches the app in plain words', async () => {
  const key = config.deepgramKey;
  config.deepgramKey = 'a-wrong-key';
  try {
    const d = dictate(desktop.token);
    await d.opened;
    d.audio();
    const err = await d.waitFor('Error');
    assert.equal(err.code, 'upstream_refused');
    assert.doesNotMatch(err.message, /401|Unexpected/);
    await d.waitFor('Closed');
  } finally {
    config.deepgramKey = key;
  }

  dg.onAudio = (c) => c.ws.close(1008, 'DATA-0000');
  try {
    const d = dictate(desktop.token);
    await d.opened;
    d.audio();
    assert.equal((await d.waitFor('Error')).code, 'bad_audio');
    await d.waitFor('Closed');
  } finally {
    dg.onAudio = null;
  }
});

test('unlinking a computer stops its stream and kills its token', async () => {
  const d = dictate(desktop.token);
  await d.opened;
  d.audio();
  await settle();
  assert.equal((await web('DELETE', `/api/desktops/${desktop.desktop_id}`)).status, 200);
  assert.equal((await d.waitFor('Error')).code, 'unlinked');
  await d.waitFor('Closed');
  assert.equal((await dictate(desktop.token).opened).status, 401);
  assert.ok((await web('GET', '/api/activity?kind=desktop')).body.events.some((e) => e.action === 'desktop_unlinked'));
  assert.equal((await web('GET', '/api/desktops')).body.desktops.length, 1, 'the other computer stays');
});

test('panic unlinks computers too', async () => {
  assert.equal((await web('POST', '/api/panic', {})).status, 200);
  assert.equal((await web('GET', '/api/desktops')).body.desktops.length, 0);
});

test('the server never logged audio or transcripts', () => {
  const all = logged.join('\n');
  for (const s of ['hello wor', 'the final words', 'zebra crossing', 'test-deepgram-key', 'a-wrong-key']) assert.ok(!all.includes(s), s);
});

test('a database from before desktop tokens upgrades in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-migrate-'));
  const file = path.join(dir, 'old.db');
  try {
    const old = new DatabaseSync(file);
    // The production schema before this change: the first two migrations (the second is Google sign-in).
    assert.ok(MIGRATIONS.length >= 3);
    old.exec(MIGRATIONS[0]);
    old.exec(MIGRATIONS[1]);
    old.exec('CREATE TABLE migrations (n INTEGER PRIMARY KEY, at INTEGER NOT NULL); INSERT INTO migrations VALUES (1, 0), (2, 0);');
    old.exec("INSERT INTO users (id, email, created_at) VALUES ('usr_1', 'a@example.com', 0)");
    old.exec("INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, created_at) VALUES ('brw_1', 'usr_1', 'browser', 'Chrome', 'bd_browser_abcd', 'h1', 0)");
    old.exec("INSERT INTO device_codes (id, device_hash, user_code, browser_name, created_at, expires_at) VALUES ('dev_1', 'd1', 'ABCD-EFGH', 'Chrome', 0, 1)");
    old.close();
    const db = openDb(file);
    assert.equal(db.prepare('SELECT name FROM tokens WHERE id = ?').get('brw_1').name, 'Chrome');
    assert.equal(db.prepare('SELECT client FROM device_codes WHERE id = ?').get('dev_1').client, 'browser');
    db.exec("INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, created_at) VALUES ('dsk_1', 'usr_1', 'desktop', 'App', 'bd_desktop_abcd', 'h2', 0)");
    assert.throws(() => db.exec("INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, created_at) VALUES ('x_1', 'usr_1', 'robot', 'x', 'x', 'h3', 0)"));
    db.exec("DELETE FROM users WHERE id = 'usr_1'");
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tokens').get().n, 0, 'still cascades from users');
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.after(() => {
  app.server.close();
  fakeDeepgram.close();
});
