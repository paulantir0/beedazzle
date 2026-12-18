// Paid plans through Stripe (docs/API.md "Plans, pricing and paying", docs/SECURITY.md "Payments"). People
// buy on Stripe's own pages: Checkout for a plan or a pack of prepaid credits, and the customer portal to
// change plans, cancel, change their card and get invoices. Stripe tells the server what happened through
// the webhook (POST /v1/stripe/webhook), signed with STRIPE_WEBHOOK_SECRET; each event is handled once.
// Card details never reach BeeDazzle: the database keeps Stripe's ids, the plan, and amounts and dates.
//
// Everything is off until /etc/beedazzle/env has STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and a price
// id for everything sold (ops/stripe/setup-stripe.mjs makes them and writes those lines). Until then the
// routes answer 404 billing_unavailable and the website shows no prices. Test-mode keys (sk_test_) work
// the same way. Prices, allowances and limits are in plans.js; what pays for each AI request is wallet.js.
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { fail, HttpError, sendJson } from './http.js';
import { MODELS, PRICES_AS_OF } from './ai-models.js';
import { ACTIVE_STATUSES, CREDIT_PACKS, CURRENCY, markedUp, PAY_AS_YOU_GO, packById, planById, PLANS, priceEnv, SERVER_SIZES, SOLD, TYPICAL_CHANGE, typicalChangeUsd } from './plans.js';
import { StripeError, stripeClient, verifySignature } from './stripe.js';
import { newId, now } from './util.js';
import { createWallet } from './wallet.js';

export { WEBHOOK_EVENTS } from './stripe.js';

const env = process.env;

// Read at each use, so tests can change it. STRIPE_WEBHOOK_SECRET may hold two secrets, comma-separated,
// while one is being rolled. STRIPE_API points at a stand-in for Stripe, in development and tests only.
export const stripeConfig = {
  secretKey: env.STRIPE_SECRET_KEY || '',
  webhookSecrets: String(env.STRIPE_WEBHOOK_SECRET || '').split(',').map((s) => s.trim()).filter(Boolean),
  prices: Object.fromEntries(SOLD.map((item) => [item.id, env[priceEnv(item)] || ''])),
  portalConfiguration: env.STRIPE_PORTAL_CONFIGURATION || '',
  automaticTax: env.STRIPE_AUTOMATIC_TAX === '1',
  apiVersion: env.STRIPE_API_VERSION || '',
  apiBase: ((config.dev && env.STRIPE_API) || 'https://api.stripe.com').replace(/\/$/, ''),
  // Test-mode keys sell plans for Stripe's test cards, which would hand out real AI for nothing: in
  // production they switch billing on only with STRIPE_TEST_MODE=1 (for a short, deliberate test).
  testOnProduction: env.STRIPE_TEST_MODE === '1',
};


const usd = (micros) => micros / 1e6;
const ms = (seconds) => (seconds ? seconds * 1000 : null);
const STRIPE = { type: 'system', id: 'stripe', name: 'Stripe' };
const UNAVAILABLE = 'Paid plans aren\'t available yet.';
// A subscription in one of these is over (or never started): it no longer counts as the account's plan.
const ENDED = ['canceled', 'incomplete_expired'];
// In these its last payment failed: the plan pauses until the card is fixed in the portal.
const PAYMENT_PROBLEM = ['past_due', 'unpaid'];

const WEBHOOK_MAX_BYTES = 1024 * 1024;

let current = null;

