// A stand-in for https://api.stripe.com, so no test ever calls Stripe. It takes the form-encoded
// requests the server and ops/stripe/setup-stripe.mjs send, checks the secret key, keeps what they made,
// and plays Stripe's side of a purchase:
//   const fake = await startFakeStripe({ secretKey });   fake.url, fake.requests, fake.close()
//   fake.pay(sessionId)            completes a Checkout session: a subscription for mode=subscription, or a
//                                  paid payment intent; returns the session as the webhook carries it
//   fake.event(type, object)       an event as Stripe would send it ({ id: evt_…, livemode: false, … })
//   fake.subscriptions / fake.customers / fake.sessions   Maps, to change state the way Stripe would
//   fake.failNext = { status, type, code }   the next request fails like that
import crypto from 'node:crypto';
import http from 'node:http';

const id = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x')}`;

/** Stripe's form encoding, read back: a[b][0][c]=v into nested objects (numeric keys into arrays). */
export function formDecode(text) {
  const out = {};
  for (const [key, value] of new URLSearchParams(text)) {
    const parts = key.replace(/\]/g, '').split('[');
    let o = out;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(parts[i + 1]);
      if (last) o[p] = value;
      else o = o[p] ??= nextIsIndex ? [] : {};
    });
  }
  return out;
}

