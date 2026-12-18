// BeeDazzle AI chat history (ai-chats.js) against the fake Bedrock, Anthropic and OpenAI: requests of
// one chat grouped without a chat id, pictures left out, the size cap, owner-only reads, deleting one
// chat, every chat, and the account. Nothing here reaches AWS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const PORT = 19100 + Math.floor(Math.random() * 200);
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5198';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config, LIMITS } = await import('../src/config.js');
const { capMessages, fromClaude, fromChatCompletions } = await import('../src/ai-chats.js');
const { newId, newSecret, sha256 } = await import('../src/util.js');
const { startFakeAi, GOOD_ANTHROPIC_KEY } = await import('./fake-ai.js');

const AWS = { accessKeyId: 'AKIDTESTBEEDAZZLE', secretAccessKey: 'test/secret/not/a/real/one' };
const fake = await startFakeAi(AWS);
Object.assign(config.ai, {
  ...AWS, region: 'us-east-1', bedrockUrl: fake.url, anthropicUrl: fake.anthropicUrl, openaiUrl: fake.openaiUrl,
  keysSecret: crypto.randomBytes(32).toString('base64'), freeCreditUsd: 10, freeCreditAccounts: 100, dailyLimitUsd: 150,
});
LIMITS.aiRequestsPerMinute = 1000;

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5198';
const { h } = app;

const web = async (method, path, body, cookie = '') => {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', origin: WEB, 'x-real-ip': '198.51.100.41', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
};

