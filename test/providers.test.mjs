// The OpenAI-compatible providers (extension/providers.js) against a fake fetch: settings and their
// migration from the Claude-only fields, model lists and picks, and one streamed turn with a tool
// call split across chunks, a tool result, and the final answer. Then BeeDazzle's own AI: who starts on
// it, its two endpoints (Claude through the bundled Anthropic SDK, GPT through Chat Completions) with
// the sign-in as the key, its refusals, and the credits in words (extension/credits.js). No network, no keys.
import assert from 'node:assert/strict';
import { apiSettings, listModels, pickModel, runCompatTurn, runChat, providerErrorText, errorAction, usageUrl, addKeyUrl, webFor, beedazzleModels, ProviderError } from '../extension/providers.js';
import { creditsText, creditsSentence, outOfCredits } from '../extension/credits.js';
import { SYSTEM_PROMPT } from '../extension/agent.js';
import Anthropic from '../extension/lib/anthropic.mjs';

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`✔ ${name}`);
  } catch (e) {
    failures++;
    console.log(`✘ ${name}\n  ${e?.stack || e}`);
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
// A streamed response whose bytes arrive in the given pieces, cut anywhere (even mid-line).
const stream = (pieces) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const p of pieces) c.enqueue(new TextEncoder().encode(p));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`;

await check('settings: a pre-0.6 Claude key and model carry over', () => {
  const s = apiSettings({ apiKey: 'sk-ant-old', model: 'claude-sonnet-5-5' });
  assert.equal(s.provider, 'anthropic');
  assert.equal(s.key, 'sk-ant-old');
  assert.equal(s.model, 'claude-sonnet-5-5');
});

await check('settings: the chosen provider, its key and model', () => {
  const s = apiSettings({ provider: 'openrouter', apiKeys: { openrouter: 'sk-or-1', anthropic: 'sk-ant-2' }, models: { openrouter: 'openai/gpt-5' } });
  assert.deepEqual([s.provider, s.key, s.model], ['openrouter', 'sk-or-1', 'openai/gpt-5']);
  assert.equal(apiSettings({ provider: 'nope' }).provider, 'anthropic');
  assert.equal(apiSettings({ provider: 'google' }).key, '');
});

await check('models: OpenAI list is cut to chat models, and a flagship is picked', async () => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push([url, init.headers.authorization]);
    return json({ data: ['gpt-4.1', 'gpt-5', 'gpt-5.1', 'gpt-5-mini', 'gpt-4o-realtime-preview', 'text-embedding-3-large', 'whisper-1', 'o3'].map((id) => ({ id })) });
  };
  const ids = await listModels('openai', 'sk-test', { fetch });
  assert.deepEqual(seen, [['https://api.openai.com/v1/models', 'Bearer sk-test']]);
  assert.deepEqual(ids, ['gpt-4.1', 'gpt-5', 'gpt-5-mini', 'gpt-5.1', 'o3']);
  assert.equal(pickModel('openai', ids), 'gpt-5.1');
  assert.equal(pickModel('openai', ids, 'gpt-5-mini'), 'gpt-5-mini');
});

await check('models: Google drops the models/ prefix and prefers a stable pro', async () => {
  const fetch = async () => json({ data: ['models/gemini-2.5-flash', 'models/gemini-2.5-pro', 'models/gemini-3-pro-preview', 'models/gemini-embedding-001'].map((id) => ({ id })) });
  const ids = await listModels('google', 'AIza-test', { fetch });
  assert.deepEqual(ids, ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-pro-preview']);
  assert.equal(pickModel('google', ids), 'gemini-3-pro-preview');
  assert.equal(pickModel('google', ['gemini-2.5-pro', 'gemini-2.5-pro-preview-05-06']), 'gemini-2.5-pro');
});

await check('models: OpenRouter checks the key and keeps tool-capable models', async () => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (url.endsWith('/key')) return json({ data: { label: 'x' } });
    return json({
      data: [
        { id: 'anthropic/claude-sonnet-4.5', supported_parameters: ['tools'] },
        { id: 'anthropic/claude-opus-4.5', supported_parameters: ['tools'] },
        { id: 'some/tiny-model', supported_parameters: ['temperature'] },
      ],
    });
  };
  const ids = await listModels('openrouter', 'sk-or-test', { fetch });
  assert.deepEqual(urls, ['https://openrouter.ai/api/v1/models', 'https://openrouter.ai/api/v1/key']);
  assert.deepEqual(ids, ['anthropic/claude-opus-4.5', 'anthropic/claude-sonnet-4.5']);
  assert.equal(pickModel('openrouter', ids), 'anthropic/claude-sonnet-4.5');
});

await check('errors: a rejected key and an unreachable provider read well', async () => {
  const bad = async () => json({ error: { message: 'Incorrect API key provided' } }, 401);
  const err = await listModels('openai', 'sk-bad', { fetch: bad }).catch((e) => e);
  assert.ok(err instanceof ProviderError);
  assert.equal(providerErrorText(err), 'OpenAI rejected your API key. Check it in Advanced settings.');
  const offline = async () => {
    throw new TypeError('Failed to fetch');
  };
  const err2 = await listModels('google', 'k', { fetch: offline }).catch((e) => e);
  assert.equal(providerErrorText(err2), 'Could not reach Google. Check your connection.');
});

await check('turn: streamed text and a split tool call, run, answered, then the final reply', async () => {
  const bodies = [];
  let round = 0;
  const fetch = async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(init.headers.authorization, 'Bearer sk-or-test');
    assert.equal(init.headers['X-Title'], 'BeeDazzle');
    const body = JSON.parse(init.body);
    bodies.push(body);
    round++;
    if (round === 1) {
      const first = sse({ choices: [{ delta: { role: 'assistant', content: 'Hiding it. ' } }] });
      const call = sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'save_mod', arguments: '{"name":"Hide sidebar",' } }] } }] });
      const rest = sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"matches":["https://news.example/*"],"css":"#sidebar{display:none!important}"}' } }] } }] });
      const end = sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
      const all = `: OPENROUTER PROCESSING\n\n${first}${call}${rest}${end}data: [DONE]\n\n`;
      // Cut the bytes in awkward places.
      return stream([all.slice(0, 17), all.slice(17, 140), all.slice(140, 141), all.slice(141)]);
    }
    return stream([sse({ choices: [{ delta: { content: 'Done: the sidebar is hidden on this site.' } }] }), sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']);
  };

  const messages = [{ role: 'user', content: '<request>hide the sidebar</request>' }];
  const events = [];
  const ran = [];
  await runCompatTurn({
    provider: 'openrouter',
    apiKey: 'sk-or-test',
    model: 'anthropic/claude-sonnet-4.5',
    messages,
    fetch,
    execTool: async (name, input) => {
      ran.push([name, input]);
      return { content: JSON.stringify({ id: 'mod-1', saved: true }) };
    },
    onEvent: (ev) => events.push(ev),
  });

  // The request: system prompt first (not stored), tools in function form without additionalProperties.
  assert.equal(bodies[0].messages[0].role, 'system');
  assert.equal(bodies[0].messages[0].content, SYSTEM_PROMPT);
  assert.equal(bodies[0].stream, true);
  assert.deepEqual(
    bodies[0].tools.map((t) => t.function.name),
    ['query_page', 'save_mod', 'delete_mod'],
  );
  assert.ok(!JSON.stringify(bodies[0].tools).includes('additionalProperties'));

  assert.deepEqual(ran, [['save_mod', { name: 'Hide sidebar', matches: ['https://news.example/*'], css: '#sidebar{display:none!important}' }]]);
  assert.deepEqual(
    events.map((e) => e.type),
    ['text', 'tool', 'tool_result', 'text'],
  );
  assert.deepEqual(
    messages.map((m) => m.role),
    ['user', 'assistant', 'tool', 'assistant'],
  );
  assert.equal(messages[1].content, 'Hiding it. ');
  assert.equal(messages[1].tool_calls[0].id, 'call_1');
  assert.equal(messages[2].tool_call_id, 'call_1');
  assert.equal(messages[3].content, 'Done: the sidebar is hidden on this site.');
  // The second request carried the whole exchange back.
  assert.deepEqual(
    bodies[1].messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'tool'],
  );
});

await check('turn: bad tool arguments go back to the model as an error, not to the page', async () => {
  let round = 0;
  const fetch = async () => {
    round++;
    if (round === 1) {
      return stream([
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'save_mod', arguments: '{"name":' } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]\n\n',
      ]);
    }
    return stream([sse({ choices: [{ delta: { content: 'Sorry, retrying differently.' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']);
  };
  const messages = [{ role: 'user', content: 'x' }];
  let ran = 0;
  await runCompatTurn({ provider: 'openai', apiKey: 'k', model: 'gpt-5', messages, fetch, execTool: async () => ran++, onEvent: () => {} });
  assert.equal(ran, 0);
  assert.match(messages[2].content, /not valid JSON/);
});

await check('turn: Google tool results carry the function name, and extra call fields go back as they came', async () => {
  const bodies = [];
  let round = 0;
  const fetch = async (url, init) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    bodies.push(JSON.parse(init.body));
    round++;
    if (round === 1) {
      return stream([
        sse({ choices: [{ delta: { tool_calls: [{ id: 'g1', type: 'function', extra_content: { google: { thought_signature: 'sig' } }, function: { name: 'query_page', arguments: '{"selector":"#side"}' } }] }, finish_reason: 'tool_calls' }] }),
      ]);
    }
    return stream([sse({ choices: [{ delta: { content: 'Found it.' }, finish_reason: 'stop' }] })]);
  };
  const messages = [{ role: 'user', content: 'x' }];
  await runCompatTurn({ provider: 'google', apiKey: 'k', model: 'gemini-2.5-pro', messages, fetch, execTool: async () => ({ content: '{"count":1}' }), onEvent: () => {} });
  const sent = bodies[1].messages;
  assert.deepEqual(sent[2].tool_calls[0].extra_content, { google: { thought_signature: 'sig' } });
  assert.equal(sent[3].name, 'query_page');
  assert.equal(sent[3].tool_call_id, 'g1');
});

await check('turn: an HTTP error stops the turn with a ProviderError', async () => {
  const fetch = async () => json({ error: { message: 'model not found' } }, 404);
  const err = await runCompatTurn({ provider: 'openai', apiKey: 'k', model: 'nope', messages: [{ role: 'user', content: 'x' }], fetch, execTool: async () => ({}), onEvent: () => {} }).catch((e) => e);
  assert.equal(providerErrorText(err), "OpenAI doesn't offer that model to this key. Pick another in Advanced settings.");
});

await check("any model: one that can't stream gets a plain request, with object arguments and text parts", async () => {
  const bodies = [];
  let round = 0;
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.stream) return json({ error: { message: "Unsupported value: 'stream' does not support true with this model." } }, 400);
    round++;
    if (round === 1) {
      return json({ choices: [{ message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }], tool_calls: [{ id: 'x1', type: 'function', function: { name: 'query_page', arguments: { selector: 'aside' } } }] }, finish_reason: 'tool_calls' }] });
    }
    return json({ choices: [{ message: { role: 'assistant', content: 'All done.' }, finish_reason: 'stop' }] });
  };
  const messages = [{ role: 'user', content: 'x' }];
  const events = [];
  const ran = [];
  await runCompatTurn({ provider: 'openai', apiKey: 'k', model: 'o1-pro-test', messages, fetch, execTool: async (n, i) => (ran.push([n, i]), { content: '{"count":1}' }), onEvent: (e) => events.push(e) });
  assert.deepEqual(ran, [['query_page', { selector: 'aside' }]]);
  assert.deepEqual(events.filter((e) => e.type === 'text').map((e) => e.delta), ['On it.', 'All done.']);
  // Streamed once, refused, then plain for the rest of the turn.
  assert.deepEqual(bodies.map((b) => !!b.stream), [true, false, false]);
});

await check("any model: one that refuses a system message gets the instructions in the first user message", async () => {
  const bodies = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.messages[0].role === 'system') return json({ error: { message: "Unsupported value: 'messages[0].role' does not support 'system' with this model." } }, 400);
    return stream([sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })]);
  };
  const messages = [{ role: 'user', content: '<request>hi</request>' }];
  await runCompatTurn({ provider: 'openai', apiKey: 'k', model: 'o1-mini-test', messages, fetch, execTool: async () => ({}), onEvent: () => {} });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].messages[0].role, 'user');
  assert.match(bodies[1].messages[0].content, /^<instructions>\nYou are BeeDazzle/);
  assert.match(bodies[1].messages[0].content, /<request>hi<\/request>$/);
  // What's stored stays clean.
  assert.equal(messages[0].content, '<request>hi</request>');
});

await check("any model: one that can't call tools says so plainly", async () => {
  const fetch = async () => json({ error: { message: 'No endpoints found that support tool use.' } }, 404);
  const err = await runCompatTurn({ provider: 'openrouter', apiKey: 'k', model: 'some/chat-only', messages: [{ role: 'user', content: 'x' }], fetch, execTool: async () => ({}), onEvent: () => {} }).catch((e) => e);
  assert.equal(err.code, 'no_tools');
  assert.match(providerErrorText(err), /can't use tools/);
});

// ---------- BeeDazzle's own AI ----------

const API = 'https://api.example.com';
const TOKEN = 'bd_desktop_test';

await check('BeeDazzle: someone signed in with no key of their own starts on it; a choice or a kept key wins', () => {
  const s = apiSettings({ accountToken: TOKEN, cloudToken: 'bd_browser_test', cloudApi: `${API}/` });
  assert.deepEqual([s.provider, s.key, s.api, s.model], ['beedazzle', TOKEN, API, 'claude-opus-5-5']);
  // The browser's Cloud link signs in too.
  assert.deepEqual([apiSettings({ cloudToken: 'bd_browser_test' }).provider, apiSettings({ cloudToken: 'bd_browser_test' }).key], ['beedazzle', 'bd_browser_test']);
  assert.equal(apiSettings({ accountToken: TOKEN }).api, 'https://api.beedazzle.app');
  // Until the server says which, its five models, Claude Opus 5.5 first.
  assert.deepEqual(beedazzleModels(null).map((m) => m.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6.3-astra', 'gpt-6.2-sol']);
  assert.deepEqual(beedazzleModels({ models: [{ id: 'gpt-6.2-sol' }] }).map((m) => m.id), ['gpt-6.2-sol']);
  assert.equal(apiSettings({ accountToken: TOKEN, models: { beedazzle: 'gpt-6.3-astra' } }).model, 'gpt-6.3-astra');
  // A provider they saved wins, and someone with a Claude key keeps Anthropic.
  assert.equal(apiSettings({ accountToken: TOKEN, provider: 'openai' }).provider, 'openai');
  assert.equal(apiSettings({ accountToken: TOKEN, provider: 'anthropic' }).key, '');
  assert.deepEqual([apiSettings({ accountToken: TOKEN, apiKey: 'sk-ant-old' }).provider, apiSettings({ accountToken: TOKEN, apiKey: 'sk-ant-old' }).key], ['anthropic', 'sk-ant-old']);
  assert.equal(apiSettings({ accountToken: TOKEN, apiKeys: { anthropic: 'sk-ant-1' } }).provider, 'anthropic');
  // Not signed in: as before. Chosen but signed out: no key, so the panels ask to sign in.
  assert.equal(apiSettings({}).provider, 'anthropic');
  assert.deepEqual([apiSettings({ provider: 'beedazzle' }).provider, apiSettings({ provider: 'beedazzle' }).key], ['beedazzle', '']);
});

await check('BeeDazzle: the dashboard page that goes with the server', () => {
  assert.equal(usageUrl('https://api.beedazzle.app'), 'https://beedazzle.app/dashboard/usage');
  assert.equal(addKeyUrl('https://api.beedazzle.app'), 'https://beedazzle.app/dashboard/usage#keys');
  assert.equal(webFor('http://127.0.0.1:8787'), 'http://localhost:5197');
  assert.equal(webFor('not a url'), 'https://beedazzle.app');
});

await check('BeeDazzle: a GPT model streams through its Chat Completions endpoint with the sign-in', async () => {
  const seen = [];
  let round = 0;
  const fetch = async (url, init) => {
    seen.push([url, init.headers.authorization]);
    round++;
    if (round === 1) {
      return stream([
        sse({ choices: [{ delta: { content: 'Looking. ' } }] }),
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'query_page', arguments: '{"selector":' } }] } }] }),
        sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"aside"}' } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]\n\n',
      ]);
    }
    return stream([sse({ choices: [{ delta: { content: 'Found the sidebar.' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']);
  };
  const events = [];
  const ran = [];
  const messages = [{ role: 'user', content: 'x' }];
  await runChat({ provider: 'beedazzle', api: API, apiKey: TOKEN, model: 'gpt-6.3-astra', messages, fetch, execTool: async (n, i) => (ran.push([n, i]), { content: '{"count":1}' }), onEvent: (e) => events.push(e) });
  const url = `${API}/v1/ai/openai/v1/chat/completions`;
  assert.deepEqual(seen, [[url, `Bearer ${TOKEN}`], [url, `Bearer ${TOKEN}`]]);
  assert.deepEqual(ran, [['query_page', { selector: 'aside' }]]);
  assert.deepEqual(events.map((e) => e.type), ['text', 'tool', 'tool_result', 'text']);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant']);
});

// Anthropic's stream: the events of one message, as the Messages API sends them.
const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const claudeStream = (blocks, stop) => {
  const out = [event('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })];
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      out.push(event('content_block_start', { index, content_block: { type: 'text', text: '' } }), event('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } }));
    } else {
      out.push(event('content_block_start', { index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }), event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }));
    }
    out.push(event('content_block_stop', { index }));
  });
  out.push(event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }), event('message_stop', {}));
  return stream(out);
};

await check('BeeDazzle: a Claude model goes through its Anthropic endpoint with the sign-in, without fallbacks', async () => {
  const sent = [];
  const fetch = async (url, init) => {
    const headers = new Headers(init.headers);
    // The SDK sends the key as a bearer token or as x-api-key; the server takes either.
    sent.push({ url: String(url), key: headers.get('x-api-key') || headers.get('authorization')?.replace(/^Bearer /, ''), beta: headers.get('anthropic-beta'), body: JSON.parse(init.body) });
    if (sent.length === 1) return claudeStream([{ type: 'text', text: 'Looking. ' }, { type: 'tool_use', id: 'tu_1', name: 'query_page', input: { selector: 'aside' } }], 'tool_use');
    return claudeStream([{ type: 'text', text: 'Found the sidebar.' }], 'end_turn');
  };
  const events = [];
  const ran = [];
  const messages = [{ role: 'user', content: 'x' }];
  await runChat({ provider: 'beedazzle', Anthropic, api: API, apiKey: TOKEN, model: 'claude-sonnet-5-5', messages, fetch, execTool: async (n, i) => (ran.push([n, i]), { content: '{"count":1}' }), onEvent: (e) => events.push(e) });
  assert.equal(sent.length, 2);
  for (const r of sent) {
    assert.match(r.url, new RegExp(`^${API}/v1/ai/anthropic/v1/messages(\\?beta=true)?$`));
    assert.equal(r.key, TOKEN);
    assert.equal(r.beta, null);
    assert.ok(!('fallbacks' in r.body) && !('betas' in r.body), JSON.stringify(Object.keys(r.body)));
    assert.equal(r.body.model, 'claude-sonnet-5-5');
    assert.equal(r.body.stream, true);
  }
  assert.deepEqual(ran, [['query_page', { selector: 'aside' }]]);
  assert.deepEqual(events.map((e) => e.type).filter((t) => t !== 'usage'), ['text', 'tool', 'tool_result', 'text']);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  // Own-key Claude still asks for the fallbacks.
  const own = [];
  const ownFetch = async (url, init) => (own.push([String(url), JSON.parse(init.body)]), claudeStream([{ type: 'text', text: 'ok' }], 'end_turn'));
  await runChat({ provider: 'anthropic', Anthropic, apiKey: 'sk-ant-test', model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }], fetch: ownFetch, execTool: async () => ({}), onEvent: () => {} });
  assert.match(own[0][0], /^https:\/\/api\.anthropic\.com\/v1\/messages/);
  assert.equal(own[0][1].fallbacks, 'default');
});

const runOnce = (model, fetch, signal) => runChat({ provider: 'beedazzle', Anthropic, api: API, apiKey: TOKEN, model, messages: [{ role: 'user', content: 'x' }], fetch, signal, execTool: async () => ({}), onEvent: () => {} }).then(() => null, (e) => e);
const SAID = 'You have used your $10 of free credits. Add your own key on your dashboard to keep going.';

await check('BeeDazzle: credits used up (402 out_of_credits) reads in its words, with "Add your own key"', async () => {
  const openai = await runOnce('gpt-6.3-astra', async () => json({ error: { message: SAID, type: 'out_of_credits', code: 'out_of_credits' } }, 402));
  const claude = await runOnce('claude-opus-5-5', async () => json({ type: 'error', error: { type: 'out_of_credits', message: SAID } }, 402));
  for (const err of [openai, claude]) {
    assert.ok(err instanceof ProviderError, String(err));
    assert.deepEqual([err.provider, err.status, err.code], ['BeeDazzle', 402, 'out_of_credits']);
    assert.equal(providerErrorText(err), SAID);
    assert.equal(errorAction(err), 'add-key');
  }
  // All given out before this account had any.
  const none = await runOnce('gpt-6.3-astra', async () => json({ error: { message: '', type: 'no_credits', code: 'no_credits' } }, 402));
  assert.equal(providerErrorText(none), 'BeeDazzle AI’s free credits have all been given out.');
  assert.equal(errorAction(none), 'add-key');
});

await check('BeeDazzle: running out in the middle of a reply, on either endpoint', async () => {
  const claude = await runOnce('claude-opus-5-5', async () => stream([event('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }), event('error', { error: { type: 'out_of_credits', message: SAID } })]));
  const openai = await runOnce('gpt-6.3-astra', async () => stream([sse({ choices: [{ delta: { content: 'Hi' } }] }), sse({ error: { message: SAID, type: 'out_of_credits', code: 'out_of_credits' } })]));
  for (const err of [claude, openai]) {
    assert.deepEqual([err.status, err.code, providerErrorText(err), errorAction(err)], [402, 'out_of_credits', SAID, 'add-key']);
  }
});

await check("BeeDazzle: a refused sign-in, today's limit, a busy server, and a stopped request", async () => {
  const signedOut = await runOnce('claude-haiku-5-5', async () => json({ type: 'error', error: { type: 'unauthorized', message: 'Invalid token' } }, 401));
  assert.deepEqual([signedOut.status, providerErrorText(signedOut), errorAction(signedOut)], [401, 'BeeDazzle didn’t accept your sign-in. Sign in again.', 'sign-in']);
  const today = await runOnce('gpt-6.3-astra', async () => json({ error: { type: 'daily_limit', code: 'daily_limit' } }, 503));
  assert.equal(providerErrorText(today), 'BeeDazzle AI has reached today’s limit. Try again tomorrow, or add your own key.');
  assert.equal(errorAction(today), 'add-key');
  const busy = await runOnce('gpt-6.3-astra', async () => json({ error: { message: 'Another request is still running.', code: 'too_many_streams' } }, 429));
  assert.deepEqual([providerErrorText(busy), errorAction(busy)], ['Another request is still running.', null]);
  const offline = await runOnce('gpt-6.3-astra', async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(providerErrorText(offline), 'Could not reach BeeDazzle. Check your connection.');
  // A stop is the SDK's own error, not BeeDazzle's.
  const stop = new AbortController();
  stop.abort();
  const stopped = await runOnce('claude-opus-5-5', async () => claudeStream([{ type: 'text', text: 'x' }], 'end_turn'), stop.signal);
  assert.ok(stopped instanceof Anthropic.APIUserAbortError, String(stopped));
  // Other providers' errors carry no offer.
  assert.equal(errorAction(new ProviderError('OpenAI', 402, 'x')), null);
});

await check('BeeDazzle: the credits in words', () => {
  const models = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', via: 'credits' },
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', provider: 'openai', via: 'own_key' },
  ];
  const balance = (credits) => ({ available: true, used_usd: 2.58, requests: 12, credits: { granted: true, grant_usd: 10, used_usd: 2.58, reserved_usd: 0, left_usd: 7.42, granted_at: 1, spots_left: 40, ...credits }, keys: { anthropic: null, openai: { last4: 'abcd', added_at: 1 } }, models });
  assert.equal(creditsText(null, 'claude-opus-5-5'), '');
  assert.equal(creditsText(balance({}), 'claude-opus-5-5'), '$7.42 left');
  assert.equal(creditsText(balance({ left_usd: 7.4199 }), 'claude-opus-5-5'), '$7.41 left'); // never more than there is
  assert.equal(creditsSentence(balance({}), 'claude-opus-5-5'), '$7.42 of your $10 free credits left.');
  assert.equal(creditsText(balance({ left_usd: 0.004 }), 'claude-opus-5-5'), 'Less than 1¢ left');
  assert.equal(creditsText(balance({ left_usd: 0 }), 'claude-opus-5-5'), 'Free credits used up');
  assert.equal(creditsSentence(balance({ left_usd: 0 }), 'claude-opus-5-5'), 'Your free credits are used up.');
  assert.equal(outOfCredits(balance({ left_usd: 0 }), 'claude-opus-5-5'), true);
  assert.equal(outOfCredits(balance({ left_usd: 0.004 }), 'claude-opus-5-5'), false);
  // A model on a key they added doesn't touch the credits.
  assert.equal(creditsText(balance({ left_usd: 0 }), 'gpt-6.3-astra'), 'Using your OpenAI key');
  assert.equal(outOfCredits(balance({ left_usd: 0 }), 'gpt-6.3-astra'), false);
  // Before the first request, while there are some to give, and after they're all given out.
  assert.equal(creditsText(balance({ granted: false, left_usd: 0, granted_at: null }), 'claude-opus-5-5'), '$10 in free credits');
  assert.equal(creditsText(balance({ granted: false, left_usd: 0, spots_left: 0 }), 'claude-opus-5-5'), 'No free credits left');
  assert.equal(outOfCredits(balance({ granted: false, left_usd: 0, spots_left: 0 }), 'claude-opus-5-5'), true);
});

if (failures) {
  console.log(`\n${failures} provider check(s) failed`);
  process.exit(1);
}
console.log('\nproviders: all checks passed');
