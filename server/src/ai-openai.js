// The OpenAI Chat Completions side of BeeDazzle AI: requests turned into Bedrock's Converse format
// for OpenAI's models on Bedrock, and Converse's answers (whole, or ConverseStream events) turned back
// into Chat Completions objects and chunks. Also what of a request goes on to OpenAI with the person's
// own key. Pure functions; ai.js does the I/O.
import { fail } from './http.js';
import { randomString } from './util.js';

// Passed on to OpenAI with someone's own key. Not `n` (several answers cost several times as much)
// and nothing that brings in tools run on OpenAI's side.
const OWN_KEY_FIELDS = ['messages', 'tools', 'tool_choice', 'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'stop', 'stream', 'reasoning_effort', 'response_format', 'parallel_tool_calls', 'seed'];

export function checkChatBody(body) {
  if (!Array.isArray(body.messages) || !body.messages.length) fail(400, 'invalid_request_error', '"messages" must be a non-empty list.');
  for (const t of body.tools ?? []) {
    if (t?.type !== 'function' || typeof t.function?.name !== 'string') fail(400, 'invalid_request_error', 'BeeDazzle AI runs your own function tools only.');
  }
  if (body.n != null && body.n !== 1) fail(400, 'invalid_request_error', 'BeeDazzle AI gives one answer per request ("n" must be 1).');
}

export const requestedMaxTokens = (body) => (Number.isInteger(body.max_completion_tokens) ? body.max_completion_tokens : Number.isInteger(body.max_tokens) ? body.max_tokens : null);

export function ownKeyBody(body, modelId) {
  const out = { model: modelId };
  for (const k of OWN_KEY_FIELDS) if (body[k] !== undefined) out[k] = body[k];
  // Ask for the token counts at the end of a stream, so the ledger can show what it cost.
  if (out.stream) out.stream_options = { include_usage: true };
  return out;
}

const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : p?.type === 'text' || p?.type === 'input_text' ? p.text ?? '' : p?.type === 'refusal' ? p.refusal ?? '' : '')).join('') : '';

function imageBlock(part) {
  const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
  const m = /^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/s.exec(String(url ?? ''));
  if (!m) fail(400, 'invalid_request_error', 'Send images as base64 data: URLs (PNG, JPEG, GIF or WebP).');
  return { image: { format: m[1] === 'jpg' ? 'jpeg' : m[1], source: { bytes: m[2] } } };
}

function userBlocks(content) {
  if (typeof content === 'string') return content ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.flatMap((p) => {
    if (typeof p === 'string') return p ? [{ text: p }] : [];
    if (p?.type === 'text' || p?.type === 'input_text') return p.text ? [{ text: p.text }] : [];
    if (p?.type === 'image_url') return [imageBlock(p)];
    fail(400, 'invalid_request_error', `BeeDazzle AI can't read "${p?.type}" message parts.`);
  });
}

