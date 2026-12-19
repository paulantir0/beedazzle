// Paid plans against a fake Stripe (fake-stripe.js) and a fake Bedrock (fake-ai.js): switched off
// without keys, checkout and the portal, signed webhooks (bad, old, replayed), each event, the order
// credits are spent in, monthly credits starting again each period, refunds, deleting an account, and
// ops/stripe/setup-stripe.mjs. Nothing here reaches Stripe or AWS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Everything the server logs, to check it never holds a key or a webhook secret.
const logged = [];
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...a) => {
    logged.push(a.map(String).join(' '));
    original(...a);
  };
}

process.env.BD_DEV = '1';
process.env.WEB_URL = 'http://localhost:5197';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config, LIMITS } = await import('../src/config.js');
const { chargeServerHours, stripeConfig, planLimits, setPlanForTests, WEBHOOK_EVENTS } = await import('../src/billing.js');
const { CREDIT_PACKS, MARKUP, PAY_AS_YOU_GO, planById, PLANS, SOLD, TYPICAL_CHANGE, lookupKey, priceEnv } = await import('../src/plans.js');
const { formEncode, signatureHeader, verifySignature } = await import('../src/stripe.js');
const { newId, newSecret, sha256 } = await import('../src/util.js');
const { formDecode, startFakeStripe } = await import('./fake-stripe.js');
const { startFakeAi } = await import('./fake-ai.js');

const SECRET_KEY = `sk_test_${crypto.randomBytes(18).toString('hex')}`;
const WEBHOOK_SECRET = `whsec_${crypto.randomBytes(24).toString('hex')}`;
const AWS = { accessKeyId: 'AKIDTESTBEEDAZZLE', secretAccessKey: 'test/secret/not/a/real/one' };
const stripe = await startFakeStripe({ secretKey: SECRET_KEY });
const ai = await startFakeAi(AWS);
Object.assign(config.ai, { ...AWS, region: 'us-east-1', bedrockUrl: ai.url, anthropicUrl: ai.anthropicUrl, openaiUrl: ai.openaiUrl, freeCreditUsd: 10, freeCreditAccounts: 100, dailyLimitUsd: 150 });
LIMITS.aiRequestsPerMinute = 1000;
// Each pack's Checkout charges its price.
stripe.amountFor = (price) => Math.round((CREDIT_PACKS.find((p) => `price_${p.id}` === price)?.usd ?? 10) * 100);

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${app.server.address().port}`;
config.apiUrl = BASE;
const WEB = 'http://localhost:5197';
const { h } = app;

const turnOn = () => Object.assign(stripeConfig, {
  secretKey: SECRET_KEY, webhookSecrets: [WEBHOOK_SECRET], apiBase: stripe.url,
  prices: Object.fromEntries(SOLD.map((item) => [item.id, `price_${item.id}`])),
});
config.servers.provider = 'aws'; // agent servers are on, so the plans that include them are sold (nothing here starts one)

function client(ip = '198.51.100.10') {
  let cookie = '';
  return async (method, p, body, extra = {}) => {
    const res = await fetch(BASE + p, {
      method,
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: WEB, ...(cookie ? { cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };
}

// A signed-in person with a linked browser (for BeeDazzle AI).
async function person(email) {
  const api = client();
  assert.equal((await api('POST', '/api/auth/start', { email })).status, 200);
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const r = await api('POST', '/api/auth/verify', { email, code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const secret = newSecret('bd_browser');
  h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, 'browser', 'Test', ?, ?, '[]', ?)`,
    newId('brw'), r.body.user.id, secret.slice(0, 15), sha256(secret), Date.now());
  return { api, id: r.body.user.id, email, secret };
}

async function deliver(event, { secret = WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000), header } = {}) {
  const raw = JSON.stringify(event);
  const res = await fetch(`${BASE}/v1/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': header ?? signatureHeader(raw, secret, t) }, body: raw });
  return { status: res.status, body: await res.json() };
}

async function claude(secret, extra = {}) {
  const res = await fetch(`${BASE}/v1/ai/anthropic/v1/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 8000, messages: [{ role: 'user', content: 'Hide the banner on this page.' }], ...extra }),
  });
  return { status: res.status, body: await res.json() };
}

// Buys through Checkout the way a person does: the server makes the session, Stripe takes the payment
// and sends checkout.session.completed.
async function buy(p, what, { paid = true } = {}) {
  const r = await p.api('POST', '/api/billing/checkout', what);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sessionId = r.body.url.split('/').at(-1);
  const session = stripe.pay(sessionId, { paid });
  const sent = await deliver(stripe.event('checkout.session.completed', session));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return session;
}

const lastRow = (userId) => h.get('SELECT * FROM ai_usage WHERE user_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', userId);
const events = (userId, action) => h.all('SELECT * FROM events WHERE user_id = ? AND action = ?', userId, action);
// Opus with the fake's usage (1,000 in, 200 out): 1000 × 4.4 + 200 × 22 micro-dollars.
const OPUS_COST = 8800;

