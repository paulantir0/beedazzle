// What BeeDazzle AI on credits is paid from, in this order: the free credits (ai_grants, at Bedrock's own
// price), then the plan's monthly credits (this billing period's ai_usd), then prepaid credits
// (billing_wallets). Monthly and prepaid credits pay Bedrock's price times (1 + markup): the active
// plan's markup, or Pay as you go's. Prices and allowances are in plans.js.
//
// ai.js holds each request's worst case in Bedrock micro-dollars before it starts (ai_usage.reserved_micros,
// the part the free credits are to pay in hold_free_micros) and settles it here when it ends, so requests
// running at once can't spend more than every bucket together has left. The ledger row records what each
// bucket paid (paid_free_micros, paid_monthly_micros, paid_prepaid_micros) and what the person was charged
// (charged_micros). The monthly credits used are summed from the ledger each time, so a new billing period
// starts from zero by itself; prepaid credits are a running balance, since ledger rows expire.
import { ACTIVE_STATUSES, PAY_AS_YOU_GO, planById, PLANS } from './plans.js';

const usd = (micros) => micros / 1e6;
const ACTIVE = ACTIVE_STATUSES.map((s) => `'${s}'`).join(', ');

/** Which credits paid a ledger row, in the order they were spent (empty with an own key), for the Usage page. */
export const paidBy = (row) => (row.via === 'credits'
  ? [['free', row.paid_free_micros], ['monthly', row.paid_monthly_micros], ['prepaid', row.paid_prepaid_micros]].filter(([, m]) => m > 0).map(([k]) => k)
  : []);

