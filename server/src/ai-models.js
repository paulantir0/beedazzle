// The models BeeDazzle AI offers and what each costs. One dated table: change prices here only.
//
// Prices are Amazon Bedrock on-demand, us-east-1, through the US cross-region ("us.") inference
// profiles, in USD per million tokens, read from AWS's public price list (offer
// AmazonBedrockFoundationModels, us-east-1, version 20261216183610) on 2026-12-17. The "us."
// profiles cost exactly 1.1x the "global." ones, which equal Anthropic's and OpenAI's own list prices.
// Not confirmed on an AWS page: Haiku 5.5's long-context threshold (100K, from Anthropic's pricing
// page; AWS only says "Long Context") and GPT-6.2 Sol's (272K, inferred from GPT-6.3 Astra's model card).
// Bedrock bills OpenAI cache writes at a 30-minute lifetime; Claude's at 5 minutes or 1 hour.
//
// One dollar per million tokens is one micro-dollar per token, so cost in micro-dollars is
// tokens times these numbers.
export const PRICES_AS_OF = '2026-12-17';

export const MODELS = [
  {
    id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', bedrock: 'us.anthropic.claude-opus-5-5', maxOutput: 128_000,
    price: { input: 4.4, output: 22, cache_write: 5.5, cache_write_1h: 8.8, cache_read: 0.22 },
  },
  {
    id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', bedrock: 'us.anthropic.claude-sonnet-5-5', maxOutput: 128_000,
    price: { input: 2.2, output: 11, cache_write: 2.75, cache_write_1h: 4.4, cache_read: 0.11 },
  },
  {
    id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', bedrock: 'us.anthropic.claude-haiku-5-5', maxOutput: 128_000,
    price: { input: 0.11, output: 0.55, cache_write: 0.1375, cache_write_1h: 0.22, cache_read: 0.011 },
    long: { above: 100_000, input: 0.55, output: 2.75, cache_write: 0.6875, cache_write_1h: 1.1, cache_read: 0.055 },
  },
  {
    id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', provider: 'openai', bedrock: 'us.openai.gpt-6.3-astra', maxOutput: 128_000,
    price: { input: 8.8, output: 44, cache_write: 11, cache_read: 0.44 },
    long: { above: 272_000, input: 17.6, output: 66, cache_write: 22, cache_read: 0.88 },
  },
  // OpenAI's everyday tier, about a fifth of Astra's price: the newest cheaper one (6.2, November 2026).
  {
    id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', provider: 'openai', bedrock: 'us.openai.gpt-6.2-sol', maxOutput: 128_000,
    price: { input: 2.2, output: 11, cache_write: 2.75, cache_read: 0.11 },
    long: { above: 272_000, input: 4.4, output: 16.5, cache_write: 5.5, cache_read: 0.22 },
  },
];

// With someone's own key the provider bills them its list price, which is Bedrock's "global." price:
// the "us." one divided by 1.1. Shown on the dashboard as an estimate; it never touches credits.
export const OWN_KEY_FACTOR = 1 / 1.1;

export const modelById = (id) => MODELS.find((m) => m.id === id) ?? null;

// The output tokens BeeDazzle asks for when a request doesn't say (OpenAI clients often don't).
export const DEFAULT_MAX_OUTPUT = 32_000;

const pricesFor = (model, promptTokens) => (model.long && promptTokens > model.long.above ? model.long : model.price);

/**
 * What a request cost, in micro-dollars (rounded up), from its token counts. `cache_write_1h` is
 * the part of the cache writes kept for an hour (Claude only).
 */
export function costMicros(model, { input = 0, output = 0, cache_read = 0, cache_write = 0, cache_write_1h = 0 }, via = 'credits') {
  const p = pricesFor(model, input + cache_read + cache_write + cache_write_1h);
  const raw = input * p.input + output * p.output + cache_read * p.cache_read + cache_write * p.cache_write + cache_write_1h * (p.cache_write_1h ?? p.cache_write);
  return Math.ceil(raw * (via === 'own_key' ? OWN_KEY_FACTOR : 1));
}

/** The most a request can cost: every prompt token at the dearest input price, and all of max_tokens. */
export function worstMicros(model, promptTokens, maxTokens) {
  const p = pricesFor(model, promptTokens);
  const input = Math.max(p.input, p.cache_write, p.cache_write_1h ?? 0);
  return Math.ceil(promptTokens * input + maxTokens * p.output);
}

/** The output tokens `micros` can pay for after the prompt (the inverse of worstMicros). */
export function affordableOutput(model, promptTokens, micros) {
  const p = pricesFor(model, promptTokens);
  const input = Math.max(p.input, p.cache_write, p.cache_write_1h ?? 0);
  return Math.floor((micros - promptTokens * input) / p.output);
}

/** The price list the dashboard and the extension show, in USD per million tokens. */
export function publicModel(model, via) {
  const f = via === 'own_key' ? OWN_KEY_FACTOR : 1;
  const r = (n) => Math.round(n * f * 10_000) / 10_000;
  const p = model.price;
  return { id: model.id, label: model.label, provider: model.provider, via, price: { input: r(p.input), output: r(p.output), cache_read: r(p.cache_read), cache_write: r(p.cache_write) } };
}

/**
 * A generous guess at a request's prompt tokens, for the reservation: text at one token per two
 * bytes (real text averages three or four), 5,000 per image (the most a large image costs on the
 * newest models), and other attachments (PDFs) at one token per two decoded bytes.
 */
export function estimatePromptTokens(body) {
  let text = 0;
  let images = 0;
  let binary = 0;
  const walk = (v, key) => {
    if (typeof v === 'string') {
      // Base64 payloads (Anthropic's source.data, OpenAI's data: URLs) count as attachments, not text.
      if (key === 'data' || key === 'bytes' || v.startsWith('data:')) return;
      text += Buffer.byteLength(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') {
      if (v.type === 'image' || v.type === 'image_url' || v.image) images += 1;
      else if (v.type === 'document' && typeof v.source?.data === 'string') binary += Math.ceil(v.source.data.length * 0.75);
      for (const [k, x] of Object.entries(v)) walk(x, k);
    }
  };
  walk(body);
  return Math.ceil(text / 2) + images * 5000 + Math.ceil(binary / 2);
}
