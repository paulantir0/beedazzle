// BeeDazzle's plans: every price, allowance and limit, in one place. Change them here only; then run
// ops/stripe/setup-stripe.mjs (it makes the Stripe prices from this file) and deploy. The server, the
// website (through GET /api/billing/plans) and the setup script all read these numbers from here.
//
// How BeeDazzle AI is paid for, in this order (server/src/wallet.js):
//   1. free credits: FREE_CREDIT_USD (server/src/config.js) once, for the first FREE_CREDIT_ACCOUNTS
//      accounts, spent at Amazon Bedrock's own price (server/src/ai-models.js);
//   2. the plan's monthly AI allowance, which starts again each billing period and doesn't carry over;
//   3. prepaid credit, bought in packs, which doesn't expire while the account exists.
// Paid AI (2 and 3) costs Bedrock's price times (1 + markup): the plan's markup for subscribers,
// PAY_AS_YOU_GO's for everyone else (today both are MARKUP). People's own Anthropic/OpenAI keys are
// never charged. Agent servers come with Pro; hours past its included ones are paid from prepaid credits.
//
// Changing a price: edit it here and run the setup script again. It makes a new Stripe price (the
// amount is part of its lookup key) and prints the new price id for /etc/beedazzle/env. People who
// subscribed before keep paying their old price until they change plans; they get this file's
// allowance and limits for the plan either way. Removing a plan stops new sign-ups for it, but keep
// its entry (with `retired: true`) while anyone still has it.

export const CURRENCY = 'usd';

/**
 * Paid AI costs Bedrock's price (ai-models.js) times (1 + markup), the same for everyone who pays:
 * pay-as-you-go credits and every plan's monthly credits.
 */
export const MARKUP = 0.3;

/** Pay as you go: no subscription, AI paid from prepaid credits, which never expire. */
export const PAY_AS_YOU_GO = { id: 'payg', name: 'Pay as you go', markup: MARKUP };

/**
 * Prepaid credit packs (one-time Checkout payments). `usd` is the price and the credits it adds. None
 * smaller than $10: Stripe keeps $0.30 of every payment.
 */
export const CREDIT_PACKS = [
  { id: 'credits_10', usd: 10 },
  { id: 'credits_25', usd: 25 },
  { id: 'credits_50', usd: 50 },
];

/**
 * What a typical change costs, for the price examples on /pricing ("a typical change with Claude Sonnet
 * costs about 25¢"): the agent usually takes a few turns, each sending the page again, so about this many
 * tokens in and out altogether. The examples are computed from it and ai-models.js's prices.
 */
export const TYPICAL_CHANGE = { input_tokens: 70_000, output_tokens: 3_500 };

/**
 * Agent servers' sizes (servers.js runs them; its SIZES has the same Fargate sizes). The costs are
 * BeeDazzle's own (Fargate ARM64 on demand and snapshot storage, us-east-1, docs/AGENT-SERVERS.md),
 * only for the arithmetic in ops/stripe/README.md; they are never charged.
 */
export const SERVER_SIZES = {
  small: { label: 'Small', vcpus: 0.5, memory_gb: 1, hourly_cost_usd: 0.0198, storage_cost_usd_gb_month: 0.023 },
};

/**
 * Monthly subscriptions. `monthly_usd` is the price; `ai_usd` the monthly credits each billing period
 * (what's left doesn't carry over), spent at Bedrock's price times (1 + markup); `servers` the agent
 * servers the plan includes (null: none): how many at once, running hours a billing period between them,
 * storage for their files, the sizes allowed, and what each hour past the included ones costs, taken
 * from prepaid credits.
 */
export const PLANS = [
  {
    id: 'plus', name: 'Plus', monthly_usd: 15, ai_usd: 15, markup: MARKUP, servers: null,
    blurb: 'Every BeeDazzle AI model, with credits every month.',
  },
  {
    id: 'pro', name: 'Pro', monthly_usd: 40, ai_usd: 40, markup: MARKUP,
    servers: { max: 2, hours_per_month: 100, storage_gb: 10, extra_hour_usd: 0.03, sizes: ['small'] },
    blurb: 'More AI every month, and servers for your agents.',
  },
];

/** The Stripe subscription statuses that give a plan's allowance and servers. */
export const ACTIVE_STATUSES = ['active', 'trialing'];

export const planById = (id) => PLANS.find((p) => p.id === id) ?? null;
export const packById = (id) => CREDIT_PACKS.find((p) => p.id === id) ?? null;
export const cents = (usd) => Math.round(usd * 100);

/**
 * Each Stripe price's lookup key: the item, its amount and its interval, so a new amount is a new
 * price. The server finds the plan of a subscription from its price's metadata (or this key), never
 * from the amount.
 */
export const lookupKey = (item) => (item.monthly_usd != null ? `beedazzle_${item.id}_${cents(item.monthly_usd)}_${CURRENCY}_month` : `beedazzle_${item.id}_${cents(item.usd)}_${CURRENCY}`);

/** The /etc/beedazzle/env variable that holds a plan's or pack's Stripe price id. */
export const priceEnv = (item) => `STRIPE_PRICE_${item.id.toUpperCase()}`;

/** Everything sold, for the setup script and the price-id check: subscriptions, then packs. */
export const SOLD = [...PLANS.filter((p) => !p.retired), ...CREDIT_PACKS];

/** Bedrock's price per million tokens times (1 + markup), rounded to a hundredth of a cent. */
export const markedUp = (usdPerMillion, markup) => Math.round(usdPerMillion * (1 + markup) * 10_000) / 10_000;

/** What TYPICAL_CHANGE costs on a model (ai-models.js's entry) at a markup, in dollars, to the tenth of a cent. */
export const typicalChangeUsd = (model, markup) =>
  Math.round(((TYPICAL_CHANGE.input_tokens * model.price.input + TYPICAL_CHANGE.output_tokens * model.price.output) * (1 + markup)) / 1000) / 1000;