test('without Stripe keys nothing is for sale and nothing changes', async () => {
  const p = await person('off@example.com');
  const plans = await client()('GET', '/api/billing/plans');
  assert.equal(plans.status, 200);
  assert.deepEqual(Object.keys(plans.body).sort(), ['available', 'currency', 'free']);
  assert.equal(plans.body.available, false);
  assert.deepEqual(plans.body.free, { usd: 10, accounts: 100, spots_left: 100 });
  for (const [method, route, body] of [['GET', '/api/billing'], ['POST', '/api/billing/checkout', { plan: 'plus' }], ['POST', '/api/billing/portal', {}]]) {
    const r = await p.api(method, route, body);
    assert.equal(r.status, 404, route);
    assert.equal(r.body.code, 'billing_unavailable');
  }
  const hook = await deliver(stripe.event('invoice.paid', { id: 'in_x', customer: 'cus_x' }));
  assert.equal(hook.status, 404);
  // A price id missing is as good as no keys.
  turnOn();
  stripeConfig.prices = { ...stripeConfig.prices, [PLANS[0].id]: '' };
  assert.equal((await client()('GET', '/api/billing/plans')).body.available, false);
  // Test-mode keys on the production server stay off unless STRIPE_TEST_MODE=1 says it's meant.
  turnOn();
  config.dev = false;
  assert.equal((await client()('GET', '/api/billing/plans')).body.available, false);
  stripeConfig.testOnProduction = true;
  assert.equal((await client()('GET', '/api/billing/plans')).body.available, true);
  stripeConfig.testOnProduction = false;
  config.dev = true;
  Object.assign(stripeConfig, { secretKey: '', webhookSecrets: [] });

  // BeeDazzle AI answers as before: no `paid`, and refusals point at a key of one's own, not at prices.
  const balance = await p.api('GET', '/api/ai/balance');
  assert.equal(balance.body.paid, null);
  config.ai.freeCreditUsd = 0.0001;
  const r = await claude(p.secret);
  config.ai.freeCreditUsd = 10;
  assert.equal(r.status, 402);
  assert.equal(r.body.error.type, 'out_of_credits');
  assert.doesNotMatch(r.body.error.message, /pricing/);
  assert.equal(r.body.error.upgrade_url, undefined);
  assert.equal(stripe.requests.length, 0, 'Stripe was never called');
});

test('a plan with agent servers is sold only while they are on', async () => {
  turnOn();
  const pro = PLANS.find((p) => p.servers && !p.retired);
  config.servers.provider = '';
  try {
    const r = await client()('GET', '/api/billing/plans');
    assert.equal(r.body.available, true);
    assert.deepEqual(r.body.plans.map((p) => p.id), PLANS.filter((p) => !p.retired && !p.servers).map((p) => p.id));
    assert.ok(r.body.models.every((m) => !(pro.id in m.paid)));
    const p = await person('servers-off@example.com');
    const before = stripe.requests.length;
    const bought = await p.api('POST', '/api/billing/checkout', { plan: pro.id });
    assert.equal(bought.status, 400);
    assert.equal(bought.body.code, 'bad_plan', JSON.stringify(bought.body));
    assert.equal(stripe.requests.length, before, 'Stripe was never called');
  } finally {
    config.servers.provider = 'aws';
  }
});

test('the price list comes from plans.js, marked up for monthly and prepaid credits', async () => {
  turnOn();
  const r = await client()('GET', '/api/billing/plans');
  assert.equal(r.body.available, true);
  assert.deepEqual(r.body.plans.map((p) => p.id), PLANS.filter((p) => !p.retired).map((p) => p.id));
  assert.deepEqual(r.body.packs.map((p) => p.usd), CREDIT_PACKS.map((p) => p.usd));
  assert.equal(r.body.payg.markup, PAY_AS_YOU_GO.markup);
  const opus = r.body.models.find((m) => m.id === 'claude-opus-5-5');
  assert.deepEqual(opus.price, { input: 4.4, output: 22 });
  assert.equal(opus.paid.payg.output, Math.round(22 * (1 + PAY_AS_YOU_GO.markup) * 10_000) / 10_000);
  for (const plan of r.body.plans) assert.equal(opus.paid[plan.id].input, Math.round(4.4 * (1 + plan.markup) * 10_000) / 10_000);
  const pro = r.body.plans.find((p) => p.servers);
  assert.ok(pro, 'a plan includes agent servers');
  assert.equal(pro.servers.sizes[0].id, planById(pro.id).servers.sizes[0]);
  assert.equal(pro.servers.storage_gb, planById(pro.id).servers.storage_gb);
  assert.equal(pro.servers.extra_hour_usd, planById(pro.id).servers.extra_hour_usd);
  // The price examples are computed from the price table: a typical change's tokens at the paid rate.
  assert.deepEqual(r.body.typical_change, TYPICAL_CHANGE);
  const typical = (m, markup) => Math.round((TYPICAL_CHANGE.input_tokens * m.input + TYPICAL_CHANGE.output_tokens * m.output) * (1 + markup) / 1000) / 1000;
  for (const m of r.body.models) {
    assert.equal(m.typical_change_usd, typical(m.price, PAY_AS_YOU_GO.markup), m.id);
    assert.equal(m.typical_change_free_usd, typical(m.price, 0), m.id);
  }
  // With today's prices (Paul's: Bedrock × 1.30) a change costs about 1¢ on Haiku, 25¢ on Sonnet, 50¢ on Opus, $1 on Astra.
  if (MARKUP === 0.3) {
    const cents = Object.fromEntries(r.body.models.map((m) => [m.id, Math.round(m.typical_change_usd * 100)]));
    assert.deepEqual(cents, { 'claude-opus-5-5': 50, 'claude-sonnet-5-5': 25, 'claude-haiku-5-5': 1, 'gpt-6.3-astra': 100, 'gpt-6.2-sol': 25 });
  }
  // Lookup keys carry the amount, so a new price is a new key; env names come from the ids.
  assert.equal(lookupKey(planById('plus')), `beedazzle_plus_${Math.round(planById('plus').monthly_usd * 100)}_usd_month`);
  assert.equal(priceEnv(CREDIT_PACKS[0]), `STRIPE_PRICE_${CREDIT_PACKS[0].id.toUpperCase()}`);
});

