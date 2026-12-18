#!/usr/bin/env node
// Sets up Stripe for BeeDazzle's paid plans, from server/src/plans.js: a product and a price for each plan
// and each pack of credits (found again by lookup key, so running it twice makes nothing twice), the
// customer portal's configuration, and the webhook endpoint for the server. Then it writes the lines for
// /etc/beedazzle/env to a file only you can read (0600). ops/stripe/README.md says when and how to run it.
//
//   STRIPE_SECRET_KEY=sk_test_… node ops/stripe/setup-stripe.mjs [--out beedazzle-stripe.env] [--live] [--servers]
//                                [--webhook-url https://api.beedazzle.app/v1/stripe/webhook | --no-webhook]
//
// --servers once agent servers are on (SERVERS_PROVIDER, ops/servers/README.md): until then the website doesn't sell
// the plans that include them, and the portal must not offer a switch to one. Run it again with the flag that day.
//
// --no-webhook skips the endpoint, for a server on your own computer that gets its events from
// `stripe listen --forward-to` instead (the Stripe CLI prints that secret).
//
// The key comes only from the environment, never as an argument (arguments end up in `ps` and shell
// history), and is never printed or written. A live key (sk_live_/rk_live_) also needs --live.
// STRIPE_API points it at a stand-in for Stripe (server/test/fake-stripe.js), for tests.
import fs from 'node:fs';
import path from 'node:path';
import { CREDIT_PACKS, CURRENCY, cents, lookupKey, PLANS, priceEnv, SOLD } from '../../server/src/plans.js';
import { StripeError, stripeClient, WEBHOOK_EVENTS } from '../../server/src/stripe.js';

const SITE = 'https://beedazzle.app';
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);

function stop(message) {
  console.error(`setup-stripe: ${message}`);
  process.exit(2);
}

if (args.some((a) => /^(sk|rk)_(test|live)_/.test(a))) stop('pass the key in STRIPE_SECRET_KEY, not as an argument (arguments show up in ps and in shell history).');
const key = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_(test|live)_/.test(key)) stop('set STRIPE_SECRET_KEY to a Stripe secret key (sk_test_… first, then sk_live_…).');
const live = /^(sk|rk)_live_/.test(key);
if (live && !flag('--live')) stop('that is a live key: run it again with --live once test mode works end to end.');
const out = path.resolve(option('--out', 'beedazzle-stripe.env'));
const webhookUrl = option('--webhook-url', 'https://api.beedazzle.app/v1/stripe/webhook');
const apiBase = process.env.STRIPE_API || 'https://api.stripe.com';
if (process.env.STRIPE_API) console.log(`Using ${apiBase} instead of Stripe.`);
const stripe = stripeClient({ secretKey: key, apiBase, apiVersion: process.env.STRIPE_API_VERSION || '' });
const mode = live ? 'live' : 'test';
const isPlan = (item) => item.monthly_usd != null;
const productId = (item) => (isPlan(item) ? `beedazzle_${item.id}` : 'beedazzle_credits');

async function product(id, name, description, metadata) {
  try {
    await stripe.get(`products/${id}`);
    await stripe.post(`products/${id}`, { name, description, metadata });
    console.log(`  product ${id}: kept`);
  } catch (e) {
    if (!(e instanceof StripeError && e.status === 404)) throw e;
    await stripe.post('products', { id, name, description, metadata }, { idempotencyKey: `beedazzle-product-${id}` });
    console.log(`  product ${id}: made`);
  }
}

async function price(item) {
  const lookup = lookupKey(item);
  const found = (await stripe.get('prices', { lookup_keys: [lookup], active: true })).data?.[0];
  if (found) {
    console.log(`  ${lookup}: ${found.id} (kept)`);
    return found.id;
  }
  const made = await stripe.post('prices', {
    product: productId(item),
    currency: CURRENCY,
    unit_amount: cents(isPlan(item) ? item.monthly_usd : item.usd),
    recurring: isPlan(item) ? { interval: 'month' } : undefined,
    lookup_key: lookup,
    nickname: isPlan(item) ? `${item.name}, monthly` : `$${item.usd} of credits`,
    metadata: isPlan(item) ? { beedazzle_plan: item.id } : { beedazzle_pack: item.id },
  }, { idempotencyKey: `beedazzle-price-${lookup}` });
  console.log(`  ${lookup}: ${made.id} (made)`);
  return made.id;
}

console.log(`Stripe ${mode} mode: products and prices from server/src/plans.js`);
for (const plan of PLANS.filter((p) => !p.retired)) await product(productId(plan), `BeeDazzle ${plan.name}`, plan.blurb, { beedazzle_plan: plan.id });
if (CREDIT_PACKS.length) await product('beedazzle_credits', 'BeeDazzle credits', 'Prepaid credits for BeeDazzle AI.', { beedazzle: 'credits' });
const prices = {};
for (const item of SOLD) prices[item.id] = await price(item);

