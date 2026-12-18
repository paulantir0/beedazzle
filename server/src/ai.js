// BeeDazzle AI: Claude and OpenAI models for people signed in to BeeDazzle, with no key of their own.
// The extension and the app call two endpoints that speak the formats their code already speaks:
//   POST /v1/ai/anthropic/v1/messages        Anthropic Messages (Claude), SSE or whole
//   POST /v1/ai/openai/v1/chat/completions   OpenAI Chat Completions (GPT), SSE or whole
// with their browser or desktop token. BeeDazzle pays Amazon Bedrock from its AWS account; each
// account that uses it while fewer than FREE_CREDIT_ACCOUNTS have, gets FREE_CREDIT_USD of credits.
// Someone who adds their own Anthropic or OpenAI key on the dashboard has that provider's models sent
// to the provider with their key instead, and their credits aren't touched.
//
// Every request is a row in the ledger (ai_usage): the most it can cost is held against the credits
// before it starts and settled with the real cost when it ends, so requests running at once can't
// spend more than is left. Nothing here logs a prompt or an answer; their text is kept only as the
// person's chat history on their dashboard (ai-chats.js), until they delete it.
import { config, LIMITS } from './config.js';
import { bedrockClient, bedrockError } from './ai-bedrock.js';
import { claudeUsage, cleanMessagesBody, sseUsageReader } from './ai-anthropic.js';
import { chatReply, claudeChat, claudeReply, createChats, openaiChat } from './ai-chats.js';
import { checkKey, KEY_PROVIDERS, keysSecret, open, seal } from './ai-keys.js';
import { affordableOutput, costMicros, DEFAULT_MAX_OUTPUT, estimatePromptTokens, MODELS, modelById, PRICES_AS_OF, publicModel, worstMicros } from './ai-models.js';
import { chatSseUsageReader, checkChatBody, converseStream, converseUsage, fromChatUsage, fromConverse, ownKeyBody, requestedMaxTokens, toConverse } from './ai-openai.js';
import { capture } from './analytics.js';
import { fail, HttpError, readBody, sendJson } from './http.js';
import { newId, now, sha256 } from './util.js';
import { paidBy } from './wallet.js';

const DAY = 86_400_000;
const startOfDay = (t) => t - (t % DAY);
const usd = (micros) => micros / 1e6;
const money = (micros) => `$${(Math.max(0, micros) / 1e6).toFixed(2)}`;

// Why a request in the ledger failed, in words for the Usage page.
const ERRORS = {
  cut_off: 'The answer was cut off.',
  closed: 'Stopped before the answer finished.',
  refused: 'The AI service refused the request.',
  busy: 'The AI service was busy.',
  upstream: 'The AI service had a problem.',
  own_key: 'Your key was refused.',
  interrupted: 'The server restarted during the request.',
};

