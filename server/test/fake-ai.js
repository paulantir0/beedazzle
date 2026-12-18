// A stand-in for Amazon Bedrock (InvokeModel, InvokeModelWithResponseStream, Converse,
// ConverseStream), Anthropic's API and OpenAI's API, so no test ever calls them. Bedrock requests must
// carry a SigV4 Authorization header of the right shape whose signature checks out with the test
// credentials; answers stream in Bedrock's binary event-stream framing.
//   const fake = await startFakeAi({ accessKeyId, secretAccessKey });  fake.url, fake.requests, fake.close()
// Steer the next answers with fake.claude / fake.gpt (text, tool, usage), or queue one answer per
// request in fake.claudeQueue / fake.gptQueue (a tool call, then the words after it); fake.delayMs, and
// fake.failNext = { status, type, message }.
import http from 'node:http';
import { encodeEventMessage, signV4 } from '../src/ai-bedrock.js';

export const GOOD_ANTHROPIC_KEY = 'sk-ant-api03-goodgoodgoodgoodgoodgood-1234';
export const GOOD_OPENAI_KEY = 'sk-proj-goodgoodgoodgoodgoodgood-5678';

const SIGV4 = /^AWS4-HMAC-SHA256 Credential=([A-Z0-9]+)\/(\d{8})\/([a-z0-9-]+)\/bedrock\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/;