function parseArgs(args) {
  if (args && typeof args === 'object') return args;
  try {
    const v = JSON.parse(String(args || '{}'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** A Chat Completions request as a Converse request (without the model, which goes in the URL). */
export function toConverse(body, maxTokens) {
  const system = [];
  const messages = [];
  const add = (role, blocks) => {
    if (!blocks.length) return;
    const last = messages[messages.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  };
  for (const m of body.messages) {
    if (m.role === 'system' || m.role === 'developer') {
      const t = textOf(m.content);
      if (t) system.push({ text: t });
    } else if (m.role === 'user') add('user', userBlocks(m.content));
    else if (m.role === 'assistant') {
      const t = textOf(m.content);
      add('assistant', [
        ...(t ? [{ text: t }] : []),
        ...(m.tool_calls ?? []).map((c) => ({ toolUse: { toolUseId: String(c.id), name: String(c.function?.name ?? ''), input: parseArgs(c.function?.arguments) } })),
      ]);
    } else if (m.role === 'tool') {
      add('user', [{ toolResult: { toolUseId: String(m.tool_call_id), content: [{ text: textOf(m.content) || '(empty)' }] } }]);
    } else fail(400, 'invalid_request_error', `Unknown message role "${m.role}".`);
  }
  const out = { messages, inferenceConfig: { maxTokens } };
  if (system.length) out.system = system;
  if (typeof body.temperature === 'number') out.inferenceConfig.temperature = body.temperature;
  if (typeof body.top_p === 'number') out.inferenceConfig.topP = body.top_p;
  if (body.stop) out.inferenceConfig.stopSequences = [].concat(body.stop).map(String);
  if (body.tools?.length) {
    out.toolConfig = {
      tools: body.tools.map((t) => ({
        toolSpec: {
          name: t.function.name,
          ...(t.function.description ? { description: t.function.description } : {}),
          inputSchema: { json: t.function.parameters ?? { type: 'object', properties: {} } },
        },
      })),
    };
    const choice = body.tool_choice;
    if (choice === 'required') out.toolConfig.toolChoice = { any: {} };
    else if (choice?.type === 'function' && choice.function?.name) out.toolConfig.toolChoice = { tool: { name: choice.function.name } };
    else if (choice === 'auto') out.toolConfig.toolChoice = { auto: {} };
  }
  return out;
}

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', tool_use: 'tool_calls', max_tokens: 'length', model_context_window_exceeded: 'length', content_filtered: 'content_filter', guardrail_intervened: 'content_filter' };

/**
 * Converse usage as the ledger counts it. Converse may count cache reads and writes inside
 * inputTokens or apart from it; totalTokens tells which.
 */
export function converseUsage(usage = {}) {
  const cache_read = usage.cacheReadInputTokens ?? 0;
  const cache_write = usage.cacheWriteInputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  let input = usage.inputTokens ?? 0;
  if ((cache_read || cache_write) && usage.totalTokens === input + output) input = Math.max(0, input - cache_read - cache_write);
  return { input, output, cache_read, cache_write };
}

const chatUsage = (u) => ({
  prompt_tokens: u.input + u.cache_read + u.cache_write,
  completion_tokens: u.output,
  total_tokens: u.input + u.cache_read + u.cache_write + u.output,
  prompt_tokens_details: { cached_tokens: u.cache_read },
});

const completionId = () => `chatcmpl-${randomString(24)}`;

/** A whole Converse answer as a chat.completion. */
export function fromConverse(answer, modelId) {
  const blocks = answer.output?.message?.content ?? [];
  const text = blocks.map((b) => b.text ?? '').join('');
  const calls = blocks.filter((b) => b.toolUse).map((b) => ({ id: b.toolUse.toolUseId, type: 'function', function: { name: b.toolUse.name, arguments: JSON.stringify(b.toolUse.input ?? {}) } }));
  const message = { role: 'assistant', content: text || (calls.length ? null : '') };
  if (calls.length) message.tool_calls = calls;
  return {
    id: completionId(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: modelId,
    choices: [{ index: 0, message, finish_reason: FINISH[answer.stopReason] ?? 'stop' }],
    usage: chatUsage(converseUsage(answer.usage)),
  };
}

/**
 * Turns ConverseStream events into chat.completion.chunk objects. push(type, event) returns the
 * chunks to send for that event; `usage` holds the token counts once the metadata event came, and
 * `streamed` the characters of answer sent (for an estimate when a stream is cut off).
 */
export function converseStream(modelId, includeUsage) {
  const id = completionId();
  const created = Math.floor(Date.now() / 1000);
  const toolIndex = new Map(); // Converse content block index -> tool call index
  const state = { usage: null, streamed: 0 };
  const chunk = (delta, finish = null) => ({ id, object: 'chat.completion.chunk', created, model: modelId, choices: [{ index: 0, delta, finish_reason: finish }] });
  state.push = (type, ev) => {
    if (type === 'messageStart') return [chunk({ role: 'assistant', content: '' })];
    if (type === 'contentBlockStart' && ev.start?.toolUse) {
      const index = toolIndex.size;
      toolIndex.set(ev.contentBlockIndex, index);
      return [chunk({ tool_calls: [{ index, id: ev.start.toolUse.toolUseId, type: 'function', function: { name: ev.start.toolUse.name, arguments: '' } }] })];
    }
    if (type === 'contentBlockDelta') {
      const d = ev.delta ?? {};
      if (typeof d.text === 'string' && d.text) {
        state.streamed += d.text.length;
        return [chunk({ content: d.text })];
      }
      if (d.toolUse && typeof d.toolUse.input === 'string') {
        state.streamed += d.toolUse.input.length;
        return [chunk({ tool_calls: [{ index: toolIndex.get(ev.contentBlockIndex) ?? 0, function: { arguments: d.toolUse.input } }] })];
      }
      return [];
    }
    if (type === 'messageStop') return [chunk({}, FINISH[ev.stopReason] ?? 'stop')];
    if (type === 'metadata') {
      state.usage = converseUsage(ev.usage);
      return includeUsage ? [{ id, object: 'chat.completion.chunk', created, model: modelId, choices: [], usage: chatUsage(state.usage) }] : [];
    }
    return [];
  };
  return state;
}

/**
 * Reads the usage chunk out of an OpenAI SSE byte stream as it passes through (own-key requests), and
 * hands each chunk to `onChunk` (ai-chats.js keeps the answer's text).
 */
export function chatSseUsageReader(onUsage, onChunk = () => {}) {
  let buffer = '';
  const decoder = new TextDecoder();
  return (bytes) => {
    buffer += decoder.decode(bytes, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      try {
        const c = JSON.parse(line.slice(5));
        if (c.usage) onUsage(fromChatUsage(c.usage));
        onChunk(c);
      } catch {
        // Not JSON.
      }
    }
  };
}

/** OpenAI's usage (prompt_tokens includes cached ones) as the ledger counts it. */
export function fromChatUsage(u = {}) {
  const cache_read = u.prompt_tokens_details?.cached_tokens ?? 0;
  return { input: Math.max(0, (u.prompt_tokens ?? 0) - cache_read), output: u.completion_tokens ?? 0, cache_read, cache_write: 0 };
}