export function createAi({ h, sec, tokens, limit, billing }) {
  const opts = config.ai; // read at each use, so tests can change it
  const open_ = new Map(); // user id -> requests running now
  const available = () => !!(opts.accessKeyId && opts.secretAccessKey);
  const chats = createChats({ h, sec, limit, errors: ERRORS });
  const bedrock = () => bedrockClient({ accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey, sessionToken: opts.sessionToken, region: opts.region, endpoint: opts.bedrockUrl });

  // A restart ends every request that was running: let go of what they held.
  h.run("UPDATE ai_usage SET settled_at = ?, reserved_micros = 0, error = 'interrupted' WHERE settled_at IS NULL", now());

  // ---------- credits ----------

  const grantOf = (userId) => h.get('SELECT * FROM ai_grants WHERE user_id = ?', userId);
  // What running requests hold for the free credits to pay (the rest of a hold is for monthly or prepaid credits, wallet.js).
  const heldMicros = (userId) => h.get("SELECT COALESCE(SUM(hold_free_micros), 0) AS m FROM ai_usage WHERE user_id = ? AND via = 'credits' AND settled_at IS NULL", userId).m;
  const { wallet } = billing;

  // Out of credits, and where to get more: with paid plans on, the pricing page (also as `upgrade_url`); always, a key of their own.
  function noCredits(code, words, status = 402) {
    const on = billing.available();
    const e = new HttpError(status, code, `${words} ${on ? `Buy credits or pick a plan at ${billing.pricingUrl()}, or add your own key on your dashboard's Usage page.` : 'Add your own key on your dashboard\'s Usage page to keep going.'}`);
    if (on) e.upgradeUrl = billing.pricingUrl();
    return e;
  }
  const spotsLeft = () => Math.max(0, opts.freeCreditAccounts - h.get('SELECT COUNT(*) AS n FROM ai_grants').n);

  // The account's grant, giving one if there are spots left. Runs inside a transaction, so the count
  // is exact however many first requests arrive at once.
  function takeGrant(user) {
    const mine = grantOf(user.id);
    if (mine) return mine;
    const emailHash = sha256(user.email.toLowerCase());
    const earlier = h.get('SELECT * FROM ai_grants WHERE email_hash = ?', emailHash);
    if (earlier) {
      // The same email had an account before: it gets that grant back, with what is left of it.
      h.run('UPDATE ai_grants SET user_id = ? WHERE id = ?', user.id, earlier.id);
      return { ...earlier, user_id: user.id };
    }
    const n = h.get('SELECT COUNT(*) AS n FROM ai_grants').n;
    if (n >= opts.freeCreditAccounts) return null;
    const grant = { id: newId('grn'), n: n + 1, user_id: user.id, email_hash: emailHash, micros: Math.round(opts.freeCreditUsd * 1e6), used_micros: 0, granted_at: now() };
    h.run('INSERT INTO ai_grants (id, n, user_id, email_hash, micros, used_micros, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      grant.id, grant.n, grant.user_id, grant.email_hash, grant.micros, 0, grant.granted_at);
    sec.record(user.id, { action: 'ai_credits_granted', detail: { usd: opts.freeCreditUsd, n: grant.n } });
    return { ...grant, fresh: true };
  }

  // Opens a ledger row for a request. With credits it holds the most the request can cost (giving
  // fewer output tokens, down to aiMinOutputTokens, when that is what's left) or refuses it.
  // Returns { id, maxTokens }. Usage analytics hear of a new grant only once it is kept.
  function reserve(user, model, via, promptTokens, maxTokens) {
    let out;
    try {
      out = hold(user, model, via, promptTokens, maxTokens);
    } catch (e) {
      if (e.code === 'out_of_credits' || e.code === 'no_credits') capture(user.id, 'ai_out_of_credits', { model: model.id, reason: e.code });
      throw e;
    }
    if (out.granted) capture(user.id, 'ai_credits_granted', { n: out.granted.n, usd: usd(out.granted.micros) });
    return out;
  }

  // Spending order (wallet.js): the free credits, then the plan's monthly credits, then prepaid credits.
  // The hold is in Bedrock micro-dollars; `free` is the part the free credits are to pay.
  function hold(user, model, via, promptTokens, maxTokens) {
    return h.tx(() => {
      let held = 0;
      let heldFree = 0;
      let granted = null;
      if (via === 'credits') {
        const grant = takeGrant(user);
        const paid = wallet.spendable(user.id);
        if (!grant && paid <= 0) throw noCredits('no_credits', 'BeeDazzle AI\'s free credits have all been given out.');
        const free = grant ? Math.max(0, grant.micros - grant.used_micros - heldMicros(user.id)) : 0;
        const left = free + paid;
        if (left <= 0) throw noCredits('out_of_credits', wallet.hasPaid(user.id) || billing.available() ? 'Your credits are used up.' : 'Your free credits are used up.');
        if (grant?.fresh) granted = grant;
        held = worstMicros(model, promptTokens, maxTokens);
        if (held > left) {
          const fits = affordableOutput(model, promptTokens, left);
          if (fits < LIMITS.aiMinOutputTokens) {
            const shown = money(free + Math.floor(paid * wallet.rate(user.id)));
            if (billing.available()) {
              const e = new HttpError(402, 'out_of_credits', `Your credits (${shown} left) can't cover a request this size to ${model.label}. Pick a smaller model, start a new chat, buy credits at ${billing.pricingUrl()}, or add your own key on your dashboard's Usage page.`);
              e.upgradeUrl = billing.pricingUrl();
              throw e;
            }
            fail(402, 'out_of_credits', `Your credits (${shown} left) can't cover a request this size to ${model.label}. Pick a smaller model, start a new chat, or add your own key on your dashboard's Usage page.`);
          }
          maxTokens = fits;
          held = worstMicros(model, promptTokens, maxTokens);
        }
        heldFree = Math.min(held, free);
        // A ceiling on every account's free-credit spending per UTC day; past it, only paid credits pay.
        if (heldFree) {
          const today = h.get("SELECT COALESCE(SUM(paid_free_micros + CASE WHEN settled_at IS NULL THEN hold_free_micros ELSE 0 END), 0) AS m FROM ai_usage WHERE via = 'credits' AND at >= ?", startOfDay(now())).m;
          if (today + heldFree > opts.dailyLimitUsd * 1e6) {
            if (paid < held) {
              if (!billing.available()) fail(503, 'daily_limit', 'BeeDazzle AI has reached today\'s limit. Try again tomorrow, or add your own key on your dashboard\'s Usage page.');
              throw noCredits('daily_limit', 'BeeDazzle AI has reached today\'s limit for free credits. Try again tomorrow.', 503);
            }
            heldFree = 0;
          }
        }
      }
      const id = newId('air');
      h.run('INSERT INTO ai_usage (id, user_id, at, model, via, reserved_micros, hold_free_micros) VALUES (?, ?, ?, ?, ?, ?, ?)', id, user.id, now(), model.id, via, held, heldFree);
      return { id, maxTokens, granted };
    });
  }

  // Closes a ledger row with what the request really used; the credits pay for it in order (wallet.js).
  function settle(row, user, model, via, usage, { ok, error = null, ms }) {
    const cost = costMicros(model, usage, via);
    h.tx(() => {
      const paid = via === 'credits' ? wallet.pay(user.id, row.id, cost) : { free: 0, monthly: 0, prepaid: 0, charged: cost };
      h.run(`UPDATE ai_usage SET settled_at = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?,
             cost_micros = ?, reserved_micros = 0, hold_free_micros = 0, paid_free_micros = ?, paid_monthly_micros = ?, paid_prepaid_micros = ?, charged_micros = ?,
             ok = ?, ms = ?, error = ? WHERE id = ?`,
        now(), usage.input, usage.output, usage.cache_read, usage.cache_write + (usage.cache_write_1h ?? 0), cost, paid.free, paid.monthly, paid.prepaid, paid.charged,
        ok ? 1 : 0, ms, ok ? null : error, row.id);
    });
    capture(user.id, 'ai_request', { model: model.id, via, ok: !!ok, error_code: ok ? null : error, cost_usd: usd(cost) });
    // What it cost the person (the same as Bedrock's cost on free credits and own keys), for its chat.
    return h.get('SELECT charged_micros FROM ai_usage WHERE id = ?', row.id).charged_micros;
  }

  // ---------- own keys ----------

  function keysOf(userId) {
    const out = { anthropic: null, openai: null };
    for (const k of h.all('SELECT provider, last4, added_at FROM ai_keys WHERE user_id = ?', userId)) out[k.provider] = { last4: k.last4, added_at: k.added_at };
    return out;
  }

  // The plaintext key for a provider, or null when none is set.
  function keyFor(userId, provider) {
    const row = h.get('SELECT sealed FROM ai_keys WHERE user_id = ? AND provider = ?', userId, provider);
    if (!row) return null;
    const secret = keysSecret(opts.keysSecret);
    try {
      if (!secret) throw new Error('no secret');
      return open(secret, userId, provider, row.sealed);
    } catch {
      fail(400, 'own_key_unreadable', `Your ${KEY_PROVIDERS[provider].name} key can't be read anymore. Add it again on your dashboard's Usage page.`);
    }
  }

  async function addKey(ctx, user) {
    const secret = keysSecret(opts.keysSecret) ?? fail(503, 'keys_not_configured', 'Adding your own key isn\'t turned on on this server yet.');
    const provider = String(ctx.body.provider ?? '');
    const p = Object.hasOwn(KEY_PROVIDERS, provider) ? KEY_PROVIDERS[provider] : fail(400, 'bad_provider', 'Pick Anthropic or OpenAI.');
    const key = String(ctx.body.key ?? '').trim();
    if (!p.pattern.test(key)) fail(400, 'bad_key', `That doesn't look like an ${p.name} key. ${provider === 'anthropic' ? 'They start with sk-ant-.' : 'They start with sk-.'}`);
    if (!limit(`ai:keys:${user.id}`, LIMITS.aiKeysPerHour, 3600_000)) fail(429, 'rate_limited', 'Too many keys tried. Try again in an hour.');
    await checkKey(provider, key, { anthropic: opts.anthropicUrl, openai: opts.openaiUrl });
    const last4 = key.slice(-4);
    h.run(`INSERT INTO ai_keys (user_id, provider, sealed, last4, added_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, provider) DO UPDATE SET sealed = excluded.sealed, last4 = excluded.last4, added_at = excluded.added_at`,
      user.id, provider, seal(secret, user.id, provider, key), last4, now());
    sec.record(user.id, { action: 'ai_key_added', ip: ctx.ip, actor: { type: 'web', id: ctx.me.session.id, name: 'dashboard' }, target: p.name, detail: { provider, last4 }, ua: ctx.ua });
    capture(user.id, 'ai_key_added', { provider });
    return { keys: keysOf(user.id) };
  }

  function removeKey(ctx, user) {
    const provider = ctx.params.provider;
    if (!Object.hasOwn(KEY_PROVIDERS, provider)) fail(404, 'not_found', 'No such key.');
    if (!h.run('DELETE FROM ai_keys WHERE user_id = ? AND provider = ?', user.id, provider).changes) fail(404, 'not_found', 'No such key.');
    sec.record(user.id, { action: 'ai_key_removed', ip: ctx.ip, actor: { type: 'web', id: ctx.me.session.id, name: 'dashboard' }, target: KEY_PROVIDERS[provider].name, detail: { provider }, ua: ctx.ua });
    capture(user.id, 'ai_key_removed', { provider });
    return { keys: keysOf(user.id) };
  }

  // ---------- what the dashboard and the extension show ----------

  // `credits` is the free credits and `paid` the monthly and prepaid ones (null while there are none and
  // billing is off). `folded` (GET /v1/ai/balance) counts paid credits in `credits` too, for the extension
  // and the app, which know only `credits`.
  function balance(userId, { folded = false } = {}) {
    const grant = grantOf(userId);
    const held = heldMicros(userId);
    const grantMicros = grant?.micros ?? Math.round(opts.freeCreditUsd * 1e6);
    const used = grant?.used_micros ?? 0;
    const totals = h.get('SELECT COUNT(*) AS n, COALESCE(SUM(charged_micros), 0) AS m FROM ai_usage WHERE user_id = ? AND settled_at IS NOT NULL', userId);
    const keys = keysOf(userId);
    const s = billing.available() || wallet.hasPaid(userId) ? wallet.summary(userId) : null;
    const paid = s && { plan: s.plan, plan_name: s.plan_name, monthly_left_usd: s.monthly?.left_usd ?? null, prepaid_left_usd: s.prepaid.left_usd, left_usd: s.left_usd };
    const credits = {
      granted: !!grant, grant_usd: usd(grantMicros), used_usd: usd(used), reserved_usd: usd(held),
      left_usd: grant ? usd(Math.max(0, grantMicros - used - held)) : 0, granted_at: grant?.granted_at ?? null, spots_left: spotsLeft(),
    };
    if (folded && paid && (paid.left_usd > 0 || paid.monthly_left_usd != null)) Object.assign(credits, { granted: true, left_usd: credits.left_usd + paid.left_usd });
    return {
      available: available(),
      used_usd: usd(totals.m),
      requests: totals.n,
      credits,
      paid,
      keys,
      models: MODELS.map((m) => publicModel(m, keys[m.provider] ? 'own_key' : 'credits')),
      prices_as_of: PRICES_AS_OF,
    };
  }

  function usage(userId, days) {
    days = Math.min(Math.max(Math.floor(Number(days)) || 30, 1), 90);
    const from = startOfDay(now()) - (days - 1) * DAY;
    const byDay = new Map();
    for (let t = from; t <= now(); t += DAY) byDay.set(new Date(t).toISOString().slice(0, 10), { day: new Date(t).toISOString().slice(0, 10), usd: 0, requests: 0, models: {} });
    for (const r of h.all('SELECT at, model, charged_micros AS cost_micros FROM ai_usage WHERE user_id = ? AND at >= ? AND settled_at IS NOT NULL', userId, from)) {
      const d = byDay.get(new Date(r.at).toISOString().slice(0, 10));
      if (!d) continue;
      d.requests += 1;
      d.usd += usd(r.cost_micros);
      d.models[r.model] = (d.models[r.model] ?? 0) + usd(r.cost_micros);
    }
    const label = (id) => modelById(id)?.label ?? id;
    return {
      days: [...byDay.values()],
      models: h.all(`SELECT model, COUNT(*) AS requests, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
                     SUM(cache_read_tokens) AS cache_read_tokens, SUM(cache_write_tokens) AS cache_write_tokens, SUM(charged_micros) AS micros
                     FROM ai_usage WHERE user_id = ? AND at >= ? AND settled_at IS NOT NULL GROUP BY model ORDER BY micros DESC`, userId, from)
        .map(({ model, micros, ...r }) => ({ id: model, label: label(model), ...r, usd: usd(micros) })),
      recent: h.all('SELECT u.*, c.site FROM ai_usage u LEFT JOIN ai_chats c ON c.id = u.chat_id WHERE u.user_id = ? AND u.settled_at IS NOT NULL ORDER BY u.at DESC LIMIT 20', userId).map(request),
    };
  }

  // One ledger row as the Usage page shows it; `site` comes from its chat.
  function request(r) {
    return {
      id: r.id, at: r.at, model: r.model, label: modelById(r.model)?.label ?? r.model, via: r.via, input_tokens: r.input_tokens + r.cache_read_tokens + r.cache_write_tokens,
      output_tokens: r.output_tokens, usd: usd(r.charged_micros), ok: !!r.ok, ms: r.ms, error: r.ok ? null : ERRORS[r.error] ?? ERRORS.upstream,
      chat_id: r.chat_id ?? null, site: r.site ?? null, paid_by: paidBy(r),
    };
  }

  // ---------- the endpoints for the extension and the app ----------

  function authenticate(req, ip, ua) {
    const bearer = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1];
    const secret = String(req.headers['x-api-key'] ?? bearer ?? '').trim();
    if (/^bd_(agent|oauth)_/.test(secret)) fail(403, 'not_allowed', 'Agent tokens can\'t use BeeDazzle AI. It is for the BeeDazzle extension and the BeeDazzle app.');
    const auth = /^bd_(browser|desktop)_/.test(secret) ? tokens.resolve(secret, ip, ua, 'ai') : null;
    if (!auth || (auth.kind !== 'browser' && auth.kind !== 'desktop')) {
      if (!limit(`ai:bad:${ip}`, 30, 600_000)) fail(429, 'rate_limited', 'Too many tries. Wait a few minutes.');
      fail(401, 'unauthorized', 'Sign in to BeeDazzle again.');
    }
    return h.get('SELECT * FROM users WHERE id = ?', auth.userId) ?? fail(401, 'unauthorized', 'Sign in to BeeDazzle again.');
  }

  async function readJson(req) {
    try {
      const v = JSON.parse(await readBody(req, LIMITS.aiMaxBodyBytes));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : fail(400, 'invalid_request_error', 'Expected a JSON object.');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      fail(400, 'invalid_request_error', 'The request body is not valid JSON.');
    }
  }

  // Per account: requests a minute, and requests running at once (held until release()).
  function admit(user) {
    if (!limit(`ai:rpm:${user.id}`, LIMITS.aiRequestsPerMinute, 60_000)) fail(429, 'rate_limited', 'Too many requests. Wait a minute and try again.');
    const n = open_.get(user.id) ?? 0;
    if (n >= LIMITS.aiOpenRequests) fail(429, 'too_many_streams', `Only ${LIMITS.aiOpenRequests} requests can run at once. Wait for one to finish.`);
    open_.set(user.id, n + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (open_.get(user.id) ?? 1) - 1;
      if (left > 0) open_.set(user.id, left);
      else open_.delete(user.id);
    };
  }

  // Bedrock's refusals as ours. Its own message goes back only for a request it found invalid (that is
  // about the request the client sent); everything else is logged as a status and a type, nothing more.
  function upstreamFailure(provider, e) {
    if (e.status === 400 && /Validation/i.test(e.type)) return new HttpError(400, 'invalid_request_error', e.message || 'The AI service refused the request.');
    console.warn(`[ai] ${provider} answered ${e.status} ${e.type}`);
    if (e.status === 429 || /Throttl|ServiceUnavailable/i.test(e.type)) return new HttpError(429, 'upstream_busy', 'BeeDazzle AI is busy right now. Try again in a minute.');
    return new HttpError(502, 'upstream_error', 'BeeDazzle AI isn\'t working right now. Try again later.');
  }

  // The provider's own refusal of someone's own key, in words for them.
  async function ownKeyFailure(provider, res) {
    const name = KEY_PROVIDERS[provider].name;
    let message = '';
    try {
      const body = await res.json();
      message = String(body?.error?.message ?? body?.message ?? '');
    } catch {
      // Not JSON.
    }
    if (res.status === 401 || res.status === 403) return new HttpError(400, 'own_key_rejected', `${name} refused the key you added on your dashboard. Check it on the Usage page.`);
    if (res.status === 429) return new HttpError(429, 'upstream_busy', `${name} is rate limiting your key. Wait a moment and try again.`);
    if (res.status === 400 || res.status === 404 || res.status === 413) return new HttpError(400, 'invalid_request_error', message || `${name} refused the request.`);
    return new HttpError(502, 'upstream_error', `${name} isn't answering right now (error ${res.status}). Try again later.`);
  }

  const errorCode = (e) => (e?.code === 'own_key_rejected' ? 'own_key' : e?.code === 'upstream_busy' ? 'busy' : e?.code === 'invalid_request_error' ? 'refused' : 'upstream');

  function startSse(res) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
  }

  // Runs one request from reservation to settlement. `go(row, signal)` talks to the model and fills
  // `usage`; it returns an error code when the answer didn't finish, or nothing. `counted()` fills in
  // what a stream cut off before its token counts used, just before the request is settled. Then the
  // chat's text is kept: `kept.chat()` is the request's chat and `kept.answer` collected the reply.
  async function run(res, user, model, via, promptTokens, maxTokens, usage, go, counted, kept) {
    const release = admit(user);
    let row;
    try {
      row = reserve(user, model, via, promptTokens, maxTokens);
    } catch (e) {
      release();
      throw e;
    }
    const started = now();
    const abort = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) abort.abort();
    };
    res.on('close', onClose);
    let error = 'upstream';
    try {
      error = (await go(row, abort.signal)) ?? null;
      if (abort.signal.aborted && !error) error = 'closed';
    } catch (e) {
      error = abort.signal.aborted ? 'closed' : errorCode(e);
      throw e;
    } finally {
      res.off('close', onClose);
      release();
      counted();
      const cost = settle(row, user, model, via, usage, { ok: !error, error, ms: now() - started });
      try {
        chats.keep(user.id, row.id, kept.chat(), kept.answer.reply(), {
          model: model.id, via, ok: !error, error, costMicros: cost,
          inputTokens: usage.input + usage.cache_read + usage.cache_write + (usage.cache_write_1h ?? 0), outputTokens: usage.output,
        });
      } catch (e) {
        // The request is settled either way; only its kind, since a message could quote the chat.
        console.warn('[ai] chat not kept:', e?.name ?? 'Error');
      }
    }
  }

  // A chat id the request carries, if any (the extension sends none: ai-chats.js finds its chat).
  const chatIdOf = (req, body) => String(req.headers['x-beedazzle-chat'] ?? body.chat_id ?? '');

  // ---- Anthropic Messages ----

  async function messages(req, res, user) {
    const body = await readJson(req);
    const model = modelById(body.model);
    if (model?.provider !== 'anthropic') fail(400, 'invalid_request_error', 'BeeDazzle AI offers Claude Opus 5.5, Sonnet 5.5 and Haiku 5.5 here.');
    const { clean, betas } = cleanMessagesBody(body, req.headers['anthropic-beta']);
    const stream = body.stream === true;
    const key = keyFor(user.id, 'anthropic');
    const via = key ? 'own_key' : 'credits';
    if (via === 'credits' && !available()) fail(503, 'not_configured', 'BeeDazzle AI isn\'t turned on on this server yet.');
    const promptTokens = estimatePromptTokens({ system: clean.system, messages: clean.messages, tools: clean.tools });
    const tally = claudeUsage();
    const usage = tally.u;
    const answer = claudeReply();
    let streamed = 0;

    await run(res, user, model, via, promptTokens, Math.min(clean.max_tokens, model.maxOutput), usage, async (row, signal) => {
      clean.max_tokens = row.maxTokens;
      let up;
      if (key) {
        up = await fetch(`${opts.anthropicUrl}/v1/messages`, {
          method: 'POST', signal,
          headers: { 'x-api-key': key, 'anthropic-version': String(req.headers['anthropic-version'] ?? '2023-06-01'), 'content-type': 'application/json', ...(betas.length ? { 'anthropic-beta': betas.join(',') } : {}) },
          body: JSON.stringify({ model: model.id, stream, ...clean }),
        });
        if (!up.ok) throw await ownKeyFailure('anthropic', up);
        if (!stream) {
          const msg = await up.json();
          tally.apply(msg.usage);
          answer.message(msg);
          return sendJson(res, 200, msg);
        }
        startSse(res);
        const read = sseUsageReader(tally, answer.event);
        for await (const chunk of up.body) {
          read(chunk);
          streamed += chunk.length;
          res.write(chunk);
        }
        res.end();
        return tally.u.known ? null : 'cut_off';
      }

      const ai = bedrock();
      up = await ai.call(model.bedrock, stream ? 'invoke-with-response-stream' : 'invoke', { anthropic_version: 'bedrock-2023-05-31', ...(betas.length ? { anthropic_beta: betas } : {}), ...clean }, signal);
      if (!up.ok) throw upstreamFailure('Bedrock', await bedrockError(up));
      if (!stream) {
        const msg = await up.json();
        tally.apply(msg.usage);
        answer.message(msg);
        return sendJson(res, 200, { ...msg, model: model.id });
      }
      startSse(res);
      let stopped = false;
      for await (const ev of ai.events(up)) {
        if (ev.error) {
          console.warn(`[ai] Bedrock stream error ${ev.error.type}`);
          res.write(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: /Throttl/i.test(ev.error.type) ? 'overloaded_error' : 'api_error', message: 'BeeDazzle AI stopped in the middle of the answer. Try again.' } })}\n\n`);
          break;
        }
        if (ev.type !== 'chunk' || typeof ev.json.bytes !== 'string') continue;
        const event = JSON.parse(Buffer.from(ev.json.bytes, 'base64').toString('utf8'));
        answer.event(event);
        if (event.type === 'message_start') {
          tally.apply(event.message?.usage);
          if (event.message) event.message.model = model.id;
        }
        if (event.type === 'message_delta') tally.apply(event.usage);
        if (event.type === 'content_block_delta') streamed += String(event.delta?.text ?? event.delta?.partial_json ?? event.delta?.thinking ?? '').length;
        if (event.type === 'message_stop') {
          tally.metrics(event['amazon-bedrock-invocationMetrics']);
          delete event['amazon-bedrock-invocationMetrics'];
          stopped = true;
        }
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      res.end();
      return stopped ? null : 'cut_off';
    }, () => {
      // Cut off before the last usage: the answer sent so far at about 3 characters a token, and the
      // prompt at the reservation's guess scaled to about 3 bytes a token.
      if (usage.output === 0 && streamed) usage.output = Math.ceil(streamed / 3);
      if (!usage.known && !usage.input && streamed) usage.input = Math.ceil(promptTokens * 0.67);
    }, { chat: () => claudeChat(user.id, clean, chatIdOf(req, body)), answer });
  }

  // ---- OpenAI Chat Completions ----

  async function chat(req, res, user) {
    const body = await readJson(req);
    const model = modelById(body.model);
    if (model?.provider !== 'openai') fail(400, 'invalid_request_error', `BeeDazzle AI offers ${MODELS.filter((m) => m.provider === 'openai').map((m) => m.label).join(' and ')} here.`);
    checkChatBody(body);
    const stream = body.stream === true;
    const key = keyFor(user.id, 'openai');
    const via = key ? 'own_key' : 'credits';
    if (via === 'credits' && !available()) fail(503, 'not_configured', 'BeeDazzle AI isn\'t turned on on this server yet.');
    const promptTokens = estimatePromptTokens({ messages: body.messages, tools: body.tools });
    const usage = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
    const heard = chatReply();
    let known = false;
    let streamed = 0;
    const take = (u) => {
      Object.assign(usage, u);
      known = true;
    };

    await run(res, user, model, via, promptTokens, Math.min(requestedMaxTokens(body) ?? DEFAULT_MAX_OUTPUT, model.maxOutput), usage, async (row, signal) => {
      if (key) {
        const up = await fetch(`${opts.openaiUrl}/v1/chat/completions`, {
          method: 'POST', signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(ownKeyBody(body, model.id)),
        });
        if (!up.ok) throw await ownKeyFailure('openai', up);
        if (!stream) {
          const answer = await up.json();
          take(fromChatUsage(answer.usage));
          heard.message(answer);
          return sendJson(res, 200, answer);
        }
        startSse(res);
        const read = chatSseUsageReader(take, heard.chunk);
        for await (const chunk of up.body) {
          read(chunk);
          streamed += chunk.length;
          res.write(chunk);
        }
        res.end();
        return known ? null : 'cut_off';
      }

      const ai = bedrock();
      const request = toConverse(body, row.maxTokens);
      const up = await ai.call(model.bedrock, stream ? 'converse-stream' : 'converse', request, signal);
      if (!up.ok) throw upstreamFailure('Bedrock', await bedrockError(up));
      if (!stream) {
        const answer = await up.json();
        take(converseUsage(answer.usage));
        const out = fromConverse(answer, model.id);
        heard.message(out);
        return sendJson(res, 200, out);
      }
      startSse(res);
      const translate = converseStream(model.id, body.stream_options?.include_usage === true);
      for await (const ev of ai.events(up)) {
        if (ev.error) {
          console.warn(`[ai] Bedrock stream error ${ev.error.type}`);
          res.write(`data: ${JSON.stringify({ error: { message: 'BeeDazzle AI stopped in the middle of the answer. Try again.', type: 'upstream_error', code: 'upstream_error' } })}\n\n`);
          break;
        }
        for (const c of translate.push(ev.type, ev.json)) {
          heard.chunk(c);
          res.write(`data: ${JSON.stringify(c)}\n\n`);
        }
        if (translate.usage) take(translate.usage);
        streamed = translate.streamed;
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return known ? null : 'cut_off';
    }, () => {
      if (!known && streamed) {
        usage.output = Math.ceil(streamed / 3);
        usage.input = Math.ceil(promptTokens * 0.67);
      }
    }, { chat: () => openaiChat(user.id, body, chatIdOf(req, body)), answer: heard });
  }

  function models(flavor) {
    const list = MODELS.filter((m) => m.provider === flavor);
    if (flavor === 'anthropic') {
      return { data: list.map((m) => ({ type: 'model', id: m.id, display_name: m.label, created_at: '2026-01-01T00:00:00Z' })), has_more: false, first_id: list[0]?.id ?? null, last_id: list.at(-1)?.id ?? null };
    }
    return { object: 'list', data: list.map((m) => ({ id: m.id, object: 'model', created: 0, owned_by: 'beedazzle' })) };
  }

  // Errors in the shape each client reads: Anthropic's SDK, an OpenAI-style client, or plain JSON.
  // Our own refusals tell the SDKs not to retry them (they would retry a 429 or 503 at once); a busy
  // upstream may be retried.
  function sendError(res, flavor, e) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    const headers = { ...(e.headers ?? {}), ...(e.code === 'upstream_busy' || e.code === 'upstream_error' ? {} : { 'x-should-retry': 'false' }) };
    const more = e.upgradeUrl ? { upgrade_url: e.upgradeUrl } : {};
    if (flavor === 'anthropic') return sendJson(res, e.status, { type: 'error', error: { type: e.code, message: e.message, ...more } }, headers);
    if (flavor === 'openai') return sendJson(res, e.status, { error: { message: e.message, type: e.code, code: e.code, ...more } }, headers);
    return sendJson(res, e.status, { error: e.message, code: e.code, ...more }, headers);
  }

  // Everything under /v1/ai/. Open CORS without cookies, like the rest of api.beedazzle.app; the
  // Anthropic SDK sends its own headers, so a preflight gets back the ones it asked for.
  async function handle(req, res, url, ip, ua) {
    const asked = String(req.headers['access-control-request-headers'] ?? '').replace(/[^a-zA-Z0-9\-, ]/g, '').slice(0, 1000);
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-headers', asked || 'authorization, content-type, x-api-key, anthropic-version, anthropic-beta');
    res.setHeader('access-control-max-age', '600');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    const p = url.pathname.replace(/\/+$/, '');
    const flavor = p.startsWith('/v1/ai/anthropic/') ? 'anthropic' : p.startsWith('/v1/ai/openai/') ? 'openai' : 'plain';
    try {
      if (req.method === 'GET' && p === '/v1/ai/balance') return sendJson(res, 200, balance(authenticate(req, ip, ua).id, { folded: true }));
      if (req.method === 'GET' && (p === '/v1/ai/anthropic/v1/models' || p === '/v1/ai/openai/v1/models')) {
        authenticate(req, ip, ua);
        return sendJson(res, 200, models(flavor));
      }
      if (req.method === 'POST' && p === '/v1/ai/anthropic/v1/messages') return await messages(req, res, authenticate(req, ip, ua));
      if (req.method === 'POST' && p === '/v1/ai/openai/v1/chat/completions') return await chat(req, res, authenticate(req, ip, ua));
      fail(404, 'not_found', 'Not found.');
    } catch (e) {
      if (e?.name === 'AbortError') return sendError(res, flavor, new HttpError(499, 'closed', 'Closed.'));
      if (!(e instanceof HttpError)) {
        // Only the error's kind: a parse error's message can quote the answer it choked on.
        console.error('[ai]', req.method, p, e?.name ?? 'Error', e?.code ?? '');
        e = new HttpError(502, 'upstream_error', 'BeeDazzle AI isn\'t working right now. Try again later.');
      }
      return sendError(res, flavor, e);
    }
  }

  // The website's routes (session cookie), on the dashboard's router.
  function register(site) {
    const need = (ctx) => ctx.me ?? fail(401, 'signed_out', 'Sign in first.');
    site.route('GET', '/api/ai/balance', (ctx) => balance(need(ctx).user.id));
    site.route('GET', '/api/ai/usage', (ctx) => usage(need(ctx).user.id, ctx.url.searchParams.get('days')));
    site.route('POST', '/api/ai/keys', (ctx) => addKey(ctx, need(ctx).user));
    site.route('DELETE', '/api/ai/keys/:provider', (ctx) => removeKey(ctx, need(ctx).user));
    chats.register(site, request);
  }

  function maintain() {
    h.run('DELETE FROM ai_usage WHERE at < ? AND settled_at IS NOT NULL', now() - LIMITS.aiUsageDays * DAY);
  }

  return { handle, register, maintain, balance, usage };
}
