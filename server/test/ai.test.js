// BeeDazzle AI against a fake Bedrock (and fake Anthropic and OpenAI for own keys): the two
// endpoints, credits held and settled, the first N grants, refusals, own keys and their sealing.
// Nothing here reaches AWS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Everything the server logs, to check it never holds a prompt, an answer or a key.
const logged = [];
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...a) => {
    logged.push(a.map(String).join(' '));
    original(...a);
  };
}

const PORT = 18900 + Math.floor(Math.random() * 200);
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config, LIMITS } = await import('../src/config.js');
const { signV4, encodeEventMessage, readEventStream } = await import('../src/ai-bedrock.js');
const { seal, open, keysSecret } = await import('../src/ai-keys.js');
const { costMicros, modelById } = await import('../src/ai-models.js');
const { toConverse } = await import('../src/ai-openai.js');
const { newId, newSecret, sha256 } = await import('../src/util.js');
const { startFakeAi, GOOD_ANTHROPIC_KEY, GOOD_OPENAI_KEY } = await import('./fake-ai.js');

const AWS = { accessKeyId: 'AKIDTESTBEEDAZZLE', secretAccessKey: 'test/secret/not/a/real/one' };
const fake = await startFakeAi(AWS);
Object.assign(config.ai, {
  ...AWS, region: 'us-east-1', bedrockUrl: fake.url, anthropicUrl: fake.anthropicUrl, openaiUrl: fake.openaiUrl,
  keysSecret: crypto.randomBytes(32).toString('base64'), freeCreditUsd: 10, freeCreditAccounts: 100, dailyLimitUsd: 150,
});

// Usage analytics go to a stand-in for PostHog, to check what BeeDazzle AI tells it (and never tells it).
const { createAnalytics, flush } = await import('../src/analytics.js');
const posthog = [];
const app = createApp({
  dbFile: ':memory:',
  analytics: (db) => createAnalytics({ h: db, key: 'phc_test', host: 'http://posthog.test', flushMs: 60_000, fetch: async (url, init) => (posthog.push(...JSON.parse(init.body).batch), new Response('{}')) }),
});
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5197';
const { h } = app;

// An account with a linked browser, made straight in the database (the linking flow has its own tests).
function account(email, kind = 'browser') {
  const userId = newId('usr');
  h.run('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)', userId, email, Date.now());
  const secret = newSecret(kind === 'desktop' ? 'bd_desktop' : 'bd_browser');
  h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    newId(kind === 'desktop' ? 'dsk' : 'brw'), userId, kind, 'Test', secret.slice(0, 15), sha256(secret), kind === 'desktop' ? '["dictation"]' : '[]', Date.now());
  return { userId, secret };
}