test('webhook signatures: wrong, unsigned, old, from the future, replayed; two secrets while rolling', async () => {
  turnOn();
  const event = stripe.event('product.created', { id: 'prod_x' });
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  assert.equal((await deliver(event, { header: '' })).status, 400);
  assert.equal((await deliver(event, { header: `t=${t}` })).status, 400);
  assert.equal((await deliver(event, { secret: 'whsec_wrong' })).status, 400);
  assert.equal((await deliver(event, { t: t - 301 })).status, 400, 'older than five minutes');
  assert.equal((await deliver(event, { t: t + 310 })).status, 400, 'from the future'); // room for the clock to tick meanwhile
  // A good signature for another body doesn't carry over.
  assert.equal((await deliver(event, { header: signatureHeader(raw.replace('prod_x', 'prod_y'), WEBHOOK_SECRET, t) })).status, 400);
  // Several v1 signatures: one good one is enough; v0 is ignored.
  const good = signatureHeader(raw, WEBHOOK_SECRET, t).split(',v1=')[1];
  const multi = `t=${t},v1=${'0'.repeat(64)},v0=${good},v1=${good}`;
  assert.equal((await deliver(event, { header: multi })).status, 200);
  // The same event again is answered but not handled twice.
  const again = await deliver(event);
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  assert.equal(h.get('SELECT COUNT(*) AS n FROM stripe_events WHERE id = ?', event.id).n, 1);
  // While a secret is being rolled both work.
  stripeConfig.webhookSecrets = ['whsec_new_one', WEBHOOK_SECRET];
  assert.equal((await deliver(stripe.event('product.created', { id: 'prod_z' }), { secret: 'whsec_new_one' })).status, 200);
  assert.equal((await deliver(stripe.event('product.created', { id: 'prod_w' }))).status, 200);
  stripeConfig.webhookSecrets = [WEBHOOK_SECRET];
  // The check itself, without the server.
  assert.equal(verifySignature(Buffer.from(raw), signatureHeader(raw, 'a', t), ['b', 'a'], { nowMs: t * 1000 }).ok, true);
  assert.equal(verifySignature(Buffer.from(raw), signatureHeader(raw, 'a', t), ['a'], { nowMs: (t + 299) * 1000 }).ok, true);
  assert.equal(verifySignature(Buffer.from(raw), signatureHeader(raw, 'a', t), ['a'], { nowMs: (t + 301) * 1000 }).reason, 'too_old');
  assert.equal(verifySignature(Buffer.from(raw), `t=${t},v1=zz`, ['a']).reason, 'malformed');
  // A test-mode event can't change a live server.
  const live = { ...stripe.event('product.created', { id: 'prod_l' }), livemode: true };
  assert.equal((await deliver(live)).body.ignored, 'livemode');
  // Not JSON, or not an event.
  const bad = 'not json';
  const res = await fetch(`${BASE}/v1/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': signatureHeader(bad, WEBHOOK_SECRET) }, body: bad });
  assert.equal(res.status, 400);
  assert.equal((await fetch(`${BASE}/v1/stripe/webhook`)).status, 405);
});

test('only the signed-in owner gets at billing, from the website', async () => {
  turnOn();
  const anon = client();
  assert.equal((await anon('GET', '/api/billing')).status, 401);
  assert.equal((await anon('POST', '/api/billing/checkout', { plan: 'plus' })).status, 401);
  assert.equal((await anon('POST', '/api/billing/portal', {})).status, 401);
  // An agent's token is no way in: these are cookie routes.
  const p = await person('owner-only@example.com');
  const agent = newSecret('bd_agent');
  h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, 'agent', 'Agent', ?, ?, '["read"]', ?)`, newId('tok'), p.id, agent.slice(0, 13), sha256(agent), Date.now());
  assert.equal((await anon('GET', '/api/billing', undefined, { authorization: `Bearer ${agent}` })).status, 401);
  // Another site can't start a checkout with the cookie.
  assert.equal((await p.api('POST', '/api/billing/checkout', { plan: 'plus' }, { origin: 'https://evil.example.com' })).status, 403);
  // Before buying anything there is no portal; and a bad plan or pack is refused before Stripe hears of it.
  const before = stripe.requests.length;
  assert.equal((await p.api('POST', '/api/billing/portal', {})).body.code, 'no_customer');
  assert.equal((await p.api('POST', '/api/billing/checkout', { plan: 'gold' })).body.code, 'bad_plan');
  assert.equal((await p.api('POST', '/api/billing/checkout', { pack: 'credits_7' })).body.code, 'bad_pack');
  assert.equal((await p.api('POST', '/api/billing/checkout', {})).body.code, 'bad_plan');
  assert.equal(stripe.requests.length, before);
  const mine = await p.api('GET', '/api/billing');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.plan.id, 'free');
  assert.equal(mine.body.can_manage, false);
});

