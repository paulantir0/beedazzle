// The text of BeeDazzle AI chats, kept so people can read them back on their dashboard's Usage page
// until they delete them (or their account). Only requests that pass through this server are kept:
// the extension's chats on BeeDazzle's credits or with a key saved on the dashboard.
//
// The extension sends a chat's whole message list with every request of its agent loop, and no chat
// id. So a chat is found by its messages: each message's hash covers every message before it, and a
// request whose hashes start like a chat's last request (or share its first two messages) belongs to
// that chat. A request may name its chat instead (`x-beedazzle-chat` header or `chat_id` in the body).
// Each request replaces the chat's messages with its own longer list and the reply it got.
//
// Kept: text, tool calls and their answers (which can quote the page: it is the person's own chat).
// Not kept: pictures and files (a placeholder stands in), the system prompt, tool definitions, model
// thinking, and anything from the request's headers.
import { LIMITS } from './config.js';
import { fail } from './http.js';
import { modelById } from './ai-models.js';
import { newId, now, sha256 } from './util.js';

const hash = (s) => sha256(s).slice(0, 32);
const CLIENT_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

// ---------- reading what a request sends ----------

/** The chat a request belongs to, before it runs: { head, chain, clientId, messages, title, site }. */
export function chatOf(userId, { system, messages, clientId }) {
  const chain = [];
  messages.forEach((m, i) => chain.push(hash(i ? chain[i - 1] + JSON.stringify(m) : `${userId}\n${JSON.stringify(system ?? null)}\n${JSON.stringify(m)}`)));
  const id = typeof clientId === 'string' && CLIENT_ID.test(clientId) ? clientId : null;
  return { head: chain[0], chain, clientId: id };
}

/** An Anthropic Messages request's chat: its system prompt apart, its messages in the kept form. */
export function claudeChat(userId, body, clientId) {
  const chat = chatOf(userId, { system: body.system, messages: body.messages, clientId });
  return { ...chat, messages: fromClaude(body.messages) };
}

/** A Chat Completions request's chat. System and developer messages count as its system prompt. */
export function openaiChat(userId, body, clientId) {
  const system = body.messages.filter((m) => m?.role === 'system' || m?.role === 'developer');
  const rest = body.messages.filter((m) => m?.role !== 'system' && m?.role !== 'developer');
  const chat = chatOf(userId, { system, messages: rest.length ? rest : body.messages, clientId });
  return { ...chat, messages: fromChatCompletions(rest) };
}

// The extension's user messages: <page url="…" title="…">outline</page>, the site's saved changes,
// errors, then <request>what the person asked</request>. Shown as the request, the page, and the rest
// folded away.
function userText(text) {
  const asked = /<request>\n?([\s\S]*?)\n?<\/request>/.exec(text);
  if (!asked) return [{ type: 'text', text }];
  const parts = [];
  const page = /<page url=("(?:[^"\\]|\\.)*")(?: title=("(?:[^"\\]|\\.)*"))?/.exec(text);
  if (page) {
    try {
      parts.push({ type: 'page', url: String(JSON.parse(page[1])), title: page[2] ? String(JSON.parse(page[2])) : '' });
    } catch {
      // Not the extension's quoting: the page stays in the context below.
    }
  }
  const context = (text.slice(0, asked.index) + text.slice(asked.index + asked[0].length)).trim();
  if (context) parts.push({ type: 'context', text: context });
  parts.push({ type: 'text', text: asked[1] });
  return parts;
}

const PICTURE = { type: 'picture' };
const isPicture = (b) => b?.type === 'image' || b?.type === 'image_url' || b?.type === 'input_image';
const isFile = (b) => b?.type === 'document' || b?.type === 'file' || b?.type === 'input_file';

// A tool's answer as text; pictures in it become a word.
function resultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (typeof b === 'string' ? b : b?.type === 'text' ? String(b.text ?? '') : isPicture(b) ? '[picture]' : isFile(b) ? '[file]' : '')).filter(Boolean).join('\n');
}

// Messages in one role after another, with tool answers named after their calls.
function finish(messages) {
  const names = new Map();
  const out = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool') names.set(p.id, p.name);
      if (p.type === 'tool_result') p.name = names.get(p.id) ?? null;
    }
    if (!m.parts.length) continue;
    const last = out.at(-1);
    if (last?.role === m.role) last.parts.push(...m.parts);
    else out.push(m);
  }
  return out;
}

