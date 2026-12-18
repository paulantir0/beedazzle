# BeeDazzle API contract

One Node server (`server/`) behind Caddy serves three audiences:

| Who | Where | Auth |
|---|---|---|
| The website and dashboard | `https://beedazzle.app/api/*` (Caddy proxies `/api/*` to the server, so cookies are first-party) | `bd_session` cookie, plus an `Origin` check on every non-GET |
| The Chrome extension | `wss://api.beedazzle.app/v1/browser`, `https://api.beedazzle.app/v1/device/*` | browser token `bd_browser_…` sent in the first WebSocket message |
| The Chrome extension's dictation (side panel "Sign in") | `https://api.beedazzle.app/v1/device/*`, `https://api.beedazzle.app/v1/dictation/ticket`, then `wss://api.beedazzle.app/v1/dictation?ticket=…` | its own desktop token `bd_desktop_…` (device flow with `client: "desktop"`) in `Authorization: Bearer` on the ticket request |
| The BeeDazzle desktop app (Linux/Windows) | `wss://api.beedazzle.app/v1/dictation`, `https://api.beedazzle.app/v1/device/*` | desktop token `bd_desktop_…` in `Authorization: Bearer` on the upgrade request |
| Agents (Claude Code, Codex, Gemini CLI, Cursor, Claude.ai, ChatGPT…) | `https://api.beedazzle.app/mcp` (MCP Streamable HTTP) | `Authorization: Bearer bd_agent_…`, or an OAuth 2.1 access token `bd_oauth_…` |

Conventions: JSON in and out; timestamps are epoch milliseconds; ids are prefixed strings (`usr_`, `ses_`, `tok_`, `brw_`, `dsk_`, `cli_`, `evt_`); errors are `{ "error": "human sentence", "code": "machine_code" }` with a 4xx/5xx status. Tokens are 40 random base62 characters after their prefix and are stored only as SHA-256 hashes; the plaintext is shown once.

## Website API (cookie)