test('subscribing: one customer per account, Checkout, the webhook, then the portal', async () => {
  turnOn();
  const p = await person('subscriber@example.com');
  const r = await p.api('POST', '/api/billing/checkout', { plan: 'plus' });
  assert.equal(r.status, 200);
  assert.match(r.body.url, /^https:\/\/checkout\.stripe\.test\//);
  const made = stripe.requests.filter((q) => q.path === 'customers');
  assert.equal(made.at(-1).body.metadata.user_id, p.id);
  assert.equal(made.at(-1).body.email, 'subscriber@example.com');
  assert.match(made.at(-1).headers['idempotency-key'], new RegExp(p.id));
  const sent = stripe.requests.filter((q) => q.path === 'checkout/sessions').at(-1).body;
  assert.equal(sent.mode, 'subscription');
  assert.equal(sent.line_items[0].price, 'price_plus');
  assert.equal(sent.client_reference_id, p.id);
  assert.equal(sent.subscription_data.metadata.user_id, p.id);
  assert.equal(sent.success_url, `${WEB}/dashboard/plan?checkout=done`);
  assert.equal(sent.cancel_url, `${WEB}/dashboard/plan?checkout=cancelled`);
  assert.equal(stripe.requests.at(-1).headers.authorization, `Bearer ${SECRET_KEY}`);

  // Paid: the webhook makes it the account's plan, with this period's monthly credits.
  const session = stripe.pay(r.body.url.split('/').at(-1));
  // The subscription's own events can come first, with a stale copy: the server fetches it as it is now.
  const sub = stripe.subscriptions.get(session.subscription);
  assert.equal((await deliver(stripe.event('customer.subscription.created', { ...sub, status: 'incomplete' }))).status, 200);
  assert.equal(h.get('SELECT status FROM billing_subscriptions WHERE id = ?', sub.id).status, 'active');
  assert.equal((await deliver(stripe.event('checkout.session.completed', session))).status, 200);
  const b = (await p.api('GET', '/api/billing')).body;
  assert.equal(b.plan.id, 'plus');
  assert.equal(b.plan.status, 'active');
  assert.equal(b.plan.monthly_usd, planById('plus').monthly_usd);
  assert.equal(b.plan.period_end, sub.items.data[0].current_period_end * 1000);
  assert.equal(b.monthly.usd, planById('plus').ai_usd);
  assert.equal(b.monthly.left_usd, planById('plus').ai_usd);
  assert.equal(b.monthly.resets_at, b.plan.period_end);
  assert.equal(b.plan.markup, planById('plus').markup);
  assert.equal(b.can_manage, true);
  assert.equal(events(p.id, 'plan_started').length, 1);
  assert.equal(planLimits(p.id).plan, 'plus');
  assert.equal(planLimits(p.id).servers, null);

  // A second plan goes through the portal instead; the same customer is used for everything.
  assert.equal((await p.api('POST', '/api/billing/checkout', { plan: 'pro' })).body.code, 'already_subscribed');
  const portal = await p.api('POST', '/api/billing/portal', {});
  assert.match(portal.body.url, /^https:\/\/billing\.stripe\.test\//);
  const asked = stripe.requests.filter((q) => q.path === 'billing_portal/sessions').at(-1).body;
  assert.equal(asked.customer, sub.customer);
  assert.equal(asked.return_url, `${WEB}/dashboard/plan`);
  assert.equal(stripe.requests.filter((q) => q.path === 'customers' && q.body.metadata?.user_id === p.id).length, 1);

  // Changing plan in the portal: the subscription's new price is the new plan.
  sub.items.data[0].price = { id: 'price_pro', lookup_key: lookupKey(planById('pro')), metadata: { beedazzle_plan: 'pro' } };
  assert.equal((await deliver(stripe.event('customer.subscription.updated', sub))).status, 200);
  assert.equal(planLimits(p.id).plan, 'pro');
  assert.equal(planLimits(p.id).servers.max, planById('pro').servers.max);
  assert.equal(planLimits(p.id).servers.hours_per_month, planById('pro').servers.hours_per_month);
  assert.equal(events(p.id, 'plan_changed').length, 1);

  // Cancelling at the end of the period keeps it until then.
  sub.cancel_at_period_end = true;
  await deliver(stripe.event('customer.subscription.updated', sub));
  assert.equal((await p.api('GET', '/api/billing')).body.plan.cancel_at_period_end, true);
  assert.equal(planLimits(p.id).active, true);
  // Then it ends.
  sub.status = 'canceled';
  await deliver(stripe.event('customer.subscription.deleted', sub));
  const after = (await p.api('GET', '/api/billing')).body;
  assert.equal(after.plan.id, 'free');
  assert.equal(after.monthly, null);
  assert.equal(events(p.id, 'plan_ended').length, 1);
  assert.equal(planLimits(p.id).servers, null);
  // And a new plan can be bought.
  assert.equal((await p.api('POST', '/api/billing/checkout', { plan: 'plus' })).status, 200);
});

test('credit packs: added once per payment, only when paid, taken back when refunded', async () => {
  turnOn();
  const p = await person('packs@example.com');
  const pack = CREDIT_PACKS[1];
  const session = await buy(p, { pack: pack.id });
  const sent = stripe.requests.filter((q) => q.path === 'checkout/sessions').at(-1).body;
  assert.equal(sent.mode, 'payment');
  assert.equal(sent.metadata.pack, pack.id);
  assert.equal(sent.invoice_creation.enabled, 'true');
  let b = (await p.api('GET', '/api/billing')).body;
  assert.equal(b.plan.id, 'payg');
  assert.equal(b.prepaid.left_usd, pack.usd);
  assert.equal(b.purchases[0].credit_usd, pack.usd);
  assert.equal(b.purchases[0].usd, pack.usd);
  assert.equal(events(p.id, 'credits_bought').length, 1);
  // The same session in another event (Stripe can send both completed and async_payment_succeeded) adds nothing.
  await deliver(stripe.event('checkout.session.async_payment_succeeded', session));
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, pack.usd);

  // Not paid yet (a slow payment method): nothing until it is.
  const slow = await buy(p, { pack: CREDIT_PACKS[0].id }, { paid: false });
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, pack.usd);
  slow.payment_status = 'paid';
  await deliver(stripe.event('checkout.session.async_payment_succeeded', slow));
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, pack.usd + CREDIT_PACKS[0].usd);

  // Refunds: Stripe's amount_refunded is the total so far.
  const charge = { id: 'ch_1', object: 'charge', payment_intent: session.payment_intent, amount: pack.usd * 100, amount_refunded: pack.usd * 40 };
  const first = stripe.event('charge.refunded', charge);
  await deliver(first);
  b = (await p.api('GET', '/api/billing')).body;
  assert.equal(b.prepaid.left_usd, pack.usd * 0.6 + CREDIT_PACKS[0].usd);
  assert.equal(b.purchases.find((x) => x.pack === pack.id).refunded_usd, pack.usd * 0.4);
  await deliver(first); // replayed
  await deliver(stripe.event('charge.refunded', charge)); // resent as a new event
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, pack.usd * 0.6 + CREDIT_PACKS[0].usd);
  await deliver(stripe.event('charge.refunded', { ...charge, amount_refunded: pack.usd * 100 }));
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, CREDIT_PACKS[0].usd);
  assert.equal(events(p.id, 'credits_refunded').length, 2);
  // A refund of something else (a plan's invoice) changes no credits.
  await deliver(stripe.event('charge.refunded', { id: 'ch_2', payment_intent: 'pi_other', amount: 2000, amount_refunded: 2000 }));
  assert.equal((await p.api('GET', '/api/billing')).body.prepaid.left_usd, CREDIT_PACKS[0].usd);
});