function claudeParts(role, content) {
  if (typeof content === 'string') return role === 'user' ? userText(content) : content ? [{ type: 'text', text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.flatMap((b) => {
    if (b?.type === 'text') return role === 'user' ? userText(String(b.text ?? '')) : b.text ? [{ type: 'text', text: String(b.text) }] : [];
    if (isPicture(b)) return [PICTURE];
    if (isFile(b)) return [{ type: 'text', text: '[file]' }];
    if (b?.type === 'tool_use') return [{ type: 'tool', id: String(b.id ?? ''), name: String(b.name ?? ''), input: b.input && typeof b.input === 'object' ? b.input : {} }];
    if (b?.type === 'tool_result') return [{ type: 'tool_result', id: String(b.tool_use_id ?? ''), name: null, text: resultText(b.content), error: !!b.is_error }];
    return []; // thinking, redacted thinking, and anything else
  });
}

/** Anthropic Messages messages in the kept form: [{ role, parts }]. */
export function fromClaude(messages = []) {
  return finish(messages.filter((m) => m?.role === 'user' || m?.role === 'assistant').map((m) => ({ role: m.role, parts: claudeParts(m.role, m.content) })));
}

function parseArgs(args) {
  if (args && typeof args === 'object') return args;
  try {
    const v = JSON.parse(String(args || '{}'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return { arguments: String(args) };
  }
}

/** Chat Completions messages (without the system ones) in the kept form. */
export function fromChatCompletions(messages = []) {
  return finish(messages.map((m) => {
    if (m?.role === 'user') {
      if (typeof m.content === 'string') return { role: 'user', parts: userText(m.content) };
      const parts = (Array.isArray(m.content) ? m.content : []).flatMap((p) => (typeof p === 'string' ? userText(p) : p?.type === 'text' || p?.type === 'input_text' ? userText(String(p.text ?? '')) : isPicture(p) ? [PICTURE] : isFile(p) ? [{ type: 'text', text: '[file]' }] : []));
      return { role: 'user', parts };
    }
    if (m?.role === 'assistant') {
      const text = resultText(m.content);
      return {
        role: 'assistant',
        parts: [
          ...(text ? [{ type: 'text', text }] : []),
          ...(Array.isArray(m.tool_calls) ? m.tool_calls : []).map((c) => ({ type: 'tool', id: String(c?.id ?? ''), name: String(c?.function?.name ?? ''), input: parseArgs(c?.function?.arguments) })),
        ],
      };
    }
    if (m?.role === 'tool') {
      const text = resultText(m.content);
      // The extension starts a failed tool's answer with "Error: " in this format.
      return { role: 'user', parts: [{ type: 'tool_result', id: String(m.tool_call_id ?? ''), name: null, text, error: /^Error: /.test(text) }] };
    }
    return { role: 'user', parts: [] };
  }));
}

// ---------- the reply, as it streams by ----------

/** Collects a Claude answer from its stream events (or a whole message): reply() is its message. */
export function claudeReply() {
  const blocks = [];
  return {
    message(msg) {
      if (Array.isArray(msg?.content)) blocks.splice(0, blocks.length, ...msg.content.map((b) => ({ ...b })));
    },
    event(ev) {
      if (ev?.type === 'content_block_start' && Number.isInteger(ev.index)) blocks[ev.index] = { ...ev.content_block, json: '' };
      if (ev?.type === 'content_block_delta' && blocks[ev.index]) {
        const b = blocks[ev.index];
        if (ev.delta?.type === 'text_delta') b.text = (b.text ?? '') + String(ev.delta.text ?? '');
        if (ev.delta?.type === 'input_json_delta') b.json += String(ev.delta.partial_json ?? '');
      }
    },
    reply() {
      const content = blocks.filter(Boolean).map(({ json, ...b }) => (b.type === 'tool_use' && json ? { ...b, input: parseArgs(json) } : b));
      return fromClaude([{ role: 'assistant', content }]);
    },
  };
}

/** Collects a Chat Completions answer from its chunks (or a whole completion). */
export function chatReply() {
  let text = '';
  const calls = [];
  let whole = null;
  return {
    message(answer) {
      whole = answer?.choices?.[0]?.message ?? null;
    },
    chunk(c) {
      const d = c?.choices?.[0]?.delta;
      if (!d) return;
      if (typeof d.content === 'string') text += d.content;
      for (const t of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
        const i = Number.isInteger(t.index) ? t.index : calls.length;
        calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (t.id) calls[i].id = t.id;
        if (t.function?.name) calls[i].function.name += t.function.name;
        if (t.function?.arguments) calls[i].function.arguments += t.function.arguments;
      }
    },
    reply() {
      return fromChatCompletions([whole ?? { role: 'assistant', content: text, tool_calls: calls.filter(Boolean) }]);
    },
  };
}

// ---------- the size cap ----------

const size = (v) => Buffer.byteLength(JSON.stringify(v));

/**
 * Fits a chat's messages in `max` bytes of JSON: the oldest tool answers go first, then what was sent
 * along with the oldest messages, then the oldest messages after the first, then the ends of what is
 * left. Returns { messages, trimmed }.
 */
export function capMessages(messages, max = LIMITS.aiChatBytes) {
  let total = size(messages);
  if (total <= max) return { messages, trimmed: false };
  const out = structuredClone(messages);
  const shrink = (p, key) => {
    const before = size(p);
    p[key] = '';
    p.trimmed = true;
    total -= before - size(p);
  };
  for (const kind of ['tool_result', 'context']) {
    for (const m of out) {
      for (const p of m.parts) {
        if (total <= max) return { messages: out, trimmed: true };
        if (p.type === kind && p.text) shrink(p, 'text');
      }
    }
  }
  while (total > max && out.length > 2) total -= size(out.splice(1, 1)[0]) + 1;
  for (const m of out) {
    for (const p of m.parts) {
      if (total <= max) break;
      if (typeof p.text === 'string' && p.text.length > 200) {
        const before = size(p);
        p.text = `${p.text.slice(0, 200)}…`;
        p.trimmed = true;
        total -= before - size(p);
      }
      if (p.type === 'tool' && size(p.input) > 200) {
        const before = size(p);
        p.input = {};
        p.trimmed = true;
        total -= before - size(p);
      }
    }
  }
  // Only a request of thousands of tiny parts gets here: each message keeps its first ones.
  for (const m of out.toReversed()) while (total > max && m.parts.length > 1) total -= size(m.parts.pop()) + 1;
  return { messages: out, trimmed: true };
}

// ---------- titles and sites ----------

const clean = (s) => String(s).replace(/\s+/g, ' ').trim();

function titleOf(messages) {
  const first = messages.find((m) => m.role === 'user')?.parts.find((p) => p.type === 'text' && clean(p.text));
  const t = first ? clean(first.text) : '';
  return !t ? 'Chat' : t.length > 120 ? `${t.slice(0, 119).trimEnd()}…` : t;
}

function siteOf(messages) {
  const page = messages.find((m) => m.role === 'user')?.parts.find((p) => p.type === 'page');
  try {
    const u = new URL(page?.url);
    return /^https?:$/.test(u.protocol) ? u.hostname : null;
  } catch {
    return null;
  }
}

// ---------- storage and the dashboard's routes ----------

export function createChats({ h, sec, limit, errors }) {
  const label = (id) => modelById(id)?.label ?? id;
  const usd = (micros) => micros / 1e6;

  // The chat a request continues, or null for a new one.
  function find(userId, chat) {
    if (chat.clientId) return h.get('SELECT id, chain, models, via FROM ai_chats WHERE user_id = ? AND client_id = ?', userId, chat.clientId) ?? null;
    const last = h.get('SELECT id, chain, models, via FROM ai_chats WHERE user_id = ? AND head = ? ORDER BY updated_at DESC LIMIT 1', userId, chat.head);
    if (!last) return null;
    const before = JSON.parse(last.chain);
    let same = 0;
    while (same < before.length && same < chat.chain.length && before[same] === chat.chain[same]) same++;
    // It goes on from that chat's last request, or is the same chat asked again from an earlier point.
    // Only its first message alike (the same question asked anew) is a new chat.
    return same === before.length || same >= 2 ? last : null;
  }

  /**
   * Keeps one settled request's text in its chat: `chat` from claudeChat/openaiChat, `reply` the
   * answer's messages (empty when it failed before answering). Links the ledger row to the chat.
   */
  function keep(userId, rowId, chat, reply, { model, via, ok, error, inputTokens, outputTokens, costMicros }) {
    const { messages, trimmed } = capMessages(finish([...chat.messages, ...reply]));
    const json = JSON.stringify(messages);
    const bytes = Buffer.byteLength(json);
    const t = now();
    h.tx(() => {
      const found = find(userId, chat);
      let id;
      if (found) {
        id = found.id;
        const models = JSON.parse(found.models);
        if (!models.includes(model)) models.push(model);
        h.run(
          `UPDATE ai_chats SET head = ?, chain = ?, updated_at = ?, title = ?, site = COALESCE(site, ?), models = ?, via = ?, messages = ?, bytes = ?, trimmed = ?,
           requests = requests + 1, input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, cost_micros = cost_micros + ?, ok = ?, error = ? WHERE id = ?`,
          chat.head, JSON.stringify(chat.chain), t, titleOf(messages), siteOf(messages), JSON.stringify(models), found.via === via ? via : 'both', json, bytes, trimmed ? 1 : 0,
          inputTokens, outputTokens, costMicros, ok ? 1 : 0, ok ? null : error, id,
        );
      } else {
        id = newId('aic');
        h.run(
          `INSERT INTO ai_chats (id, user_id, client_id, head, chain, created_at, updated_at, title, site, models, via, messages, bytes, trimmed,
           requests, input_tokens, output_tokens, cost_micros, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
          id, userId, chat.clientId, chat.head, JSON.stringify(chat.chain), t, t, titleOf(messages), siteOf(messages), JSON.stringify([model]), via, json, bytes, trimmed ? 1 : 0,
          inputTokens, outputTokens, costMicros, ok ? 1 : 0, ok ? null : error,
        );
      }
      h.run('UPDATE ai_usage SET chat_id = ? WHERE id = ?', id, rowId);
    });
  }

  const summary = (c) => ({
    id: c.id, title: c.title, site: c.site, models: JSON.parse(c.models).map((id) => ({ id, label: label(id) })), via: c.via,
    created_at: c.created_at, updated_at: c.updated_at, requests: c.requests, input_tokens: c.input_tokens, output_tokens: c.output_tokens,
    usd: usd(c.cost_micros), ok: !!c.ok, error: c.ok ? null : errors[c.error] ?? errors.upstream,
  });
  const COLUMNS = 'id, title, site, models, via, created_at, updated_at, requests, input_tokens, output_tokens, cost_micros, ok, error';

  // Newest first, `limit` at a time; `cursor` is the last one's "<updated_at>.<id>".
  function list(userId, cursor, n) {
    n = Math.min(Math.max(Math.floor(Number(n)) || 20, 1), 50);
    const m = /^(\d{1,15})\.(aic_[A-Za-z0-9]{1,40})$/.exec(String(cursor ?? ''));
    const rows = m
      ? h.all(`SELECT ${COLUMNS} FROM ai_chats WHERE user_id = ? AND (updated_at < ? OR (updated_at = ? AND id < ?)) ORDER BY updated_at DESC, id DESC LIMIT ?`, userId, Number(m[1]), Number(m[1]), m[2], n + 1)
      : h.all(`SELECT ${COLUMNS} FROM ai_chats WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`, userId, n + 1);
    const more = rows.length > n;
    const page = rows.slice(0, n);
    return {
      chats: page.map(summary),
      next: more ? `${page.at(-1).updated_at}.${page.at(-1).id}` : null,
      total: h.get('SELECT COUNT(*) AS n FROM ai_chats WHERE user_id = ?', userId).n,
    };
  }

  // One chat, only ever its owner's: anyone else's id is "not found", the same as a deleted one.
  function read(userId, id, present) {
    const c = h.get(`SELECT ${COLUMNS}, messages, trimmed FROM ai_chats WHERE id = ? AND user_id = ?`, String(id), userId) ?? fail(404, 'not_found', 'No such chat.');
    return {
      chat: { ...summary(c), messages: JSON.parse(c.messages), trimmed: !!c.trimmed },
      requests: h.all('SELECT * FROM ai_usage WHERE user_id = ? AND chat_id = ? AND settled_at IS NOT NULL ORDER BY at', userId, c.id).map((r) => present({ ...r, site: c.site })),
    };
  }

  const actor = (ctx) => ({ type: 'web', id: ctx.me.session.id, name: 'dashboard' });

  function remove(ctx, userId, id) {
    const c = h.get('SELECT requests FROM ai_chats WHERE id = ? AND user_id = ?', String(id), userId) ?? fail(404, 'not_found', 'No such chat.');
    h.run('DELETE FROM ai_chats WHERE id = ? AND user_id = ?', String(id), userId);
    // No title or site in the log: they are the chat's own words, and they go with it.
    sec.record(userId, { action: 'ai_chat_deleted', ip: ctx.ip, actor: actor(ctx), detail: { requests: c.requests }, ua: ctx.ua });
    return { ok: true };
  }

  function removeAll(ctx, userId) {
    const deleted = h.run('DELETE FROM ai_chats WHERE user_id = ?', userId).changes;
    sec.record(userId, { action: 'ai_chats_deleted', ip: ctx.ip, actor: actor(ctx), detail: { count: deleted }, ua: ctx.ua });
    return { ok: true, deleted };
  }

  function register(site, present) {
    const need = (ctx) => {
      const me = ctx.me ?? fail(401, 'signed_out', 'Sign in first.');
      if (!limit(`ai:chats:${me.user.id}`, 120, 60_000)) fail(429, 'rate_limited', 'Slow down.');
      return me.user;
    };
    site.route('GET', '/api/ai/chats', (ctx) => list(need(ctx).id, ctx.url.searchParams.get('cursor'), ctx.url.searchParams.get('limit')));
    site.route('GET', '/api/ai/chats/:id', (ctx) => read(need(ctx).id, ctx.params.id, present));
    site.route('DELETE', '/api/ai/chats', (ctx) => removeAll(ctx, need(ctx).id));
    site.route('DELETE', '/api/ai/chats/:id', (ctx) => remove(ctx, need(ctx).id, ctx.params.id));
  }

  return { keep, list, read, register };
}