export async function startFakeStripe({ secretKey }) {
  const fake = {
    requests: [], // { method, path, query, body, headers }
    customers: new Map(),
    sessions: new Map(),
    subscriptions: new Map(),
    products: new Map(),
    prices: new Map(),
    portalConfigs: new Map(),
    webhookEndpoints: new Map(),
    failNext: null,
    events: [],
  };
  const idem = new Map(); // idempotency key -> answer

  const now = () => Math.floor(Date.now() / 1000);
  const list = (data) => ({ object: 'list', data, has_more: false, url: '' });
  const err = (res, status, type, message, code) => send(res, status, { error: { type, message, code } });
  function send(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  // A price by id, made up on the spot when the server names one only the env knows (tests set
  // STRIPE_PRICE_* to price_plus and so on; their lookup key names the plan, as the setup script's do).
  function priceFor(priceId) {
    if (fake.prices.has(priceId)) return fake.prices.get(priceId);
    const item = /^price_([a-z0-9_]+?)(?:_v\d+)?$/.exec(priceId)?.[1] ?? 'unknown';
    const p = { id: priceId, object: 'price', lookup_key: `beedazzle_${item}_0_usd`, metadata: {}, unit_amount: 0, currency: 'usd', active: true };
    fake.prices.set(priceId, p);
    return p;
  }

  fake.newSubscription = ({ customer, priceId, metadata = {}, status = 'active', start = now() }) => {
    const sub = {
      id: id('sub'), object: 'subscription', customer, status, metadata, created: start, cancel_at_period_end: false, cancel_at: null, livemode: false,
      items: { object: 'list', data: [{ id: id('si'), price: priceFor(priceId), current_period_start: start, current_period_end: start + 30 * 86400, quantity: 1 }] },
    };
    fake.subscriptions.set(sub.id, sub);
    return sub;
  };

  fake.pay = (sessionId, { paid = true } = {}) => {
    const s = fake.sessions.get(sessionId);
    if (!s) throw new Error(`no session ${sessionId}`);
    s.status = 'complete';
    if (s.mode === 'subscription') {
      const sub = fake.newSubscription({ customer: s.customer, priceId: s.line_items[0].price, metadata: s.subscription_data?.metadata ?? {} });
      s.subscription = sub.id;
      s.payment_status = 'paid';
    } else {
      s.payment_intent = id('pi');
      s.payment_status = paid ? 'paid' : 'unpaid';
    }
    return s;
  };

  fake.event = (type, object) => {
    const e = { id: id('evt'), object: 'event', type, livemode: false, created: now(), api_version: '2026-01-01', data: { object: structuredClone(object) } };
    fake.events.push(e);
    return e;
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://local');
    const body = formDecode(raw);
    const query = formDecode(url.searchParams.toString());
    const path = url.pathname.replace(/^\/v1\//, '');
    fake.requests.push({ method: req.method, path, query, body, headers: req.headers });

    if (req.headers.authorization !== `Bearer ${secretKey}`) return err(res, 401, 'invalid_request_error', 'Invalid API Key provided.');
    if (fake.failNext) {
      const f = fake.failNext;
      fake.failNext = null;
      return err(res, f.status, f.type ?? 'api_error', 'Something went wrong.', f.code);
    }
    const key = req.headers['idempotency-key'];
    if (key && idem.has(key)) return send(res, 200, idem.get(key));
    const ok = (obj) => {
      if (key) idem.set(key, obj);
      return send(res, 200, obj);
    };
    const [a, b, c] = path.split('/');

    // ---- what the server calls ----
    if (req.method === 'POST' && path === 'customers') {
      const cus = { id: id('cus'), object: 'customer', email: body.email, metadata: body.metadata ?? {} };
      fake.customers.set(cus.id, cus);
      return ok(cus);
    }
    if (req.method === 'POST' && path === 'checkout/sessions') {
      if (!body.customer || !fake.customers.has(body.customer)) return err(res, 400, 'invalid_request_error', 'No such customer.', 'resource_missing');
      const s = {
        id: id('cs_test'), object: 'checkout.session', ...body, url: '', status: 'open', payment_status: 'unpaid', livemode: false,
        amount_total: body.mode === 'payment' ? fake.amountFor?.(body.line_items[0].price) ?? 1000 : null, currency: 'usd', subscription: null, payment_intent: null,
      };
      s.url = `https://checkout.stripe.test/c/pay/${s.id}`;
      fake.sessions.set(s.id, s);
      return ok(s);
    }
    if (req.method === 'POST' && path === 'billing_portal/sessions') {
      if (!fake.customers.has(body.customer)) return err(res, 400, 'invalid_request_error', 'No such customer.', 'resource_missing');
      return ok({ id: id('bps'), object: 'billing_portal.session', customer: body.customer, return_url: body.return_url, url: `https://billing.stripe.test/p/session/${id('test')}` });
    }
    if (a === 'subscriptions' && b && !c) {
      const sub = fake.subscriptions.get(b);
      if (!sub) return err(res, 404, 'invalid_request_error', `No such subscription: '${b}'`, 'resource_missing');
      if (req.method === 'GET') return ok(sub);
      if (req.method === 'DELETE') {
        sub.status = 'canceled';
        sub.canceled_at = now();
        return ok(sub);
      }
    }

    // ---- what ops/stripe/setup-stripe.mjs calls ----
    if (a === 'products' && b) {
      if (req.method === 'GET') return fake.products.has(b) ? ok(fake.products.get(b)) : err(res, 404, 'invalid_request_error', `No such product: '${b}'`, 'resource_missing');
      if (req.method === 'POST' && fake.products.has(b)) return ok(Object.assign(fake.products.get(b), body));
    }
    if (req.method === 'POST' && path === 'products') {
      if (fake.products.has(body.id)) return err(res, 400, 'invalid_request_error', 'Product already exists.', 'resource_already_exists');
      const p = { object: 'product', active: true, ...body };
      fake.products.set(p.id, p);
      return ok(p);
    }
    if (req.method === 'GET' && path === 'prices') {
      const keys = Object.values(query.lookup_keys ?? {});
      return ok(list([...fake.prices.values()].filter((p) => keys.includes(p.lookup_key) && p.active)));
    }
    if (req.method === 'POST' && path === 'prices') {
      const p = {
        id: id('price'), object: 'price', active: true, product: body.product, currency: body.currency, unit_amount: Number(body.unit_amount), lookup_key: body.lookup_key,
        recurring: body.recurring ? { interval: body.recurring.interval } : null, metadata: body.metadata ?? {}, nickname: body.nickname ?? null,
      };
      fake.prices.set(p.id, p);
      return ok(p);
    }
    if (a === 'billing_portal' && b === 'configurations') {
      if (req.method === 'GET' && !c) return ok(list([...fake.portalConfigs.values()]));
      if (req.method === 'POST' && !c) {
        const conf = { id: id('bpc'), object: 'billing_portal.configuration', active: true, is_default: false, ...body };
        fake.portalConfigs.set(conf.id, conf);
        return ok(conf);
      }
      if (req.method === 'POST' && fake.portalConfigs.has(c)) return ok(Object.assign(fake.portalConfigs.get(c), body));
    }
    if (a === 'webhook_endpoints') {
      if (req.method === 'GET' && !b) return ok(list([...fake.webhookEndpoints.values()].map(({ secret, ...e }) => e)));
      if (req.method === 'POST' && !b) {
        const e = { id: id('we'), object: 'webhook_endpoint', status: 'enabled', ...body, secret: `whsec_${crypto.randomBytes(24).toString('hex')}` };
        fake.webhookEndpoints.set(e.id, e);
        return ok(e);
      }
      if (req.method === 'POST' && fake.webhookEndpoints.has(b)) {
        const { secret, ...e } = Object.assign(fake.webhookEndpoints.get(b), body);
        return ok(e);
      }
    }
    return err(res, 404, 'invalid_request_error', `Unrecognized request URL (${req.method}: /v1/${path}).`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => {
    server.close(r);
    server.closeAllConnections?.();
  });
  return fake;
}