test('a disputed credit pack: its credits go once the bank takes the money, and come back if the dispute is won', async () => {
  turnOn();
  const p = await person('dispute@example.com');
  const [small, pack] = CREDIT_PACKS;
  const session = await buy(p, { pack: pack.id });
  await buy(p, { pack: small.id });
  const left = async () => (await p.api('GET', '/api/billing')).body.prepaid.left_usd;
  const both = pack.usd + small.usd;
  assert.equal(await left(), both);
  // Part of it was refunded before: only the rest is taken back.
  await deliver(stripe.event('charge.refunded', { id: 'ch_d', payment_intent: session.payment_intent, amount: pack.usd * 100, amount_refunded: pack.usd * 20 }));
  const dispute = { id: 'dp_1', object: 'dispute', charge: 'ch_d', payment_intent: session.payment_intent, amount: pack.usd * 80, status: 'needs_response' };
  const taken = stripe.event('charge.dispute.funds_withdrawn', dispute);
  await deliver(taken);
  assert.equal(await left(), small.usd);
  assert.equal((await p.api('GET', '/api/billing')).body.purchases.find((x) => x.pack === pack.id).refunded_usd, pack.usd);
  await deliver(taken); // replayed
  await deliver(stripe.event('charge.dispute.funds_withdrawn', dispute)); // resent as a new event
  assert.equal(await left(), small.usd);
  await deliver(stripe.event('charge.dispute.funds_reinstated', { ...dispute, status: 'won' }));
  assert.equal(await left(), both - pack.usd * 0.2);
  assert.equal(events(p.id, 'credits_disputed').length, 1);
  assert.equal(events(p.id, 'credits_restored').length, 1);
  // A dispute of something else (a plan's invoice) changes no credits.
  await deliver(stripe.event('charge.dispute.funds_withdrawn', { ...dispute, id: 'dp_2', payment_intent: 'pi_other' }));
  assert.equal(await left(), both - pack.usd * 0.2);
});

test('invoices are kept with their links; a failed payment pauses the plan until it is paid', async () => {
  turnOn();
  const p = await person('invoices@example.com');
  const session = await buy(p, { plan: 'plus' });
  const sub = stripe.subscriptions.get(session.subscription);
  const invoice = { id: 'in_1', object: 'invoice', customer: sub.customer, number: 'BD-0001', amount_paid: 2000, amount_due: 2000, currency: 'usd', status: 'paid', hosted_invoice_url: 'https://invoice.stripe.test/i/1', created: Math.floor(Date.now() / 1000), parent: { subscription_details: { subscription: sub.id } } };
  await deliver(stripe.event('invoice.paid', invoice));
  let b = (await p.api('GET', '/api/billing')).body;
  assert.deepEqual(b.invoices.map((i) => [i.id, i.number, i.usd, i.kind, i.url]), [['in_1', 'BD-0001', 20, 'plan', 'https://invoice.stripe.test/i/1']]);

  // The next month's payment fails: Stripe marks the subscription past_due.
  sub.status = 'past_due';
  await deliver(stripe.event('invoice.payment_failed', { ...invoice, id: 'in_2', number: 'BD-0002', status: 'open', amount_paid: 0, subscription: sub.id, parent: null }));
  b = (await p.api('GET', '/api/billing')).body;
  assert.equal(b.plan.id, 'plus');
  assert.equal(b.plan.status, 'past_due');
  assert.equal(b.payment_problem, true);
  assert.equal(b.monthly, null, 'no monthly credits while unpaid');
  assert.equal(planLimits(p.id).active, false);
  assert.equal(events(p.id, 'payment_failed').length, 1);
  // With nothing else to pay with, AI is refused with the way to fix it.
  config.ai.freeCreditAccounts = h.get('SELECT COUNT(*) AS n FROM ai_grants').n;
  const refused = await claude(p.secret);
  assert.equal(refused.status, 402);
  assert.equal(refused.body.error.type, 'no_credits');
  assert.equal(refused.body.error.upgrade_url, `${WEB}/pricing`);
  assert.match(refused.body.error.message, /beedazzle|localhost:5197\/pricing/);
  // Paid after all.
  sub.status = 'active';
  await deliver(stripe.event('invoice.paid', { ...invoice, id: 'in_2', number: 'BD-0002' }));
  b = (await p.api('GET', '/api/billing')).body;
  assert.equal(b.payment_problem, false);
  assert.equal(b.invoices.length, 2);
  assert.equal((await claude(p.secret)).status, 200);
  config.ai.freeCreditAccounts = 100;
});

