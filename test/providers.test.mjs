// The OpenAI-compatible providers (extension/providers.js) against a fake fetch: settings and their
// migration from the Claude-only fields, model lists and picks, and one streamed turn with a tool
// call split across chunks, a tool result, and the final answer. No network, no keys.
import assert from 'node:assert/strict';
import { apiSettings, listModels, pickModel, runCompatTurn, providerErrorText, ProviderError } from '../extension/providers.js';
import { SYSTEM_PROMPT } from '../extension/agent.js';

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
  assert.equal(providerErrorText(err), 'OpenAI rejected your API key. Check it in settings.');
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
    assert.equal(init.headers['X-Title'], 'TamperAgent');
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
  assert.equal(providerErrorText(err), "OpenAI doesn't offer that model to this key. Pick another in settings.");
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
  assert.match(bodies[1].messages[0].content, /^<instructions>\nYou are TamperAgent/);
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

if (failures) {
  console.log(`\n${failures} provider check(s) failed`);
  process.exit(1);
}
console.log('\nproviders: all checks passed');
