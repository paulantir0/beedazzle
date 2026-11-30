// The AI providers the side panel and the keybind menu can use with the user's own API key:
// Anthropic (Claude, through its SDK and the loop in agent.js), and three that speak OpenAI's Chat
// Completions format, run by the loop below: OpenAI, Google Gemini (its OpenAI-compatible endpoint)
// and OpenRouter. Kept free of chrome.* calls so it can be tested in Node. A key is only ever sent
// to the provider it belongs to.

import { MODELS as CLAUDE_MODELS, DEFAULT_MODEL as CLAUDE_DEFAULT, SYSTEM_PROMPT, TOOLS, validateToolInput, runTurn as runClaudeTurn } from './agent.js';

export const PROVIDERS = {
  anthropic: {
    label: 'Anthropic (Claude)',
    name: 'Anthropic',
    keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    fallbackModel: CLAUDE_DEFAULT,
  },
  openai: {
    label: 'OpenAI',
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    keyHint: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    fallbackModel: 'gpt-5',
  },
  google: {
    label: 'Google Gemini',
    name: 'Google',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    fallbackModel: 'gemini-2.5-pro',
  },
  openrouter: {
    label: 'OpenRouter (any model)',
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    keyHint: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/keys',
    fallbackModel: 'anthropic/claude-sonnet-4.5',
    // OpenRouter's optional app attribution.
    headers: { 'HTTP-Referer': 'https://tamperagent.com', 'X-Title': 'TamperAgent' },
  },
};
export const PROVIDER_IDS = Object.keys(PROVIDERS);

/** The chrome.storage.local keys apiSettings reads. */
export const API_SETTING_KEYS = ['provider', 'apiKeys', 'models', 'apiKey', 'model'];

/** The chosen provider, its key and model, from stored settings. Before 0.6 there was only a Claude key (`apiKey`, `model`). */
export function apiSettings(s = {}) {
  const provider = PROVIDERS[s.provider] ? s.provider : 'anthropic';
  const keys = { ...(s.apiKeys || {}) };
  if (!keys.anthropic && s.apiKey) keys.anthropic = s.apiKey;
  const models = { ...(s.models || {}) };
  if (!models.anthropic && s.model) models.anthropic = s.model;
  if (!CLAUDE_MODELS.some((m) => m.id === models.anthropic)) models.anthropic = CLAUDE_DEFAULT;
  return { provider, keys, models, key: keys[provider] || '', model: models[provider] || PROVIDERS[provider].fallbackModel };
}

export class ProviderError extends Error {
  constructor(provider, status, message, code = null) {
    super(message);
    this.provider = provider;
    this.status = status;
    this.code = code; // 'no_tools': the model can't call tools at all
  }
}

/** What to tell the user about an error from one of these providers, or null if it isn't one. */
export function providerErrorText(e) {
  if (!(e instanceof ProviderError)) return null;
  const who = e.provider;
  if (e.code === 'no_tools') return `That model can't use tools, which TamperAgent needs to change pages. Pick another model in settings.`;
  if (e.status === 0) return `Could not reach ${who}. Check your connection.`;
  if (e.status === 401) return `${who} rejected your API key. Check it in settings.`;
  if (e.status === 402) return `${who} says this account is out of credit.`;
  if (e.status === 403) return `This ${who} key isn't allowed to do that: ${e.message}`;
  if (e.status === 404) return `${who} doesn't offer that model to this key. Pick another in settings.`;
  if (e.status === 429) return `Rate limited by ${who}. Wait a moment and try again.`;
  return `${who} error ${e.status}: ${e.message}`;
}

const headersFor = (p, key) => ({ authorization: `Bearer ${key}`, ...(p.headers || {}) });

async function errorFrom(p, res) {
  let message = '';
  try {
    const body = await res.json();
    const err = Array.isArray(body) ? body[0]?.error : body.error;
    message = (typeof err === 'string' ? err : err?.message) || body.message || '';
  } catch {
    // Not JSON; the status says enough.
  }
  return new ProviderError(p.name, res.status, message || res.statusText || `HTTP ${res.status}`);
}

async function call(p, f, url, init) {
  let res;
  try {
    res = await f(url, init);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ProviderError(p.name, 0, String(e?.message || e));
  }
  if (!res.ok) throw await errorFrom(p, res);
  return res;
}

/**
 * The chat models this key can use, sorted by id. Also checks the key: a bad one throws a
 * ProviderError (401 and friends).
 */