test('spending order: free credits, then monthly credits, then prepaid credits, each marked up', async () => {
  turnOn();
  const plus = planById('plus');
  const aiUsd = plus.ai_usd;
  const ppm = 1_000_000 + Math.round(plus.markup * 1e6);
  const up = (cost) => Math.ceil((cost * ppm) / 1e6);
  const freeLeft = 10_000 - OPUS_COST;
  // Monthly credits for the second request's rest, the whole third, and half the fourth.
  const monthly = up(OPUS_COST - freeLeft) + up(OPUS_COST) + Math.floor(up(OPUS_COST) / 2);
  plus.ai_usd = monthly / 1e6;
  config.ai.freeCreditUsd = 0.01; // 10,000 micro-dollars of free credits
  try {
    const p = await person('order@example.com');
    await buy(p, { plan: 'plus' });
    await buy(p, { pack: 'credits_10' });
    const paid = () => {
      const r = lastRow(p.id);
      return [r.paid_free_micros, r.paid_monthly_micros, r.paid_prepaid_micros, r.charged_micros];
    };

    assert.equal((await claude(p.secret)).status, 200);
    assert.deepEqual(paid(), [OPUS_COST, 0, 0, OPUS_COST], 'the free credits first, at Bedrock\'s price');
    assert.equal((await claude(p.secret)).status, 200);
    assert.deepEqual(paid(), [freeLeft, up(OPUS_COST - freeLeft), 0, freeLeft + up(OPUS_COST - freeLeft)], 'what the free credits can\'t pay, the monthly ones do');
    assert.equal((await claude(p.secret)).status, 200);
    assert.deepEqual(paid(), [0, up(OPUS_COST), 0, up(OPUS_COST)]);
    assert.equal((await claude(p.secret)).status, 200);
    const monthlyLeft = monthly - up(OPUS_COST - freeLeft) - up(OPUS_COST);
    assert.deepEqual(paid(), [0, monthlyLeft, up(OPUS_COST) - monthlyLeft, up(OPUS_COST)], 'then prepaid credits');
    assert.equal((await claude(p.secret)).status, 200);
    assert.deepEqual(paid(), [0, 0, up(OPUS_COST), up(OPUS_COST)]);

    const b = (await p.api('GET', '/api/billing')).body;
    assert.equal(b.free.left_usd, 0);
    assert.equal(b.monthly.left_usd, 0);
    assert.equal(b.prepaid.left_usd, (10_000_000 - (up(OPUS_COST) - monthlyLeft) - up(OPUS_COST)) / 1e6);
    assert.equal(b.left_usd, b.prepaid.left_usd);

    // The Usage page says which credits paid each request, and what it cost the person.
    const usage = (await p.api('GET', '/api/ai/usage')).body;
    assert.deepEqual(usage.recent.map((r) => r.paid_by), [['prepaid'], ['monthly', 'prepaid'], ['monthly'], ['free', 'monthly'], ['free']]);
    assert.equal(usage.recent[0].usd, up(OPUS_COST) / 1e6);
    assert.equal(usage.recent.at(-1).usd, OPUS_COST / 1e6);
    assert.equal(Math.round(usage.days.at(-1).usd * 1e6), h.get('SELECT SUM(charged_micros) AS m FROM ai_usage WHERE user_id = ?', p.id).m);

    // The website keeps free credits apart; the extension's balance counts everything in `credits`.
    const site = (await p.api('GET', '/api/ai/balance')).body;
    assert.equal(site.credits.left_usd, 0);
    assert.equal(site.paid.plan, 'plus');
    assert.equal(site.paid.left_usd, b.left_usd);
    const ext = await (await fetch(`${BASE}/v1/ai/balance`, { headers: { authorization: `Bearer ${p.secret}` } })).json();
    assert.equal(ext.credits.granted, true);
    assert.equal(ext.credits.left_usd, b.left_usd);
  } finally {
    plus.ai_usd = aiUsd;
    config.ai.freeCreditUsd = 10;
  }
});

test('monthly credits start again each billing period and don\'t carry over', async () => {
  turnOn();
  const plus = planById('plus');
  const aiUsd = plus.ai_usd;
  // Enough for one Opus request's hold (at least 4,096 output tokens, Opus's output price 22, and a
  // little for the prompt), not for a second after it.
  const ppm = 1_000_000 + Math.round(plus.markup * 1e6);
  const up = (cost) => Math.ceil((cost * ppm) / 1e6);
  const monthly = up(LIMITS.aiMinOutputTokens * 22 + 1000) + Math.floor(up(OPUS_COST) / 2);
  plus.ai_usd = monthly / 1e6;
  config.ai.freeCreditAccounts = h.get('SELECT COUNT(*) AS n FROM ai_grants').n; // no free credits for this one
  try {
    const p = await person('periods@example.com');
    const session = await buy(p, { plan: 'plus' });
    assert.equal((await claude(p.secret)).status, 200);
    assert.equal(lastRow(p.id).paid_monthly_micros, up(OPUS_COST));
    // What's left can't hold another request: refused, with where to get more.
    const refused = await claude(p.secret);
    assert.equal(refused.status, 402);
    assert.equal(refused.body.error.type, 'out_of_credits');
    assert.equal(refused.body.error.upgrade_url, `${WEB}/pricing`);
    assert.match(refused.body.error.message, /left\) can't cover/);
    assert.equal((await p.api('GET', '/api/billing')).body.monthly.left_usd, (monthly - lastRow(p.id).paid_monthly_micros) / 1e6);

    // Stripe renews it: a new period, which the invoice's webhook brings.
    for (const r of h.all('SELECT id FROM ai_usage WHERE user_id = ?', p.id)) h.run('UPDATE ai_usage SET at = at - 86400000 WHERE id = ?', r.id);
    const sub = stripe.subscriptions.get(session.subscription);
    const start = Math.floor(Date.now() / 1000) - 3600;
    sub.items.data[0].current_period_start = start;
    sub.items.data[0].current_period_end = start + 30 * 86400;
    await deliver(stripe.event('invoice.paid', { id: 'in_renew', customer: sub.customer, amount_paid: 2000, status: 'paid', subscription: sub.id, created: start }));
    const b = (await p.api('GET', '/api/billing')).body;
    assert.equal(b.monthly.used_usd, 0);
    assert.equal(b.monthly.left_usd, monthly / 1e6, 'the whole allowance again, nothing carried over');
    assert.equal(b.monthly.period_start, start * 1000);
    assert.equal((await claude(p.secret)).status, 200);
  } finally {
    plus.ai_usd = aiUsd;
    config.ai.freeCreditAccounts = 100;
  }
});

test('running requests can\'t spend more than every bucket together has; the free credits\' daily ceiling falls through to paid ones', async () => {
  turnOn();
  config.ai.freeCreditUsd = 0.01;
  try {
    const p = await person('together@example.com');
    await buy(p, { pack: 'credits_10' });
    // Bedrock answers slowly; three requests hold their worst case at once (about $0.18 each). Free and
    // prepaid credits together cover two such holds; what's left after them can't give a third even
    // 4,096 output tokens.
    ai.delayMs = 150;
    const wallet = h.get('SELECT prepaid_micros FROM billing_wallets WHERE user_id = ?', p.id).prepaid_micros;
    h.run('UPDATE billing_wallets SET prepaid_micros = ? WHERE user_id = ?', 480_000, p.id);
    const all = await Promise.all([claude(p.secret), claude(p.secret), claude(p.secret)]);
    ai.delayMs = 0;
    assert.equal(all.filter((r) => r.status === 200).length, 2, 'the third didn\'t fit while the others held theirs');
    assert.equal(all.find((r) => r.status !== 200).body.error.type, 'out_of_credits');
    h.run('UPDATE billing_wallets SET prepaid_micros = ? WHERE user_id = ?', wallet, p.id);

    // Past the day's ceiling on free credits, a request is paid with prepaid credits instead.
    config.ai.freeCreditUsd = 10;
    const p2 = await person('ceiling@example.com');
    config.ai.dailyLimitUsd = 0;
    const free = await claude(p2.secret);
    assert.equal(free.status, 503);
    assert.equal(free.body.error.type, 'daily_limit');
    assert.equal(free.body.error.upgrade_url, `${WEB}/pricing`);
    await buy(p2, { pack: 'credits_10' });
    assert.equal((await claude(p2.secret)).status, 200);
    assert.equal(lastRow(p2.id).paid_free_micros, 0);
    assert.ok(lastRow(p2.id).paid_prepaid_micros > 0);
  } finally {
    config.ai.dailyLimitUsd = 150;
    config.ai.freeCreditUsd = 10;
  }
});

