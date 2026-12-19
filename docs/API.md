# BeeDazzle API contract

One Node server (`server/`) behind Caddy serves three audiences:

| Who | Where | Auth |
|---|---|---|
| The website and dashboard | `https://beedazzle.app/api/*` (Caddy proxies `/api/*` to the server, so cookies are first-party) | `__Host-bd_session` cookie (`bd_session` in development, over plain HTTP), plus an `Origin` check on every non-GET |
| The Chrome extension | `wss://api.beedazzle.app/v1/browser`, `https://api.beedazzle.app/v1/device/*` | browser token `bd_browser_…` sent in the first WebSocket message |
| The Chrome extension's dictation (the panel's "Sign in") | `https://api.beedazzle.app/v1/device/*`, `https://api.beedazzle.app/v1/dictation/ticket`, then `wss://api.beedazzle.app/v1/dictation?ticket=…` | its own desktop token `bd_desktop_…` (device flow with `client: "desktop"`) in `Authorization: Bearer` on the ticket request |
| The BeeDazzle app (Linux/Windows) | `wss://api.beedazzle.app/v1/dictation`, `https://api.beedazzle.app/v1/device/*` | desktop token `bd_desktop_…` in `Authorization: Bearer` on the upgrade request |
| Agents (Claude Code, Codex, Gemini CLI, Cursor, Claude.ai, ChatGPT…) | `https://api.beedazzle.app/mcp` (MCP Streamable HTTP) | `Authorization: Bearer bd_agent_…`, or an OAuth 2.1 access token `bd_oauth_…` |
| BeeDazzle AI (the extension's "BeeDazzle" model choice, and any client of the app's) | `https://api.beedazzle.app/v1/ai/*` | the browser token `bd_browser_…` or the desktop token `bd_desktop_…` as `Authorization: Bearer` or `x-api-key` |

Conventions: JSON in and out; timestamps are epoch milliseconds; ids are prefixed strings (`usr_`, `ses_`, `tok_`, `brw_`, `dsk_`, `cli_`, `evt_`, `air_` for a BeeDazzle AI request); errors are `{ "error": "human sentence", "code": "machine_code" }` with a 4xx/5xx status. Tokens are 40 random base62 characters after their prefix and are stored only as SHA-256 hashes; the plaintext is shown once.

## Website API (cookie)

