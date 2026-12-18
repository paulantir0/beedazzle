// The Anthropic Messages side of BeeDazzle AI: what of a client's request goes on to Claude (on
// Bedrock through InvokeModel in Anthropic's own format, or to Anthropic with the person's own key),
// and reading token counts out of the answers. Pure functions; ai.js does the I/O.
import { fail } from './http.js';

// The request fields passed on. Everything else (server-side fallbacks, fast mode, MCP servers,
// containers, compaction, metadata) is dropped: Bedrock doesn't take most of it, and some would cost
// money the ledger can't see.
const FIELDS = ['max_tokens', 'messages', 'system', 'tools', 'tool_choice', 'thinking', 'output_config', 'cache_control', 'stop_sequences', 'temperature', 'top_p', 'top_k'];
// Betas that only change how the model answers, never what a request costs beyond its tokens.
const BETAS = /^(interleaved-thinking-|fine-grained-tool-streaming-|thinking-|mid-conversation-|structured-outputs-|task-budgets-|token-efficient-tools-)/;

/** The cleaned body and the betas to keep, or a 400 the client can show. */
export function cleanMessagesBody(body, betaHeader) {
  if (!Array.isArray(body.messages) || !body.messages.length) fail(400, 'invalid_request_error', '"messages" must be a non-empty list.');
  if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1) fail(400, 'invalid_request_error', '"max_tokens" must be a positive whole number.');
  for (const t of body.tools ?? []) {
    if (t?.type && t.type !== 'custom') fail(400, 'invalid_request_error', `BeeDazzle AI runs your own tools only, not "${t.type}".`);
  }
  const clean = {};
  for (const k of FIELDS) if (body[k] !== undefined) clean[k] = body[k];
  const asked = [...String(betaHeader ?? '').split(','), ...(Array.isArray(body.betas) ? body.betas : [])].map((b) => String(b).trim()).filter(Boolean);
  return { clean, betas: [...new Set(asked.filter((b) => BETAS.test(b)))] };
}

/** Keeps the latest token counts from message_start / message_delta usage (or a whole message's). */
export function claudeUsage() {
  const u = { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0, known: false };
  return {
    u,
    apply(usage) {
      if (!usage || typeof usage !== 'object') return;
      const n = (v) => (Number.isFinite(v) ? v : null);
      if (n(usage.input_tokens) != null) (u.input = usage.input_tokens), (u.known = true);
      if (n(usage.output_tokens) != null) u.output = usage.output_tokens;
      if (n(usage.cache_read_input_tokens) != null) u.cache_read = usage.cache_read_input_tokens;
      const split = usage.cache_creation;
      if (split && (n(split.ephemeral_5m_input_tokens) != null || n(split.ephemeral_1h_input_tokens) != null)) {
        u.cache_write = split.ephemeral_5m_input_tokens ?? 0;
        u.cache_write_1h = split.ephemeral_1h_input_tokens ?? 0;
      } else if (n(usage.cache_creation_input_tokens) != null) {
        u.cache_write = usage.cache_creation_input_tokens;
        u.cache_write_1h = 0;
      }
    },
    // Bedrock's own count on the last event, used only when the events carried no usage.
    metrics(m) {
      if (!m || u.known) return;
      u.input = m.inputTokenCount ?? 0;
      u.output = m.outputTokenCount ?? 0;
      u.cache_read = m.cacheReadInputTokenCount ?? 0;
      u.cache_write = m.cacheWriteInputTokenCount ?? 0;
      u.known = true;
    },
  };
}

/**
 * Reads the usage out of an Anthropic SSE byte stream as it passes through (own-key requests), and
 * hands each event to `onEvent` (ai-chats.js keeps the answer's text).
 */
export function sseUsageReader(usage, onEvent = () => {}) {
  let buffer = '';
  const decoder = new TextDecoder();
  const line = (l) => {
    if (!l.startsWith('data:')) return;
    try {
      const ev = JSON.parse(l.slice(5));
      if (ev.type === 'message_start') usage.apply(ev.message?.usage);
      if (ev.type === 'message_delta') usage.apply(ev.usage);
      onEvent(ev);
    } catch {
      // Not JSON: not ours to read.
    }
  };
  return (chunk) => {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      line(buffer.slice(0, nl).replace(/\r$/, ''));
      buffer = buffer.slice(nl + 1);
    }
  };
}