export async function startFakeAi({ accessKeyId, secretAccessKey, region = 'us-east-1' }) {
  const fake = {
    requests: [], // { path, headers, body } for every request
    claude: { text: 'Hello from Claude.', tool: null, usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    gpt: { text: 'Hello from GPT.', tool: null, usage: { inputTokens: 800, outputTokens: 100, totalTokens: 900 } },
    claudeQueue: [],
    gptQueue: [],
    delayMs: 0,
    failNext: null,
    cutNext: false, // the next stream stops after its first event, without its last ones
  };

  const event = (type, payload) => encodeEventMessage({ ':event-type': type, ':content-type': 'application/json', ':message-type': 'event' }, JSON.stringify(payload));
  const chunk = (anthropicEvent) => event('chunk', { bytes: Buffer.from(JSON.stringify(anthropicEvent)).toString('base64'), p: 'abcdefgh' });

  function checkSignature(req, raw) {
    const m = SIGV4.exec(String(req.headers.authorization ?? ''));
    if (!m) return 'the Authorization header is not SigV4';
    const [, keyId, day, reg, signed] = m;
    if (keyId !== accessKeyId || reg !== region) return 'wrong credential scope';
    const amzDate = String(req.headers['x-amz-date'] ?? '');
    if (!/^\d{8}T\d{6}Z$/.test(amzDate) || amzDate.slice(0, 8) !== day) return 'bad x-amz-date';
    const names = signed.split(';');
    if (!names.includes('host') || !names.includes('x-amz-date')) return 'host and x-amz-date must be signed';
    const headers = Object.fromEntries(names.filter((n) => n !== 'host' && n !== 'x-amz-date' && n !== 'x-amz-security-token').map((n) => [n, req.headers[n]]));
    const date = new Date(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`);
    const expected = signV4({ method: req.method, url: `http://${req.headers.host}${req.url}`, headers, body: raw, credentials: { accessKeyId, secretAccessKey, sessionToken: req.headers['x-amz-security-token'] }, region, service: 'bedrock', date });
    return expected.authorization === req.headers.authorization ? null : 'the signature does not match';
  }

  async function bedrock(req, res, raw, body) {
    const problem = checkSignature(req, raw);
    if (problem) {
      res.writeHead(403, { 'content-type': 'application/json', 'x-amzn-errortype': 'InvalidSignatureException:http://internal.amazon.com/coral/com.amazon.coral.service/' });
      return res.end(JSON.stringify({ message: problem }));
    }
    const [, modelId, action] = /^\/model\/([^/]+)\/([a-z-]+)$/.exec(req.url) ?? [];
    if (fake.failNext) {
      const f = fake.failNext;
      fake.failNext = null;
      res.writeHead(f.status, { 'content-type': 'application/json', 'x-amzn-errortype': `${f.type}:http://internal.amazon.com/coral/` });
      return res.end(JSON.stringify({ message: f.message ?? 'failed' }));
    }
    const cut = fake.cutNext;
    fake.cutNext = false;
    const model = decodeURIComponent(modelId);
    if (action === 'invoke-with-response-stream' || action === 'invoke') {
      const c = { ...fake.claude, ...(fake.claudeQueue.shift() ?? {}) };
      const content = [{ type: 'text', text: c.text }, ...(c.tool ? [{ type: 'tool_use', id: 'toolu_fake1', name: c.tool.name, input: c.tool.input }] : [])];
      const stop = c.tool ? 'tool_use' : 'end_turn';
      if (action === 'invoke') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ id: 'msg_fake', type: 'message', role: 'assistant', model, content, stop_reason: stop, usage: c.usage }));
      }
      res.writeHead(200, { 'content-type': 'application/vnd.amazon.eventstream' });
      res.write(chunk({ type: 'message_start', message: { id: 'msg_fake', type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { ...c.usage, output_tokens: 1 } } }));
      if (cut) return res.end();
      res.write(chunk({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
      for (const piece of c.text.match(/.{1,5}/gs) ?? []) res.write(chunk({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }));
      res.write(chunk({ type: 'content_block_stop', index: 0 }));
      if (c.tool) {
        const json = JSON.stringify(c.tool.input);
        res.write(chunk({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_fake1', name: c.tool.name, input: {} } }));
        res.write(chunk({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json.slice(0, 8) } }));
        res.write(chunk({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json.slice(8) } }));
        res.write(chunk({ type: 'content_block_stop', index: 1 }));
      }
      res.write(chunk({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: c.usage.output_tokens } }));
      res.write(chunk({ type: 'message_stop', 'amazon-bedrock-invocationMetrics': { inputTokenCount: c.usage.input_tokens, outputTokenCount: c.usage.output_tokens, invocationLatency: 10, firstByteLatency: 5 } }));
      return res.end();
    }
    if (action === 'converse-stream' || action === 'converse') {
      const g = { ...fake.gpt, ...(fake.gptQueue.shift() ?? {}) };
      if (action === 'converse') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const content = [{ text: g.text }, ...(g.tool ? [{ toolUse: { toolUseId: 'tooluse_fake1', name: g.tool.name, input: g.tool.input } }] : [])];
        return res.end(JSON.stringify({ output: { message: { role: 'assistant', content } }, stopReason: g.tool ? 'tool_use' : 'end_turn', usage: g.usage, metrics: { latencyMs: 10 } }));
      }
      res.writeHead(200, { 'content-type': 'application/vnd.amazon.eventstream' });
      res.write(event('messageStart', { role: 'assistant', p: 'abc' }));
      if (cut) return res.end();
      for (const piece of g.text.match(/.{1,4}/gs) ?? []) res.write(event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: piece }, p: 'ab' }));
      res.write(event('contentBlockStop', { contentBlockIndex: 0 }));
      if (g.tool) {
        const json = JSON.stringify(g.tool.input);
        res.write(event('contentBlockStart', { contentBlockIndex: 1, start: { toolUse: { toolUseId: 'tooluse_fake1', name: g.tool.name } } }));
        res.write(event('contentBlockDelta', { contentBlockIndex: 1, delta: { toolUse: { input: json.slice(0, 6) } } }));
        res.write(event('contentBlockDelta', { contentBlockIndex: 1, delta: { toolUse: { input: json.slice(6) } } }));
        res.write(event('contentBlockStop', { contentBlockIndex: 1 }));
      }
      res.write(event('messageStop', { stopReason: g.tool ? 'tool_use' : 'end_turn' }));
      res.write(event('metadata', { usage: g.usage, metrics: { latencyMs: 10 } }));
      return res.end();
    }
    res.writeHead(404, { 'content-type': 'application/json', 'x-amzn-errortype': 'UnknownOperationException' });
    res.end('{}');
  }

  // Anthropic's and OpenAI's own APIs, for people's own keys.
  function direct(req, res, body) {
    const anthropicKey = req.headers['x-api-key'];
    const openaiKey = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
    if (req.url.startsWith('/anthropic/')) {
      if (anthropicKey !== GOOD_ANTHROPIC_KEY) return res.writeHead(401, { 'content-type': 'application/json' }), res.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
      if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'application/json' }), res.end('{"data":[{"id":"claude-opus-5-5"}]}');
      const c = fake.claude;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      send({ type: 'message_start', message: { id: 'msg_direct', type: 'message', role: 'assistant', model: body.model, content: [], usage: { ...c.usage, output_tokens: 1 } } });
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello with your own key.' } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: c.usage.output_tokens } });
      send({ type: 'message_stop' });
      return res.end();
    }
    if (req.url.startsWith('/openai/')) {
      if (openaiKey !== GOOD_OPENAI_KEY) return res.writeHead(401, { 'content-type': 'application/json' }), res.end('{"error":{"message":"Incorrect API key provided","type":"invalid_request_error","code":"invalid_api_key"}}');
      if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'application/json' }), res.end('{"object":"list","data":[{"id":"gpt-6.3-astra"}]}');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const base = { id: 'chatcmpl-direct', object: 'chat.completion.chunk', created: 1, model: body.model };
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello with your own key.' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
      if (body.stream_options?.include_usage) res.write(`data: ${JSON.stringify({ ...base, choices: [], usage: { prompt_tokens: 500, completion_tokens: 50, total_tokens: 550, prompt_tokens_details: { cached_tokens: 100 } } })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    res.writeHead(404);
    res.end();
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      // Left empty.
    }
    fake.requests.push({ method: req.method, path: req.url, headers: req.headers, body });
    if (fake.delayMs) await new Promise((r) => setTimeout(r, fake.delayMs));
    if (req.url.startsWith('/model/')) return bedrock(req, res, raw, body);
    return direct(req, res, body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  fake.url = `http://127.0.0.1:${port}`;
  fake.anthropicUrl = `${fake.url}/anthropic`;
  fake.openaiUrl = `${fake.url}/openai`;
  fake.close = () => new Promise((r) => server.close(r));
  return fake;
}