The private **Site traffic** view uses `GET /api/traffic`. The designated signed-in account receives
`{ generatedAt, windows: { "1": ..., "7": ..., "30": ... } }`. Each window contains `from`, `visits`,
`visitors`, `downloads`, `downloaders`, `converted`, a time series, platforms and source groups.
Timestamps are UTC milliseconds. The response is uncached. Signed-out requests get 401, other
accounts get 404 and an unavailable report returns 503. See [deployment](WEBSITE-DEPLOYMENT.md#site-traffic).


### Sign in (email code or magic link, via Resend)
- `POST /api/auth/start` `{ email }` → `{ ok: true }` always (no account enumeration). Sends an email with a 6-digit code and a link `https://beedazzle.app/signin?token=…`. Codes and links expire after 15 minutes. 429 `{ code: "rate_limited" }` when throttled.
- `POST /api/auth/verify` `{ email, code }` or `{ token }` → `{ user }` and sets `__Host-bd_session` (HttpOnly, Secure, SameSite=Lax, 30 days). 400 `{ code: "invalid_code" | "expired" }`. Five wrong codes burn the code.
- `POST /api/auth/signout` → `{ ok: true }` (this session only).

### Continue with Google (server/src/google.js)
- `GET /api/auth/providers` → `{ google: bool }`: true once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set on the server. The sign-in page shows the button only then.
- `GET /api/auth/google?next=/path` (a full-page link, not fetch) → 302 to Google's account picker (`scope=openid email`, PKCE S256, nonce, `prompt=select_account`). Sets `__Host-bd_google` (HttpOnly, Secure, SameSite=Lax, 10 minutes) holding the state; the verifier, nonce and `next` stay on the server.
- `GET /api/auth/google/callback?state&code` (Google's redirect URI: `https://beedazzle.app/api/auth/google/callback`, and `http://localhost:5197/…` for development) → the state must match this browser's `__Host-bd_google`; the code is traded for an ID token whose issuer, audience, expiry and nonce are checked. A verified email signs in to that account, or creates it while sign-ups are open (the same as an email code), sets `__Host-bd_session` and redirects to `next`. Otherwise → `/signin?google=cancelled|failed|unverified|closed|rate_limited` (with `next`). The audit event is `signin` with `detail: { via: "google" }`.
- `GET /api/me` → `{ can_read_traffic: bool, user: { id, email, created_at }, settings: { alert_new_ip: bool, alert_new_browser: bool, share_analytics: bool } }` or 401 `{ code: "signed_out" }`.
- `PATCH /api/settings` `{ alert_new_ip?, alert_new_browser?, share_analytics? }` → `{ settings }`. `share_analytics` is "Share usage analytics" (on by default); see [Usage analytics](#usage-analytics-posthog).

### Setup checklist
- `GET /api/setup` → `{ extension: { linked, connected, user_scripts: bool | null, browser: { id, name } | null }, agent: { tokens, used, name, last_used_at }, app: { linked, name }, mods, done }`. `user_scripts` is Chrome's "Allow User Scripts" switch as the extension last reported it (null when unknown); `agent.used` is true once any agent or OAuth token has called the API; `app.linked` is true once the BeeDazzle app (or the extension's panel) signed in for dictation. The dashboard's Home (`/dashboard`) shows a "Finish setting up" card until `done`, unless `app.linked`.

### What you've done (the dashboard's Home, server/src/stats.js)
- `GET /api/stats` → `{ changes: { made, saved, on, week }, sites, apps: number | null, requests: { total, week, agents }, since }`, counted from tables the server already keeps:
  - `changes.made`: every change this account saved so far (the ones synced now, plus the ones the activity log saw saved and later deleted), one per change id; `saved` and `on`: synced now, and switched on now; `week`: new or edited in the last 7 days.
  - `sites`: sites with at least one change (a change for "all sites" counts for none).
  - `apps`: always `null` for now. Changes to apps (Discord, Slack…) live in the BeeDazzle app on each computer, and the server never sees them.
  - `requests`: agent tool calls (`tool_call` events, failed ones too), this week, and how many different agents or connectors made them.
  - `since`: where counts from the activity log start (the account's creation, or 180 days ago once the log has dropped older rows).
  - Changes to websites count once they sync (below), from any browser signed in to the account.
- The Home also shows "AI used" from `GET /api/ai/balance` (server/src/ai.js) when that answers with `requests > 0`; a 404 (a server without it) hides the tile.

### Sites (changes synced from the account's browsers)
- `GET /api/sites` → `{ sites: [ { domain, mods: [ { id, name, description, matches: string[], enabled, kinds: ("css"|"js")[], browser: { id, name } | null, source: { repo_id, handle, slug, version } | null, created_at, updated_at } ], updated_at } ] }`, sites sorted by most recently changed. `source` is set on mods installed from the mod hub (the extension sends it with each mod: `{ type: "mods", mods: [ { …, source } ] }`).
- `GET /api/mods/:id` → `{ mod: { …above, css, js } }` (the code, for viewing).

### Activity and IP addresses (the IP addresses are a section of Security in the dashboard: `/dashboard/security#ips`; the old `/dashboard/ips` redirects there)
- `GET /api/activity?before=<ms>&limit=50&kind=<auth|agent|browser|security|mods|desktop>` → `{ events: [ Event ], next_before: number | null }`
  - `Event = { id, at, kind, action, ip, location: string | null, actor: { type: "web"|"agent"|"oauth"|"browser"|"desktop"|"system", id, name }, target: string | null, detail: object, ok: bool }`
  - examples of `action`: `signin`, `signin_failed`, `token_created`, `token_revoked`, `session_revoked`, `browser_linked`, `browser_connected`, `browser_disconnected`, `oauth_authorized`, `tool_call` (detail: `{ tool, tab_domain, ms }`), `mod_saved`, `mod_deleted`, `new_ip_alert`, `desktop_linked`, `desktop_link_denied`, `desktop_unlinked`, `dictation.start` (detail: `{ language }`), `dictation.end` (detail: `{ seconds, language, reason }`), `ai_credits_granted` (detail: `{ usd, n }`), `ai_key_added`, `ai_key_removed`, `ai_chat_deleted` (detail: `{ requests }`), `ai_chats_deleted` (detail: `{ count }`).
- `GET /api/ips` → `{ ips: [ { ip, first_seen, last_seen, count, actors: [ { type, id, name } ], last_action, trusted: bool } ] }`, sorted by `last_seen`.
- `POST /api/ips/trust` `{ ip }` → marks an IP address as known so it stops alerting.

### Sessions, browsers, tokens (security)
- `GET /api/sessions` → `{ sessions: [ { id, current: bool, ip, user_agent, created_at, last_seen_at } ] }`
- `DELETE /api/sessions/:id` → revoke one. `POST /api/sessions/revoke-others` → revoke every session but this one.
- `GET /api/browsers` → `{ browsers: [ { id, name, user_agent, connected: bool, version, user_scripts: bool | null, last_ip, last_seen_at, created_at } ] }`
- `DELETE /api/browsers/:id` → unlink a browser (its token dies and its socket is closed).
- `GET /api/desktops` → `{ desktops: [ { id: "dsk_…", name, user_agent, dictating: bool, last_ip, last_used_at, created_at } ], dictation: { day: "YYYY-MM-DD" (UTC), seconds, streams, limit_seconds } }` (where the BeeDazzle app and the extension's panel are signed in; `dictation` is the whole account's use today)
- `DELETE /api/desktops/:id` → sign one out (its token dies and an open dictation stream is closed).
- `GET /api/tokens` → `{ tokens: [ { id, name, prefix, kind: "agent"|"oauth", client: string | null, scopes: string[], created_at, last_used_at, last_ip, expires_at } ] }` (active only)
- `POST /api/tokens` `{ name, scopes?: string[] }` → `{ token: { …above }, secret: "bd_agent_…", setup: { claude_code, codex, gemini, cursor, generic_url, agent_prompt } }` (secret shown once). `agent_prompt` is one prompt to paste into any agent: it adds the MCP server to that agent's config, installs the launcher (`launcher/beedazzle-launcher.mjs`) as a login service so panel and menu messages are answered with no session open, asks for a restart, then calls `status`.
- `DELETE /api/tokens/:id` → revoke (browsers and dictation sign-ins are refused here: 400 `use_browsers` / `use_desktops`). `POST /api/panic` → revoke every agent and OAuth token, unlink every browser and every dictation sign-in (their tokens die and open streams close; link or sign in again from the extension or the app).
- Scopes: `read` (pages, tabs, screenshots), `act` (click/type/navigate/tabs), `mods` (save/delete mods), `code` (run_js, raw DevTools protocol), `network` (network and console logs), `sensitive` (cookies). The default for a new token is all of them.

### BeeDazzle AI: credits, usage and own keys (server/src/ai.js)
Money is in US dollars (numbers, to the micro-dollar); prices are per million tokens.
- `GET /api/ai/balance` → `{ available, used_usd, requests, credits, keys, models, prices_as_of }`, the same as `GET /v1/ai/balance` below. 200 for every signed-in account, 401 signed out.
- `GET /api/ai/usage?days=30` (1–90) → `{ days: [ { day: "YYYY-MM-DD" (UTC), usd, requests, models: { [model id]: usd } } ], models: [ { id, label, requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, usd } ], recent: [ { id: "air_…", at, model, label, via: "credits"|"own_key", input_tokens, output_tokens, usd, ok, ms, error: string | null, chat_id: "aic_…" | null, site: string | null } ] }`. `days` has every day of the window, oldest first, zeros included; `models` covers the window; `recent` is the last 20 requests (`input_tokens` there includes cached ones; `error` is a sentence to show; `chat_id` and `site` name the chat it belongs to, null once that chat is deleted). Requests made with an own key show what the provider charges at list price, an estimate.
- `POST /api/ai/keys` `{ provider: "anthropic"|"openai", key }` → `{ keys }`. The key is checked first with a free call to the provider (its model list). Errors: 400 `bad_provider`, 400 `bad_key` (wrong shape, or the provider refused it: "Anthropic didn't accept that key."), 502 `key_check_failed` (the provider couldn't be reached), 429 `rate_limited` (10 an hour), 503 `keys_not_configured`. Replaces a key already set. Audit: `ai_key_added` (detail `{ provider, last4 }`).
- `DELETE /api/ai/keys/:provider` → `{ keys }`; 404 `not_found` when none is set. Audit: `ai_key_removed`.
- `keys` is `{ anthropic: { last4, added_at } | null, openai: { last4, added_at } | null }`: a key is never sent back.

### BeeDazzle AI chat history (server/src/ai-chats.js)
The text of each chat that went through BeeDazzle AI (credits, or an own key saved on the dashboard), kept until the person deletes it or the account; docs/SECURITY.md "Chat history" has what is kept and how requests are grouped into chats (the extension sends no chat id; a client may name one with an `x-beedazzle-chat` header or `chat_id` in the body, up to 100 of `A-Za-z0-9_.:-`, never passed on; each request still replaces the kept messages, so such a client sends the chat's whole message list every time). The extension's panel starts a new message list for each message it sends, so each panel message is a chat of its own here; Advanced settings keeps one list per conversation. Owner-only: someone else's chat id is a 404 like a deleted one. Reads are limited to 120 a minute per account (429 `rate_limited`).
- **Chat** `{ id: "aic_…", title (what was first asked, ≤120 characters), site: "news.example.com" | null (where it started), models: [ { id, label } ] (first used first), via: "credits"|"own_key"|"both", created_at, updated_at, requests, input_tokens (cached ones included), output_tokens, usd, ok (its last request finished), error: string | null (why not, a sentence) }`.
- `GET /api/ai/chats?cursor=&limit=20` (1–50) → `{ chats: [Chat], next: string | null, total }`, newest first (by `updated_at`); pass `next` back as `cursor` for more.
- `GET /api/ai/chats/:id` → `{ chat: { …Chat, messages, trimmed }, requests: [ …recent's shape ] }`. `requests` are its ledger rows, oldest first. `trimmed` is true when the chat got longer than 1 MB and its oldest parts were shortened. `messages` is `[ { role: "user"|"assistant", parts } ]`, each part one of:
  - `{ type: "text", text }`: what the person asked (the extension's `<request>`) or the answer's words;
  - `{ type: "page", url, title }` and `{ type: "context", text }`: the page a message was sent from, and everything else the extension sent with it (the page's outline, the site's saved changes, errors), on user messages;
  - `{ type: "picture" }`: a picture that isn't kept;
  - `{ type: "tool", id, name, input }`: a tool call (`input` as the model gave it);
  - `{ type: "tool_result", id, name: string | null, text, error, trimmed? }`: what that tool answered (`name` from its call; pictures in it are `[picture]`).
- `DELETE /api/ai/chats/:id` → `{ ok: true }`; 404 `not_found`. Audit: `ai_chat_deleted` (detail `{ requests }`). Its ledger rows stay, with `chat_id` null.
- `DELETE /api/ai/chats` → `{ ok: true, deleted }`: every chat of the account. Audit: `ai_chats_deleted` (detail `{ count }`).
- Deleting the account deletes its chats with it.

### Plans, pricing and paying (server/src/billing.js, server/src/plans.js, docs/SECURITY.md "Payments")
Paid plans go through Stripe: Checkout to buy, Stripe's customer portal to change or cancel, and a webhook that tells the
server what happened. Every price, allowance and limit is in server/src/plans.js. Until Stripe is set up on the server
(`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and every `STRIPE_PRICE_*` in /etc/beedazzle/env) the routes below other
than `plans` answer 404 `billing_unavailable`, and the website shows no prices or buy buttons.

BeeDazzle AI on credits is paid in this order: **free credits** (the one-time grant above, at Bedrock's own price), then
the plan's **monthly credits** (`ai_usd` each billing period; what's left doesn't carry over), then **prepaid credits**
(bought in packs; they don't expire while the account exists). Monthly and prepaid credits pay Bedrock's price times
(1 + `markup`): the plan's markup for subscribers, Pay as you go's for everyone else. Requests with your own key are never
charged.

- `GET /api/billing/plans` (no sign-in needed) →
  ```
  { available: bool,                                   // Stripe is set up: paid plans can be bought
    currency: "usd",
    free: { usd, accounts, spots_left },               // the free credits (always present)
    // only when available:
    payg: { id: "payg", name, markup },
    packs: [ { id: "credits_10", usd } ],              // price = credits added
    plans: [ { id: "plus"|"pro", name, blurb, monthly_usd, ai_usd, markup,
               servers: { max, hours_per_month, storage_gb, extra_hour_usd, sizes: [ { id, label, vcpus, memory_gb } ] } | null } ],
    typical_change: { input_tokens, output_tokens },                     // what a typical change uses, for the examples
    models: [ { id, label, provider, price: { input, output },              // Bedrock's price: what free credits pay
                paid: { payg: { input, output }, plus: { … }, pro: { … } },  // what monthly/prepaid credits pay
                typical_change_usd, typical_change_free_usd } ],            // a typical change on paid / free credits
    prices_as_of: "YYYY-MM-DD" }
  ```
  Prices are USD per million tokens. `servers`: how many at once, running hours a billing period between them, GB of
  files, and what each hour past the included ones costs (taken from prepaid credits). The examples on /pricing ("a
  typical change with Claude Sonnet costs about 25¢") are `typical_change_usd`, computed from the price table and
  `typical_change` (server/src/plans.js). Without Stripe the answer is `{ available: false, currency, free }`.
- `GET /api/billing` →
  ```
  { plan: { id: "free"|"payg"|"plus"|"pro", name, status: null | Stripe's subscription status ("active", "trialing", "past_due", "unpaid", "canceled", "incomplete", …),
            monthly_usd: number | null, markup, cancel_at_period_end: bool, period_start: ms | null, period_end: ms | null,
            servers: { max, hours_per_month, sizes } | null },
    monthly: { usd, used_usd, reserved_usd, left_usd, period_start, resets_at } | null,   // the plan's monthly credits, while it is active
    prepaid: { left_usd, bought_usd },
    free: { granted, usd, used_usd, left_usd },
    left_usd,                     // everything BeeDazzle AI can still spend: free + monthly + prepaid
    extra_server_hours: { hours, usd } | null,   // server hours past the plan's, paid from prepaid credits this period (null: no servers)
    payment_problem: bool,        // the plan's last payment failed (past_due or unpaid): fix the card in the portal
    can_manage: bool,             // has a Stripe customer, so the portal opens
    purchases: [ { id: "crd_…", at, pack, usd, credit_usd, refunded_usd } ],                    // the last 20
    invoices: [ { id: "in_…", at, number, usd, status, kind: "plan"|"credits", url: string | null } ] }  // the last 12; url is Stripe's page for it
  ```
  `id: "payg"` is an account with no plan that has bought credits; `free` one that never has. 404 `billing_unavailable`.
- `POST /api/billing/checkout` `{ plan: "plus" }` or `{ pack: "credits_25" }` → `{ url }`: a Stripe Checkout page; send the
  browser there. Stripe sends it back to `/dashboard/plan?checkout=done` (or `?checkout=cancelled`). The plan or the
  credits arrive with the webhook, usually within seconds of paying: the page asks `GET /api/billing` again until they
  do. Errors: 400 `bad_plan` / `bad_pack`, 409 `already_subscribed` (change plans in the portal instead), 429
  `rate_limited` (20 an hour), 502 `stripe_error`, 404 `billing_unavailable`.
- `POST /api/billing/portal` → `{ url }`: Stripe's customer portal for this account (change plan, cancel, card,
  invoices), which comes back to `/dashboard/plan`. 409 `no_customer` before the first purchase; 502 `stripe_error`.
- `GET /api/ai/balance` adds `paid: { plan, plan_name, monthly_left_usd: number | null, prepaid_left_usd, left_usd } | null`
  (null while billing is off); `credits` stays the free credits. `GET /v1/ai/balance` (the extension and the app) counts
  monthly and prepaid credits in `credits.left_usd` too, and `credits.granted` is true when any of them is there, so
  clients made before plans show what can really be spent.
- `GET /api/ai/usage`: `usd` is what each request cost the person (Bedrock's price on free credits, marked up on monthly
  and prepaid credits, the provider's list price with an own key), and each of `recent` adds
  `paid_by: ("free"|"monthly"|"prepaid")[]` (empty with an own key).
- Deleting the account (`DELETE /api/account`) cancels its plan at Stripe first, at once and without a refund; if Stripe
  can't be reached the account isn't deleted (502 `stripe_error`). Prepaid credits are lost with the account.
- Audit events: `plan_started`, `plan_changed`, `plan_ended` (detail `{ plan, status }`), `payment_failed`
  (detail `{ usd }`), `credits_bought` (detail `{ pack, usd }`), `credits_refunded`, `credits_disputed`, `credits_restored` (detail `{ usd }`).
- For the agent servers (server code, not HTTP): `planLimits(userId)` from server/src/billing.js →
  `{ plan, name, active, period_start, period_end, servers: { max, hours_per_month, storage_gb, extra_hour_usd, sizes } | null, prepaid_left_usd }`
  (servers only while a plan that has them is active), and `chargeServerHours(userId, hours, { ref })` →
  `{ ok: true, usd, prepaid_left_usd }` or `{ ok: false, code: "no_servers"|"no_credits", prepaid_left_usd }`: hours past
  the included ones, at `extra_hour_usd`, all or nothing from prepaid credits; a `ref` charged before isn't charged again.

### Linking a browser or signing in for dictation (device flow, started by the extension or the app)
- `GET /api/device/:user_code` → `{ user_code, client: "browser"|"desktop", name, browser_name, created_at, expires_at, ip }` (for the approval page; `browser_name` equals `name`; `client: "desktop"` is the app or the panel signing in). 404 `{ code: "expired" }` once used or expired.
- `POST /api/device/approve` `{ user_code }` → `{ ok: true }`. `POST /api/device/deny` `{ user_code }`.

### OAuth consent (for Claude.ai / ChatGPT connectors)
- `GET /api/oauth/request/:id` → `{ id, client: { id, name, redirect_host }, scopes: string[] }`
- `POST /api/oauth/approve` `{ id }` → `{ redirect: "https://client/callback?code=…&state=…" }`. `POST /api/oauth/deny` `{ id }` → `{ redirect }`.

## Mod hub (server/src/hub.js)
Public mods as GitHub-style repos at `beedazzle.app/mods`. The same handlers answer on two mounts: the website at
`https://beedazzle.app/api/hub/*` (session cookie, Origin check on writes) and the extension and the BeeDazzle app at
`https://api.beedazzle.app/v1/hub/*` (open CORS, no cookies, an optional `Authorization: Bearer bd_desktop_…` or
`bd_browser_…`). Reads are public on both; the website alone publishes, edits, suggests, stars, remixes and reports.
The server stores and serves mod code as text and never runs it.

Shapes:
- **Repo** `{ id: "rep_…", handle, slug, url: "https://beedazzle.app/mods/<handle>/<slug>", clone_url: "<url>.git", kind: "site"|"app", name, summary (plain text, ≤160), description (markdown source; only on a full repo), sites: ["youtube.com"], matches: ["https://www.youtube.com/*"] (site mods, from the head version's mod.json), app: "spotify"|null, app_name: "Spotify"|null, license, runs_code: bool (has a non-empty .js file), head: n, sha (the head version's), stars, installs, remixes, open_suggestions, screenshot: url|null, visibility: "public"|"private", remixed_from: { handle, slug, name }|null, removed?: { at, reason }|null (owner and admin only), created_at, updated_at }`. Lists leave out `description`.
- **Version** `{ n, message, sha, commit (the git commit id), author: { handle }, accepted_by: { handle }|null, suggestion: n|null, changed: [paths], created_at, files?: { path: text } }`. A version is a full snapshot of the files; `sha` is the sha256 hex of `JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]]))`, which installs pin to and clients recompute.
- **Files**: `mod.json` is required: `{ "kind": "site", "name", "matches": [patterns], "license" }` or `{ "kind": "app", "name", "app": "<key>", "app_name", "license" }`. Site mods may add only `style.css`, `script.js` and `README.md`; app mods any text files (path segments `[A-Za-z0-9._-]`, up to two folders). An emptied file is a removed file. App keys: `discord`, `notion`, or the app's display name as a slug (`^[a-z0-9][a-z0-9-]{0,79}$`). Match patterns: `<all_urls>`, or `*|http|https://` + `*`, `*.domain` or `domain` + a path.
- **Suggestion** `{ n, title, body (markdown), author: { handle }, status: "open"|"accepted"|"closed", base (the version it was made from), accepted_version, changed, comments, created_at, updated_at, files?, base_files? }`; **Comment** `{ id, author: { handle }, body, created_at }`.
- Limits: 200 KB a file, 1 MB a version, 30 files, 1000 versions a mod, 200 mods an account, 5 open suggestions per person per mod, screenshots up to 512 KB (PNG, JPEG or WebP, checked by their first bytes). Rate limits (per account, per hour): 10 new mods (remixes count), 60 versions, 20 suggestions, 60 comments, 120 stars, 10 reports, 5 name changes a day; 30 drafts per address.

Reads (both mounts; private and taken-down repos answer 404 except to their owner and the admin on the website):
- `GET mods?kind=site|app|all&app=<key>&site=<domain>&q=<words>&sort=popular|new|stars&cursor=<c>` → `{ mods: [Repo], next: c|null }` (24 a page; `site` also matches subdomains; without `kind`, or with one it doesn't know, only site mods, which is all older extensions can install).
- `GET mods/:handle/:slug` → `{ repo, version (head, with files), viewer: { signed_in, owner, starred, handle, admin } }`
- `GET mods/:handle/:slug/versions` → `{ versions: [Version without files] }` (newest first); `GET …/versions/:n` → `{ version }` with files.
- `GET mods/:handle/:slug/raw/:n/:path` → the file as `text/plain` with `Content-Security-Policy: sandbox` (`path` URL-encoded).
- `GET mods/:handle/:slug/suggestions?status=open|closed|accepted|all` → `{ suggestions }`; `GET …/suggestions/:n` → `{ suggestion (with files and base_files), comments }`.
- `GET users/:handle` → `{ user: { handle, joined_at }, mods }` (404 until the account has a public mod).
- `GET media/:name` → a screenshot (`image/*`, sandboxed, cached for a year).
- `GET check?ids=rep_a,rep_b` (up to 200) → `{ mods: { rep_a: { handle, slug, url, head, sha, status: "public" } | { status: "unavailable" } | { handle, slug, status: "removed", reason } } }`: update checks for installed mods, by id since handles change. `removed` means BeeDazzle took it down: turn it off.

Website only (cookie; 401 `signed_out` when signed out):
- `GET me` → `{ handle, mods }` (every account gets a handle the first time: its email's local part made unique; the email is never shown). `PATCH me { handle }` → `{ handle }` (`^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$`; 409 `handle_taken`). `GET me/source/:id` → `{ repo|null }`: your repo published from that dashboard or extension mod id.
- `POST mods { kind, name, description?, license? (MIT, Apache-2.0, GPL-3.0, CC0-1.0, All rights reserved), matches (site) | app, app_name (app), files, message?, screenshot? (data: URL), source_id?, draft? }` → `{ repo }` with version 1. The server writes mod.json from these fields.
- `PATCH mods/:handle/:slug { name?, description?, license?, screenshot? (data: URL, or null to remove), visibility? }` (owner) → `{ repo }`. `DELETE mods/:handle/:slug { confirm: "<slug>" }` (owner).
- `POST mods/:handle/:slug/versions { files, message, base: <head>, source_id?, draft? }` (owner) → `{ version, repo }`; 409 `stale` when `base` isn't the head, 400 `no_changes`.
- `POST …/suggestions { title, body?, files, base }` (not the owner) → `{ suggestion }`. `POST …/suggestions/:n/comments { body }` → `{ comment }`. `POST …/suggestions/:n/accept` (owner) → `{ version, suggestion }`: a new version credited to the suggester; when the mod changed since `base`, each file comes from whichever side changed it, and 409 `conflict` names files both changed. `POST …/suggestions/:n/close` (owner or suggester).
- `POST …/star { on }` → `{ stars, starred }`. `POST …/remix` → `{ repo }`: a private copy in your account, `remixed_from` set. `POST …/report { reason: malicious|steals_data|spam|copied|other, details? }` → `{ ok }` (emails the admin).
- `POST …/installs { version }` → `{ installs }`: counted once per account per mod; the website calls it after the extension confirms an install.
- `POST …/queue { version }` (app mods) → `{ ok, id: "inq_…" }`: an install waiting for the person's BeeDazzle app for 24 hours. The website then opens `beedazzle://install?mod=<handle>/<slug>&version=<n>&sha=<sha>&queue=<id>`.
- `GET drafts/:id` → `{ draft: { id, kind, name, description, matches, app, app_name, files, repo|null (your repo it would update), source_id, expires_at, status } }`.
- Admin (the account `BD_HUB_ADMIN_SHA256`, else the traffic reader `BD_TRAFFIC_READER_SHA256`, names; 404 for everyone else): `GET admin/reports` → `{ reports: [{ id, repo, reason, details, reporter, created_at }], removed: [Repo] }`; `POST admin/takedown { repo_id, reason }` (emails the author), `POST admin/restore { repo_id }`, `POST admin/dismiss { report_id }`.

Extension and app only (`/v1/hub`):
- `POST drafts { kind, name?, description?, matches?, app?, app_name?, files, repo_id?, source_id? }`, token optional → `{ draft: "dft_…", url: "https://beedazzle.app/mods/new?draft=…", expires_at }` (1 hour). "Share publicly" opens `url`; the person reviews and publishes on the website, so tokens never publish. With a token the draft opens only for that account.
- `GET drafts/:id` (the token that made it) → `{ draft: { id, status: "open"|"published"|"expired", source_id, repo|null, version|null } }`.
- `POST mods/:handle/:slug/installs { version }` (desktop or browser token) → `{ installs }`.
- `GET queue` (desktop token) → `{ queue: [{ id, repo, version, sha, requested_at }] }`; `POST queue/:id/done { installed }` (counts the install when true). The app shows the code and what it changes, and asks, before installing; it fetches the version itself and checks `sha`.

The website talks to the extension directly: the manifest's `externally_connectable` lets `https://beedazzle.app/*` pages call
`chrome.runtime.sendMessage("<extension id>", msg)`. `{ type: "beedazzle-hub-hello" }` → `{ ok, version, user_scripts, installed: { [repo_id]: { version, sha, enabled } } }`;
`{ type: "beedazzle-hub-install", handle, slug, version, sha }` → the extension fetches that version from `/v1/hub`, checks it has that sha, opens its own confirm
window with the code and the sites, and answers when the person decides: `{ ok: true, installed: true, version, sha, repo_id }` or
`{ ok: false, code: "cancelled"|"not_found"|"sha_mismatch"|"not_site"|"busy"|"failed", error }`. Installed mods are `hub-<repo id>` in the
extension's mods, with `source: { repo_id, handle, slug, version, sha, url }`.

Git: `git clone https://beedazzle.app/mods/<handle>/<slug>.git` (or without `.git`), read-only over git's dumb HTTP protocol: `info/refs`,
`HEAD` and loose objects, one commit per version on `main` with the same ids as `commit`. Authors are `<handle> <<handle>@users.beedazzle.app>`.

## Extension and BeeDazzle app endpoints (api.beedazzle.app)
- `POST /v1/device/start`
  - the extension linking its browser: `{ browser_name }`
  - the BeeDazzle app, or the extension's panel, signing in: `{ client: "desktop", name: "BeeDazzle on Linux" }` (`name` up to 60 characters; default "BeeDazzle app"; the panel sends "BeeDazzle extension in Chrome on …")
  - → `{ device_code, user_code: "ABCD-EFGH", verification_uri: "https://beedazzle.app/link?code=ABCD-EFGH", interval: 3, expires_in: 900 }`. Show `user_code` and open `verification_uri` in the user's browser.
  - errors: 400 `{ code: "bad_client" }` (client isn't "browser" or "desktop"), 429 `{ code: "rate_limited" }` (10 starts per hour per IP address).
- `POST /v1/device/poll` `{ device_code }`, every `interval` seconds →
  - `{ status: "pending" }`: keep polling.
  - `{ status: "denied" }` or `{ status: "expired" }`: stop; start again for a new code. `expired` also answers every poll after the token was handed out.
  - `{ status: "approved", token: "bd_browser_…", browser_id }` (browser link) or `{ status: "approved", token: "bd_desktop_…", desktop_id: "dsk_…" }` (the app's or the panel's sign-in). The token is returned to exactly one poll; store it.
  - errors: 404 `{ code: "not_found" }` (unknown device code), 429 `{ code: "slow_down" }` (over 600 polls per 10 minutes per IP address).
- `GET /v1/me` with `Authorization: Bearer bd_browser_…` (a linked browser) or `bd_desktop_…` (a dictation sign-in: the app, or the extension's panel) → `{ user_id: "usr_…", share_analytics: bool }`. Only for usage analytics (docs/ANALYTICS.md): the extension and the app ask once per sign-in, so their events join the website's under the account id, and turn their own "Share usage analytics" off when the account's is off. 401 `{ code: "unauthorized" }` for a missing, revoked or other kind of token. Clients treat 404 (a server from before this endpoint) as "not known yet".
### Syncing changes (server/src/sync.js, extension/sync.js)
Every browser signed in to an account keeps the same changes to websites. It is always on while signed in.
- `POST /v1/mods/sync` with `Authorization: Bearer bd_desktop_…` (the panel's or the app's sign-in) or `bd_browser_…` (a linked browser). Agent and OAuth tokens get 401.
  - Anything new? `{ account, rev }`, the ids the last answer gave → `{ account, rev, unchanged: true }` or `{ …, changed: true }`.
  - Otherwise `{ account: "usr_…" | null, rev: n | null, have: { id: updatedAt }, put: [ Change ], deleted: { id: { at, base } } }`
    - `put`: changes made or edited here since the last sync: `{ id, name, description, matches, css, js, enabled, createdAt, updatedAt, source?, featuredKey?, base? }`. `base` is the `updatedAt` this browser last had in common with the server.
    - `have`: every change in this browser, the `put` ones included, except ones it still has to send or the server refused.
    - → `{ account, rev, mods: [ Change ], deleted: [ id ], want: [ id ], skipped: [ { id, reason: "too_large"|"full"|"invalid" } ], more: bool }`: what differs from `have`, what to delete, what the server has no copy of (send it), and what it wouldn't keep. `more`: ask again for the rest.
  - `{ account, reset: true }`: this sign-in is another account's. Forget `rev`, `base` and `deleted`, and start over.
  - Who wins: an edit or delete of the version the server has (`base`), whatever the clocks say; for two edits of the same version, the later `updatedAt`. Deleted changes are remembered for 400 days.
  - Limits: 1,000 changes, 1,000,000 characters of CSS and JavaScript in one, 30,000,000 in an account, 7 MB a request, 120 requests a minute per sign-in.
- The extension syncs 0.4 s after a change is saved, every 30 seconds, and when a Chrome window or the panel is opened or looked at.

- `GET wss://api.beedazzle.app/v1/browser` messages (JSON text frames):
  - extension → server: `{ type: "hello", token, version, browser_name, user_scripts }` (first message, within 10 s), `{ type: "state", user_scripts }` (when Allow User Scripts changes), `{ type: "result", id, content, isError, image? }`, `{ type: "chat", text, url, title, mods, errors }`, `{ type: "mods", mods: [ Mod ] }` (extensions before 0.12.0, which only send: full list on connect and after each change), `{ type: "pong" }`
  - server → extension: `{ type: "ready", browser_id, user_email }`, `{ type: "call", id, tool, input }`, `{ type: "reply", id, text }`, `{ type: "agent", listening: bool }`, `{ type: "ping" }`, `{ type: "bye", reason }`

## Stripe's webhook (server/src/billing.js)
`POST https://api.beedazzle.app/v1/stripe/webhook`, for Stripe only: the raw body must carry a valid `Stripe-Signature`
(HMAC-SHA256 under `STRIPE_WEBHOOK_SECRET`, at most five minutes old; docs/SECURITY.md "Payments"). Events:
`checkout.session.completed` and `checkout.session.async_payment_succeeded` (a plan starts; a pack's credits are added once it
is paid), `customer.subscription.created|updated|deleted` (the plan, its status and billing period, fetched from Stripe as they
are now), `invoice.paid` (kept for the Plan page; a new period starts the monthly credits again), `invoice.payment_failed`
(the plan pauses), `charge.refunded` (a pack's refunded share of credits is taken back),
`charge.dispute.funds_withdrawn|funds_reinstated` (a disputed pack's credits are taken back, and returned if the dispute is won). Answers: 200 `{ received: true }`
(also for an event already handled, with `duplicate: true`, and for one from the other mode, with `ignored: "livemode"`),
400 `bad_signature` / `bad_json` / `bad_event`, 404 `billing_unavailable` while billing is off, 500 `retry` when the event
couldn't be handled yet (nothing was kept; Stripe sends it again).

## Dictation (the BeeDazzle app and the extension)
`GET wss://api.beedazzle.app/v1/dictation?language=<lang>`, a WebSocket. The app streams MediaRecorder audio (WebM/Opus) and gets live transcripts; the server relays to Deepgram (Nova-3) with its own key, which never reaches the app.

Upgrade request: header `Authorization: Bearer bd_desktop_…`. `language` is one of `multi` (default: code-switching English, Spanish, French, German, Hindi, Russian, Portuguese, Japanese, Italian, Dutch), `en`, `es`, `fr`, `de`, `it`, `pt`, `nl`, `ja`, `hi`, `ru`. Refusals are plain HTTP responses before the upgrade, with a JSON body `{ error, code }` (Node `ws` emits them as `unexpected-response`):

| Status | code | When |
|---|---|---|
| 401 | `unauthorized` | no token, a wrong or revoked one, or any token that isn't a desktop token |
| 503 | `not_configured` | the server has no Deepgram key ("Dictation isn't set up on this server.") |
| 400 | `bad_language` | `language` isn't in the list above |
| 409 | `busy` | another computer on the account is dictating (one stream per account; the same computer connecting again replaces its own old stream) |
| 429 | `daily_limit` | the account used its 120 minutes today (UTC), or has less than a second left |
| 429 | `rate_limited` | over 120 new streams in 10 minutes per token or per IP address, or 30 wrong tokens per IP address |

A plain GET without the upgrade answers 426 `upgrade_required`.

Browsers (the extension's panel) can't put a header on a WebSocket or read why an upgrade was refused, so they ask for a ticket first: `POST /v1/dictation/ticket` with `Authorization: Bearer bd_desktop_…` and `{ "language": "<lang>" }` (optional, `multi` by default). It runs every check above and answers with the same `{ error, code }` refusals as JSON, or `200 { ticket: "dtk_…", language, expires_in: 60 }`. Then open `wss://api.beedazzle.app/v1/dictation?ticket=dtk_…` with no header (any `language` in that URL is ignored: the ticket's applies). A ticket opens one stream, within 60 seconds; asking for a new one cancels the token's earlier ticket. Tickets live only in the server's memory. The rest of the protocol is the same.

App → server:
- binary frames: audio, as MediaRecorder produces it (the WebM header first). Up to 128 KiB a frame (bigger closes the socket with code 1009), and on average no faster than 64 KiB/s after a 10 s allowance. Audio sent before the server has reached Deepgram is buffered, so the app can start sending right after `open`.
- text `{ "type": "KeepAlive" }`: keeps a quiet stream open. Send one every few seconds while paused: a stream closes after 15 s without audio or a KeepAlive (meanwhile the server keeps Deepgram's own 10 s timeout from firing).
- text `{ "type": "CloseStream" }`: done; the last results follow, then `Closed`.
- any other text is dropped.

Server → app (JSON text frames):
- `{ type: "Results", transcript: string, is_final: bool, speech_final: bool }`: interim (`is_final: false`, replaced by the next result) or final text for the current segment; `speech_final: true` marks the end of an utterance (300 ms of silence). `transcript` can be "".
- `{ type: "SpeechStarted", timestamp: number | null }`: speech began (seconds into the audio).
- `{ type: "UtteranceEnd", last_word_end: number | null }`: 1 s without words after the last word.
- `{ type: "Error", code, message }`: why the stream is ending, in words to show. Always followed by `Closed` (after any last `Results` Deepgram still had). Codes: `idle` (15 s without audio or KeepAlive), `stream_limit` (10 minutes), `daily_limit` (the day's 120 minutes ran out mid-stream), `too_fast` (audio faster than real time), `replaced` (this computer opened a new stream), `unlinked` (the computer was unlinked or the account disconnected everything), `bad_audio` (Deepgram couldn't decode the audio), `upstream_timeout`, `upstream_busy`, `upstream_refused`, `upstream_unreachable`, `upstream_closed` (Deepgram trouble).
- `{ type: "Closed", seconds }`: the last message; `seconds` is what this stream counted against the daily limit. The server then closes the socket with 1000.

Time counted is the larger of the stream's wall-clock time and the audio duration Deepgram reports, against the UTC day the stream started. Deploy: the key goes in `/etc/beedazzle/env` as `DEEPGRAM_API_KEY=…` (then restart beedazzle.service); `DEEPGRAM_URL` overrides the Deepgram endpoint for tests.

## Usage analytics (PostHog)
PostHog US Cloud, project 826646, UI at https://us.posthog.com. Project token (public, write-only; fine in
shipped code): `phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3`. Rules: [SECURITY.md](SECURITY.md#usage-analytics-posthog).

- **Proxy: `https://beedazzle.app/ph`.** Use it as posthog-js's `api_host` (with `ui_host: "https://us.posthog.com"`),
  or POST to it directly: `/ph/i/v0/e/`, `/ph/e/`, `/ph/batch/`, `/ph/s/`, `/ph/flags/` go to us.i.posthog.com;
  `/ph/static/*` and `/ph/array/*` to us-assets.i.posthog.com. Our cookies and any non-PostHog `Authorization`
  are stripped; PostHog's own CORS headers pass through, so extension pages and the app window can call it.
- **Who an event belongs to:** `distinct_id` is the BeeDazzle account id (`usr_…`) once known; before that,
  posthog-js's random anonymous id. Person properties: `email`, `signed_up_at` (ISO), `last_sign_in_method`
  (`code` | `link` | `google`).
- **Names:** snake_case, past tense, small props, never secrets, page content, prompts, tool arguments or results.
  Server events carry `$lib: "beedazzle-server"`; the website's are posthog-js's `$lib: "web"`.
- **Website events** (web/src/lib/analytics.ts, `track()`): `sign_in_started` { method: email|google },
  `sign_in_finished` { method }, `sign_in_failed` { method: google, reason }, `signed_out`,
  `extension_install_clicked` { from }, `app_download_clicked` { os, from }, `link_approved` / `link_denied`
  { client: browser|app }, `connector_approved` / `connector_denied` { scope_count }, `agent_connected` and
  `setup_step_done` { step } (seen live on Setup), `token_created` { scope_count, all_scopes, from },
  `token_revoked` { kind }, `browser_unlinked`, `app_unlinked`, `disconnected_everything`, `docs_section_read`
  { section, page }, `examples_dragged`, `theme_changed` { theme }, `usage_viewed` { granted, left_bucket:
  none|under_1|1_to_5|5_to_10|10_plus } (the Usage page, once a visit); `mod_toggled` { on } and `mod_deleted` are
  reserved for when the dashboard can turn changes on and off and delete them. Plus posthog-js's own `$pageview`, `$pageleave`,
  `$autocapture`, `$$heatmap`, `$web_vitals`, `$exception`, `$dead_click` and replays.
- **Server events** (server/src/analytics.js): `signed_up` { method }, `signed_in` { method }, `browser_linked`,
  `app_linked`, `agent_token_created` { scopes, scope_count }, `connector_authorized` { client },
  `mcp_tool_called` { tool, ok, ms, via: agent|oauth }, `mod_saved` { domain }, `dictation_used`
  { seconds, language, reason }, `security_alert_sent` { kind: new_ip|browser_linked|app_linked|token_reused },
  `account_deleted` (clears `email`). BeeDazzle AI (server/src/ai.js): `ai_request` { model, via: credits|own_key,
  ok, error_code (cut_off, closed, refused, busy, upstream, own_key, or null), cost_usd } when a request settles,
  `ai_credits_granted` { n, usd } once the grant is kept, `ai_out_of_credits` { model, reason: out_of_credits|no_credits }
  on each refusal, `ai_key_added` / `ai_key_removed` { provider }. Paid plans (server/src/billing.js): `checkout_started`
  { kind: plan|credits, id }, `plan_started` / `plan_changed` / `plan_ended` { plan, status }, `payment_failed` { usd },
  `credits_bought` { pack, usd }, `credits_refunded` { usd }, `credits_disputed` { usd }, `credits_restored` { usd }.
  The mod hub (hub.js), each with `target` (`site`|`app`): `mod_published` { runs_code, from: draft|dashboard|scratch, public },
  `mod_version_published` { version, from }, `suggestion_opened` { files }, `suggestion_accepted` { version, merged },
  `mod_remixed`, `mod_starred`, `mod_installed` { version, latest, own, via: website|extension|app|app_queue }, `mod_reported` { reason },
  `mod_share_started` { from: extension|app, update } (drafts made with a token), `handle_changed`. Never names, handles or code.
  Agent servers (servers.js): `server_created` { kind, size, via: agent|dashboard }, `server_started` { via: agent|you|https|ssh,
  kind, size }, `server_deleted` { reason, kind }. Never names, commands or addresses.
- **From other server code:** `import { capture } from './analytics.js'; capture(user.id, 'event_name', { small: 'props' }, { set, setOnce })`.
  It returns at once (batched in the background), and does nothing without `POSTHOG_KEY`, under `node --test`,
  or for an account with `share_analytics` off.
- **Opt-out:** the server checks `users.share_analytics` on every capture. The website opts out when `/api/me`
  says `share_analytics: false`. Clients that know the account (the extension, the app) should do the same.

## BeeDazzle AI (extension and app)
Claude and OpenAI models for signed-in people with no key of their own, paid by BeeDazzle through Amazon Bedrock (us-east-1, US cross-region inference profiles). Two endpoints speak the formats existing clients already speak, so a client swaps only its base URL and key:

| Format | Endpoint | Base URL for an SDK | Models |
|---|---|---|---|
| Anthropic Messages | `POST /v1/ai/anthropic/v1/messages` (also with `?beta=true`) | `https://api.beedazzle.app/v1/ai/anthropic` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` |
| OpenAI Chat Completions | `POST /v1/ai/openai/v1/chat/completions` | `https://api.beedazzle.app/v1/ai/openai/v1` | `gpt-6.3-astra`, `gpt-6.2-sol` |

Auth: a browser token (`bd_browser_…`) or desktop token (`bd_desktop_…`) as `Authorization: Bearer …` or `x-api-key: …` (what the Anthropic SDK sends). Agent and OAuth tokens get 403 `not_allowed`. `GET /v1/ai/anthropic/v1/models` and `GET /v1/ai/openai/v1/models` list the models in each format. CORS is open (no cookies); a preflight gets back the headers it asked for.

- **Anthropic Messages**: streaming SSE (`"stream": true`) or a whole message; tools (`tool_use` / `tool_result`), images and documents, `thinking`, `output_config` (effort, structured output), top-level and per-block `cache_control`, `system`, `stop_sequences`, sampling. Claude runs on Bedrock through InvokeModel(WithResponseStream) in Anthropic's own request format, so events are Anthropic's, unchanged except that `message.model` is the id above and Bedrock's own metrics are removed. Dropped: `fallbacks` and the server-side-fallback beta (Bedrock has no server-side fallback), `speed`, `metadata`, `mcp_servers`, `container`, `context_management`. Kept betas (header `anthropic-beta` or body `betas`): `interleaved-thinking-*`, `fine-grained-tool-streaming-*`, `thinking-*`, `mid-conversation-*`, `structured-outputs-*`, `task-budgets-*`, `token-efficient-tools-*`. Only your own tools (no `type`, or `custom`): server tools such as web search are refused with 400.
- **Chat Completions**: streaming (`chat.completion.chunk` lines, then `data: [DONE]`) or a whole `chat.completion`; `messages` (system/developer, user text and `image_url` as base64 `data:` URLs, assistant `tool_calls`, `tool` results), function `tools`, `tool_choice`, `max_tokens` / `max_completion_tokens` (32,000 when not given), `temperature`, `top_p`, `stop`, `stream_options.include_usage`. Translated to Bedrock's Converse(Stream); `n` must be 1.
- `GET /v1/ai/balance` →
  ```
  { available: bool,              // the server has Bedrock set up
    used_usd, requests,           // all-time cost and count of this account's requests (own keys at list price)
    credits: { granted: bool, grant_usd, used_usd, reserved_usd, left_usd, granted_at: ms | null, spots_left },
    keys: { anthropic: { last4, added_at } | null, openai: { last4, added_at } | null },
    models: [ { id, label, provider: "anthropic"|"openai", via: "credits"|"own_key", price: { input, output, cache_read, cache_write } } ],
    prices_as_of: "YYYY-MM-DD" }
  ```
  `reserved_usd` is held by requests running now; `spots_left` is how many accounts can still get free credits.

**Credits.** (Paid plans add monthly and prepaid credits after these: "Plans, pricing and paying" above.) The first time an account uses BeeDazzle AI (a request that would be paid from credits) while fewer than `FREE_CREDIT_ACCOUNTS` (100) accounts have, it gets `FREE_CREDIT_USD` ($10), shared between every model. Grants are numbered; the count is exact however many first requests arrive at once, deleting an account doesn't free its place, and the same email signing up again gets its old grant back. Each request first holds the most it can cost (the prompt at about one token per two bytes, 5,000 tokens an image, priced at the dearest input rate, plus all of `max_tokens`), and is settled with Bedrock's token counts when it ends; held money counts as spent until then. When the worst case doesn't fit, `max_tokens` is lowered to what's left, but never below 4,096; below that the request is refused. Prices are the table in server/src/ai-models.js (dated). A stream cut off before its token counts is charged for what was sent, estimated.

**Your own key.** With an Anthropic or OpenAI key added on the dashboard, that provider's models go to Anthropic's or OpenAI's API with the key (same request, same answer format) and never touch the credits; the other provider's models still use credits.

**Limits and refusals** (in the endpoint's format: Anthropic `{ type: "error", error: { type: code, message } }`, OpenAI `{ error: { message, type: code, code } }`, balance `{ error, code }`):

| Status | code | When |
|---|---|---|
| 401 | `unauthorized` | no token, or a wrong or revoked one (after 30 wrong tries from one IP address in 10 minutes: 429) |
| 403 | `not_allowed` | an agent or OAuth token |
| 400 | `invalid_request_error` | a bad body, an unknown model, a server tool, or Bedrock/the provider found the request invalid (its message) |
| 400 | `own_key_rejected` / `own_key_unreadable` | the provider refused the key added on the dashboard / it can't be unsealed (add it again) |
| 402 | `no_credits` | no free credits (all given out) and no monthly or prepaid credits: buy some, or add your own key |
| 402 | `out_of_credits` | the credits are used up, or can't cover this request even with 4,096 output tokens (the message says how much is left) |
| 429 | `rate_limited` | more than 30 requests a minute per account |
| 429 | `too_many_streams` | 3 requests already running for this account |
| 429 | `upstream_busy` | Bedrock (or the provider, with your key) is throttling |
| 502 | `upstream_error` | Bedrock or the provider failed |
| 503 | `not_configured` | the server has no AWS keys (requests with your own key still work) |
| 503 | `daily_limit` | every account's free-credit spending today (UTC) reached `AI_DAILY_LIMIT_USD` ($150), and the account has no monthly or prepaid credits to pay with instead |

With paid plans on (docs/API.md "Plans, pricing and paying"), `no_credits`, `out_of_credits` and `daily_limit` also say where to buy
credits, and carry `upgrade_url: "https://beedazzle.app/pricing"` next to `message` (Anthropic and OpenAI shapes) or `error` (balance).
Credits are spent free first, then the plan's monthly credits, then prepaid ones; holds and refusals count all three.

A failure mid-stream arrives as an SSE `event: error` (Anthropic) or a `data: {"error": …}` chunk (OpenAI). Deploy: the lines in /etc/beedazzle/env are in docs/SECURITY.md; `BEDROCK_URL`, `ANTHROPIC_URL` and `OPENAI_URL` point at stand-ins, in development only.

## The mod hub in the BeeDazzle app (Linux and Windows)
The app uses the hub's endpoints under `https://api.beedazzle.app/v1/hub/` (the "Mod hub" section is their contract) with its
desktop token where one is needed. Its client is desktop/host/hub.mjs; the companion side (every OS) is desktop/hub.mjs.

- **App mods.** `kind: "app"`, `app`: `discord`, `notion`, or the slug of the app's display name (`spotify`,
  `visual-studio-code`): the same app has different local ids on Linux and Windows, never a different name. The files the
  app installs are `style.css` and/or `script.js` (an app changed through its web frontend) or `native.js` alone (a Windows
  app changed while it runs, injection.mjs), 100 KB each; `mod.json`, a README and other files stay on the hub.
- **Install from the website.** "Send to my BeeDazzle app" queues the version for the account. The app polls
  `GET queue` every 20 s while signed in, and the page also opens
  `beedazzle://install?mod=<handle>/<slug>&version=<n>&sha=<sha>&queue=<inq_…>` (sha and queue optional) so the app comes up
  at once. The Linux installer registers the scheme in its menu entry (`MimeType=x-scheme-handler/beedazzle`, `xdg-mime`), the
  Windows installer and the app under `HKCU\Software\Classes\beedazzle`. A second start hands the link to the running copy.
  A link only names a version: the app fetches `GET mods/:handle/:slug` and `GET mods/:handle/:slug/versions/:n`, checks
  that sha256 of the files (sorted `[path, text]` pairs) is the version's `sha` and the link's or the queue entry's, and works
  out the app here (by `app`, then by name). The same version from the queue and a link is one confirm.
- **The confirm** shows the mod, its author, version and license, the app it changes, whether it runs code ("Code can read
  what Discord shows and act as you") or only changes the look, and every file's code. Nothing changes until Install. Then
  the companion saves exactly those files as a change (applied now if the app is connected, else at its next start; a Windows
  app's native change through its live session or into its saved set), `POST mods/:handle/:slug/installs { version }` counts
  it, and `POST queue/:id/done { installed: true }` settles the queue entry (`false` for Not now). An app that isn't turned on
  in BeeDazzle yet must be turned on first; a mod for websites, an app that isn't here, a web mod for a native app (or the
  reverse) and files that don't match their sha are shown with why, and can't be installed.
- **Updates.** Every 6 hours `GET check?ids=rep_…` (by id: handles can change). A newer `head` shows "Update to version n"
  on the change; the update uses the same confirm, with what changes in each file, and replaces that change (one Undo step
  brings the old version back). Nothing updates by itself. `status: "removed"` turns the change off once and says why in
  its chat.
- **Share publicly** (signed in only; signed out the window offers "Sign in to share"): `POST drafts { kind: "app", name,
  description, app, app_name, files: { "mod.json", "style.css"|"script.js"|"native.js" }, source_id: <change id>, repo_id?: <own
  mod, to add a version> }` with the desktop token, then the returned `url` opens in the browser, where the person checks and
  publishes it. The app polls `GET drafts/:id` every 5 s for up to an hour; once `published`, the change shows "Shared"
  with its page, and later edits offer "Share your edits" (a new version of the same mod). Changes with a picture
  background can't be shared yet.
- **Browse mods for <app>** opens `https://beedazzle.app/mods?app=<key>` (`?kind=app` from the home page).
- Companion protocol (shell → companion, answered by `request-result` with a `value`): `hub-files { target, id }` →
  `{ name, description, files, native, link? }`; `hub-install { target, mod: { id, handle, slug, version, name, description },
  files }` → `{ id }`; `hub-shared { target, id, mod }`. The companion reports `hub-links { links: { <app>: { <change id>: { id,
  handle, slug, version, own, edited } } } }` when they change (checked with its 2 s app poll).

## Agent servers (server/src/servers.js)
Small Linux servers BeeDazzle runs for a person's agents, billed by running time; the design, costs and threats are
in [AGENT-SERVERS.md](AGENT-SERVERS.md). Everything here exists only while `SERVERS_PROVIDER` is set on the server:
otherwise `GET /api/servers` answers `{ enabled: false, servers: [] }`, the other routes 404 `servers_off`, the tools
aren't listed and the `servers` permission doesn't exist. Ids: `srv_` (server), `key_` (SSH key), `sev_` (history),
`run_` (a stretch of running time), `srp_` (report).

**Server** (as the dashboard and the tools return it):
```
{ id, name, kind: "keep"|"ephemeral", size: "small"|"medium",
  state: "starting"|"running"|"stopping"|"stopped"|"failed"|"deleting",
  url: "https://<name>-<handle>.run.beedazzle.app" | null, port: number | null,   // set by server_expose
  service: { command } | null,
  created_at, started_at, stopped_at, last_active_at,
  idle_stop_at: ms | null,     // running: when it stops (keep) or is deleted (ephemeral) if nothing uses it
  expires_at: ms | null,       // ephemeral: deleted by then at the latest
  stop_reason: null | "idle"|"you"|"agent"|"hours"|"plan"|"admin"|"lifetime"|"interrupted"|"paused"|"error",
  error: string | null, hours: number,   // this period, to 4 decimals
  created_by: { type: "agent"|"oauth"|"web", name },
  taken_down: { at, reason } | null,   // the admin took it down: it can't start
  keys: [ { id, name, fingerprint: "SHA256:…", created_at, last_used_at } ] }
```

Website (cookie):
- `GET /api/servers` → `{ enabled, plan: { allowed, name, max, running, hours_per_month, overage, extra_hour_usd, sizes: [ { id, label,
  vcpus, memory_gb, disk_gb } ], kinds, idle_minutes, ephemeral_hours }, usage: { hours, hours_left: number | null
  (null with overage), period_start, period_end, by_server: [ { id, name, hours } ], by_size: { small: hours } },
  ssh: { host, port, user, max_keys }, servers: [Server] }`.
- `POST /api/servers { name, kind?, size? }` → `{ server }` (created and started). Errors: 403 `plan_no_servers`,
  `size_not_in_plan`, `taken_down`; 409 `too_many_servers`, `too_many_running`, `name_taken`; 400 `bad_name` (1-24
  lower-case letters, digits and dashes, starting with a letter), `bad_kind`, `bad_size`; 402 `out_of_hours`; 503
  `servers_paused`, `servers_busy`; 502 `start_failed` (the server is then `failed` with `error`).
- `POST /api/servers/:id/start` → `{ server }` (same errors); `POST /api/servers/:id/stop` → `{ server }` (an
  ephemeral server is deleted instead); `DELETE /api/servers/:id` → `{ ok }` (502 `delete_failed`: it stays
  `deleting` and the server tries again every minute).
- `POST /api/servers/:id/keys { name? }` → `{ key: { id, fingerprint, public_key, private_key }, ssh: { host, port,
  user, command } }`. The private key is in this answer only. A server has at most 10 keys; a new one past that
  revokes the oldest. `DELETE /api/servers/:id/keys/:key` → `{ server }`.
- `POST /api/servers/:id/expose { port: null }` → `{ server }`: takes it off the web (only agents put it on).
- `GET /api/servers/:id/events` → `{ events: [ { at, action, by: { type, id, name }, detail } ] }`, newest first (200):
  `server_created` { kind, size }, `server_started` { via: agent|you|https|ssh }, `server_stopped` { reason },
  `server_failed` { error }, `server_exec` { command (160 characters, secrets hidden), exit_code, ms, timed_out },
  `server_file` { path, bytes }, `server_service` { command }, `server_exposed` { port, url }, `server_key_created`
  { key, name, fingerprint, replaced }, `server_key_revoked` { key, name, fingerprint }, `server_deleted` { reason },
  `server_taken_down` { reason }.
- `POST /api/servers/report { url, reason: phishing|malware|spam|abuse|illegal|other, details? }` → `{ ok }`, signed
  in or not (10 an hour per IP address); 404 when the URL isn't a server's.
- The admin (the hub's admin account): `GET /api/servers/admin/reports` → `{ reports }` (open ones);
  `POST /api/servers/:id/takedown { reason, block_account? }` → `{ ok }`: off the web, keys revoked, stopped, the
  owner emailed; `block_account` bars the account from running servers (`users.servers_blocked_at`).
- `GET /api/me` adds `servers: bool` (show the Servers page: servers are on and the plan includes them, or the
  account has some).
- Activity log (kind `servers`): `server_created`, `server_deleted`, `server_exposed`, `server_key_created`,
  `server_key_revoked`, `server_taken_down`, with the server's name as the target.

Agents (MCP, permission `servers`; each answer is JSON text, errors are tool errors with the sentence above):
`server_list` → `{ servers, plan, usage, ssh }`; `server_create { name, kind?, size? }` → `{ server, next }`;
`server_exec { server, command, cwd?, timeout_seconds? (60, max 300), stdin? }` → `{ exit_code, stdout, stderr,
truncated, timed_out, ms }` (each output cut at 100 KB; exit code 124 or 137 when the time ran out);
`server_write_file { server, path, content, encoding?: utf8|base64, mode? }` → `{ path, bytes }` (1 MB at most;
relative paths are under /root); `server_service { server, command, cwd?, env? }` → `{ service }` (empty command
removes it); `server_logs { server, lines? }` → text; `server_expose { server, port }` → `{ url, port }` (0 takes it
off; not 22 or 3128); `server_ssh { server, name? }` → `{ host, port, user, private_key, fingerprint, command, note }`;
`server_start`, `server_stop`, `server_delete { server }`. `server` is the name or the id. Any of them on a stopped
server starts it first. 120 calls a minute per account.

Billing: `servers.usage(userId, from, to)` (server/src/servers.js) → `{ hours, by_server, by_size, from, to }` counts
running time from `server_runs`. Plans come from billing.js's `planLimits(userId)` (`servers: { max, hours_per_month,
sizes, extra_hour_usd } | null`, the period, `prepaid_left_usd`); each hour started past `hours_per_month` is paid
with `chargeServerHours(userId, 1, { ref: "servers:<user>:<period start>:<n>" })`, and the account's servers stop
when it can't be (`overage` in the plan answer: prepaid credits can pay the next hour).

The gateway on AWS (`SERVERS_PROVIDER=aws`) speaks the signed protocol in server/src/servers-runner.js both ways: the
API calls `SERVERS_RUNNER_URL` (`/v1/servers/:id/start|stop|exec|files|route|keys`, `/v1/servers`, `/v1/sync`,
`/v1/health`), and the gateway calls `https://api.beedazzle.app/v1/servers/runner/wake|activity|events`, each request
signed with HMAC-SHA256 under a key derived per direction from `SERVERS_RUNNER_SECRET` (headers `x-bd-time`,
`x-bd-nonce`, `x-bd-signature: v1=<hex>` over method, path and query, body hash, time and nonce; 60 s; nonces used
once). Unsigned or replayed: 401. Without the AWS provider these paths answer 404.

## Agent endpoint
- `POST /mcp` (MCP Streamable HTTP, JSON responses). Unauthenticated requests get 401 with `WWW-Authenticate: Bearer resource_metadata="https://api.beedazzle.app/.well-known/oauth-protected-resource"`.
- OAuth 2.1 for connectors: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `POST /oauth/register` (dynamic client registration), `GET /oauth/authorize` (PKCE S256 required; redirects to `https://beedazzle.app/oauth/consent?request=…`), `POST /oauth/token` (`authorization_code`, `refresh_token` with rotation). Access tokens last 1 hour, refresh tokens 30 days.
