// BeeDazzle AI against the real Amazon Bedrock: one small request per model, through the same code the
// server runs (an in-memory server, a throwaway account, the /v1/ai endpoints), plus Bedrock's raw
// ConverseStream usage for the GPT models so the ledger's reading of it can be checked. Costs a few
// cents. Needs the AWS keys the server will use:
//   AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… [AWS_REGION=us-east-1] node ops/ai/bedrock-smoke.mjs
// Prints each answer's first words, its token counts and what the credits were charged. Exit code 1 if
// any model failed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => path.join(here, '..', '..', 'server', 'src', f);
if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  console.error('Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (the IAM user the server will use).');
  process.exit(2);
}
process.env.API_URL ||= 'http://127.0.0.1:0';

const { createApp } = await import(src('main.js'));
const { config } = await import(src('config.js'));
const { MODELS } = await import(src('ai-models.js'));
const { bedrockClient } = await import(src('ai-bedrock.js'));
const { newId, newSecret, sha256 } = await import(src('util.js'));

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.server.address().port}`;
const userId = newId('usr');
app.h.run('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)', userId, 'smoke@example.com', Date.now());
const token = newSecret('bd_browser');
app.h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, 'browser', 'Smoke', 'bd_browser_smoke', ?, '[]', ?)`, newId('brw'), userId, sha256(token), Date.now());

const tool = { name: 'save_note', description: 'Save a short note.', schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } };
const ask = 'Call save_note once with the text "BeeDazzle smoke test", then say done in three words.';
let failed = 0;

for (const m of MODELS) {
  const started = Date.now();
  const res = m.provider === 'anthropic'
    ? await fetch(`${base}/v1/ai/anthropic/v1/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': token, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: m.id, max_tokens: 2000, stream: true, thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, cache_control: { type: 'ephemeral' },
        tools: [{ name: tool.name, description: tool.description, input_schema: tool.schema, eager_input_streaming: true }], messages: [{ role: 'user', content: ask }] }),
    })
    : await fetch(`${base}/v1/ai/openai/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ model: m.id, max_tokens: 2000, stream: true, tools: [{ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.schema } }], messages: [{ role: 'user', content: ask }] }),
    });
  const text = await res.text();
  const row = app.h.get('SELECT * FROM ai_usage WHERE user_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', userId);
  const toolCalled = /save_note/.test(text);
  const ok = res.status === 200 && row?.ok === 1 && toolCalled;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${m.id.padEnd(18)} HTTP ${res.status} in ${Date.now() - started} ms, tool called: ${toolCalled}`);
  if (res.status !== 200) console.log(`     ${text.slice(0, 400)}`);
  if (row) console.log(`     in ${row.input_tokens}, out ${row.output_tokens}, cache read ${row.cache_read_tokens}, cache write ${row.cache_write_tokens}: $${(row.cost_micros / 1e6).toFixed(6)}${row.error ? ` (${row.error})` : ''}`);
}

// Converse's own usage numbers for the GPT models: does inputTokens include cache reads? (ai-openai.js
// converseUsage decides from totalTokens; this shows what Bedrock sends.)
const bedrock = bedrockClient({ ...config.ai, endpoint: config.ai.bedrockUrl });
for (const m of MODELS.filter((x) => x.provider === 'openai')) {
  const res = await bedrock.call(m.bedrock, 'converse-stream', { messages: [{ role: 'user', content: [{ text: 'Say hi.' }] }], inferenceConfig: { maxTokens: 200 } });
  if (!res.ok) {
    console.log(`FAIL raw converse-stream ${m.bedrock}: HTTP ${res.status} ${await res.text()}`);
    failed++;
    continue;
  }
  for await (const ev of bedrock.events(res)) if (ev.type === 'metadata' || ev.error) console.log(`     raw ${m.bedrock} ${JSON.stringify(ev.json?.usage ?? ev.error)}`);
}

const b = await (await fetch(`${base}/v1/ai/balance`, { headers: { authorization: `Bearer ${token}` } })).json();
console.log(`credits: granted ${b.credits.granted}, used $${b.credits.used_usd.toFixed(4)}, left $${b.credits.left_usd.toFixed(4)}`);
app.server.close();
process.exit(failed ? 1 : 0);