export async function listModels(provider, key, { fetch: f = globalThis.fetch, signal } = {}) {
  if (provider === 'anthropic') return CLAUDE_MODELS.map((m) => m.id);
  const p = PROVIDERS[provider];
  const res = await call(p, f, `${p.baseURL}/models`, { headers: headersFor(p, key), signal });
  const body = await res.json();
  let items = Array.isArray(body?.data) ? body.data : [];
  if (provider === 'openrouter') {
    // The model list is public, so ask about the key itself too.
    await call(p, f, `${p.baseURL}/key`, { headers: headersFor(p, key), signal });
    items = items.filter((m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes('tools'));
  }
  let ids = items.map((m) => String(m?.id ?? '').replace(/^models\//, '')).filter(Boolean);
  if (provider === 'openai') ids = ids.filter((id) => /^(gpt-|o\d)/.test(id) && !/audio|realtime|transcribe|tts|image|search|instruct|embedding|dall-e|whisper|moderation/.test(id));
  if (provider === 'google') ids = ids.filter((id) => /^gemini-/.test(id) && !/embedding|tts|image|live|audio|aqa/.test(id));
  return [...new Set(ids)].sort();
}

/** A sensible model from a provider's list: keeps `current` if it is there, else the newest flagship-looking one. */
export function pickModel(provider, ids, current) {
  if (current && ids.includes(current)) return current;
  const version = (id) => parseFloat(/(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? '0');
  const best = (re, prefer = () => 0) => ids.filter((id) => re.test(id)).sort((a, b) => version(b) - version(a) || prefer(b) - prefer(a) || a.length - b.length)[0];
  let pick;
  if (provider === 'anthropic') pick = CLAUDE_DEFAULT;
  if (provider === 'openai') pick = best(/^gpt-\d+(\.\d+)?$/) || best(/^gpt-\d/, (id) => (/mini|nano/.test(id) ? 0 : 1));
  if (provider === 'google') pick = best(/^gemini-\d+(\.\d+)?-pro/, (id) => (/preview|exp/.test(id) ? 0 : 1)) || best(/^gemini-\d/);
  if (provider === 'openrouter') pick = best(/^anthropic\/claude-(opus|sonnet)/, (id) => (/sonnet/.test(id) ? 1 : 0)) || best(/^openai\/gpt-\d/) || best(/^google\/gemini-\d/);
  return pick || ids[0] || current || PROVIDERS[provider].fallbackModel;
}

// The tools in Chat Completions form. Gemini's endpoint rejects `additionalProperties`, so it goes.
function compatTools() {
  const strip = (schema) => {
    if (!schema || typeof schema !== 'object') return schema;
    if (Array.isArray(schema)) return schema.map(strip);
    const out = {};
    for (const [k, v] of Object.entries(schema)) if (k !== 'additionalProperties') out[k] = strip(v);
    return out;
  };
  return TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: strip(t.input_schema) } }));
}

// Text comes as a string, or from some models as a list of parts.
const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('') : '';
// Tool arguments come as a JSON string, or from some providers as the object itself.
const argsOf = (args) => (typeof args === 'string' ? args : args && typeof args === 'object' ? JSON.stringify(args) : '');

// Reads a whole (not streamed) Chat Completions response, for models that can't stream.
async function readWhole(p, res, onEvent) {
  const body = await res.json();
  if (body?.error) throw new ProviderError(p.name, Number(body.error.code) || 500, body.error.message || 'error');
  const choice = body?.choices?.[0] || {};
  const message = choice.message || {};
  const text = textOf(message.content);
  if (text) onEvent({ type: 'text', delta: text });
  const calls = (message.tool_calls || []).map((tc, i) => {
    const { id, type, function: fn, index, ...extra } = tc;
    return { id: id || `call_${Date.now().toString(36)}_${i}`, name: fn?.name || '', args: argsOf(fn?.arguments), extra };
  });
  return { text, calls, finish: choice.finish_reason ?? null };
}

// Reads one streamed Chat Completions response: text as it arrives, and the tool calls once whole.
async function readStream(p, res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let finish = null;
  const calls = [];
  const take = (line) => {
    // Lines starting ":" are comments (OpenRouter's keep-alives); only "data:" lines carry chunks.
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    if (chunk.error) throw new ProviderError(p.name, Number(chunk.error.code) || 500, chunk.error.message || 'error in the stream');
    const choice = chunk.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};
    const piece = textOf(delta.content);
    if (piece) {
      text += piece;
      onEvent({ type: 'text', delta: piece });
    }
    for (const tc of delta.tool_calls || []) {
      const at = Number.isInteger(tc.index) ? tc.index : calls.length;
      const c = (calls[at] ??= { id: '', name: '', args: '', extra: {} });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name && !c.name) c.name = tc.function.name;
      c.args += argsOf(tc.function?.arguments);
      // Anything else on a call is kept and sent back as it came (Gemini's thought signatures).
      for (const [k, v] of Object.entries(tc)) if (!['index', 'id', 'type', 'function'].includes(k)) c.extra[k] = v;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      take(buffer.slice(0, nl).replace(/\r$/, ''));
      buffer = buffer.slice(nl + 1);
    }
  }
  if (buffer.trim()) take(buffer.trim());
  const whole = calls.filter(Boolean);
  whole.forEach((c, i) => {
    if (!c.id) c.id = `call_${Date.now().toString(36)}_${i}`;
  });
  return { text, calls: whole, finish };
}