// The customer portal: change plan (between the plans for sale), cancel at the end of the period, update
// the card, see invoices. A dearer plan is charged (prorated) at once and a cheaper one waits for the end of
// the period: otherwise someone could switch up, spend the dearer plan's monthly credits and switch back
// before paying for them. Found again by its metadata.
console.log('Customer portal');
const switchable = PLANS.filter((p) => !p.retired && (!p.servers || flag('--servers')));
if (!flag('--servers')) console.log('  without the plans that include agent servers (run again with --servers once those are on)');
const portalParams = {
  business_profile: { headline: 'BeeDazzle: change your plan, your card, or cancel.', privacy_policy_url: `${SITE}/privacy`, terms_of_service_url: `${SITE}/terms` },
  default_return_url: `${SITE}/dashboard/plan`,
  features: {
    customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end', cancellation_reason: { enabled: true, options: ['too_expensive', 'missing_features', 'switched_service', 'unused', 'other'] } },
    subscription_update: switchable.length < 2 ? { enabled: false } : {
      enabled: true, default_allowed_updates: ['price'], proration_behavior: 'always_invoice',
      schedule_at_period_end: { conditions: [{ type: 'decreasing_item_amount' }] },
      products: switchable.map((p) => ({ product: productId(p), prices: [prices[p.id]] })),
    },
  },
  metadata: { beedazzle: 'plans' },
};
const configs = (await stripe.get('billing_portal/configurations', { limit: 100 })).data ?? [];
let portal = configs.find((c) => c.metadata?.beedazzle === 'plans' && c.active !== false);
if (portal) {
  await stripe.post(`billing_portal/configurations/${portal.id}`, portalParams);
  console.log(`  ${portal.id} (updated)`);
} else {
  portal = await stripe.post('billing_portal/configurations', portalParams, { idempotencyKey: `beedazzle-portal-${Object.values(prices).join('-')}` });
  console.log(`  ${portal.id} (made)`);
}

// The webhook endpoint. Stripe shows its signing secret only when it is made; after that it is in the
// dashboard (Developers → Webhooks → the endpoint → Signing secret).
console.log('Webhook endpoint');
const endpoints = flag('--no-webhook') ? [] : (await stripe.get('webhook_endpoints', { limit: 100 })).data ?? [];
const existing = endpoints.find((e) => e.url === webhookUrl);
let webhookSecret = '';
if (flag('--no-webhook')) console.log('  skipped (--no-webhook)');
else if (existing) {
  await stripe.post(`webhook_endpoints/${existing.id}`, { enabled_events: WEBHOOK_EVENTS, disabled: false });
  console.log(`  ${existing.id} → ${webhookUrl} (kept; events updated)`);
} else {
  const made = await stripe.post('webhook_endpoints', {
    url: webhookUrl, enabled_events: WEBHOOK_EVENTS, description: 'BeeDazzle server: plans and credits',
    api_version: process.env.STRIPE_API_VERSION || undefined,
  });
  webhookSecret = made.secret ?? '';
  console.log(`  ${made.id} → ${webhookUrl} (made)`);
}

const lines = [
  `# BeeDazzle paid plans, ${mode} mode, from ops/stripe/setup-stripe.mjs on ${new Date().toISOString().slice(0, 10)}.`,
  '# Add these to /etc/beedazzle/env (replace any STRIPE_ lines already there), with STRIPE_SECRET_KEY=<the key',
  '# you ran this with>, then: sudo systemctl restart beedazzle. Delete this file afterwards.',
  ...SOLD.map((item) => `${priceEnv(item)}=${prices[item.id]}`),
  `STRIPE_PORTAL_CONFIGURATION=${portal.id}`,
  webhookSecret ? `STRIPE_WEBHOOK_SECRET=${webhookSecret}`
    : flag('--no-webhook') ? '# STRIPE_WEBHOOK_SECRET=<the whsec_… that `stripe listen --forward-to` prints>'
    : '# STRIPE_WEBHOOK_SECRET: the endpoint already existed, so Stripe won\'t show its secret again. Keep the one in /etc/beedazzle/env, or copy it from the dashboard: Developers → Webhooks → the endpoint → Signing secret.',
  ...(live ? [] : ['# Test mode: on the production server billing stays off unless STRIPE_TEST_MODE=1 is set too (ops/stripe/README.md).']),
  '',
];
fs.writeFileSync(out, lines.join('\n'), { mode: 0o600 });
fs.chmodSync(out, 0o600);
console.log(`\nWrote the env lines to ${out} (only you can read it).`);
if (webhookSecret) console.log(`It holds the new webhook signing secret (whsec_…${webhookSecret.slice(-4)}); it isn't shown here.`);
console.log('Next: ops/stripe/README.md, step "Put it on the server".');