const claudeBody = (extra = {}) => ({ model: 'claude-opus-5-5', max_tokens: 8000, stream: true, messages: [{ role: 'user', content: 'Hide the banner on this page.' }], ...extra });
const gptBody = (extra = {}) => ({ model: 'gpt-6.3-astra', stream: true, messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hello' }], ...extra });

async function claude(secret, body = claudeBody(), headers = {}) {
  const res = await fetch(`${BASE}/v1/ai/anthropic/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secret, 'anthropic-version': '2023-06-01', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, type: res.headers.get('content-type'), retry: res.headers.get('x-should-retry'), text: await res.text() };
}
async function gpt(secret, body = gptBody()) {
  const res = await fetch(`${BASE}/v1/ai/openai/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
}
const balance = async (secret) => (await fetch(`${BASE}/v1/ai/balance`, { headers: { authorization: `Bearer ${secret}` } })).json();
const sse = (text) => text.split('\n').filter((l) => l.startsWith('data: ') && !l.includes('[DONE]')).map((l) => JSON.parse(l.slice(6)));
const grantCount = () => h.get('SELECT COUNT(*) AS n FROM ai_grants').n;
const lastRow = (userId) => h.get('SELECT * FROM ai_usage WHERE user_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', userId);
LIMITS.aiRequestsPerMinute = 1000;

test('SigV4 matches the AWS test suite, and the event stream reads what it writes', async () => {
  const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
  const date = new Date('2015-08-30T12:36:00Z');
  const sign = (method, url) => signV4({ method, url, credentials, region: 'us-east-1', service: 'service', date }).authorization;
  assert.match(sign('GET', 'https://example.amazonaws.com/'), /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/);
  assert.match(sign('POST', 'https://example.amazonaws.com/'), /Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b$/);
  assert.match(sign('GET', 'https://example.amazonaws.com/?Param2=value2&Param1=value1'), /Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500$/);

  const msgs = Buffer.concat([encodeEventMessage({ ':event-type': 'chunk' }, '{"a":1}'), encodeEventMessage({ ':event-type': 'metadata' }, '{"b":2}')]);
  const got = [];
  for await (const m of readEventStream([msgs.subarray(0, 7), msgs.subarray(7, 40), msgs.subarray(40)])) got.push([m.headers[':event-type'], m.payload.toString()]);
  assert.deepEqual(got, [['chunk', '{"a":1}'], ['metadata', '{"b":2}']]);
  const bad = Buffer.from(msgs);
  bad[20] ^= 1;
  await assert.rejects(async () => {
    for await (const _ of readEventStream([bad])) { /* reading is the test */ }
  }, /checksum/);
});

test('own keys are sealed with AES-256-GCM and open only for the same account and provider', () => {
  const secret = keysSecret(crypto.randomBytes(32).toString('base64'));
  const sealed = seal(secret, 'usr_a', 'anthropic', GOOD_ANTHROPIC_KEY);
  assert.ok(sealed.startsWith('v1.') && !sealed.includes('goodgood'));
  assert.equal(open(secret, 'usr_a', 'anthropic', sealed), GOOD_ANTHROPIC_KEY);
  assert.throws(() => open(secret, 'usr_b', 'anthropic', sealed));
  assert.throws(() => open(secret, 'usr_a', 'openai', sealed));
  assert.throws(() => open(keysSecret(crypto.randomBytes(32).toString('base64')), 'usr_a', 'anthropic', sealed));
  assert.equal(keysSecret(crypto.randomBytes(16).toString('base64')), null);
});

test('only browser and desktop tokens get in', async () => {
  assert.equal((await claude('')).status, 401);
  assert.equal((await claude('bd_browser_nope')).status, 401);
  const r = await claude('bd_agent_0123456789012345678901234567890123456789');
  assert.equal(r.status, 403);
  assert.equal(JSON.parse(r.text).error.type, 'not_allowed');
  const pre = await fetch(`${BASE}/v1/ai/anthropic/v1/messages`, { method: 'OPTIONS', headers: { origin: 'chrome-extension://abc', 'access-control-request-headers': 'x-api-key, anthropic-version, x-stainless-os' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-headers'), 'x-api-key, anthropic-version, x-stainless-os');
});

test('Claude streams through Bedrock in Anthropic\'s format, and the credits pay what it cost', async () => {
  const { userId, secret } = account('claude@example.com');
  const before = await balance(secret);
  assert.equal(before.credits.granted, false);
  assert.equal(before.credits.spots_left, 100);
  assert.equal(before.available, true);

  fake.claude = { text: 'Done: the banner is hidden.', tool: { name: 'save_mod', input: { name: 'Hide banner', matches: ['https://example.com/*'], css: '.banner{display:none}' } }, usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 5000, cache_creation_input_tokens: 800 } };
  const r = await claude(secret, claudeBody({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', thinking: { type: 'adaptive' }, cache_control: { type: 'ephemeral' }, speed: 'fast' }), { 'anthropic-beta': 'server-side-fallback-2026-07-01,interleaved-thinking-2025-05-14' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.type, /text\/event-stream/);
  const events = r.text.split('\n').filter((l) => l.startsWith('event: ')).map((l) => l.slice(7));
  assert.deepEqual(events.slice(0, 2), ['message_start', 'content_block_start']);
  assert.equal(events.at(-1), 'message_stop');
  const data = sse(r.text);
  assert.equal(data[0].message.model, 'claude-opus-5-5');
  assert.equal(data.filter((e) => e.delta?.type === 'text_delta').map((e) => e.delta.text).join(''), 'Done: the banner is hidden.');
  assert.equal(JSON.parse(data.filter((e) => e.delta?.type === 'input_json_delta').map((e) => e.delta.partial_json).join('')).name, 'Hide banner');
  assert.ok(!r.text.includes('invocationMetrics'), 'Bedrock\'s own metrics stay on the server');

  const sent = fake.requests.at(-1);
  assert.equal(sent.path, '/model/us.anthropic.claude-opus-5-5/invoke-with-response-stream');
  assert.equal(sent.body.anthropic_version, 'bedrock-2023-05-31');
  assert.deepEqual(sent.body.anthropic_beta, ['interleaved-thinking-2025-05-14']);
  assert.equal(sent.body.model, undefined);
  assert.equal(sent.body.stream, undefined);
  assert.equal(sent.body.fallbacks, undefined);
  assert.equal(sent.body.speed, undefined);
  assert.deepEqual(sent.body.thinking, { type: 'adaptive' });
  assert.equal(sent.body.max_tokens, 8000);

  const row = lastRow(userId);
  const cost = costMicros(modelById('claude-opus-5-5'), { input: 1200, output: 300, cache_read: 5000, cache_write: 800 });
  assert.equal(cost, Math.ceil(1200 * 4.4 + 300 * 22 + 5000 * 0.22 + 800 * 5.5));
  assert.deepEqual([row.ok, row.via, row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_write_tokens, row.cost_micros, row.reserved_micros], [1, 'credits', 1200, 300, 5000, 800, cost, 0]);
  const after = await balance(secret);
  assert.equal(after.credits.granted, true);
  assert.equal(after.credits.used_usd, cost / 1e6);
  assert.equal(after.credits.left_usd, (10e6 - cost) / 1e6);
  assert.equal(after.requests, 1);
  assert.equal(after.credits.spots_left, 99);
  assert.ok(h.get("SELECT 1 FROM events WHERE user_id = ? AND action = 'ai_credits_granted'", userId));

  // Not streamed: the whole message, with our model id.
  const whole = await claude(secret, claudeBody({ stream: false }));
  assert.equal(whole.status, 200);
  assert.equal(JSON.parse(whole.text).model, 'claude-opus-5-5');
  assert.equal(fake.requests.at(-1).path, '/model/us.anthropic.claude-opus-5-5/invoke');

  // Bedrock's own tools are refused; unknown models too.
  assert.equal((await claude(secret, claudeBody({ tools: [{ type: 'web_search_20260209', name: 'web_search' }] }))).status, 400);
  assert.equal((await claude(secret, claudeBody({ model: 'claude-fable-5-1' }))).status, 400);
  fake.claude = { text: 'Hello from Claude.', tool: null, usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
});

test('GPT streams through Converse as Chat Completions, tool calls included', async () => {
  const { userId, secret } = account('gpt@example.com');
  fake.gpt = { text: 'Saving it.', tool: { name: 'save_mod', input: { name: 'Dark', matches: ['https://example.com/*'], css: 'body{background:#000}' } }, usage: { inputTokens: 900, outputTokens: 120, totalTokens: 1020 } };
  const body = gptBody({
    stream_options: { include_usage: true },
    tools: [{ type: 'function', function: { name: 'save_mod', description: 'Save a change', parameters: { type: 'object', properties: { name: { type: 'string' } } } } }],
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'text', text: 'Make it dark' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'query_page', arguments: '{"selector":"body"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '<body>' },
    ],
  });
  const r = await gpt(secret, body);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.text.trim().endsWith('data: [DONE]'));
  const chunks = sse(r.text);
  assert.equal(chunks.filter((c) => c.choices[0]?.delta?.content).map((c) => c.choices[0].delta.content).join(''), 'Saving it.');
  const calls = chunks.flatMap((c) => c.choices[0]?.delta?.tool_calls ?? []);
  assert.equal(calls[0].id, 'tooluse_fake1');
  assert.equal(calls[0].function.name, 'save_mod');
  assert.equal(JSON.parse(calls.map((c) => c.function.arguments).join('')).name, 'Dark');
  assert.equal(chunks.find((c) => c.choices[0]?.finish_reason)?.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(chunks.at(-1).usage, { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020, prompt_tokens_details: { cached_tokens: 0 } });

  const sent = fake.requests.at(-1);
  assert.equal(sent.path, '/model/us.openai.gpt-6.3-astra/converse-stream');
  assert.deepEqual(sent.body.system, [{ text: 'Be brief.' }]);
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(sent.body.messages[0].content[1], { image: { format: 'png', source: { bytes: 'iVBORw0KGgo=' } } });
  assert.deepEqual(sent.body.messages[1].content[0], { toolUse: { toolUseId: 'call_1', name: 'query_page', input: { selector: 'body' } } });
  assert.equal(sent.body.messages[2].content[0].toolResult.toolUseId, 'call_1');
  assert.equal(sent.body.toolConfig.tools[0].toolSpec.name, 'save_mod');
  assert.equal(sent.body.inferenceConfig.maxTokens, 32000, 'a request without max_tokens gets the default');
  const row = lastRow(userId);
  assert.equal(row.cost_micros, Math.ceil(900 * 8.8 + 120 * 44));

  // Whole answers too.
  const whole = JSON.parse((await gpt(secret, gptBody({ stream: false, model: 'gpt-6.2-sol' }))).text);
  assert.equal(whole.object, 'chat.completion');
  assert.equal(whole.choices[0].message.tool_calls[0].function.name, 'save_mod');
  assert.equal(fake.requests.at(-1).path, '/model/us.openai.gpt-6.2-sol/converse');
  const models = await (await fetch(`${BASE}/v1/ai/openai/v1/models`, { headers: { authorization: `Bearer ${secret}` } })).json();
  assert.deepEqual(models.data.map((m) => m.id), ['gpt-6.3-astra', 'gpt-6.2-sol']);
  fake.gpt = { text: 'Hello from GPT.', tool: null, usage: { inputTokens: 800, outputTokens: 100, totalTokens: 900 } };
});

test('Converse usage that counts cache reads inside inputTokens isn\'t charged twice', async () => {
  const { userId, secret } = account('cache@example.com');
  fake.gpt = { text: 'ok', tool: null, usage: { inputTokens: 1000, outputTokens: 10, totalTokens: 1010, cacheReadInputTokens: 600 } };
  await gpt(secret);
  const row = lastRow(userId);
  assert.deepEqual([row.input_tokens, row.cache_read_tokens], [400, 600]);
  fake.gpt = { text: 'ok', tool: null, usage: { inputTokens: 400, outputTokens: 10, totalTokens: 1010, cacheReadInputTokens: 600 } };
  await gpt(secret);
  assert.deepEqual([lastRow(userId).input_tokens, lastRow(userId).cache_read_tokens], [400, 600]);
  fake.gpt = { text: 'Hello from GPT.', tool: null, usage: { inputTokens: 800, outputTokens: 100, totalTokens: 900 } };
});

test('the last free grant goes to exactly one account, even when first requests arrive together', async () => {
  const given = grantCount();
  config.ai.freeCreditAccounts = given + 2; // two spots left
  try {
    const people = Array.from({ length: 5 }, (_, i) => account(`race${i}@example.com`));
    const results = await Promise.all(people.map((p, i) => (i % 2 ? gpt(p.secret) : claude(p.secret))));
    const ok = results.filter((r) => r.status === 200);
    const refused = results.filter((r) => r.status === 402);
    assert.equal(ok.length, 2);
    assert.equal(refused.length, 3);
    for (const r of refused) assert.match(r.text, /no_credits/);
    assert.equal(grantCount(), given + 2);
    const numbers = h.all('SELECT n FROM ai_grants ORDER BY n').map((g) => g.n);
    assert.deepEqual(numbers, numbers.map((_, i) => i + 1), 'grants are numbered 1..N with no gaps or repeats');

    // The 100th-style boundary: with one spot left, the next account gets it and the one after doesn't.
    config.ai.freeCreditAccounts = given + 3;
    const last = account('last@example.com');
    const late = account('late@example.com');
    assert.equal((await claude(last.secret)).status, 200);
    const no = await claude(late.secret);
    assert.equal(no.status, 402);
    assert.equal(JSON.parse(no.text).error.type, 'no_credits');
    assert.equal((await balance(late.secret)).credits.spots_left, 0);

    // Deleting an account keeps its grant counted, and the same email signing up again gets that grant back.
    h.run('DELETE FROM users WHERE id = ?', last.userId);
    assert.equal(grantCount(), given + 3);
    const again = account('last@example.com');
    assert.equal((await claude(again.secret)).status, 200);
    assert.equal(grantCount(), given + 3);
  } finally {
    config.ai.freeCreditAccounts = 100;
  }
});

test('requests running at once can\'t spend more than is left', async () => {
  const { userId, secret } = account('reserve@example.com');
  await claude(secret, claudeBody({ model: 'claude-haiku-5-5' })); // takes the grant
  // Leave $0.25: one Opus request with max_tokens 8000 holds about $0.18, so a second can't fit beside it.
  h.run('UPDATE ai_grants SET used_micros = micros - 250000 WHERE user_id = ?', userId);
  fake.delayMs = 300;
  try {
    const [a, b] = await Promise.all([claude(secret), claude(secret)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 402]);
    const refused = JSON.parse([a, b].find((r) => r.status === 402).text);
    assert.equal(refused.error.type, 'out_of_credits');
    assert.match(refused.error.message, /\$0\.0\d left/);
  } finally {
    fake.delayMs = 0;
  }
  assert.equal(h.get('SELECT COUNT(*) AS n FROM ai_usage WHERE settled_at IS NULL').n, 0, 'nothing is left held');

  // With $0.25 left, a request asking for 32,000 tokens gets the tokens the credits can pay for.
  h.run('UPDATE ai_grants SET used_micros = micros - 250000 WHERE user_id = ?', userId);
  assert.equal((await claude(secret, claudeBody({ max_tokens: 32000 }))).status, 200);
  const given = fake.requests.at(-1).body.max_tokens;
  assert.ok(given < 32000 && given >= LIMITS.aiMinOutputTokens, `max_tokens ${given}`);
});

test('at zero the request is refused before it reaches Bedrock, and it says what to do', async () => {
  const { userId, secret } = account('zero@example.com');
  await gpt(secret);
  h.run('UPDATE ai_grants SET used_micros = micros WHERE user_id = ?', userId);
  const calls = fake.requests.length;
  const r = await gpt(secret);
  assert.equal(r.status, 402);
  const body = JSON.parse(r.text);
  assert.equal(body.error.code, 'out_of_credits');
  assert.match(body.error.message, /own key/);
  assert.equal(fake.requests.length, calls);
  const b = await balance(secret);
  assert.equal(b.credits.left_usd, 0);
});

test('a day\'s ceiling for everyone, too many at once, and a server without AWS keys', async () => {
  const { secret } = account('limits@example.com');
  config.ai.dailyLimitUsd = 0.01;
  try {
    const r = await claude(secret);
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.text).error.type, 'daily_limit');
    assert.equal(r.retry, 'false', 'SDKs are told not to retry it');
  } finally {
    config.ai.dailyLimitUsd = 150;
  }

  fake.delayMs = 300;
  try {
    const results = await Promise.all(Array.from({ length: LIMITS.aiOpenRequests + 1 }, () => claude(secret, claudeBody({ model: 'claude-haiku-5-5' }))));
    assert.equal(results.filter((r) => r.status === 429).length, 1);
    assert.match(results.find((r) => r.status === 429).text, /too_many_streams/);
  } finally {
    fake.delayMs = 0;
  }

  const key = config.ai.accessKeyId;
  config.ai.accessKeyId = '';
  try {
    const r = await gpt(secret);
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.text).error.code, 'not_configured');
    assert.equal((await balance(secret)).available, false);
  } finally {
    config.ai.accessKeyId = key;
  }

  fake.failNext = { status: 429, type: 'ThrottlingException', message: 'Too many requests' };
  const busy = await claude(secret);
  assert.equal(busy.status, 429);
  assert.equal(JSON.parse(busy.text).error.type, 'upstream_busy');
  assert.equal(busy.retry, null, 'a busy Bedrock may be retried');
});

test('a stream cut off midway is settled with what it used', async () => {
  const { userId, secret } = account('cut@example.com');
  fake.cutNext = true;
  const r = await claude(secret);
  assert.equal(r.status, 200);
  const row = lastRow(userId);
  assert.equal(row.ok, 0);
  assert.equal(row.error, 'cut_off');
  assert.equal(row.input_tokens, 1000, 'message_start\'s input count is kept');
  assert.equal(row.reserved_micros, 0);
});

test('own keys: added on the dashboard, checked, sealed, used instead of credits, removed', async () => {
  const web = async (method, path, body, cookie = '') => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', origin: WEB, 'x-real-ip': '198.51.100.40', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  await web('POST', '/api/auth/start', { email: 'keys@example.com' });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === 'keys@example.com').at(-1).text)[1];
  const cookie = (await web('POST', '/api/auth/verify', { email: 'keys@example.com', code })).cookie;
  const userId = h.get("SELECT id FROM users WHERE email = 'keys@example.com'").id;
  const secret = newSecret('bd_desktop');
  h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, 'desktop', 'Panel', 'bd_desktop_x', ?, '["dictation"]', ?)`, newId('dsk'), userId, sha256(secret), Date.now());

  assert.equal((await web('GET', '/api/ai/balance')).status, 401);
  const empty = await web('GET', '/api/ai/balance', undefined, cookie);
  assert.deepEqual(empty.body.keys, { anthropic: null, openai: null });
  assert.equal(empty.body.models.length, 5);

  assert.equal((await web('POST', '/api/ai/keys', { provider: 'anthropic', key: 'hello' }, cookie)).body.code, 'bad_key');
  assert.equal((await web('POST', '/api/ai/keys', { provider: 'gemini', key: 'AIza123' }, cookie)).body.code, 'bad_provider');
  const wrong = await web('POST', '/api/ai/keys', { provider: 'anthropic', key: 'sk-ant-api03-wrongwrongwrongwrongwrong-0000' }, cookie);
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, 'bad_key');
  const added = await web('POST', '/api/ai/keys', { provider: 'anthropic', key: GOOD_ANTHROPIC_KEY }, cookie);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.keys.anthropic.last4, '1234');
  assert.equal(added.body.keys.openai, null);
  assert.equal((await web('POST', '/api/ai/keys', { provider: 'openai', key: GOOD_OPENAI_KEY }, cookie)).body.keys.openai.last4, '5678');
  const stored = h.get("SELECT sealed FROM ai_keys WHERE user_id = ? AND provider = 'anthropic'", userId).sealed;
  assert.ok(!stored.includes('goodgood') && !JSON.stringify(h.all('SELECT * FROM events WHERE user_id = ?', userId)).includes('goodgood'), 'the key is stored sealed and never logged');
  assert.equal(h.all("SELECT * FROM events WHERE user_id = ? AND action = 'ai_key_added'", userId).length, 2);

  // With keys set, both providers go direct and no credits are given or used.
  const viaKey = await claude(secret);
  assert.equal(viaKey.status, 200, viaKey.text);
  assert.match(viaKey.text, /Hello with your own key/);
  const direct = fake.requests.at(-1);
  assert.equal(direct.path, '/anthropic/v1/messages');
  assert.equal(direct.headers['x-api-key'], GOOD_ANTHROPIC_KEY);
  assert.equal(direct.body.model, 'claude-opus-5-5');
  const g = await gpt(secret);
  assert.match(g.text, /Hello with your own key/);
  assert.equal(fake.requests.at(-1).path, '/openai/v1/chat/completions');
  assert.equal(fake.requests.at(-1).headers.authorization, `Bearer ${GOOD_OPENAI_KEY}`);
  const rows = h.all('SELECT * FROM ai_usage WHERE user_id = ? ORDER BY at', userId);
  assert.deepEqual(rows.map((r) => r.via), ['own_key', 'own_key']);
  assert.ok(rows.every((r) => r.ok && r.cost_micros > 0));
  assert.equal(rows[1].input_tokens, 400, 'OpenAI\'s cached tokens are split out of prompt_tokens');
  const b = (await web('GET', '/api/ai/balance', undefined, cookie)).body;
  assert.equal(b.credits.granted, false, 'no grant is taken while own keys cover every request');
  assert.ok(b.models.every((m) => m.via === 'own_key'));
  assert.ok(b.used_usd > 0);

  const usage = (await web('GET', '/api/ai/usage?days=30', undefined, cookie)).body;
  assert.equal(usage.days.length, 30);
  assert.equal(usage.days.at(-1).requests, 2);
  assert.equal(usage.recent.length, 2);
  assert.deepEqual(usage.models.map((m) => m.id).sort(), ['claude-opus-5-5', 'gpt-6.3-astra']);

  // Removed: back to credits.
  assert.equal((await web('DELETE', '/api/ai/keys/anthropic', undefined, cookie)).body.keys.anthropic, null);
  assert.equal((await web('DELETE', '/api/ai/keys/anthropic', undefined, cookie)).status, 404);
  assert.equal((await claude(secret)).status, 200);
  assert.equal(fake.requests.at(-1).path, '/model/us.anthropic.claude-opus-5-5/invoke-with-response-stream');
  assert.equal(lastRow(userId).via, 'credits');
  assert.ok(h.get("SELECT 1 FROM events WHERE user_id = ? AND action = 'ai_key_removed'", userId));

  // A key the provider stops accepting says so plainly.
  h.run("UPDATE ai_keys SET sealed = ? WHERE user_id = ? AND provider = 'openai'", seal(keysSecret(config.ai.keysSecret), userId, 'openai', 'sk-proj-revokedrevokedrevokedrevoked'), userId);
  const refused = await gpt(secret);
  assert.equal(refused.status, 400);
  assert.equal(JSON.parse(refused.text).error.code, 'own_key_rejected');
});

test('Chat Completions turns merge into the alternating turns Converse needs', () => {
  const out = toConverse({
    messages: [
      { role: 'developer', content: 'Rules.' },
      { role: 'user', content: 'a' },
      { role: 'user', content: 'b' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'x', arguments: 'not json' } }, { id: 'c2', function: { name: 'y', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'one' },
      { role: 'tool', tool_call_id: 'c2', content: [{ type: 'text', text: 'two' }] },
    ],
    stop: 'END', temperature: 0.2, tool_choice: 'required', tools: [{ type: 'function', function: { name: 'x' } }],
  }, 1000);
  assert.deepEqual(out.system, [{ text: 'Rules.' }]);
  assert.deepEqual(out.messages.map((m) => [m.role, m.content.length]), [['user', 2], ['assistant', 2], ['user', 2]]);
  assert.deepEqual(out.messages[1].content[0].toolUse.input, {});
  assert.deepEqual(out.inferenceConfig, { maxTokens: 1000, temperature: 0.2, stopSequences: ['END'] });
  assert.deepEqual(out.toolConfig.toolChoice, { any: {} });
  assert.throws(() => toConverse({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }] }, 10), /data: URLs/);
});

test('usage analytics hear of grants, requests, refusals and keys: names and small facts, never a prompt', async () => {
  await flush();
  const named = (n) => posthog.filter((e) => e.event === n);
  const req = named('ai_request');
  assert.ok(req.length > 10);
  for (const e of req) {
    const { $lib, $geoip_disable, ...props } = e.properties;
    assert.deepEqual(Object.keys(props).sort(), ['cost_usd', 'error_code', 'model', 'ok', 'via']);
    assert.ok(e.distinct_id.startsWith('usr_'));
  }
  assert.ok(req.some((e) => e.properties.via === 'own_key' && e.properties.ok));
  assert.ok(req.some((e) => e.properties.error_code === 'cut_off'));
  assert.ok(req.some((e) => e.properties.model === 'gpt-6.2-sol'));
  assert.ok(named('ai_credits_granted').every((e) => e.properties.usd === 10 && e.properties.n >= 1));
  assert.ok(named('ai_out_of_credits').some((e) => e.properties.reason === 'no_credits'));
  assert.ok(named('ai_out_of_credits').some((e) => e.properties.reason === 'out_of_credits' && e.properties.model === 'gpt-6.3-astra'));
  assert.deepEqual(named('ai_key_added').map((e) => e.properties.provider).sort(), ['anthropic', 'openai']);
  assert.deepEqual(named('ai_key_removed').map((e) => e.properties.provider), ['anthropic']);
  // A grant rolled back with its refused request is never announced: one event per kept grant.
  assert.equal(named('ai_credits_granted').length, grantCount());
  const all = JSON.stringify(posthog);
  for (const s of ['Hide the banner', 'Make it dark', 'Hello from', 'Saving it', 'goodgood', 'Be brief']) assert.ok(!all.includes(s), s);
  // (The sign-in's own events name the account's email as PostHog's person, as everywhere; ours carry none.)
  assert.ok(!JSON.stringify(posthog.filter((e) => e.event.startsWith('ai_'))).includes('@'));
});

test('the server never logged a prompt, an answer or a key', () => {
  const all = logged.join('\n');
  for (const s of ['Hide the banner', 'Make it dark', 'Hello from', 'Saving it', 'banner is hidden', 'goodgood', 'revokedrevoked', 'wrongwrong', 'Be brief']) assert.ok(!all.includes(s), s);
});

test.after(async () => {
  await fake.close();
  app.server.close();
  app.server.closeAllConnections?.();
});