The private **Site traffic** view uses `GET /api/traffic`. The designated signed-in account receives
`{ generatedAt, windows: { "1": ..., "7": ..., "30": ... } }`. Each window contains `from`, `visits`,
`visitors`, `downloads`, `downloaders`, `converted`, a time series, platforms and source groups.
Timestamps are UTC milliseconds. The response is uncached. Signed-out requests get 401, other
accounts get 404 and an unavailable report returns 503. See [deployment](WEBSITE-DEPLOYMENT.md#site-traffic).


### Sign in (email code or magic link, via Resend)
- `POST /api/auth/start` `{ email }` → `{ ok: true }` always (no account enumeration). Sends an email with a 6-digit code and a link `https://beedazzle.app/signin?token=…`. Codes and links expire after 15 minutes. 429 `{ code: "rate_limited" }` when throttled.
- `POST /api/auth/verify` `{ email, code }` or `{ token }` → `{ user }` and sets `bd_session` (HttpOnly, Secure, SameSite=Lax, 30 days). 400 `{ code: "invalid_code" | "expired" }`. Five wrong codes burn the code.
- `POST /api/auth/signout` → `{ ok: true }` (this session only).

### Continue with Google (server/src/google.js)
- `GET /api/auth/providers` → `{ google: bool }`: true once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set on the server. The sign-in page shows the button only then.
- `GET /api/auth/google?next=/path` (a full-page link, not fetch) → 302 to Google's account picker (`scope=openid email`, PKCE S256, nonce, `prompt=select_account`). Sets `bd_google` (HttpOnly, SameSite=Lax, Path=/api/auth/google, 10 minutes) holding the state; the verifier, nonce and `next` stay on the server.
- `GET /api/auth/google/callback?state&code` (Google's redirect URI: `https://beedazzle.app/api/auth/google/callback`, and `http://localhost:5197/…` for development) → the state must match this browser's `bd_google`; the code is traded for an ID token whose issuer, audience, expiry and nonce are checked. A verified email signs in to that account, or creates it while sign-ups are open (the same as an email code), sets `bd_session` and redirects to `next`. Otherwise → `/signin?google=cancelled|failed|unverified|closed|rate_limited` (with `next`). The audit event is `signin` with `detail: { via: "google" }`.
- `GET /api/me` → `{ can_read_traffic: bool, user: { id, email, created_at }, settings: { alert_new_ip: bool, alert_new_browser: bool, share_analytics: bool } }` or 401 `{ code: "signed_out" }`.
- `PATCH /api/settings` `{ alert_new_ip?, alert_new_browser?, share_analytics? }` → `{ settings }`. `share_analytics` is "Share usage analytics" (on by default); see [Usage analytics](#usage-analytics-posthog).

### Setup checklist
- `GET /api/setup` → `{ extension: { linked, connected, user_scripts: bool | null, browser: { id, name } | null }, agent: { tokens, used, name, last_used_at }, app: { linked, name }, mods, done }`. `user_scripts` is Chrome's "Allow User Scripts" switch as the extension last reported it (null when unknown); `agent.used` is true once any agent or OAuth token has called the API; `app.linked` is true once the BeeDazzle app (or the extension's panel) signed in for dictation. The dashboard's Home (`/dashboard`) shows a "Finish setting up" card until `done`, unless `app.linked`.

### What you've done (the dashboard's Home, server/src/stats.js)
- `GET /api/stats` → `{ changes: { made, saved, on, week }, sites, apps: number | null, requests: { total, week, agents }, first_change: { at, name, domain } | null, top_site: { domain, changes } | null, since }`, counted from tables the server already keeps:
  - `changes.made`: every change this account saved so far (the ones synced now, plus the ones the activity log saw saved and later deleted), one per change id; `saved` and `on`: synced now, and switched on now; `week`: new or edited in the last 7 days.
  - `sites`: sites with at least one change (a change for "all sites" counts for none); `top_site`: the one with the most changes (ties go to the one changed last); `first_change`: the earliest.
  - `apps`: always `null` for now. Changes to apps (Discord, Slack…) live in the BeeDazzle app on each computer, and the server never sees them.
  - `requests`: agent tool calls (`tool_call` events, failed ones too), this week, and how many different agents or connectors made them.
  - `since`: where counts from the activity log start (the account's creation, or 180 days ago once the log has dropped older rows).
  - Changes made in the extension while it talks to the BeeDazzle app on the same computer don't sync to the server, so they aren't counted; the Home says so to people who use the app.
- The Home also shows "AI used" from `GET /api/ai/balance` (server/src/ai.js) when that answers with `requests > 0`; a 404 (a server without it) hides the tile.

### Sites (mods synced from the extension)
- `GET /api/sites` → `{ sites: [ { domain, mods: [ { id, name, description, matches: string[], enabled, kinds: ("css"|"js")[], browser: { id, name } | null, created_at, updated_at } ], updated_at } ] }`, sites sorted by most recently changed.
- `GET /api/mods/:id` → `{ mod: { …above, css, js } }` (the code, for viewing).

### Activity and IP addresses (the IP addresses are a section of Security in the dashboard: `/dashboard/security#ips`; the old `/dashboard/ips` redirects there)
- `GET /api/activity?before=<ms>&limit=50&kind=<auth|agent|browser|security|mods|desktop>` → `{ events: [ Event ], next_before: number | null }`
  - `Event = { id, at, kind, action, ip, location: string | null, actor: { type: "web"|"agent"|"oauth"|"browser"|"desktop"|"system", id, name }, target: string | null, detail: object, ok: bool }`
  - examples of `action`: `signin`, `signin_failed`, `token_created`, `token_revoked`, `session_revoked`, `browser_linked`, `browser_connected`, `browser_disconnected`, `oauth_authorized`, `tool_call` (detail: `{ tool, tab_domain, ms }`), `mod_saved`, `mod_deleted`, `new_ip_alert`, `desktop_linked`, `desktop_link_denied`, `desktop_unlinked`, `dictation.start` (detail: `{ language }`), `dictation.end` (detail: `{ seconds, language, reason }`).
- `GET /api/ips` → `{ ips: [ { ip, first_seen, last_seen, count, actors: [ { type, id, name } ], last_action, trusted: bool } ] }`, sorted by `last_seen`.
- `POST /api/ips/trust` `{ ip }` → marks an IP as known so it stops alerting.

### Sessions, browsers, tokens (security)
- `GET /api/sessions` → `{ sessions: [ { id, current: bool, ip, user_agent, created_at, last_seen_at } ] }`
- `DELETE /api/sessions/:id` → revoke one. `POST /api/sessions/revoke-others` → revoke every session but this one.
- `GET /api/browsers` → `{ browsers: [ { id, name, user_agent, connected: bool, version, user_scripts: bool | null, last_ip, last_seen_at, created_at } ] }`
- `DELETE /api/browsers/:id` → unlink a browser (its token dies and its socket is closed).
- `GET /api/desktops` → `{ desktops: [ { id: "dsk_…", name, user_agent, dictating: bool, last_ip, last_used_at, created_at } ], dictation: { day: "YYYY-MM-DD" (UTC), seconds, streams, limit_seconds } }` (dictation sign-ins: the BeeDazzle app on a computer, or the extension's side panel; `dictation` is the whole account's use today)
- `DELETE /api/desktops/:id` → unlink one (its token dies and an open dictation stream is closed).
- `GET /api/tokens` → `{ tokens: [ { id, name, prefix, kind: "agent"|"oauth", client: string | null, scopes: string[], created_at, last_used_at, last_ip, expires_at } ] }` (active only)
- `POST /api/tokens` `{ name, scopes?: string[] }` → `{ token: { …above }, secret: "bd_agent_…", setup: { claude_code, codex, gemini, cursor, generic_url, agent_prompt } }` (secret shown once). `agent_prompt` is one prompt to paste into any agent: it adds the MCP server to that agent's config, installs the launcher (`launcher/beedazzle-launcher.mjs`) as a login service so panel and menu messages are answered with no session open, asks for a restart, then calls `status`.
- `DELETE /api/tokens/:id` → revoke (browsers and dictation sign-ins are refused here: 400 `use_browsers` / `use_desktops`). `POST /api/panic` → revoke every agent and OAuth token, unlink every browser and every dictation sign-in (their tokens die and open streams close; link or sign in again from the extension or the app).
- Scopes: `read` (pages, tabs, screenshots), `act` (click/type/navigate/tabs), `mods` (save/delete mods), `code` (run_js, raw DevTools protocol), `network` (network and console logs), `sensitive` (cookies). The default for a new token is all of them.

### Linking a browser or signing in for dictation (device flow, started by the extension or the app)
- `GET /api/device/:user_code` → `{ user_code, client: "browser"|"desktop", name, browser_name, created_at, expires_at, ip }` (for the approval page; `browser_name` equals `name`; `client: "desktop"` is a dictation sign-in). 404 `{ code: "expired" }` once used or expired.
- `POST /api/device/approve` `{ user_code }` → `{ ok: true }`. `POST /api/device/deny` `{ user_code }`.

### OAuth consent (for Claude.ai / ChatGPT connectors)
- `GET /api/oauth/request/:id` → `{ id, client: { id, name, redirect_host }, scopes: string[] }`
- `POST /api/oauth/approve` `{ id }` → `{ redirect: "https://client/callback?code=…&state=…" }`. `POST /api/oauth/deny` `{ id }` → `{ redirect }`.

## Extension and desktop-app endpoints (api.beedazzle.app)
- `POST /v1/device/start`
  - the extension linking its browser: `{ browser_name }`
  - a dictation sign-in (the desktop app, or the extension's side panel): `{ client: "desktop", name: "BeeDazzle on Linux" }` (`name` up to 60 characters; default "BeeDazzle app"; the panel sends "BeeDazzle in Chrome on …")
  - → `{ device_code, user_code: "ABCD-EFGH", verification_uri: "https://beedazzle.app/link?code=ABCD-EFGH", interval: 3, expires_in: 900 }`. Show `user_code` and open `verification_uri` in the user's browser.
  - errors: 400 `{ code: "bad_client" }` (client isn't "browser" or "desktop"), 429 `{ code: "rate_limited" }` (10 starts per hour per address).
- `POST /v1/device/poll` `{ device_code }`, every `interval` seconds →
  - `{ status: "pending" }`: keep polling.
  - `{ status: "denied" }` or `{ status: "expired" }`: stop; start again for a new code. `expired` also answers every poll after the token was handed out.
  - `{ status: "approved", token: "bd_browser_…", browser_id }` (browser link) or `{ status: "approved", token: "bd_desktop_…", desktop_id: "dsk_…" }` (dictation sign-in). The token is returned to exactly one poll; store it.
  - errors: 404 `{ code: "not_found" }` (unknown device code), 429 `{ code: "slow_down" }` (over 600 polls per 10 minutes per address).
- `GET /v1/me` with `Authorization: Bearer bd_browser_…` (a linked browser) or `bd_desktop_…` (a dictation sign-in: the app, or the extension's panel) → `{ user_id: "usr_…", share_analytics: bool }`. Only for usage analytics (docs/ANALYTICS.md): the extension and the app ask once per sign-in, so their events join the website's under the account id, and turn their own "Share usage analytics" off when the account's is off. 401 `{ code: "unauthorized" }` for a missing, revoked or other kind of token. Clients treat 404 (a server from before this endpoint) as "not known yet".
- `GET wss://api.beedazzle.app/v1/browser` messages (JSON text frames):
  - extension → server: `{ type: "hello", token, version, browser_name, user_scripts }` (first message, within 10 s), `{ type: "state", user_scripts }` (when Allow User Scripts changes), `{ type: "result", id, content, isError, image? }`, `{ type: "chat", text, url, title, mods, errors }`, `{ type: "mods", mods: [ Mod ] }` (full list on connect and after each change), `{ type: "pong" }`
  - server → extension: `{ type: "ready", browser_id, user_email }`, `{ type: "call", id, tool, input }`, `{ type: "reply", id, text }`, `{ type: "agent", listening: bool }`, `{ type: "ping" }`, `{ type: "bye", reason }`

## Dictation (desktop app and extension)
`GET wss://api.beedazzle.app/v1/dictation?language=<lang>`, a WebSocket. The app streams MediaRecorder audio (WebM/Opus) and gets live transcripts; the server relays to Deepgram (Nova-3) with its own key, which never reaches the app.

Upgrade request: header `Authorization: Bearer bd_desktop_…`. `language` is one of `multi` (default: code-switching English, Spanish, French, German, Hindi, Russian, Portuguese, Japanese, Italian, Dutch), `en`, `es`, `fr`, `de`, `it`, `pt`, `nl`, `ja`, `hi`, `ru`. Refusals are plain HTTP responses before the upgrade, with a JSON body `{ error, code }` (Node `ws` emits them as `unexpected-response`):

| Status | code | When |
|---|---|---|
| 401 | `unauthorized` | no token, a wrong or revoked one, or any token that isn't a desktop token |
| 503 | `not_configured` | the server has no Deepgram key ("Dictation isn't set up on this server.") |
| 400 | `bad_language` | `language` isn't in the list above |
| 409 | `busy` | another computer on the account is dictating (one stream per account; the same computer connecting again replaces its own old stream) |
| 429 | `daily_limit` | the account used its 120 minutes today (UTC), or has less than a second left |
| 429 | `rate_limited` | over 120 new streams in 10 minutes per token or per address, or 30 wrong tokens per address |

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
  { section, page }, `examples_dragged`, `theme_changed` { theme }; `mod_toggled` { on } and `mod_deleted` are
  reserved for when the dashboard can change mods. Plus posthog-js's own `$pageview`, `$pageleave`,
  `$autocapture`, `$$heatmap`, `$web_vitals`, `$exception`, `$dead_click` and replays.
- **Server events** (server/src/analytics.js): `signed_up` { method }, `signed_in` { method }, `browser_linked`,
  `app_linked`, `agent_token_created` { scopes, scope_count }, `connector_authorized` { client },
  `mcp_tool_called` { tool, ok, ms, via: agent|oauth }, `mod_saved` { domain }, `dictation_used`
  { seconds, language, reason }, `security_alert_sent` { kind: new_ip|browser_linked|app_linked|token_reused },
  `account_deleted` (clears `email`).
- **From other server code:** `import { capture } from './analytics.js'; capture(user.id, 'event_name', { small: 'props' }, { set, setOnce })`.
  It returns at once (batched in the background), and does nothing without `POSTHOG_KEY`, under `node --test`,
  or for an account with `share_analytics` off.
- **Opt-out:** the server checks `users.share_analytics` on every capture. The website opts out when `/api/me`
  says `share_analytics: false`. Clients that know the account (the extension, the app) should do the same.

## Agent endpoint
- `POST /mcp` (MCP Streamable HTTP, JSON responses). Unauthenticated requests get 401 with `WWW-Authenticate: Bearer resource_metadata="https://api.beedazzle.app/.well-known/oauth-protected-resource"`.
- OAuth 2.1 for connectors: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `POST /oauth/register` (dynamic client registration), `GET /oauth/authorize` (PKCE S256 required; redirects to `https://beedazzle.app/oauth/consent?request=…`), `POST /oauth/token` (`authorization_code`, `refresh_token` with rotation). Access tokens last 1 hour, refresh tokens 30 days.