// Not every model takes every part of a request: some can't stream, and some older reasoning models
// refuse a system message. What a model turned out not to take is remembered for as long as the
// panel or worker is running, so only its first request pays for finding out.
const knownQuirks = new Map();
const quirksFor = (provider, model) => {
  const key = `${provider} ${model}`;
  if (!knownQuirks.has(key)) knownQuirks.set(key, { noStream: false, noSystem: false });
  return knownQuirks.get(key);
};

// Sends one request, stepping down past what the model refuses: streaming, then the system role.
// A model that can't call tools at all gets an error that says so.
async function request(p, f, { apiKey, model, messages, tools, quirks, signal }) {
  for (let attempt = 0; ; attempt++) {
    let sent = [{ role: 'system', content: SYSTEM_PROMPT }, ...messages];
    if (quirks.noSystem) {
      // The instructions go at the top of the first user message instead.
      const first = messages.findIndex((m) => m.role === 'user');
      sent = messages.map((m, i) => (i === first ? { ...m, content: `<instructions>\n${SYSTEM_PROMPT}\n</instructions>\n\n${textOf(m.content) || m.content}` } : m));
    }
    const body = { model, messages: sent, tools };
    if (!quirks.noStream) body.stream = true;
    try {
      return await call(p, f, `${p.baseURL}/chat/completions`, {
        method: 'POST',
        headers: { ...headersFor(p, apiKey), 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (!(e instanceof ProviderError) || ![400, 404, 422].includes(e.status) || attempt >= 3) throw e;
      const said = e.message.toLowerCase();
      if (/\btools?\b|function.?call|tool.?use|tool_choice/.test(said)) throw new ProviderError(p.name, e.status, e.message, 'no_tools');
      if (!quirks.noStream && /stream/.test(said)) {
        quirks.noStream = true;
        continue;
      }
      if (!quirks.noSystem && /system|developer|\brole\b/.test(said)) {
        quirks.noSystem = true;
        continue;
      }
      throw e;
    }
  }
}

/**
 * One user turn with an OpenAI-compatible provider, to completion. `messages` must already end with
 * the new user message; the assistant's turns and tool results are appended to it in place, in
 * Chat Completions form (the system prompt is added to each request, not stored).
 * Takes and reports the same execTool and onEvent as agent.js's runTurn.
 */
export async function runCompatTurn({ provider, apiKey, model, messages, execTool, onEvent, signal, maxSteps = 15, fetch: f = globalThis.fetch }) {
  const p = PROVIDERS[provider];
  const tools = compatTools();
  const quirks = quirksFor(provider, model);
  for (let step = 0; step < maxSteps; step++) {
    const res = await request(p, f, { apiKey, model, messages, tools, quirks, signal });
    const { text, calls, finish } = quirks.noStream ? await readWhole(p, res, onEvent) : await readStream(p, res, onEvent);

    const reply = { role: 'assistant' };
    if (text) reply.content = text;
    if (calls.length) reply.tool_calls = calls.map((c) => ({ ...c.extra, id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }));
    if (!text && !calls.length) reply.content = '';
    messages.push(reply);

    if (!calls.length) {
      if (finish === 'content_filter') onEvent({ type: 'notice', text: `${p.name} declined this request.` });
      if (finish === 'length') onEvent({ type: 'notice', text: 'The reply was cut short. Ask again to continue.' });
      return;
    }
    for (const c of calls) {
      let input = null;
      try {
        input = c.args.trim() ? JSON.parse(c.args) : {};
      } catch {
        // Reported to the model below.
      }
      const problem = input === null ? 'the arguments were not valid JSON' : validateToolInput(c.name, input);
      const answer = (content) => messages.push({ role: 'tool', tool_call_id: c.id, ...(provider === 'google' ? { name: c.name } : {}), content });
      if (problem) {
        answer(JSON.stringify({ error: problem, arguments: c.args.slice(0, 2000) }));
        continue;
      }
      onEvent({ type: 'tool', name: c.name, input });
      let outcome;
      try {
        outcome = await execTool(c.name, input);
      } catch (e) {
        outcome = { content: `Tool failed: ${e?.message || e}`, isError: true };
      }
      onEvent({ type: 'tool_result', name: c.name, content: outcome.content, isError: !!outcome.isError });
      answer(outcome.isError ? `Error: ${outcome.content}` : outcome.content);
    }
  }
  onEvent({ type: 'notice', text: 'Stopped after too many steps. Ask again to continue.' });
}

/** One user turn with whichever provider is chosen. `Anthropic` is the SDK class, needed for Claude only. */
export function runChat({ provider, Anthropic, apiKey, model, messages, execTool, onEvent, signal }) {
  if (provider === 'anthropic') {
    return runClaudeTurn({ Anthropic, client: new Anthropic({ apiKey, dangerouslyAllowBrowser: true }), model, messages, execTool, onEvent, signal });
  }
  return runCompatTurn({ provider, apiKey, model, messages, execTool, onEvent, signal });
}
