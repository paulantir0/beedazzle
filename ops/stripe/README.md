# Paid plans with Stripe

BeeDazzle sells monthly plans and packs of prepaid credits through Stripe: Checkout to buy, the customer portal to
change plans, cancel, update the card and get invoices, and a webhook that tells the server what happened. The
server's code is server/src/billing.js (routes, webhook), server/src/wallet.js (which credits pay for each AI
request) and server/src/stripe.js (the REST calls and the signature check, no SDK). **Every price, allowance and
limit is in server/src/plans.js**; this script makes the Stripe side from it. The contract is in docs/API.md ("Plans,
pricing and paying"), the security model in docs/SECURITY.md ("Payments").

Until /etc/beedazzle/env has `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and a `STRIPE_PRICE_*` for everything sold,
billing is off: `/api/billing/plans` says `available: false`, the other routes answer 404, the website shows no prices
and the dashboard no Plan page. Deploying the code changes nothing until then.

## What setup-stripe.mjs does

```
read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY     # paste the key; it isn't echoed or kept in history
node ops/stripe/setup-stripe.mjs --out ~/beedazzle-stripe.env [--live] [--no-webhook] [--webhook-url URL]
unset STRIPE_SECRET_KEY
```

- One product per plan (`beedazzle_plus`, `beedazzle_pro`) and one for credits (`beedazzle_credits`), and one price
  per plan and pack. Prices are found again by lookup key (`beedazzle_plus_1500_usd_month`: the amount is part of the
  key), so running it again makes nothing twice, and a changed amount in plans.js makes a new price.
- The customer portal configuration: invoices, card, email and address; cancel at the end of the period; change
  between the plans for sale. A dearer plan starts now and its prorated difference is charged at once; a cheaper one
  starts when the period ends, so nobody spends Pro's monthly credits at Plus's price. The plans with agent servers (Pro)
  are in it only with `--servers`. Links to beedazzle.app/terms and /privacy; returns to /dashboard/plan.
- The webhook endpoint `https://api.beedazzle.app/v1/stripe/webhook` with exactly the events billing.js handles.
- Writes the env lines (price ids, portal configuration id, and the webhook signing secret when it made the endpoint)
  to `--out`, readable only by you (0600). It never prints the key or the webhook secret, and refuses a key passed as
  an argument. A live key also needs `--live`.

Use the account's full secret key for this script, on your own computer. The server can run with a restricted key
(Developers → API keys → Create restricted key) that has **Write** on Customers, Checkout Sessions, Customer portal and
Subscriptions, and nothing else.

## 1. Test mode, on your own computer

Stripe's test mode never moves money. Do this before anything touches the live account.

1. In the Stripe dashboard, switch to test mode and copy the test secret key (Developers → API keys).
2. Make the products, prices and portal, but no webhook endpoint (your computer isn't reachable from Stripe):
   ```
   read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY
   node ops/stripe/setup-stripe.mjs --no-webhook --out /tmp/bd-stripe-test.env
   ```
3. Forward Stripe's test events to a local server with the Stripe CLI (it prints a `whsec_…` for this session):
   ```
   stripe listen --forward-to http://127.0.0.1:8787/v1/stripe/webhook \
     --events checkout.session.completed,checkout.session.async_payment_succeeded,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed,charge.refunded,charge.dispute.funds_withdrawn,charge.dispute.funds_reinstated
   ```
4. Run the server and the website locally (BeeDazzle AI also needs the AWS lines from ops/ai/README.md to answer):
   ```
   cd server && set -a && . /tmp/bd-stripe-test.env && set +a && \
     STRIPE_WEBHOOK_SECRET=whsec_from_stripe_listen BD_DEV=1 node src/main.js
   cd web && npm run dev          # http://localhost:5197
   ```
5. Walk through it, checking the dashboard's Plan page and Usage after each step:
   - /pricing shows the plans; sign in; **Buy $10 of credits** with card `4242 4242 4242 4242` (any future date, any
     CVC). Back on /dashboard/plan the prepaid credits show $10 within seconds.
   - **Choose Plus**: monthly credits appear, and the plan says when it renews.
   - Use BeeDazzle AI from the extension: Usage says which credits paid each request (free, then monthly, then
     prepaid).
   - **Change plan or cancel** opens the portal: switch to Pro (the difference is charged at once), back to Plus (it
     waits for the end of the period), then cancel; the Plan page follows.
   - A failing card: `4000 0000 0000 0341` attaches but fails the next charge. In the portal, set it as the card, then
     `stripe trigger invoice.payment_failed`, or advance a test clock: the Plan page shows the payment problem and
     the monthly credits pause.
   - Refund the credit pack in the dashboard (Payments → the payment → Refund): the prepaid credits go down by it.
   - Renewal: give the customer a test clock (Billing → Test clocks) and advance it a month; the monthly credits
     start again.
6. `rm /tmp/bd-stripe-test.env`.

Testing on the real server with test keys is possible but risky: while it's on, test cards buy real AI for anyone
who finds the page. So the server ignores test keys in production unless `STRIPE_TEST_MODE=1` is set too. If you need
it (to see the real webhook endpoint work), run the script in test mode without `--no-webhook`, put its lines and
`STRIPE_TEST_MODE=1` on the server for a few minutes, then remove every STRIPE_ line and restart.

## 2. Live

Pro comes with agent servers, so the website sells it only while they are on (`SERVERS_PROVIDER`,
ops/servers/README.md). Until then people can buy Plus and credits. The day servers go live, run step 4 again with
`--live --servers`, so Plus subscribers can switch to Pro in the portal; the env lines stay the same.

1. Finish the Stripe account: business details, bank account, the public business name **BeeDazzle**, support email
   support@beedazzle.app, statement descriptor `BEEDAZZLE`.
2. Settings → Customer emails: turn on receipts for successful payments and refunds. Settings → Billing → Subscriptions
   and emails: send emails about failed payments and expiring cards, and turn on Smart Retries (the plan pauses while a
   payment is failing; docs/SECURITY.md). Leave "Customer portal" alone; the script configures it.
3. Taxes: if BeeDazzle has to collect sales tax or VAT, turn on Stripe Tax and add `STRIPE_AUTOMATIC_TAX=1` (Checkout
   then asks for the address). Ask an accountant; nothing in the code assumes either way.
   **Steps 4 and 5 in one go:** `bash ops/stripe/go-live.sh` (with `--servers` once agent servers are on) asks for the
   key, runs the setup, puts everything on the server, restarts it and checks. A restricted key is enough, with
   **Write** on Products, Prices, Customer portal, Webhook Endpoints, Customers, Checkout Sessions and Subscriptions.
   By hand instead:

4. On your computer, with the live secret key:
   ```
   read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY
   node ops/stripe/setup-stripe.mjs --live --out ~/beedazzle-stripe.env
   unset STRIPE_SECRET_KEY
   ```
5. Put it on the server. Make a restricted key for the server (permissions above). Then:
   ```
   scp -i ~/.ssh/beedazzle_lightsail -o IdentitiesOnly=yes -o IdentityAgent=none ~/beedazzle-stripe.env ubuntu@beedazzle.app:
   ssh … ubuntu@beedazzle.app
   sudo sh -c 'cat ~ubuntu/beedazzle-stripe.env >> /etc/beedazzle/env' && shred -u ~/beedazzle-stripe.env
   sudoedit /etc/beedazzle/env     # add STRIPE_SECRET_KEY=rk_live_…; remove any older STRIPE_ lines
   sudo systemctl restart beedazzle
   ```
   And `shred -u ~/beedazzle-stripe.env` on your computer.
6. Check: `curl -s https://beedazzle.app/api/billing/plans | jq .available` says `true`; in the Stripe dashboard,
   Developers → Webhooks → the endpoint shows deliveries answered 200. Buy the smallest pack with a real card, check it
   arrives, then refund it in the dashboard and check the credits go back down.

## Changing prices, plans or packs

Edit server/src/plans.js (the only place), run the script again (`--live`), replace the `STRIPE_PRICE_*` lines it
writes, restart. A changed amount makes a new price; people already subscribed keep paying their old price until they
change plans (move them in the Stripe dashboard if you want), and they get plans.js's current monthly credits and
servers either way, since the server finds the plan from the price's metadata, not its amount. To stop selling a plan,
set `retired: true` on it (keep the entry while anyone still has it). The website reads everything from
`GET /api/billing/plans`, so it needs no change.

## Running it

- Webhook failures: Stripe dashboard → Developers → Webhooks → the endpoint; the server logs `[billing] …` lines
  (`journalctl -u beedazzle | grep billing`) with Stripe's status and error code, never secrets. A 500 is retried by
  Stripe for three days; once the cause is fixed, "Resend" in the dashboard is safe (each event is handled once).
- Rolling the webhook secret: Roll it in the dashboard, then put both, comma-separated, in `STRIPE_WEBHOOK_SECRET`
  until the old one expires.
- Turning billing off: remove `STRIPE_SECRET_KEY` and restart. Plans already sold keep renewing in Stripe: cancel them
  there. Credits already bought stay spendable.
- Looking at it:
  ```
  sqlite3 /opt/beedazzle/data/beedazzle.db "SELECT plan, status, COUNT(*) FROM billing_subscriptions GROUP BY 1, 2"
  sqlite3 /opt/beedazzle/data/beedazzle.db "SELECT date(at/1000,'unixepoch') d, SUM(paid_free_micros)/1e6 free, SUM(paid_monthly_micros)/1e6 monthly, SUM(paid_prepaid_micros)/1e6 prepaid, SUM(cost_micros)/1e6 bedrock FROM ai_usage GROUP BY d ORDER BY d DESC LIMIT 14"
  ```

## The prices, and the arithmetic

Paul approved these on 2026-12-18; they are plans.js's values (change them there). Bedrock prices are ai-models.js's
table (us-east-1, US cross-region profiles, 1.1× the providers' list prices). Stripe's fees are assumed at US card
rates: 2.9% + $0.30 per charge, plus 0.7% on subscriptions (Stripe Billing); cards from abroad cost about 1.5% more.
"Margin" is what's left after Stripe, Bedrock and servers when the person spends every credit.

Everyone who pays gets BeeDazzle AI at **Bedrock's price × 1.30** (`MARKUP`): pay-as-you-go credits and every plan's
monthly credits alike. The order credits are spent in: free credits, then the plan's monthly credits, then prepaid ones.

**Free**: $0. $10 of starter credits for the first 100 accounts (`FREE_CREDIT_USD`, `FREE_CREDIT_ACCOUNTS`), spent at
Bedrock's price: at most $1,000 in total. Your own Anthropic/OpenAI key: free and unlimited, always.

**Pay as you go**: packs of $10, $25 and $50 (none smaller: Stripe keeps $0.30 of each payment). Each dollar paid is a
dollar of credits; credits never expire.

| Pack | Stripe fee | Bedrock cost if all spent | Margin |
|---|---|---|---|
| $10 | $0.59 | $7.69 | $1.72 (17%) |
| $25 | $1.03 | $19.23 | $4.74 (19%) |
| $50 | $1.75 | $38.46 | $9.79 (20%) |

**Plus**: $15 a month with $15 of monthly credits, every model. Unused monthly credits don't carry over; packs top it up.
Fees $0.84; Bedrock $11.54 at full use. Margin $2.62 (17%) at full use, $8.39 (56%) at half.

**Pro**: $40 a month with $40 of monthly credits, plus agent servers: up to 2 at once, 100 running hours a month between
them and 10 GB of files. Hours past the 100 cost $0.03 each, from prepaid credits (`chargeServerHours`). Fees $1.74;
Bedrock $30.77 at full use; servers about $2.21 (100 h of a small Fargate ARM64 server, 0.5 vCPU / 1 GB, at $0.0198,
and 10 GB of snapshots at $0.023; docs/AGENT-SERVERS.md). Margin $5.28 (13%) at full use, $20.67 (52%) at half. An
extra hour costs about $0.02 to run: 34% margin.

What a typical change costs (`TYPICAL_CHANGE`: about 70,000 tokens in and 3,500 out over the agent's turns), and the
prices per million tokens (input / output):

| Model | Typical change, paid | On free credits | Paid credits (× 1.30) | Free credits (Bedrock) | Own key (provider's list) |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | about 1¢ | 1¢ | 0.143 / 0.715 | 0.11 / 0.55 | 0.10 / 0.50 |
| Claude Sonnet 5.5 | about 25¢ | 19¢ | 2.86 / 14.30 | 2.20 / 11.00 | 2.00 / 10.00 |
| Claude Opus 5.5 | about 50¢ | 39¢ | 5.72 / 28.60 | 4.40 / 22.00 | 4.00 / 20.00 |
| GPT-6.2 Sol | about 25¢ | 19¢ | 2.86 / 14.30 | 2.20 / 11.00 | 2.00 / 10.00 |
| GPT-6.3 Astra | about $1 | 77¢ | 11.44 / 57.20 | 8.80 / 44.00 | 8.00 / 40.00 |

So Plus's $15 is about 60 typical changes a month on Sonnet, Pro's $40 about 160, and the free $10 about 50. The
/pricing page computes these examples from the same table, so they follow any price change.