// A signed-in account (a dashboard session) with a linked browser's token for BeeDazzle AI.
async function person(email) {
  await web('POST', '/api/auth/start', { email });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const cookie = (await web('POST', '/api/auth/verify', { email, code })).cookie;
  const userId = h.get('SELECT id FROM users WHERE email = ?', email).id;
  const secret = newSecret('bd_browser');
  h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, 'browser', 'Chrome', ?, ?, '[]', ?)`, newId('brw'), userId, secret.slice(0, 15), sha256(secret), Date.now());
  return { userId, cookie, secret };
}

async function claude(secret, body, headers = {}) {
  const res = await fetch(`${BASE}/v1/ai/anthropic/v1/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secret, 'anthropic-version': '2023-06-01', ...headers },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 8000, stream: true, system: 'You are BeeDazzle.', ...body }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return text;
}
async function gpt(secret, body) {
  const res = await fetch(`${BASE}/v1/ai/openai/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({ model: 'gpt-6.3-astra', stream: true, ...body }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return text;
}

// The extension's first message of a chat: the page, its saved changes, then what the person asked.
const ask = (text, url = 'https://news.example.com/today', outline = '<main>…</main>') =>
  `<page url=${JSON.stringify(url)} title="Today's news">\n${outline}\n</page>\n\n<saved_mods_for_this_page>\nnone\n</saved_mods_for_this_page>\n\n<request>\n${text}\n</request>`;
const SAVE = { name: 'save_mod', input: { name: 'Hide banner', matches: ['https://news.example.com/*'], css: '.banner{display:none}' } };
const chatsOf = (userId) => h.all('SELECT * FROM ai_chats WHERE user_id = ? ORDER BY created_at, rowid', userId);

test('the kept form: the request apart from what was sent with it, tool calls and answers, no pictures', () => {
  const kept = fromClaude([
    { role: 'user', content: [{ type: 'text', text: ask('Hide the banner') }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAA' } }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm', signature: 'sig' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'query_page', input: { selector: '.banner' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '<div class="banner">' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] }] },
  ]);
  assert.deepEqual(kept, [
    { role: 'user', parts: [
      { type: 'page', url: 'https://news.example.com/today', title: 'Today\'s news' },
      { type: 'context', text: '<page url="https://news.example.com/today" title="Today\'s news">\n<main>…</main>\n</page>\n\n<saved_mods_for_this_page>\nnone\n</saved_mods_for_this_page>' },
      { type: 'text', text: 'Hide the banner' },
      { type: 'picture' },
    ] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Looking.' }, { type: 'tool', id: 't1', name: 'query_page', input: { selector: '.banner' } }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 't1', name: 'query_page', text: '<div class="banner">\n[picture]', error: false }] },
  ]);
  assert.ok(!JSON.stringify(kept).includes('iVBOR') && !JSON.stringify(kept).includes('sig'));

  const compat = fromChatCompletions([
    { role: 'user', content: [{ type: 'text', text: 'Make it dark' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'save_mod', arguments: '{"name":"Dark"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'Error: it threw' },
    { role: 'tool', tool_call_id: 'c2', content: 'ok' },
  ]);
  assert.deepEqual(compat, [
    { role: 'user', parts: [{ type: 'text', text: 'Make it dark' }, { type: 'picture' }] },
    { role: 'assistant', parts: [{ type: 'tool', id: 'c1', name: 'save_mod', input: { name: 'Dark' } }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'c1', name: 'save_mod', text: 'Error: it threw', error: true }, { type: 'tool_result', id: 'c2', name: null, text: 'ok', error: false }] },
  ]);
});

test('the size cap drops the oldest tool answers first, then what was sent along, then old messages', () => {
  const big = (n) => 'x'.repeat(n);
  const messages = [
    { role: 'user', parts: [{ type: 'context', text: big(3000) }, { type: 'text', text: 'Hide it' }] },
    { role: 'assistant', parts: [{ type: 'tool', id: 'a', name: 'query_page', input: { selector: 'a' } }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'a', name: 'query_page', text: big(3000), error: false }] },
    { role: 'assistant', parts: [{ type: 'tool', id: 'b', name: 'query_page', input: { selector: 'b' } }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'b', name: 'query_page', text: big(3000), error: false }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] },
  ];
  assert.equal(capMessages(messages, 100_000).trimmed, false);
  const one = capMessages(messages, 7000);
  assert.equal(one.trimmed, true);
  assert.equal(one.messages[2].parts[0].text, '', 'the oldest tool answer goes first');
  assert.equal(one.messages[2].parts[0].trimmed, true);
  assert.equal(one.messages[4].parts[0].text.length, 3000, 'the newest stays');
  assert.equal(one.messages[0].parts[0].text.length, 3000);
  assert.ok(Buffer.byteLength(JSON.stringify(one.messages)) <= 7000);
  assert.equal(messages[2].parts[0].text.length, 3000, 'the input is left as it was');

  const two = capMessages(messages, 1500);
  assert.ok(Buffer.byteLength(JSON.stringify(two.messages)) <= 1500);
  assert.equal(two.messages[0].parts[1].text, 'Hide it', 'the first question stays');
  assert.equal(two.messages.at(-1).parts[0].text, 'Done.', 'and the last answer');
});

test('requests of one agent loop are one chat that grows; a new question is a new chat', async () => {
  const { userId, secret, cookie } = await person('loop@example.com');
  const first = { role: 'user', content: ask('Hide the banner') };

  // Step 1: the model looks and saves a change.
  fake.claudeQueue.push({ text: 'Saving a change.', tool: SAVE });
  await claude(secret, { messages: [first] });
  let chats = chatsOf(userId);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].title, 'Hide the banner');
  assert.equal(chats[0].site, 'news.example.com');
  assert.equal(chats[0].requests, 1);

  // Step 2: the same list, the reply and the tool's answer appended (as the extension sends it).
  const loop = [
    first,
    { role: 'assistant', content: [{ type: 'text', text: 'Saving a change.' }, { type: 'tool_use', id: 'toolu_fake1', ...SAVE }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_fake1', content: '{"ok":true,"ran":true}' }] },
  ];
  fake.claudeQueue.push({ text: 'Done: the banner is hidden.', tool: null });
  await claude(secret, { messages: loop });
  chats = chatsOf(userId);
  assert.equal(chats.length, 1, 'still one chat');
  assert.equal(chats[0].requests, 2);
  assert.equal(chats[0].via, 'credits');
  const rows = h.all('SELECT chat_id FROM ai_usage WHERE user_id = ?', userId);
  assert.ok(rows.length === 2 && rows.every((r) => r.chat_id === chats[0].id), 'both ledger rows point at it');

  const read = await web('GET', `/api/ai/chats/${chats[0].id}`, undefined, cookie);
  assert.equal(read.status, 200);
  const { chat, requests } = read.body;
  assert.deepEqual(chat.messages.map((m) => [m.role, m.parts.map((p) => p.type)]), [
    ['user', ['page', 'context', 'text']],
    ['assistant', ['text', 'tool']],
    ['user', ['tool_result']],
    ['assistant', ['text']],
  ]);
  assert.deepEqual(chat.messages[1].parts[1], { type: 'tool', id: 'toolu_fake1', name: 'save_mod', input: SAVE.input });
  assert.equal(chat.messages[2].parts[0].name, 'save_mod');
  assert.equal(chat.messages[3].parts[0].text, 'Done: the banner is hidden.');
  assert.equal(chat.requests, 2);
  assert.deepEqual(chat.models, [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]);
  assert.equal(chat.trimmed, false);
  assert.equal(requests.length, 2);
  assert.ok(requests.every((r) => r.chat_id === chat.id && r.site === 'news.example.com' && r.via === 'credits'));
  assert.equal(chat.input_tokens, requests.reduce((n, r) => n + r.input_tokens, 0));
  assert.ok(Math.abs(chat.usd - requests.reduce((n, r) => n + r.usd, 0)) < 1e-9);

  // A second question in the same chat (Advanced settings keeps the conversation): the same chat.
  const turn2 = [...loop, { role: 'assistant', content: [{ type: 'text', text: 'Done: the banner is hidden.' }] }, { role: 'user', content: ask('Now make the text bigger').replace(/<page[\s\S]*?<\/page>/, '<page url="https://news.example.com/today" title="Today\'s news">(outlined earlier in this chat)</page>') }];
  await claude(secret, { messages: turn2 });
  assert.equal(chatsOf(userId).length, 1);
  assert.equal(chatsOf(userId)[0].requests, 3);

  // The same request again (a client's retry): still that chat.
  await claude(secret, { messages: turn2 });
  assert.equal(chatsOf(userId).length, 1);

  // A different question is a new chat; the same first question asked anew, too.
  await claude(secret, { messages: [{ role: 'user', content: ask('Make it dark', 'https://shop.example.com/') }] });
  await claude(secret, { messages: [first] });
  chats = chatsOf(userId);
  assert.equal(chats.length, 3);
  assert.deepEqual(chats.map((c) => c.title), ['Hide the banner', 'Make it dark', 'Hide the banner']);
  assert.equal(chats[1].site, 'shop.example.com');
  assert.equal(chats[2].requests, 1);

  // The Usage page's recent requests say which chat and site each came from.
  const usage = (await web('GET', '/api/ai/usage', undefined, cookie)).body;
  assert.equal(usage.recent[0].chat_id, chats[2].id);
  assert.equal(usage.recent.at(-1).site, 'news.example.com');
});

test('a request that names its chat joins it, whatever it starts with', async () => {
  const { userId, secret } = await person('named@example.com');
  await claude(secret, { messages: [{ role: 'user', content: 'One' }] }, { 'x-beedazzle-chat': 'chat-123' });
  await claude(secret, { messages: [{ role: 'user', content: 'Two' }], chat_id: 'chat-123' });
  await claude(secret, { messages: [{ role: 'user', content: 'Three' }] });
  const chats = chatsOf(userId);
  assert.equal(chats.length, 2);
  assert.equal(chats[0].requests, 2);
  assert.equal(chats[0].client_id, 'chat-123');
  assert.ok(!('chat_id' in fake.requests.at(-2).body), 'the chat id isn\'t passed on');
});

test('GPT chats, pictures and own keys: text only, never a picture\'s data, a key or a token', async () => {
  const { userId, secret, cookie } = await person('gptchat@example.com');
  fake.gptQueue.push({ text: 'Saving it.', tool: { name: 'save_mod', input: { name: 'Dark', matches: ['https://mail.example.com/*'], css: 'body{background:#000}' } } });
  await gpt(secret, {
    messages: [
      { role: 'system', content: 'You are BeeDazzle.' },
      { role: 'user', content: [{ type: 'text', text: ask('Make it dark', 'https://mail.example.com/inbox') }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgoPICTUREDATA=' } }] },
    ],
  });
  const [chat] = chatsOf(userId);
  assert.equal(chat.site, 'mail.example.com');
  const messages = JSON.parse(chat.messages);
  assert.deepEqual(messages[0].parts.map((p) => p.type), ['page', 'context', 'text', 'picture']);
  assert.deepEqual(messages[1].parts, [{ type: 'text', text: 'Saving it.' }, { type: 'tool', id: 'tooluse_fake1', name: 'save_mod', input: { name: 'Dark', matches: ['https://mail.example.com/*'], css: 'body{background:#000}' } }]);

  // A whole (not streamed) answer through Converse is kept the same way.
  await gpt(secret, { stream: false, messages: [{ role: 'user', content: 'Whole answer please' }] });
  assert.equal(JSON.parse(chatsOf(userId)[1].messages)[1].parts[0].text, 'Hello from GPT.');

  // With an own key: the provider's answer is kept, and the chat says so.
  assert.equal((await web('POST', '/api/ai/keys', { provider: 'anthropic', key: GOOD_ANTHROPIC_KEY }, cookie)).status, 200);
  await claude(secret, { messages: [{ role: 'user', content: [{ type: 'text', text: ask('Bigger text') }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoANOTHERPICTURE' } }] }] });
  const own = chatsOf(userId).at(-1);
  assert.equal(own.via, 'own_key');
  assert.equal(JSON.parse(own.messages).at(-1).parts[0].text, 'Hello with your own key.');
  // Whole Claude answers too, now on the credits again: the chat was asked through both.
  assert.equal((await web('DELETE', '/api/ai/keys/anthropic', undefined, cookie)).status, 200);
  fake.claudeQueue.push({ text: 'Bigger now.', tool: null });
  await claude(secret, {
    stream: false,
    messages: [
      { role: 'user', content: [{ type: 'text', text: ask('Bigger text') }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoANOTHERPICTURE' } }] },
      { role: 'assistant', content: 'Hello with your own key.' },
      { role: 'user', content: 'Bigger still' },
    ],
  });
  const both = chatsOf(userId).at(-1);
  assert.equal(both.id, own.id);
  assert.equal(both.via, 'both');
  assert.equal(JSON.parse(both.messages).at(-1).parts[0].text, 'Bigger now.');

  const stored = JSON.stringify(h.all('SELECT * FROM ai_chats WHERE user_id = ?', userId));
  for (const s of ['PICTUREDATA', 'ANOTHERPICTURE', 'goodgood', secret, 'You are BeeDazzle']) assert.ok(!stored.includes(s), s);
});

test('a failed request keeps the question, with what went wrong', async () => {
  const { userId, secret, cookie } = await person('failed@example.com');
  fake.cutNext = true;
  await claude(secret, { messages: [{ role: 'user', content: ask('Hide the ads') }] });
  const list = (await web('GET', '/api/ai/chats', undefined, cookie)).body;
  assert.equal(list.chats.length, 1);
  assert.equal(list.chats[0].ok, false);
  assert.equal(list.chats[0].error, 'The answer was cut off.');
  const [chat] = chatsOf(userId);
  assert.deepEqual(JSON.parse(chat.messages).map((m) => m.role), ['user']);
});

test('a long chat is capped, its oldest tool answers first', async () => {
  const { userId, secret } = await person('long@example.com');
  const was = LIMITS.aiChatBytes;
  LIMITS.aiChatBytes = 20_000;
  try {
    const page = 'p'.repeat(15_000);
    await claude(secret, {
      messages: [
        { role: 'user', content: ask('Hide the sidebar') },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'q1', name: 'query_page', input: { selector: 'aside' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: page }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'q2', name: 'query_page', input: { selector: 'nav' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q2', content: page }] },
      ],
    });
  } finally {
    LIMITS.aiChatBytes = was;
  }
  const [chat] = chatsOf(userId);
  assert.ok(chat.bytes <= 20_000 && Buffer.byteLength(chat.messages) <= 20_000);
  assert.equal(chat.trimmed, 1);
  const results = JSON.parse(chat.messages).flatMap((m) => m.parts).filter((p) => p.type === 'tool_result');
  assert.deepEqual(results.map((r) => [r.text.length, !!r.trimmed]), [[0, true], [15_000, false]]);
});

test('chats are their owner\'s only; paging; deleting one, every one, and the account', async () => {
  const a = await person('owner@example.com');
  const b = await person('other@example.com');
  for (const q of ['One', 'Two', 'Three', 'Four', 'Five']) await claude(a.secret, { messages: [{ role: 'user', content: ask(q) }] });
  await claude(b.secret, { messages: [{ role: 'user', content: ask('Not yours') }] });

  assert.equal((await web('GET', '/api/ai/chats')).status, 401);
  const page1 = (await web('GET', '/api/ai/chats?limit=2', undefined, a.cookie)).body;
  assert.equal(page1.total, 5);
  assert.deepEqual(page1.chats.map((c) => c.title), ['Five', 'Four'], 'newest first');
  const page2 = (await web('GET', `/api/ai/chats?limit=2&cursor=${encodeURIComponent(page1.next)}`, undefined, a.cookie)).body;
  const page3 = (await web('GET', `/api/ai/chats?limit=2&cursor=${encodeURIComponent(page2.next)}`, undefined, a.cookie)).body;
  assert.deepEqual([...page2.chats, ...page3.chats].map((c) => c.title), ['Three', 'Two', 'One']);
  assert.equal(page3.next, null);
  const c = page1.chats[0];
  assert.deepEqual(Object.keys(c).sort(), ['created_at', 'error', 'id', 'input_tokens', 'models', 'ok', 'output_tokens', 'requests', 'site', 'title', 'updated_at', 'usd', 'via']);

  // Someone else's chat is "not found", to read and to delete.
  const theirs = chatsOf(b.userId)[0].id;
  assert.equal((await web('GET', `/api/ai/chats/${theirs}`, undefined, a.cookie)).status, 404);
  assert.equal((await web('DELETE', `/api/ai/chats/${theirs}`, undefined, a.cookie)).status, 404);
  assert.equal((await web('GET', '/api/ai/chats', undefined, b.cookie)).body.chats.length, 1);
  assert.equal(chatsOf(b.userId).length, 1);

  // Deleting one: its text goes, the ledger keeps the request without it.
  const gone = chatsOf(a.userId)[0];
  assert.deepEqual((await web('DELETE', `/api/ai/chats/${gone.id}`, undefined, a.cookie)).body, { ok: true });
  assert.equal((await web('GET', `/api/ai/chats/${gone.id}`, undefined, a.cookie)).status, 404);
  assert.equal((await web('DELETE', `/api/ai/chats/${gone.id}`, undefined, a.cookie)).status, 404);
  assert.equal(h.get('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND chat_id IS NULL', a.userId).n, 1);
  const log = h.get("SELECT * FROM events WHERE user_id = ? AND action = 'ai_chat_deleted'", a.userId);
  assert.ok(log && !log.detail.includes('One') && !String(log.target ?? '').includes('One'), 'the log never quotes the chat');

  // Deleting every chat, the same.
  assert.deepEqual((await web('DELETE', '/api/ai/chats', undefined, a.cookie)).body, { ok: true, deleted: 4 });
  assert.equal(chatsOf(a.userId).length, 0);
  assert.equal(h.get('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ?', a.userId).n, 5);
  assert.equal(JSON.parse(h.get("SELECT detail FROM events WHERE user_id = ? AND action = 'ai_chats_deleted'", a.userId).detail).count, 4);
  assert.equal(chatsOf(b.userId).length, 1, 'nobody else\'s');

  // Deleting the account takes its chats with it.
  assert.equal((await web('DELETE', '/api/account', { confirm: 'other@example.com' }, b.cookie)).status, 200);
  assert.equal(h.get('SELECT COUNT(*) AS n FROM ai_chats WHERE user_id = ?', b.userId).n, 0);
});

test.after(async () => {
  await fake.close();
  app.server.close();
  app.server.closeAllConnections?.();
});