export function createWallet({ h }) {
  /** The account's active subscription (the dearest plan if somehow there are two), or null. */
  function activeSub(userId) {
    const subs = h.all(`SELECT * FROM billing_subscriptions WHERE user_id = ? AND status IN (${ACTIVE})`, userId).filter((s) => planById(s.plan));
    return subs.sort((a, b) => planById(b.plan).monthly_usd - planById(a.plan).monthly_usd)[0] ?? null;
  }

  /** What one Bedrock micro-dollar costs the person on monthly or prepaid credits, in millionths (1.15 is 1_150_000). */
  function ratePpm(userId, sub = activeSub(userId)) {
    return 1_000_000 + Math.round((planById(sub?.plan)?.markup ?? PAY_AS_YOU_GO.markup) * 1e6);
  }
  const rate = (userId) => ratePpm(userId) / 1e6;
  // Whole-number arithmetic, so 8800 at 1.15 is exactly 10120.
  const toCredit = (cost, ppm) => Math.ceil((cost * ppm) / 1e6);
  const toCost = (credit, ppm) => Math.floor((credit * 1e6) / ppm);

  /** This billing period's monthly credits: { micros, used, left, sub, plan }, or null without an active plan. */
  function monthly(userId, sub = activeSub(userId)) {
    const plan = planById(sub?.plan);
    if (!plan) return null;
    const micros = Math.round(plan.ai_usd * 1e6);
    const used = h.get('SELECT COALESCE(SUM(paid_monthly_micros), 0) AS m FROM ai_usage WHERE user_id = ? AND at >= ?', userId, sub.period_start ?? 0).m;
    return { micros, used, left: Math.max(0, micros - used), sub, plan };
  }

  const prepaidRow = (userId) => h.get('SELECT * FROM billing_wallets WHERE user_id = ?', userId);
  const prepaid = (userId) => prepaidRow(userId)?.prepaid_micros ?? 0;

  /** Bedrock micro-dollars held by this account's running requests for monthly and prepaid credits to pay. */
  const heldPaid = (userId) => h.get("SELECT COALESCE(SUM(reserved_micros - hold_free_micros), 0) AS m FROM ai_usage WHERE user_id = ? AND via = 'credits' AND settled_at IS NULL", userId).m;

  /** Whether the account has anything besides free credits to pay with. */
  function hasPaid(userId, sub = activeSub(userId)) {
    return !!planById(sub?.plan) || prepaid(userId) > 0;
  }

  /**
   * How many Bedrock micro-dollars the monthly and prepaid credits can still pay for, after what running
   * requests hold. Called inside ai.js's reservation transaction.
   */
  function spendable(userId) {
    const sub = activeSub(userId);
    const credit = (monthly(userId, sub)?.left ?? 0) + Math.max(0, prepaid(userId));
    return Math.max(0, toCost(credit, ratePpm(userId, sub)) - heldPaid(userId));
  }

  /**
   * Pays a finished request's Bedrock cost, inside ai.js's settlement transaction: the free credits up
   * to what the request held for them, then monthly credits, then prepaid ones, at the account's rate.
   * A request that cost more than its hold (the token guess was low) takes the rest from the last bucket
   * it could use, so prepaid credits can end a little below zero; the next pack makes it up.
   * → { free, monthly, prepaid, charged } in micro-dollars.
   */
  function pay(userId, rowId, cost) {
    const row = h.get('SELECT hold_free_micros FROM ai_usage WHERE id = ?', rowId);
    const grant = h.get('SELECT * FROM ai_grants WHERE user_id = ?', userId);
    const sub = activeSub(userId);
    let free = Math.min(cost, row?.hold_free_micros ?? 0);
    // Nothing else to pay with: the free credits take all of it, as before plans.
    if (grant && cost > free && !hasPaid(userId, sub)) free = cost;
    const credit = toCredit(cost - free, ratePpm(userId, sub));
    const month = monthly(userId, sub);
    let fromMonthly = Math.min(credit, month?.left ?? 0);
    let fromPrepaid = credit - fromMonthly;
    if (fromPrepaid > 0 && month && prepaid(userId) <= 0) {
      fromMonthly += fromPrepaid;
      fromPrepaid = 0;
    }
    if (free) h.run('UPDATE ai_grants SET used_micros = used_micros + ? WHERE user_id = ?', free, userId);
    if (fromPrepaid) addPrepaid(userId, -fromPrepaid);
    return { free, monthly: fromMonthly, prepaid: fromPrepaid, charged: free + fromMonthly + fromPrepaid };
  }

  /** Adds (or with a negative amount, takes) prepaid credits; `bought` counts toward what was ever bought. */
  function addPrepaid(userId, micros, bought = 0) {
    h.run(`INSERT INTO billing_wallets (user_id, prepaid_micros, bought_micros, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET prepaid_micros = prepaid_micros + excluded.prepaid_micros,
           bought_micros = bought_micros + excluded.bought_micros, updated_at = excluded.updated_at`, userId, micros, bought, Date.now());
  }

  /**
   * Monthly and prepaid credits in dollars as the person sees them (what's left after running requests),
   * for the dashboard and the extension: { plan, plan_name, monthly, prepaid_left_usd, left_usd, markup }.
   */
  function summary(userId) {
    const sub = activeSub(userId);
    const ppm = ratePpm(userId, sub);
    const month = monthly(userId, sub);
    const left = Math.max(0, prepaid(userId));
    // What running requests hold comes off the monthly credits first, like their payment will.
    const held = toCredit(heldPaid(userId), ppm);
    const heldMonthly = Math.min(held, month?.left ?? 0);
    const heldPrepaid = Math.min(left, held - heldMonthly);
    const bought = h.get('SELECT 1 AS y FROM billing_credits WHERE user_id = ? LIMIT 1', userId);
    const plan = month?.plan ?? null;
    return {
      plan: plan?.id ?? (bought ? PAY_AS_YOU_GO.id : 'free'),
      plan_name: plan?.name ?? (bought ? PAY_AS_YOU_GO.name : 'Free'),
      markup: (ppm - 1_000_000) / 1e6,
      monthly: month
        ? { usd: usd(month.micros), used_usd: usd(month.used), reserved_usd: usd(heldMonthly), left_usd: usd(month.left - heldMonthly), period_start: month.sub.period_start, resets_at: month.sub.period_end }
        : null,
      prepaid: { left_usd: usd(left - heldPrepaid), bought_usd: usd(prepaidRow(userId)?.bought_micros ?? 0) },
      left_usd: usd((month ? month.left - heldMonthly : 0) + left - heldPrepaid),
    };
  }

  return { activeSub, rate, monthly, prepaid, spendable, pay, addPrepaid, summary, hasPaid };
}

// Every plan id must be unique and every markup a fraction, or the arithmetic above goes wrong quietly.
if (new Set(PLANS.map((p) => p.id)).size !== PLANS.length || PLANS.some((p) => !(p.markup >= 0 && p.markup < 10)) || !(PAY_AS_YOU_GO.markup >= 0)) {
  throw new Error('plans.js: plan ids must be unique and markups between 0 and 10');
}