test('planLimits and chargeServerHours: what agent servers a plan allows, and extra hours from prepaid credits', async () => {
  turnOn();
  const p = await person('limits@example.com');
  assert.deepEqual(planLimits(p.id), { plan: 'free', name: 'Free', active: false, period_start: null, period_end: null, servers: null, prepaid_left_usd: 0 });
  assert.equal(chargeServerHours(p.id, 1).code, 'no_servers', 'servers need a plan that includes them');
  setPlanForTests(h, p.id, 'pro');
  const l = planLimits(p.id);
  const pro = planById('pro');
  assert.equal(l.plan, 'pro');
  assert.equal(l.active, true);
  assert.equal(l.servers.max, pro.servers.max);
  assert.equal(l.servers.hours_per_month, pro.servers.hours_per_month);
  assert.equal(l.servers.storage_gb, pro.servers.storage_gb);
  assert.equal(l.servers.extra_hour_usd, pro.servers.extra_hour_usd);
  assert.deepEqual(l.servers.sizes.map((s) => s.id), pro.servers.sizes);
  assert.ok(l.period_end > l.period_start);

  // Extra hours come out of prepaid credits, all or nothing, once per ref.
  assert.deepEqual(chargeServerHours(p.id, 2, { ref: 'srv_a:1' }), { ok: false, code: 'no_credits', prepaid_left_usd: 0 });
  await buy(p, { pack: 'credits_10' });
  const charged = chargeServerHours(p.id, 2, { ref: 'srv_a:1' });
  assert.equal(charged.ok, true);
  assert.equal(charged.usd, 2 * pro.servers.extra_hour_usd);
  assert.equal(charged.prepaid_left_usd, 10 - 2 * pro.servers.extra_hour_usd);
  assert.equal(chargeServerHours(p.id, 2, { ref: 'srv_a:1' }).prepaid_left_usd, charged.prepaid_left_usd, 'a retried ref isn\'t charged again');
  assert.equal(planLimits(p.id).prepaid_left_usd, charged.prepaid_left_usd);
  const b = (await p.api('GET', '/api/billing')).body;
  assert.deepEqual(b.extra_server_hours, { hours: 2, usd: 2 * pro.servers.extra_hour_usd });
  assert.equal(b.prepaid.left_usd, charged.prepaid_left_usd);
  assert.equal(chargeServerHours(p.id, 10_000).code, 'no_credits');
  assert.equal(planLimits(p.id).prepaid_left_usd, charged.prepaid_left_usd, 'a refused charge takes nothing');

  // main.js hands both to the agent servers: Pro's servers, its period, and hours past it while prepaid credits last.
  const servers = app.servers.overview(p.id);
  assert.equal(servers.plan.allowed, true);
  assert.equal(servers.plan.name, pro.name);
  assert.equal(servers.plan.max, pro.servers.max);
  assert.equal(servers.plan.hours_per_month, pro.servers.hours_per_month);
  assert.equal(servers.plan.extra_hour_usd, pro.servers.extra_hour_usd);
  assert.equal(servers.plan.overage, true, 'prepaid credits can pay for more hours');
  assert.equal(servers.usage.period_end, l.period_end);
  const plusOnly = await person('limits-plus@example.com');
  setPlanForTests(h, plusOnly.id, 'plus');
  assert.equal(app.servers.overview(plusOnly.id).plan.allowed, false, 'agent servers need Pro');
  // Works with Stripe switched off too.
  Object.assign(stripeConfig, { secretKey: '' });
  assert.equal(planLimits(p.id).plan, 'pro');
  turnOn();
});

test('deleting an account cancels its plan at Stripe first, and stays if Stripe can\'t be reached', async () => {
  turnOn();
  const p = await person('leaving@example.com');
  const session = await buy(p, { plan: 'plus' });
  stripe.failNext = { status: 500, type: 'api_error' };
  // The client retries a 5xx once, so it fails twice.
  const realFetch = globalThis.fetch;
  let fails = 2;
  globalThis.fetch = (url, init) => (String(url).startsWith(stripe.url) && fails-- > 0 ? Promise.reject(new TypeError('fetch failed')) : realFetch(url, init));
  stripe.failNext = null;
  const refused = await p.api('DELETE', '/api/account', { confirm: p.email });
  globalThis.fetch = realFetch;
  assert.equal(refused.status, 502);
  assert.equal(refused.body.code, 'stripe_error');
  assert.ok(h.get('SELECT 1 AS y FROM users WHERE id = ?', p.id), 'the account is still there');
  const ok = await p.api('DELETE', '/api/account', { confirm: p.email });
  assert.equal(ok.status, 200);
  assert.equal(stripe.subscriptions.get(session.subscription).status, 'canceled');
  assert.ok(stripe.requests.some((q) => q.method === 'DELETE' && q.path === `subscriptions/${session.subscription}`));
  assert.equal(h.get('SELECT COUNT(*) AS n FROM billing_subscriptions WHERE user_id = ?', p.id).n, 0);
  // Its webhook afterwards finds no account and changes nothing.
  const after = await deliver(stripe.event('customer.subscription.deleted', stripe.subscriptions.get(session.subscription)));
  assert.equal(after.status, 200);
});

