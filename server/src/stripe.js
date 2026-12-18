// Stripe without its SDK: the few REST calls billing.js makes, form-encoded the way Stripe's API takes
// them, and the webhook signature check (Stripe's "verify manually" recipe). Nothing here logs a key, a
// card or a customer's details: failures are logged as a status and Stripe's error type and code.
import crypto from 'node:crypto';

export class StripeError extends Error {
  constructor(status, type, code, message) {
    super(message || `Stripe answered ${status}`);
    this.status = status;
    this.type = type ?? null;
    this.code = code ?? null;
  }
}

/** Stripe's form encoding: nested objects and arrays become a[b][0][c]=v; null and undefined are left out. */
export function formEncode(params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((x, i) => (x && typeof x === 'object' ? formEncode(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))));
    } else if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

/**
 * A client for https://api.stripe.com/v1 (`apiBase` is a stand-in in tests). GETs, and POSTs that
 * carry an idempotency key, are tried once more after a network error, a 409 lock or a 5xx, which
 * Stripe says is safe.
 */
export function stripeClient({ secretKey, apiBase = 'https://api.stripe.com', apiVersion = '', timeoutMs = 20_000 }) {
  async function call(method, path, params, { idempotencyKey } = {}) {
    const headers = { authorization: `Bearer ${secretKey}`, 'user-agent': 'BeeDazzle/1 (+https://beedazzle.app)' };
    if (apiVersion) headers['stripe-version'] = apiVersion;
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    let url = `${apiBase}/v1/${path}`;
    let body;
    const form = formEncode(params);
    if (method === 'GET') url += form.size ? `?${form}` : '';
    else {
      body = form.toString();
      headers['content-type'] = 'application/x-www-form-urlencoded';
    }
    const retry = method === 'GET' || !!idempotencyKey;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        if (retry && attempt === 0) continue;
        throw new StripeError(0, 'network_error', e?.name ?? 'Error', 'Stripe could not be reached.');
      }
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      if (retry && attempt === 0 && (res.status === 409 || res.status >= 500)) continue;
      throw new StripeError(res.status, json?.error?.type, json?.error?.code, json?.error?.message);
    }
  }
  return {
    get: (path, query) => call('GET', path, query),
    post: (path, params, opts) => call('POST', path, params ?? {}, opts),
    del: (path, params) => call('DELETE', path, params),
  };
}

// The webhook events billing.js handles; ops/stripe/setup-stripe.mjs subscribes the endpoint to exactly these.
export const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'charge.refunded',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
];

export const WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * Checks a webhook's Stripe-Signature header (`t=<unix seconds>,v1=<hex>,v1=<hex>,…`): an HMAC-SHA256
 * of "<t>.<raw body>" under one of `secrets` (more than one while a secret is being rolled) must equal
 * one of the v1 signatures, compared in constant time, and t must be within five minutes of now, so an
 * old delivery can't be played again later. → { ok: true, t } or { ok: false, reason }.
 */
export function verifySignature(rawBody, header, secrets, { toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS, nowMs = Date.now() } = {}) {
  let t = '';
  const sigs = [];
  for (const part of String(header ?? '').split(',')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) sigs.push(Buffer.from(v, 'hex'));
  }
  if (!/^\d{1,12}$/.test(t) || !sigs.length) return { ok: false, reason: 'malformed' };
  const signed = Buffer.concat([Buffer.from(`${t}.`), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody))]);
  let match = false;
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = crypto.createHmac('sha256', secret).update(signed).digest();
    // Every signature is compared, so the time taken doesn't say which one matched.
    for (const sig of sigs) match = crypto.timingSafeEqual(expected, sig) || match;
  }
  if (!match) return { ok: false, reason: 'mismatch' };
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSeconds) return { ok: false, reason: 'too_old' };
  return { ok: true, t: Number(t) };
}

/** A Stripe-Signature header for `rawBody`, the way Stripe makes it (tests, and checking a setup by hand). */
export function signatureHeader(rawBody, secret, t = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${sig}`;
}