// The body exactly as Stripe sent it: the signature is over these bytes.
async function readRaw(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) fail(413, 'too_large', 'Request body too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * What the account's plan allows (for the agent-servers part): its id and name, whether it is active,
 * its billing period, the agent servers it includes (null: none), and the prepaid credits left that
 * would pay for hours past the included ones. Reads the database only, so it works whether or not
 * Stripe is set up.
 */
export function planLimits(userId) {
  if (!current) throw new Error('billing is not set up in this process');
  return current.planLimits(userId);
}

/**
 * Pays for agent-server hours past the plan's included ones from prepaid credits, at the plan's
 * `extra_hour_usd` (for the agent-servers part). All or nothing: when the prepaid credits can't cover
 * it, nothing is taken and the servers should stop. `ref` names the charge (say, a server id and the
 * hour it covers); a ref charged before isn't charged again, so a retry is safe.
 * → { ok: true, usd, prepaid_left_usd } or { ok: false, code: 'no_servers' | 'no_credits', prepaid_left_usd }.
 */
export function chargeServerHours(userId, hours, { ref = null } = {}) {
  if (!current) throw new Error('billing is not set up in this process');
  return current.chargeServerHours(userId, hours, { ref });
}

/** A plan with agent servers is sold only while they run here (SERVERS_PROVIDER): nobody pays for what isn't on. */
const forSale = (plan) => !plan.retired && (!plan.servers || !!config.servers.provider);

const serversOf = (plan) => (plan.servers
  ? {
      max: plan.servers.max, hours_per_month: plan.servers.hours_per_month, storage_gb: plan.servers.storage_gb, extra_hour_usd: plan.servers.extra_hour_usd,
      sizes: plan.servers.sizes.map((id) => ({ id, label: SERVER_SIZES[id].label, vcpus: SERVER_SIZES[id].vcpus, memory_gb: SERVER_SIZES[id].memory_gb })),
    }
  : null);

/** For other parts' tests: gives the account an active plan straight in the database, for 30 days from now. */
export function setPlanForTests(h, userId, planId, { status = 'active', periodStart = now(), periodEnd = now() + 30 * 86_400_000 } = {}) {
  h.run(`INSERT INTO billing_subscriptions (id, user_id, customer_id, plan, price_id, status, period_start, period_end, cancel_at_period_end, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`, newId('sub_test'), userId, 'cus_test', planId, 'price_test', status, periodStart, periodEnd, now(), now());
}

export function createBilling({ h, sec, limit }) {
  const opts = stripeConfig;
  const wallet = createWallet({ h });
  const live = () => /^(sk|rk)_live_/.test(opts.secretKey);
  const available = () => !!(opts.secretKey && opts.webhookSecrets.length && SOLD.every((item) => opts.prices[item.id]) && (live() || config.dev || opts.testOnProduction));
  const stripe = () => stripeClient({ secretKey: opts.secretKey, apiBase: opts.apiBase, apiVersion: opts.apiVersion });
  const need = (ctx) => ctx.me ?? fail(401, 'signed_out', 'Sign in first.');
  const on = () => available() || fail(404, 'billing_unavailable', UNAVAILABLE);
  const pricingUrl = () => `${config.webUrl}/pricing`;

  // Stripe's failures, in words for the person; only the status, type and code go to the log.
  async function call(what, fn) {
    try {
      return await fn(stripe());
    } catch (e) {
      if (!(e instanceof StripeError)) throw e;
      console.warn(`[billing] ${what}: Stripe answered ${e.status} ${e.type ?? ''} ${e.code ?? ''}`);
      throw new HttpError(502, 'stripe_error', 'Payments aren\'t working right now. Try again in a few minutes.');
    }
  }

  // ---------- what's for sale ----------

  function catalog() {
    const free = { usd: config.ai.freeCreditUsd, accounts: config.ai.freeCreditAccounts, spots_left: Math.max(0, config.ai.freeCreditAccounts - h.get('SELECT COUNT(*) AS n FROM ai_grants').n) };
    if (!available()) return { available: false, currency: CURRENCY, free };
    const sold = PLANS.filter(forSale);
    const ways = [PAY_AS_YOU_GO, ...sold];
    return {
      available: true,
      currency: CURRENCY,
      free,
      payg: { id: PAY_AS_YOU_GO.id, name: PAY_AS_YOU_GO.name, markup: PAY_AS_YOU_GO.markup },
      packs: CREDIT_PACKS.map((p) => ({ id: p.id, usd: p.usd })),
      plans: sold.map((p) => ({ id: p.id, name: p.name, blurb: p.blurb, monthly_usd: p.monthly_usd, ai_usd: p.ai_usd, markup: p.markup, servers: serversOf(p) })),
      typical_change: TYPICAL_CHANGE,
      models: MODELS.map((m) => ({
        id: m.id, label: m.label, provider: m.provider, price: { input: m.price.input, output: m.price.output },
        paid: Object.fromEntries(ways.map((w) => [w.id, { input: markedUp(m.price.input, w.markup), output: markedUp(m.price.output, w.markup) }])),
        // A typical change on this model, paid (Pay as you go's markup) and on free credits.
        typical_change_usd: typicalChangeUsd(m, PAY_AS_YOU_GO.markup),
        typical_change_free_usd: typicalChangeUsd(m, 0),
      })),
      prices_as_of: PRICES_AS_OF,
    };
  }

  // ---------- the account ----------

  const customerOf = (userId) => h.get('SELECT * FROM billing_customers WHERE user_id = ?', userId);
  const userOfCustomer = (customerId) => (customerId ? h.get('SELECT user_id FROM billing_customers WHERE customer_id = ?', customerId)?.user_id ?? null : null);
  const userExists = (id) => !!(id && h.get('SELECT 1 AS y FROM users WHERE id = ?', id));

  // The subscription that is the account's plan: an active one, else the latest that hasn't ended.
  function planSub(userId) {
    return wallet.activeSub(userId)
      ?? h.get(`SELECT * FROM billing_subscriptions WHERE user_id = ? AND status NOT IN (${ENDED.map((s) => `'${s}'`).join(', ')}) ORDER BY updated_at DESC LIMIT 1`, userId)
      ?? null;
  }

  // One Stripe customer per account, made the first time it buys something. The idempotency key makes
  // two clicks at once get the same customer.
  async function ensureCustomer(user) {
    const mine = customerOf(user.id);
    if (mine) return mine.customer_id;
    const c = await call('create customer', (s) => s.post('customers', { email: user.email, metadata: { user_id: user.id } }, { idempotencyKey: `beedazzle-customer-${user.id}` }));
    h.run('INSERT OR IGNORE INTO billing_customers (user_id, customer_id, created_at) VALUES (?, ?, ?)', user.id, c.id, now());
    return customerOf(user.id).customer_id;
  }

  function account(userId) {
    const sub = planSub(userId);
    const plan = planById(sub?.plan);
    const paid = wallet.summary(userId);
    const grant = h.get('SELECT * FROM ai_grants WHERE user_id = ?', userId);
    const freeHeld = h.get("SELECT COALESCE(SUM(hold_free_micros), 0) AS m FROM ai_usage WHERE user_id = ? AND via = 'credits' AND settled_at IS NULL", userId).m;
    const freeLeft = grant ? usd(Math.max(0, grant.micros - grant.used_micros - freeHeld)) : 0;
    return {
      plan: {
        id: plan?.id ?? paid.plan, name: plan?.name ?? paid.plan_name, status: plan ? sub.status : null,
        monthly_usd: plan?.monthly_usd ?? null, markup: paid.markup, cancel_at_period_end: !!(plan && sub.cancel_at_period_end),
        period_start: plan ? sub.period_start : null, period_end: plan ? sub.period_end : null, servers: plan ? serversOf(plan) : null,
      },
      monthly: paid.monthly,
      prepaid: paid.prepaid,
      free: { granted: !!grant, usd: grant ? usd(grant.micros) : config.ai.freeCreditUsd, used_usd: grant ? usd(grant.used_micros) : 0, left_usd: freeLeft },
      left_usd: freeLeft + paid.left_usd,
      extra_server_hours: plan?.servers ? extraHours(userId, sub.period_start) : null,
      payment_problem: !!(plan && PAYMENT_PROBLEM.includes(sub.status)),
      can_manage: !!customerOf(userId),
      purchases: h.all('SELECT * FROM billing_credits WHERE user_id = ? ORDER BY at DESC LIMIT 20', userId).map((c) => ({
        id: c.id, at: c.at, pack: c.pack, usd: c.paid_cents / 100, credit_usd: usd(c.credit_micros), refunded_usd: usd(c.refunded_micros + c.disputed_micros),
      })),
      invoices: h.all('SELECT * FROM billing_invoices WHERE user_id = ? ORDER BY at DESC LIMIT 12', userId).map((i) => ({
        id: i.id, at: i.at, number: i.number, usd: i.amount_cents / 100, status: i.status, kind: i.subscription_id ? 'plan' : 'credits', url: i.url,
      })),
    };
  }

  // Server hours paid from prepaid credits since `from` (this billing period).
  function extraHours(userId, from) {
    const r = h.get("SELECT COALESCE(SUM(quantity), 0) AS hours, COALESCE(SUM(micros), 0) AS m FROM billing_charges WHERE user_id = ? AND kind = 'server_hours' AND at >= ?", userId, from ?? 0);
    return { hours: r.hours, usd: usd(r.m) };
  }

  function planLimits(userId) {
    const sub = wallet.activeSub(userId);
    const plan = planById(sub?.plan);
    const prepaid = usd(Math.max(0, wallet.prepaid(userId)));
    if (!plan) {
      const p = h.get('SELECT 1 AS y FROM billing_credits WHERE user_id = ? LIMIT 1', userId) ? PAY_AS_YOU_GO : { id: 'free', name: 'Free' };
      return { plan: p.id, name: p.name, active: false, period_start: null, period_end: null, servers: null, prepaid_left_usd: prepaid };
    }
    return { plan: plan.id, name: plan.name, active: true, period_start: sub.period_start, period_end: sub.period_end, servers: serversOf(plan), prepaid_left_usd: prepaid };
  }

  function chargeServerHours(userId, hours, { ref = null } = {}) {
    if (!(hours > 0)) throw new Error('hours must be more than 0');
    return h.tx(() => {
      const left = () => usd(Math.max(0, wallet.prepaid(userId)));
      const plan = planById(wallet.activeSub(userId)?.plan);
      if (!plan?.servers) return { ok: false, code: 'no_servers', prepaid_left_usd: left() };
      if (ref) {
        const before = h.get('SELECT micros FROM billing_charges WHERE ref = ?', ref);
        if (before) return { ok: true, usd: usd(before.micros), prepaid_left_usd: left() };
      }
      const micros = Math.round(hours * plan.servers.extra_hour_usd * 1e6);
      if (wallet.prepaid(userId) < micros) return { ok: false, code: 'no_credits', prepaid_left_usd: left() };
      wallet.addPrepaid(userId, -micros);
      h.run("INSERT INTO billing_charges (id, user_id, at, kind, quantity, micros, ref) VALUES (?, ?, ?, 'server_hours', ?, ?, ?)", newId('chg'), userId, now(), hours, micros, ref);
      return { ok: true, usd: usd(micros), prepaid_left_usd: left() };
    });
  }

  // ---------- buying ----------

  async function checkout(ctx, user) {
    on();
    if (!limit(`billing:checkout:${user.id}`, 20, 3600_000)) fail(429, 'rate_limited', 'Too many tries. Try again in an hour.');
    const back = (state) => `${config.webUrl}/dashboard/plan?checkout=${state}`;
    let params;
    let what;
    if (ctx.body.plan != null) {
      const plan = planById(String(ctx.body.plan));
      if (!plan || !forSale(plan)) fail(400, 'bad_plan', 'There is no such plan.');
      if (planSub(user.id)) fail(409, 'already_subscribed', 'You already have a plan. Change it from your dashboard\'s Plan page.');
      what = { kind: 'plan', id: plan.id };
      params = {
        mode: 'subscription',
        line_items: [{ price: opts.prices[plan.id], quantity: 1 }],
        subscription_data: { metadata: { user_id: user.id, plan: plan.id } },
      };
    } else if (ctx.body.pack != null) {
      const pack = packById(String(ctx.body.pack)) ?? fail(400, 'bad_pack', 'There is no such pack of credits.');
      what = { kind: 'credits', id: pack.id };
      params = {
        mode: 'payment',
        line_items: [{ price: opts.prices[pack.id], quantity: 1 }],
        payment_intent_data: { metadata: { user_id: user.id, pack: pack.id } },
        // A receipt in the customer's invoice history, like a plan's.
        invoice_creation: { enabled: true, invoice_data: { metadata: { user_id: user.id, pack: pack.id } } },
      };
    } else fail(400, 'bad_plan', 'Pick a plan or a pack of credits.');
    const customer = await ensureCustomer(user);
    const session = await call('create checkout session', (s) => s.post('checkout/sessions', {
      ...params,
      customer,
      client_reference_id: user.id,
      metadata: { user_id: user.id, kind: what.kind, [what.kind === 'plan' ? 'plan' : 'pack']: what.id },
      success_url: back('done'),
      cancel_url: back('cancelled'),
      allow_promotion_codes: true,
      ...(opts.automaticTax ? { automatic_tax: { enabled: true }, customer_update: { address: 'auto' } } : {}),
    }));
    capture(user.id, 'checkout_started', what);
    return { url: session.url };
  }

  async function portal(ctx, user) {
    on();
    if (!limit(`billing:portal:${user.id}`, 30, 3600_000)) fail(429, 'rate_limited', 'Too many tries. Try again in an hour.');
    const c = customerOf(user.id) ?? fail(409, 'no_customer', 'There is nothing to manage yet: you haven\'t bought anything.');
    const session = await call('create portal session', (s) => s.post('billing_portal/sessions', {
      customer: c.customer_id, return_url: `${config.webUrl}/dashboard/plan`, configuration: opts.portalConfiguration || undefined,
    }));
    return { url: session.url };
  }

  /**
   * Before an account is deleted: ends its plan at Stripe at once, without a refund, so nobody is billed
   * for an account that is gone. Refuses (and the account stays) when Stripe can't be reached.
   */
  async function closeAccount(userId) {
    const subs = h.all(`SELECT id FROM billing_subscriptions WHERE user_id = ? AND status NOT IN (${ENDED.map((s) => `'${s}'`).join(', ')})`, userId);
    if (!subs.length) return;
    if (!opts.secretKey) fail(503, 'stripe_error', 'Your plan can\'t be cancelled right now, so your account wasn\'t deleted. Try again later.');
    for (const s of subs) {
      if (s.id.startsWith('sub_test_')) continue;
      try {
        await stripe().del(`subscriptions/${encodeURIComponent(s.id)}`);
      } catch (e) {
        if (e instanceof StripeError && e.status === 404) continue;
        console.warn(`[billing] cancel on delete: Stripe answered ${e?.status} ${e?.type ?? ''} ${e?.code ?? ''}`);
        fail(502, 'stripe_error', 'Your plan couldn\'t be cancelled right now, so your account wasn\'t deleted. Try again in a few minutes.');
      }
    }
  }

  // ---------- the webhook ----------

  async function webhook(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' });
    if (!available()) return sendJson(res, 404, { error: UNAVAILABLE, code: 'billing_unavailable' });
    const raw = await readRaw(req, WEBHOOK_MAX_BYTES);
    const check = verifySignature(raw, req.headers['stripe-signature'], opts.webhookSecrets);
    if (!check.ok) {
      console.warn(`[billing] webhook refused: ${check.reason}`);
      return sendJson(res, 400, { error: 'The signature doesn\'t check out.', code: 'bad_signature' });
    }
    let event;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'Not JSON.', code: 'bad_json' });
    }
    if (typeof event?.id !== 'string' || typeof event.type !== 'string' || !event.data?.object) return sendJson(res, 400, { error: 'Not an event.', code: 'bad_event' });
    if (h.get('SELECT 1 AS y FROM stripe_events WHERE id = ?', event.id)) return sendJson(res, 200, { received: true, duplicate: true });
    // A test-mode event can't change a live server, or the other way round.
    if (!!event.livemode !== live()) {
      remember(event, 'ignored');
      return sendJson(res, 200, { received: true, ignored: 'livemode' });
    }
    try {
      await handleEvent(event);
    } catch (e) {
      // Stripe tries again later (for up to three days); nothing was kept for this event.
      console.warn(`[billing] ${event.type} ${event.id} failed: ${e instanceof StripeError ? `Stripe answered ${e.status} ${e.type ?? ''} ${e.code ?? ''}` : e?.message}`);
      return sendJson(res, 500, { error: 'Not handled yet.', code: 'retry' });
    }
    return sendJson(res, 200, { received: true });
  }

  const remember = (event, outcome) => h.run('INSERT OR IGNORE INTO stripe_events (id, type, at, outcome) VALUES (?, ?, ?, ?)', event.id, event.type, now(), outcome).changes > 0;

  // Fetches what it needs from Stripe first, then applies the event in one transaction that also records
  // its id, so a delivery that arrives twice (even at the same moment) changes the account once.
  async function handleEvent(event) {
    const o = event.data.object;
    const apply = (fn) => h.tx(() => {
      if (!remember(event, 'handled')) return;
      fn();
    });
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const userId = userOfCustomer(o.customer) ?? [o.metadata?.user_id, o.client_reference_id].find(userExists) ?? null;
        const sub = o.mode === 'subscription' && o.subscription ? await fetchSubscription(subId(o.subscription)) : null;
        return apply(() => {
          if (!userId) return;
          if (o.customer) h.run('INSERT OR IGNORE INTO billing_customers (user_id, customer_id, created_at) VALUES (?, ?, ?)', userId, o.customer, now());
          if (sub) saveSubscription(sub, userId);
          if (o.mode === 'payment' && o.metadata?.kind === 'credits' && o.payment_status === 'paid') addCredits(userId, o);
        });
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = (await fetchSubscription(o.id)) ?? o;
        const userId = userOfCustomer(sub.customer) ?? [sub.metadata?.user_id].find(userExists) ?? null;
        return apply(() => userId && saveSubscription(sub, userId));
      }
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const id = invoiceSubscription(o);
        const sub = id ? await fetchSubscription(id) : null;
        const userId = userOfCustomer(o.customer);
        return apply(() => {
          if (!userId) return;
          saveInvoice(o, userId, id);
          if (sub) saveSubscription(sub, userId);
          if (event.type === 'invoice.payment_failed') {
            const plan = id ? planById(h.get('SELECT plan FROM billing_subscriptions WHERE id = ?', id)?.plan) : null;
            sec.record(userId, { action: 'payment_failed', actor: STRIPE, target: plan?.name ?? null, detail: { usd: (o.amount_due ?? 0) / 100 } });
            capture(userId, 'payment_failed', { usd: (o.amount_due ?? 0) / 100 });
          }
        });
      }
      case 'charge.refunded':
        return apply(() => refundCredits(o));
      case 'charge.dispute.funds_withdrawn':
      case 'charge.dispute.funds_reinstated':
        return apply(() => disputeCredits(o, event.type === 'charge.dispute.funds_withdrawn'));
      default:
        return apply(() => {});
    }
  }

  const subId = (s) => (typeof s === 'string' ? s : s?.id);
  // Where an invoice names its subscription: newer API versions under parent, older ones at the top.
  const invoiceSubscription = (inv) => subId(inv.parent?.subscription_details?.subscription ?? inv.subscription) ?? null;

  // The subscription as it is now. Events can arrive out of order, so their own copy may be stale.
  async function fetchSubscription(id) {
    try {
      return await stripe().get(`subscriptions/${encodeURIComponent(id)}`);
    } catch (e) {
      if (e instanceof StripeError && e.status === 404) return null;
      throw e;
    }
  }

  // Which plan a Stripe price is: its metadata (the setup script sets it), else its lookup key, else the
  // price ids in the env. Never its amount, so old prices keep their plan after a price change.
  function planOfPrice(price) {
    if (!price) return null;
    const byMeta = planById(price.metadata?.beedazzle_plan);
    if (byMeta) return byMeta;
    const byKey = /^beedazzle_([a-z0-9]+)_/.exec(price.lookup_key ?? '')?.[1];
    if (planById(byKey)) return planById(byKey);
    return PLANS.find((p) => opts.prices[p.id] === price.id) ?? null;
  }

  function saveSubscription(sub, userId) {
    const item = sub.items?.data?.[0];
    const plan = planOfPrice(item?.price);
    if (!plan) {
      console.warn(`[billing] subscription ${sub.id} has a price no plan knows`);
      return;
    }
    const before = h.get('SELECT plan, status FROM billing_subscriptions WHERE id = ?', sub.id);
    const start = ms(item?.current_period_start ?? sub.current_period_start);
    const end = ms(item?.current_period_end ?? sub.current_period_end);
    const cancelling = !!(sub.cancel_at_period_end || sub.cancel_at);
    h.run(`INSERT INTO billing_subscriptions (id, user_id, customer_id, plan, price_id, status, period_start, period_end, cancel_at_period_end, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET plan = excluded.plan, price_id = excluded.price_id, status = excluded.status, period_start = excluded.period_start,
           period_end = excluded.period_end, cancel_at_period_end = excluded.cancel_at_period_end, updated_at = excluded.updated_at`,
      sub.id, userId, String(subId(sub.customer) ?? ''), plan.id, item?.price?.id ?? '', sub.status, start, end, cancelling ? 1 : 0, ms(sub.created) ?? now(), now());
    const active = ACTIVE_STATUSES.includes(sub.status);
    const action = !before ? (active ? 'plan_started' : null)
      : ENDED.includes(sub.status) && !ENDED.includes(before.status) ? 'plan_ended'
      : before.plan !== plan.id ? 'plan_changed'
      : !ACTIVE_STATUSES.includes(before.status) && active ? 'plan_started'
      : null;
    if (action) {
      sec.record(userId, { action, actor: STRIPE, target: plan.name, detail: { plan: plan.id, status: sub.status } });
      capture(userId, action, { plan: plan.id, status: sub.status });
    }
  }

  function saveInvoice(inv, userId, subscriptionId) {
    h.run(`INSERT INTO billing_invoices (id, user_id, at, number, amount_cents, currency, status, url, subscription_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET number = excluded.number, amount_cents = excluded.amount_cents, status = excluded.status, url = excluded.url`,
      inv.id, userId, ms(inv.created) ?? now(), inv.number ?? null, inv.amount_paid || inv.amount_due || 0, inv.currency ?? CURRENCY, inv.status ?? '', inv.hosted_invoice_url ?? null, subscriptionId);
  }

  function addCredits(userId, session) {
    if (h.get('SELECT 1 AS y FROM billing_credits WHERE session_id = ?', session.id)) return;
    const pack = packById(session.metadata?.pack);
    if (String(session.currency ?? CURRENCY).toLowerCase() !== CURRENCY) console.warn(`[billing] checkout ${session.id} paid in ${session.currency}`);
    // The pack's credits; a pack this file no longer has adds what was paid.
    const credit = pack ? Math.round(pack.usd * 1e6) : (session.amount_total ?? 0) * 10_000;
    h.run(`INSERT INTO billing_credits (id, user_id, at, pack, paid_cents, credit_micros, refunded_micros, session_id, payment_intent)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      newId('crd'), userId, now(), pack?.id ?? null, session.amount_total ?? 0, credit, session.id, subId(session.payment_intent) ?? null);
    wallet.addPrepaid(userId, credit, credit);
    sec.record(userId, { action: 'credits_bought', actor: STRIPE, detail: { pack: pack?.id ?? null, usd: usd(credit) } });
    capture(userId, 'credits_bought', { pack: pack?.id ?? null, usd: usd(credit) });
  }

  // A refund of a credit pack takes back its share of the credits (Stripe's amount_refunded is the total
  // so far, so a second partial refund takes only the difference). Refunds of a plan change nothing here.
  function refundCredits(charge) {
    const pi = subId(charge.payment_intent);
    const row = pi ? h.get('SELECT * FROM billing_credits WHERE payment_intent = ?', pi) : null;
    if (!row || !charge.amount) return;
    const refunded = Math.min(row.credit_micros - row.disputed_micros, Math.round(row.credit_micros * Math.min(1, (charge.amount_refunded ?? 0) / charge.amount)));
    const more = refunded - row.refunded_micros;
    if (more <= 0) return;
    h.run('UPDATE billing_credits SET refunded_micros = ? WHERE id = ?', refunded, row.id);
    wallet.addPrepaid(row.user_id, -more);
    sec.record(row.user_id, { action: 'credits_refunded', actor: STRIPE, detail: { usd: usd(more) } });
    capture(row.user_id, 'credits_refunded', { usd: usd(more) });
  }

  // A disputed credit pack: once the bank takes the payment back, what is left of the pack's credits goes
  // (spent ones leave the balance below zero, so the next pack makes them up); they come back if Stripe
  // returns the money. Disputes of a plan's invoice change nothing here (Stripe can cancel the plan).
  function disputeCredits(dispute, withdrawn) {
    const pi = subId(dispute.payment_intent);
    const row = pi ? h.get('SELECT * FROM billing_credits WHERE payment_intent = ?', pi) : null;
    if (!row) return;
    const disputed = withdrawn ? row.credit_micros - row.refunded_micros : 0;
    const change = row.disputed_micros - disputed; // below zero: credits taken back
    if (!change) return;
    h.run('UPDATE billing_credits SET disputed_micros = ? WHERE id = ?', disputed, row.id);
    wallet.addPrepaid(row.user_id, change);
    const action = change < 0 ? 'credits_disputed' : 'credits_restored';
    sec.record(row.user_id, { action, actor: STRIPE, detail: { usd: usd(Math.abs(change)) } });
    capture(row.user_id, action, { usd: usd(Math.abs(change)) });
  }

  // ---------- routes ----------

  function register(site) {
    site.route('GET', '/api/billing/plans', () => catalog());
    site.route('GET', '/api/billing', (ctx) => {
      const { user } = need(ctx);
      on();
      return account(user.id);
    });
    site.route('POST', '/api/billing/checkout', (ctx) => checkout(ctx, need(ctx).user));
    site.route('POST', '/api/billing/portal', (ctx) => portal(ctx, need(ctx).user));
  }

  // Daily: processed event ids are kept as long as the AI ledger. Every handler is safe to run again
  // anyway (Stripe's dashboard can resend an old event): credits by checkout session, refunds by the total
  // refunded, plans by fetching the subscription as it is now.
  function maintain() {
    h.run('DELETE FROM stripe_events WHERE at < ?', now() - LIMITS.aiUsageDays * 86_400_000);
  }

  const instance = { h, wallet, available, pricingUrl, register, webhook, closeAccount, catalog, account, maintain, planLimits, chargeServerHours };
  current = instance;
  return instance;
}