test('Stripe trouble is a plain 502, and a webhook that couldn\'t be handled is tried again by Stripe', async () => {
  turnOn();
  const p = await person('trouble@example.com');
  stripe.failNext = { status: 400, type: 'invalid_request_error', code: 'parameter_invalid' };
  const r = await p.api('POST', '/api/billing/checkout', { pack: 'credits_10' });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, 'stripe_error');
  // The webhook can't fetch the subscription: 500, and nothing is recorded, so the retry is handled.
  const session = await buy(p, { plan: 'plus' });
  const sub = stripe.subscriptions.get(session.subscription);
  sub.status = 'past_due';
  stripe.failNext = { status: 400, type: 'invalid_request_error' };
  const event = stripe.event('customer.subscription.updated', sub);
  assert.equal((await deliver(event)).status, 500);
  assert.equal(h.get('SELECT status FROM billing_subscriptions WHERE id = ?', sub.id).status, 'active');
  assert.equal((await deliver(event)).status, 200);
  assert.equal(h.get('SELECT status FROM billing_subscriptions WHERE id = ?', sub.id).status, 'past_due');
});

test('form encoding round-trips the nesting Stripe uses', () => {
  const params = { mode: 'payment', line_items: [{ price: 'price_a', quantity: 1 }], metadata: { user_id: 'usr_1' }, skip: null, flag: true, events: ['a', 'b'] };
  const enc = formEncode(params).toString();
  assert.match(enc, /line_items%5B0%5D%5Bprice%5D=price_a/);
  assert.doesNotMatch(enc, /skip/);
  assert.deepEqual(formDecode(enc), { mode: 'payment', line_items: [{ price: 'price_a', quantity: '1' }], metadata: { user_id: 'usr_1' }, flag: 'true', events: ['a', 'b'] });
});

test('ops/stripe/setup-stripe.mjs makes products, prices, the portal and the webhook once, and keeps secrets off the screen', async () => {
  const fresh = await startFakeStripe({ secretKey: SECRET_KEY });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-stripe-'));
  const out = path.join(dir, 'stripe.env');
  const script = new URL('../../ops/stripe/setup-stripe.mjs', import.meta.url).pathname;
  const run = (args = []) => new Promise((resolve) => {
    execFile(process.execPath, [script, '--out', out, ...args], { env: { PATH: process.env.PATH, STRIPE_SECRET_KEY: SECRET_KEY, STRIPE_API: fresh.url } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
  try {
    // Until agent servers are on, the portal offers no switch to the plans that include them.
    assert.equal((await run(['--no-webhook'])).code, 0);
    assert.equal([...fresh.portalConfigs.values()][0].features.subscription_update.enabled, String(PLANS.filter((p) => !p.retired && !p.servers).length > 1));
    const first = await run(['--servers']);
    assert.equal(first.code, 0, first.stderr);
    assert.equal(fresh.prices.size, SOLD.length);
    for (const item of SOLD) {
      const price = [...fresh.prices.values()].find((p) => p.lookup_key === lookupKey(item));
      assert.ok(price, item.id);
      assert.equal(price.unit_amount, Math.round((item.monthly_usd ?? item.usd) * 100));
      assert.equal(price.recurring?.interval ?? null, item.monthly_usd != null ? 'month' : null);
      if (item.monthly_usd != null) assert.equal(price.metadata.beedazzle_plan, item.id);
    }
    const hook = [...fresh.webhookEndpoints.values()][0];
    assert.equal(hook.url, 'https://api.beedazzle.app/v1/stripe/webhook');
    assert.deepEqual(Object.values(hook.enabled_events).sort(), [...WEBHOOK_EVENTS].sort());
    const portal = [...fresh.portalConfigs.values()][0];
    assert.equal(portal.features.subscription_update.enabled, 'true');
    assert.equal(portal.features.subscription_cancel.mode, 'at_period_end');
    // Switching up is paid for at once and switching down waits, so Pro's credits can't be had at Plus's price.
    assert.equal(portal.features.subscription_update.proration_behavior, 'always_invoice');
    assert.equal(Object.values(portal.features.subscription_update.schedule_at_period_end.conditions)[0].type, 'decreasing_item_amount');
    const env = fs.readFileSync(out, 'utf8');
    assert.equal(fs.statSync(out).mode & 0o777, 0o600);
    for (const item of SOLD) assert.match(env, new RegExp(`^${priceEnv(item)}=price_`, 'm'));
    assert.match(env, new RegExp(`^STRIPE_WEBHOOK_SECRET=${hook.secret}$`, 'm'));
    assert.match(env, /^STRIPE_PORTAL_CONFIGURATION=bpc_/m);
    assert.doesNotMatch(env, /sk_test_/, 'the secret key isn\'t copied into the file');
    assert.ok(!first.stdout.includes(SECRET_KEY) && !first.stderr.includes(SECRET_KEY), 'the key is never printed');
    assert.ok(!first.stdout.includes(hook.secret), 'the webhook secret is never printed');

    // Again: nothing new is made, and the endpoint's secret can't be read back, so the file says where it is.
    const second = await run(['--servers']);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(fresh.prices.size, SOLD.length);
    assert.equal(fresh.webhookEndpoints.size, 1);
    assert.equal(fresh.portalConfigs.size, 1);
    assert.equal(fresh.products.size, new Set(SOLD.map((i) => (i.monthly_usd != null ? i.id : 'credits'))).size);
    assert.doesNotMatch(fs.readFileSync(out, 'utf8'), /^STRIPE_WEBHOOK_SECRET=/m);

    // A key passed as an argument is refused, and so is a live key unless --live says so.
    assert.notEqual((await run([SECRET_KEY])).code, 0);
    const live = await new Promise((resolve) => execFile(process.execPath, [script, '--out', out], { env: { PATH: process.env.PATH, STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_API: fresh.url } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stderr })));
    assert.notEqual(live.code, 0);
    assert.match(live.stderr, /--live/);
  } finally {
    await fresh.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the server never logged a key or a webhook secret', () => {
  const all = logged.join('\n');
  assert.ok(!all.includes(SECRET_KEY));
  assert.ok(!all.includes(WEBHOOK_SECRET));
});

test.after(async () => {
  await stripe.close();
  await ai.close();
  app.server.close();
  app.server.closeAllConnections?.();
});
