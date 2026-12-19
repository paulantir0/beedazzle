# Security model

BeeDazzle gives AI agents real control of a real, signed-in browser. Everything below exists to
keep that control in the owner's hands, make every use of it visible, and make it quick to cut off.

## Who can do what

| Credential | Looks like | Stored as | Can |
|---|---|---|---|
| Dashboard session | `__Host-bd_session` cookie (so no subdomain can set it; HttpOnly, Secure, SameSite=Lax, 30 days) | SHA-256 hash | Use the dashboard: see activity, create and revoke tokens, approve browsers and connectors |
| Agent token | `bd_agent_` + 40 random characters | SHA-256 hash, shown once | Call the MCP tools its permissions allow |
| OAuth access token | `bd_oauth_…`, 1 hour | SHA-256 hash | Same, for connectors (Claude.ai, ChatGPT…) |
| OAuth refresh token | `bd_refresh_…`, 30 days, single use | SHA-256 hash | Get a new access token; reusing an old one revokes the whole grant and emails the owner |
| Browser token | `bd_browser_…` | SHA-256 hash | Connect one linked extension to the relay, use BeeDazzle AI, and read its account's id (`/v1/me`, for usage analytics); can't call tools |
| Desktop token | `bd_desktop_…` | SHA-256 hash, shown once | Open dictation streams and use BeeDazzle AI, for the BeeDazzle app on one computer or one extension's panel, read its account's id (`/v1/me`), and use the mod hub's install queue, install counts and drafts (see "Mods from the hub in the BeeDazzle app"); nothing else |

Tokens are 40 base62 characters from the OS random generator (rejection-sampled, so unbiased).
Agent tokens carry permissions: `read`, `act`, `mods`, `code` (run JavaScript, raw DevTools
commands), `network` (network and console logs), `sensitive` (cookies) and, only while agent servers are on,
`servers` (create and use servers BeeDazzle runs; tokens made before servers were on don't have it). An agent sees only the
tools its token allows, and every call is checked on the server before it reaches the browser.

## Signing in
- Email: a 6-digit code and a one-time link in the same message, both stored hashed, valid
  for 15 minutes, usable once (consumed atomically). Five wrong codes burn the code.
- Continue with Google: the server runs the authorization code flow with PKCE and a nonce, and the
  browser never holds a Google token. The state is single use, expires after 10 minutes, and must
  match an HttpOnly cookie set for that browser, so nobody can finish a sign-in in someone else's
  browser. Only an email Google has verified signs in, to the account with that address; with
  sign-ups closed it never creates one. Google gives us the email address and nothing else
  (`scope=openid email`). The client secret lives only in /etc/beedazzle/env.
- The link is verified by a POST from the page, so email scanners that prefetch links can't use it up.
- Rate limits per IP address, per email and globally. The start endpoint never reveals whether an
  account exists.

## Browser linking
The extension starts a device flow; the owner approves the code while signed in on
beedazzle.app, and sees the browser's name and the IP address it asked from. The browser token is
handed out once. Linking a browser emails the owner. Unlinking it from the dashboard closes its
connection immediately, and the extension forgets the token.

## Sign-ins of the BeeDazzle app and the extension's panel (desktop tokens)
The BeeDazzle app on Linux and Windows, and the extension's panel ("Sign in"), sign
in with the same device flow as `client: "desktop"`. The approval page says what is signing in, shows its name ("BeeDazzle on Linux", "BeeDazzle extension in Chrome on Linux")
and the IP address it asked from, and says what it gets: the account's changes, which it can add, edit and delete, dictation, BeeDazzle AI, and installing mods picked on beedazzle.app/mods. The poll hands out a desktop
token once, the owner gets an email like for a browser, and it then shows under Security, Signed in on your computers,
with a Sign out button. The panel's desktop token is separate from the extension's browser token.
- A desktop token's permission is `dictation`, plus BeeDazzle AI and syncing changes (both below), which take
  browser and desktop tokens. The MCP endpoint, the browser relay and the website API all refuse it, and the
  dictation endpoint refuses every other kind of token, before the WebSocket upgrade. Besides those
  it can only ask `/v1/me` for its account's id and analytics choice (usage analytics, below). The mod hub's app endpoints (below) also take it, for three things that
  can't publish or change anything public: handing over a draft, counting an install, and reading
  and closing the installs its account queued on beedazzle.app.
- The Deepgram key lives only on the server, as `DEEPGRAM_API_KEY` in /etc/beedazzle/env. Clients
  stream audio to BeeDazzle, which opens Deepgram with the key and relays; clients never see it.
  Without a key the endpoint answers 503.
- Limits: one open stream per account, 10 minutes per stream, 120 minutes per account per UTC day
  (the larger of wall-clock time and the audio duration Deepgram reports), closed after 15 seconds
  without audio or a KeepAlive, frames up to 128 KiB, audio no faster than about real time, and
  rate limits on new streams per token and per IP address. The numbers are in `LIMITS` in
  server/src/config.js.
- Audio and transcripts pass through memory only: they are never logged or stored. The activity log
  records `dictation.start` (language) and `dictation.end` (seconds, why it ended); the server keeps
  seconds used per day for the limit.
- Signing it out, or disconnecting everything, kills its token and closes an open stream at once.
- A page's WebSocket can't carry the token in a header, so the panel trades it for a ticket
  (`POST /v1/dictation/ticket`, same checks) and puts the ticket in the WebSocket URL. A ticket is
  random (40 base62 characters), opens one stream, expires after 60 seconds, is replaced by the
  token's next ticket, lives only in memory and is dropped when its sign-in is signed out. So the URL
  that proxies may log never holds the token itself.

## Syncing changes
Every browser signed in to an account keeps the same changes to websites (server/src/sync.js, extension/sync.js;
the contract is in docs/API.md).
- What it means for a stolen sign-in: whoever holds a desktop or browser token can add a change whose JavaScript runs
  on websites in all of that account's browsers. The approval page, the new sign-in email and the new-IP-address email
  exist for this; signing it out in Security, or "Disconnect everything", ends it at once. Every synced save and delete
  is in the activity log with the sign-in and IP address it came from.
- Agent and OAuth tokens are refused here. They change pages through the tools, under the permissions their owner gave.
- One account never sees another's: every query is by the token's own account. A browser that signs in to a second
  account sends its changes there too, and drops what it remembered about the first (so nothing is deleted by mistake).
- The server stores a change's code and hands it back as it was; it never runs it. The browser checks ids, match
  patterns and types again before saving, and runs it only through chrome.userScripts, like any other change:
  JavaScript still needs Allow User Scripts on that computer.
- A change arriving from another computer never reloads a page.
- Mods taken down from the hub arrive switched off and stay off.

## BeeDazzle AI (paid models, credits and own keys)
Signed-in people can use Claude and OpenAI models without a key of their own. BeeDazzle pays for
them through Amazon Bedrock with its own AWS account, never anyone's personal Anthropic or OpenAI
account. server/src/ai.js; the contract is in docs/API.md.
- Who can spend: the endpoints (`/v1/ai/*`) take only browser and desktop tokens, the extension and
  the app that the owner linked or signed in themselves. Agent and OAuth tokens are refused (403), so
  a leaked agent token can't spend credits. Unlinking the browser, signing out the app or the panel, or "Disconnect
  everything" stops it at once.
- The AWS keys (an IAM user allowed only `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`
  on the offered models: ops/ai/iam-policy.json) live only in /etc/beedazzle/env and sign each request
  with SigV4 on the server; clients never see them.
- Spending is bounded four ways: each account's grant (`FREE_CREDIT_USD`, $10) for the first
  `FREE_CREDIT_ACCOUNTS` (100) accounts, counted exactly in one SQLite transaction and never handed
  out twice to the same email (a grant outlives its account as a SHA-256 hash of the email, so
  deleting and recreating an account can't refill it); a hold on the worst-case cost of every
  request before it starts, so requests running at once can't overspend; a ceiling on all accounts'
  free-credit spending per UTC day (`AI_DAILY_LIMIT_USD`, $150); and per account, 30 requests a
  minute and 3 at once. Only the account's own tools are allowed (no server tools such as web search,
  whose cost the token counts wouldn't show), one answer per request, and fields that change price
  (fast mode, server-side fallbacks, compaction) are dropped.
- Abuse: the grant is tied to an account, and an account needs a verified email (or Google); new
  sign-ups can be closed with `SIGNUPS=closed`, and `FREE_CREDIT_ACCOUNTS` caps the total given away
  at $1,000 by default. To stop BeeDazzle AI on credits at once, set `AI_DAILY_LIMIT_USD=0` (or remove the AWS
  keys) and restart: requests with people's own keys keep working.
- Prompts and answers are never logged: the ledger (`ai_usage`) keeps the model, token counts, cost,
  time and whether it finished, for 400 days, and Bedrock's error messages are logged as a status and a
  type only. Bedrock doesn't store prompts or answers or use them for training; keep its model
  invocation logging off in the AWS account.

### Chat history (ai-chats.js)
- The text of every chat that goes through BeeDazzle AI (on credits, or with an own key saved on the
  dashboard) is kept in `ai_chats` so its owner can read it on the Usage page, until they delete that
  chat, all of them (`DELETE /api/ai/chats`), or the account (the rows cascade from `users`). Chats with
  a key kept only in the extension, and the BeeDazzle app's chats, never reach the server.
- Kept: the person's messages with what the extension sent along (page address, title and outline,
  the site's saved changes), the answers, tool calls and what the tools returned, which can quote the
  page: it is the person's own chat. Not kept: pictures and files (a placeholder stands in), model
  thinking, the system prompt and tool definitions, and nothing from the request's headers, so never a
  token or a key. A chat is capped at 1 MB (`LIMITS.aiChatBytes`), dropping the oldest tool answers
  first, then what was sent along with the oldest messages, then the oldest messages.
- The extension sends no chat id, so the server groups requests by their messages: each message is
  hashed over the ones before it (the first one with the account id and the system prompt), and a
  request that continues a chat's last request, or shares its first two messages, joins that chat.
  The hashes are per account, so requests can only ever join their own account's chats.
- Owner-only: every read and delete is `WHERE user_id = ?` with the signed-in account, and anyone
  else's chat id answers 404 like a deleted one. Reads are limited to 120 a minute per account; deletes
  go through the website's Origin check and write limit. Deleting is in the activity log
  (`ai_chat_deleted` with the request count, `ai_chats_deleted` with how many), never with the chat's
  title, site or words. Deleting a chat keeps its requests in the ledger (without the chat), so credits
  and usage still add up. Daily backups that still hold a deleted chat are gone within `BACKUP_KEEP`
  (14) days.
- Usage analytics never carry a chat's text (below): the Usage page marks chat titles, sites and the
  opened chat `ph-no-capture`, so replays show empty boxes there and clicks carry no chat words.

### Own keys
- Someone can add an Anthropic and/or OpenAI key on the dashboard (Usage). It is checked with a free
  call to the provider (its model list) before it is kept, and then that provider's models go to the
  provider's own API with the key, billed to them, instead of the credits.
- Keys are sealed with AES-256-GCM under `AI_KEYS_SECRET` (32 random bytes, base64, only in
  /etc/beedazzle/env), with a fresh random IV each time and the account id and provider as
  additional authenticated data, so a sealed key can't be moved to another account or provider. The
  database alone (or a backup) doesn't reveal them. They are never sent back: the dashboard and the
  extension see the provider, the last four characters and the date. Adding and removing a key are
  in the activity log (`ai_key_added`, `ai_key_removed`, with the last four characters); the key
  itself is never logged. Removing it deletes the sealed copy; deleting the account deletes them all.
- Rotating `AI_KEYS_SECRET` makes stored keys unreadable: requests then say to add the key again.

Deploy (ops/ai/README.md has the IAM policy and a smoke test): add to /etc/beedazzle/env, then restart
beedazzle.service:
```
AWS_ACCESS_KEY_ID=AKIA…
AWS_SECRET_ACCESS_KEY=…
AWS_REGION=us-east-1
AI_KEYS_SECRET=…            # openssl rand -base64 32
FREE_CREDIT_USD=10
FREE_CREDIT_ACCOUNTS=100
AI_DAILY_LIMIT_USD=150
```

## Payments (paid plans and prepaid credits)
People pay through Stripe (server/src/billing.js, server/src/stripe.js; the contract is in docs/API.md "Plans,
pricing and paying"; setting it up is ops/stripe/README.md).
- No card data on our servers: people type their card into Stripe's own pages (Checkout to buy, the customer
  portal to change plans, cancel or change the card), never into beedazzle.app or the extension. The database
  keeps only Stripe's ids (customer, subscription, invoice, checkout session, payment intent), the plan, its status
  and billing period, and amounts and dates. BeeDazzle sends Stripe the account's email and id when it makes the
  customer, so receipts reach the person. The website's CSP needs no change: it only links to Stripe's pages.
- Who can buy: the routes are the dashboard's (session cookie, Origin checked, 20 checkouts an hour), and each
  account has one Stripe customer, made with an idempotency key on its account id, so the checkout, the portal and
  every webhook belong to that account. The portal opens only the signed-in account's own customer.
- The webhook (`POST https://api.beedazzle.app/v1/stripe/webhook`) believes nothing it can't check. Each delivery's
  `Stripe-Signature` must carry an HMAC-SHA256 of `<t>.<raw body>` under `STRIPE_WEBHOOK_SECRET` (two secrets,
  comma-separated, while one is rolled), compared in constant time against every `v1` signature, and `t` must be
  within five minutes of now, so a captured delivery can't be played again later. Anything else is 400 and is
  logged as a reason only. A test-mode event can't change a live server (or the other way round).
- Each event is handled once: its id goes into `stripe_events` in the same transaction as what it changes, so a
  delivery that arrives twice, even at the same moment, changes the account once. Every handler is also safe to
  run again on its own (Stripe's dashboard can resend an old event): credits are added once per checkout session,
  a refund takes back only what the refund total adds, and plans are saved from the subscription as Stripe has it
  now (fetched for each event), so events that arrive out of order can't leave a stale plan. A webhook that fails
  answers 500 and records nothing; Stripe tries again for three days.
- Plans give their monthly credits and agent servers only while the subscription is `active` or `trialing`: a
  failed payment (`past_due`, `unpaid`) pauses them until it's paid. Deleting an account cancels its plan at Stripe
  first; if Stripe can't be reached the account stays, so no one is billed for an account that is gone.
- The secret key and the webhook secret live only in /etc/beedazzle/env and are never logged; Stripe's failures are
  logged as a status, a type and a code. ops/stripe/setup-stripe.mjs takes the key only from its environment and
  writes the server's lines to a 0600 file instead of printing them. Test-mode keys switch billing on only in
  development, or on the production server with `STRIPE_TEST_MODE=1` (test cards would otherwise buy real AI).
- Spending stays bounded as before (holds on the worst case, per-account rate limits); paid credits are spent only
  after the free ones, and the free credits' daily ceiling (`AI_DAILY_LIMIT_USD`) doesn't stop paid credits.

Deploy: ops/stripe/README.md (test mode first, then live). The lines in /etc/beedazzle/env:
```
STRIPE_SECRET_KEY=sk_live_…           # or a restricted rk_live_ key (permissions in ops/stripe/README.md)
STRIPE_WEBHOOK_SECRET=whsec_…
STRIPE_PRICE_PLUS=price_…              # one per plan and pack in server/src/plans.js
STRIPE_PRICE_PRO=price_…
STRIPE_PRICE_CREDITS_10=price_…
STRIPE_PRICE_CREDITS_25=price_…
STRIPE_PRICE_CREDITS_50=price_…
STRIPE_PORTAL_CONFIGURATION=bpc_…
```

## OAuth for connectors
OAuth 2.1 with dynamic client registration and PKCE (S256 only). Every client is public; redirect
URIs must be https, or http on localhost. Consent happens on beedazzle.app with the client's name,
its redirect host and the permissions in plain words.

## Seeing everything
- Every sign-in, failed code, token, session, link, connector approval, saved or deleted change and tool
  call is written to the activity log with the IP address, the client and the actor. Tool calls record
  the tool, the site it ran on and how long it took, never the arguments (which can hold secrets).
- Every IP address an account is used from is tracked (per IPv4 address, per IPv6 /64), with which
  sessions, tokens and browsers used it.
- The first time a token, session or browser is used from a new IP address, the owner gets an email
  with the IP address, what was used and how to end it, and a link to Security. IP addresses can be marked
  as known.
- The dashboard keeps all of it on one page, Security: sessions, browsers, computers signed in,
  agents and connectors, the IP addresses they came from (with "Mark as known"), the email alert
  switches, and Disconnect everything. The sidebar's Security item carries a badge with the number of
  IP addresses not marked as known, and the page opens with a note pointing to them.

## Cutting it off
Sign out one session or every other session, revoke an agent token, disconnect a connector, unlink a
browser, sign out the app or the panel on a computer, or press "Disconnect everything" (revokes every agent token and
connector, unlinks every browser and signs out every app and panel).

## Usage analytics (PostHog)
Product analytics go to PostHog (US Cloud) under the project's public, write-only token: it can send
events and read nothing. The privacy policy (web/src/pages/Privacy.tsx, "Usage analytics") says the
same in plain words.
- Everything goes through `https://beedazzle.app/ph` (Caddy, ops/deploy/Caddyfile): `/ph/static/*` and
  `/ph/array/*` to us-assets.i.posthog.com, the rest to us.i.posthog.com, with the Host rewritten. Caddy
  strips our cookies (so `__Host-bd_session` never reaches PostHog), any `Authorization` that isn't a
  `Bearer phc_…` project key, and PostHog's `Set-Cookie`. It passes the visitor's IP address as
  X-Forwarded-For, which PostHog turns into a rough location. Because it is first-party, the site's
  CSP stays `script-src 'self'`; it adds only `connect-src`/`img-src https://us.posthog.com` for
  PostHog's toolbar and `worker-src 'self' blob: data:` for replay.
- The website and dashboard (web/src/lib/analytics.ts) record pageviews and pageleaves (on every route
  change), clicks (autocapture, heatmaps, dead clicks), web vitals, uncaught errors and session replays.
  Every input is masked in replays; every text node and attribute passes through web/src/lib/scrub.ts,
  which turns email addresses, IPv4 and IPv6 addresses, BeeDazzle tokens (any `bd_…_`), other providers'
  API keys (Anthropic, OpenAI, OpenRouter, Google, GitHub, Slack), 6-digit sign-in codes and link codes
  into asterisks; elements marked `ph-no-capture` (a new token's secret and config snippets, the setup
  prompt, the code of a change, BeeDazzle AI chats on the Usage page) are recorded as empty boxes. Every event, replay console and network entries included,
  goes through the same scrubber before it is sent, and the `token`, `email`, `code`, `state` and
  `request` URL parameters are replaced. Network bodies and headers are never recorded. The one personal
  value sent on purpose is a signed-in account's email, as a person property.
- Signed in, the person is the account id (`usr_…`), with `email`, `signed_up_at` and
  `last_sign_in_method`: identified by the dashboard, and on public pages by the website's one `/api/me`
  check per page load (lib/session.ts), which also applies the account's opt-out. Signing out calls
  `reset()`.
- The server (server/src/analytics.js) sends a short list of events (`signed_up`, `signed_in`,
  `browser_linked`, `app_linked`, `agent_token_created`, `connector_authorized`, `mcp_tool_called`,
  `mod_saved`, `dictation_used`, `security_alert_sent`, `account_deleted`, and for BeeDazzle AI `ai_request`,
  `ai_credits_granted`, `ai_out_of_credits`, `ai_key_added`, `ai_key_removed`, for agent servers
  `server_created`, `server_started`, `server_deleted` (kind, size, what woke it, never a name or command), and the mod hub's
  events (`mod_published`, `mod_installed`…), which carry a mod's kind and version numbers, never its name, author
  or code) straight to
  us.i.posthog.com/batch/ in the background: batched, a 3 s timeout, never on a request's path, dropped
  on failure. Props are small facts only: a tool call is its name, whether it worked and how long it
  took, never its arguments or result; a saved change is its domain; a BeeDazzle AI request is its model,
  whether it worked and its cost, never the prompt or the answer; an own key is its provider only. `$geoip_disable` keeps the server's
  own IP address from becoming the person's location. Off when `POSTHOG_KEY` is unset and under tests.
- The extension and the app send their own usage events through the same `/ph` path, under the same
  rules (see their code and store/LISTING.md).
- Never sent, by anything: page content, what agents read or do on a page, prompts and chats, the code of changes,
  passwords, sign-in codes, tokens and API keys, dictation audio and transcripts.
- Opting out: Settings, **Share usage analytics** (`users.share_analytics`, on by default). Off, the
  server sends one last `$set` that clears the email on the PostHog person and then nothing for that
  account, and the website opts out of capturing on every browser where the account signs in (it
  remembers the choice in localStorage `bd-analytics`, so the browser stays quiet after signing out).
  Visitors whose browser sends Do Not Track or Global Privacy Control load no analytics while signed
  out; signed in, the account's switch decides. Deleting the account sends `account_deleted` with
  `email: null` first.

## The server
- Caddy terminates TLS (automatic certificates), sets HSTS and security headers, a strict CSP on
  the website, and passes the client's IP address in a header the API trusts only from Caddy.
- The API runs as an unprivileged system user under systemd sandboxing (read-only filesystem except
  its data, no new privileges, no capabilities, memory and task limits) and listens on 127.0.0.1.
- Cookie requests that change state must come from the website's origin; agent, extension and
  BeeDazzle app endpoints never use cookies.
- Third-party keys (Resend, Deepgram, Google, AWS for Bedrock) and the secret that seals people's own AI
  keys live only in /etc/beedazzle/env on the server. `POSTHOG_KEY` is there too, though it is PostHog's
  public, write-only project token (the website carries the same one).
- SQLite in WAL mode with daily `VACUUM INTO` snapshots kept for 14 days, plus daily server snapshots.
- SSH is key-only and open only to the operator's IP address; unattended security updates are on.

## Agent servers
Linux servers BeeDazzle runs for a person's agents (server/src/servers.js; the design, the AWS shape and the threat
table are in [AGENT-SERVERS.md](AGENT-SERVERS.md)). Off unless `SERVERS_PROVIDER` is set, and then only for accounts
whose plan includes servers.
- **Who can use one:** its owner's agents with the `servers` permission, the owner on the dashboard, and whoever holds
  one of its SSH keys. Everyone else gets "no server" (404), whether it exists or not.
- **Isolation:** on AWS each running server is its own Fargate task (a Firecracker microVM) with no AWS credentials,
  no public address and a security group that admits only the gateway; its only way out is the gateway's NAT, which
  drops private, link-local (including 169.254.169.254), CGNAT, multicast and reserved ranges and mail ports, and
  rate-limits new connections. Locally (Docker) each server is a container on its own internal network that has no
  address on the host, with capabilities dropped and CPU, memory, process and file limits; its only way out is the
  edge's proxy, which checks every address after resolving it (server/src/servers-net.js).
- **Files:** only `/root` is kept while a server is stopped, as one S3 object per server reached through presigned URLs
  the gateway makes for that server only. No file system is shared between servers.
- **SSH:** a key is made on request (ed25519; the private key is in that one answer and never stored), its public half
  goes to the gateway's sshd with `restrict` and a forced command that opens only its own server; what the client asks
  to run is passed to the server's shell as one string. Revoking a key or deleting the server removes it at once.
- **The gateway** holds the only AWS identity that can start tasks or reach snapshots (its instance role, least
  privilege: ops/servers/iam/). The API and the gateway sign every request to each other with HMAC-SHA256 under
  `SERVERS_RUNNER_SECRET` (a key per direction, 60 s, one-time nonces); the gateway's API port admits only the API
  server's address.
- **Seen:** creating, deleting, exposing, keys and takedowns go in the activity log; each server keeps its own history
  (what woke it, why it stopped, commands with anything that looks like a secret hidden, files written, the service).
- **Abuse:** reports at `POST /api/servers/report`; the admin takes a server down (off the web, keys revoked, stopped,
  the owner emailed) and can bar an account from servers. Hours, servers running at once, `SERVERS_MAX_RUNNING` across
  everyone, and AWS Budgets alarms bound the cost; `SERVERS_PAUSED=1` stops every server at once.
- **Same site as the dashboard:** servers live under `run.beedazzle.app`. The sign-in cookies have the `__Host-` prefix, so a
  page there can't set one for beedazzle.app, and the `Origin` check refuses its requests. A domain of their own would also
  keep a blocklisted server from hurting beedazzle.app's name (AGENT-SERVERS.md).

## The mod hub (public mods)
People share mods at beedazzle.app/mods, and other people install them: someone else's code then runs in
your browser on the sites it names, or in your desktop app. Everything here is about keeping that a
choice made with the code in front of you.

What can go wrong, and what stops it:
- **A malicious mod** (steals what you type, sends pages elsewhere). Nothing installs without a confirm
  that shows the exact code and where it runs. For site mods that confirm is the extension's own window,
  not the website: the website can only ask the extension to offer a mod (by handle, slug and version), the
  extension fetches that version from the API itself, checks its sha256 against the one the website showed
  and shows it. A page on beedazzle.app (even one with an XSS bug) can't install anything silently, and
  no other site can talk to the extension at all (`externally_connectable` lists only https://beedazzle.app).
  Mods with JavaScript say in plain words that they run code on those sites; `<all_urls>` is spelled out
  as "every website". The app does the same for app mods, with its own confirm.
- **A mod that turns malicious later.** Installs are pinned to a version and its sha; updates are offered
  ("version 4 is out"), never applied. Taking a mod down (below) turns installed copies off: the extension
  and the app check installed mods by id about once an hour, and a `removed` answer disables the mod
  and says why.
- **Abuse of the hub itself.** Report button on every mod (signed in, rate limited) emails the admin;
  the admin (one account, picked by the hash of its id like the private traffic view) takes mods down
  or restores them from the dashboard, and the author is emailed. Authors can make a mod private or delete it.
- **Script injection through mod content.** Names, descriptions, suggestions and comments are stored as
  written and rendered as text; descriptions are markdown turned into React elements (no raw HTML, links
  only http(s) and mailto, with `rel="nofollow ugc noopener"`). Code is shown with a highlighter that
  builds text nodes. Raw files and screenshots are served with `Content-Security-Policy: sandbox` and
  `nosniff`; screenshots must be PNG, JPEG or WebP and are checked by their first bytes (no SVG). The
  server never runs, evaluates or bundles mod code.
- **Floods.** Per-file (200 KB), per-version (1 MB), per-repo and per-account limits, and rate limits on
  publishing, versions, suggestions, comments, stars, reports, drafts and reads (numbers in docs/API.md).
- **Privacy.** People appear by a handle only. It defaults to the email's local part made unique and can
  be changed in Settings; the email is never shown. A profile page exists for others only once the account
  has something public. Git commits use `<handle>@users.beedazzle.app`, never a real address.
- **Publishing from the extension or the app.** Tokens never publish. "Share publicly" makes a draft (an
  unguessable id, one hour, bound to the account when a token made it) and opens beedazzle.app, where the
  signed-in person reviews and publishes it.
- **Git.** `git clone` is served read-only from stored versions (dumb HTTP: refs, HEAD, loose objects);
  pushes get 405 and nothing a git client sends is written anywhere.

## In the browser
- Changes run as Chrome user scripts in an isolated world unless an agent asks for the page's world.
- Pages Chrome protects (`chrome://`, the Web Store) can't be touched.
- DevTools-protocol tools (real input, network and console capture, raw commands) attach Chrome's
  debugger, which shows its "started debugging this browser" bar while attached; it detaches after
  a minute of quiet.
- Cookie values are returned only when an agent asks for them explicitly, and only with the
  `sensitive` permission.
- The extension can start the BeeDazzle app when it is closed (the panel's Open, or a message sent
  while it is closed). Connecting the extension registers a Chrome native messaging host, `app.beedazzle.open`,
  whose `allowed_origins` is the connected extension alone: a manifest in each Chromium browser's
  NativeMessagingHosts folder (on Windows, under HKCU\Software\…\NativeMessagingHosts), pointing at
  a script in BeeDazzle's data folder (`native-host/`). The script starts BeeDazzle in the
  background and exits; it reads nothing the extension sends and answers nothing, so all the
  extension can do with it is open the app. The app writes it again whenever it starts.

## Usage analytics in the extension and the app
The extension and the BeeDazzle app count which of their features are used (docs/ANALYTICS.md has every
event and property). They send to beedazzle.app/ph, which hands the events to PostHog with BeeDazzle's
public write-only project token; no PostHog script runs in the extension (no remote code, no session
recording), and both clients are a few dozen lines of packaged code.
- Never sent: prompts or replies, page addresses, titles or content, files, window titles or anything
  read from the apps being changed, API keys, tokens or email addresses. Each client keeps an allowlist
  of property names and drops the rest; a site is reduced to its domain; error messages are our own
  words with anything that looks like an address, an email or a key replaced.
- The person is an anonymous install id until the client knows the account (`GET /v1/me` with the
  client's own browser or desktop token, which answers only the account id and its analytics choice);
  it then identifies with the account id, as the website does.
- Off with "Share usage analytics" (the panel's bee menu and Advanced settings, the app window's
  Settings) or the account's own switch on the website: nothing is queued or sent and the queue is
  emptied. Development copies of the extension, the app run from a source checkout, CI and test runs,
  and `BEEDAZZLE_NO_ANALYTICS=1` never send.

## Desktop apps (the BeeDazzle app on Linux and Windows)
- BeeDazzle changes an app (Discord, Slack…) through Chromium's DevTools port, which it asks the
  app to open on 127.0.0.1 only. Before using a port it checks that the app's own process owns
  the listener and that nothing listens on it beyond loopback.
- Linux: once you turn changes on for an app (Restart), BeeDazzle keeps its launchers: the app's
  menu entry (a copy in ~/.local/share/applications that shadows the system one, or the user's own
  entry changed in place) and its login entries in ~/.config/autostart open it with the same port.
  So that port is open whenever the app runs, including while BeeDazzle is closed, and any program
  running on this computer can reach it then, as it can while BeeDazzle has the app connected.
  Every changed file is marked `X-BeeDazzle-App`; turning the app off in BeeDazzle puts each one
  back (the originals are kept in BeeDazzle's data folder, `launchers/`).
- BeeDazzle never force-quits an app. An app opened without its port waits until you click Restart.

## Mods from the hub in the BeeDazzle app
- Nothing from the hub changes an app without a yes in BeeDazzle's own window. The confirm shows the mod, its author and
  version, the app it changes, every file it installs and, when it runs code, that code can read what the app shows and
  act as the person. Updates use the same confirm with what changes; they are never installed by themselves.
- A `beedazzle://install` link (any web page can open one, after the browser asks) only names a mod and a version. The app
  fetches the code from BeeDazzle's hub, checks it against the version's sha256 (and the link's or the queue entry's
  sha), and installs exactly the files it showed. Links are parsed strictly; at most five mods wait at once.
- The website's "Send to my BeeDazzle app" is a queue entry for the signed-in account, read with the computer's desktop
  token. Desktop tokens can read and settle that queue, count an install and create a draft; they can't publish anything:
  "Share publicly" makes a draft that the person checks and publishes on beedazzle.app while signed in there.
- A mod BeeDazzle takes down from the hub (`removed`) is turned off in the app the next time it checks (every 6 hours).
- Installed mods are ordinary saved changes: they show with a switch, Undo takes them back, and the app on disk is never
  modified. A Windows app's native mod (`native.js`) runs inside that app while it runs, like an agent's native change.
