# BeeDazzle API contract

One Node server (`server/`) behind Caddy serves three audiences:

| Who | Where | Auth |
|---|---|---|
| The website and dashboard | `https://beedazzle.app/api/*` (Caddy proxies `/api/*` to the server, so cookies are first-party) | `bd_session` cookie, plus an `Origin` check on every non-GET |
| The Chrome extension | `wss://api.beedazzle.app/v1/browser`, `https://api.beedazzle.app/v1/device/*` | browser token `bd_browser_…` sent in the first WebSocket message |
| Agents (Claude Code, Codex, Gemini CLI, Cursor, Claude.ai, ChatGPT…) | `https://api.beedazzle.app/mcp` (MCP Streamable HTTP) | `Authorization: Bearer bd_agent_…`, or an OAuth 2.1 access token `bd_oauth_…` |

Conventions: JSON in and out; timestamps are epoch milliseconds; ids are prefixed strings (`usr_`, `ses_`, `tok_`, `brw_`, `cli_`, `evt_`); errors are `{ "error": "human sentence", "code": "machine_code" }` with a 4xx/5xx status. Tokens are 40 random base62 characters after their prefix and are stored only as SHA-256 hashes; the plaintext is shown once.

## Website API (cookie)

### Sign in (email code or magic link, via Resend)
- `POST /api/auth/start` `{ email }` → `{ ok: true }` always (no account enumeration). Sends an email with a 6-digit code and a link `https://beedazzle.app/signin?token=…`. Codes and links expire after 15 minutes. 429 `{ code: "rate_limited" }` when throttled.
- `POST /api/auth/verify` `{ email, code }` or `{ token }` → `{ user }` and sets `bd_session` (HttpOnly, Secure, SameSite=Lax, 30 days). 400 `{ code: "invalid_code" | "expired" }`. Five wrong codes burn the code.
- `POST /api/auth/signout` → `{ ok: true }` (this session only).

### Continue with Google (server/src/google.js)
- `GET /api/auth/providers` → `{ google: bool }`: true once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set on the server. The sign-in page shows the button only then.
- `GET /api/auth/google?next=/path` (a full-page link, not fetch) → 302 to Google's account picker (`scope=openid email`, PKCE S256, nonce, `prompt=select_account`). Sets `bd_google` (HttpOnly, SameSite=Lax, Path=/api/auth/google, 10 minutes) holding the state; the verifier, nonce and `next` stay on the server.
- `GET /api/auth/google/callback?state&code` (Google's redirect URI: `https://beedazzle.app/api/auth/google/callback`, and `http://localhost:5197/…` for development) → the state must match this browser's `bd_google`; the code is traded for an ID token whose issuer, audience, expiry and nonce are checked. A verified email signs in to that account, or creates it while sign-ups are open (the same as an email code), sets `bd_session` and redirects to `next`. Otherwise → `/signin?google=cancelled|failed|unverified|closed|rate_limited` (with `next`). The audit event is `signin` with `detail: { via: "google" }`.
- `GET /api/me` → `{ user: { id, email, created_at }, settings: { alert_new_ip: bool, alert_new_browser: bool } }` or 401 `{ code: "signed_out" }`.
- `PATCH /api/settings` `{ alert_new_ip?, alert_new_browser? }` → `{ settings }`.

### Setup checklist
- `GET /api/setup` → `{ extension: { linked, connected, user_scripts: bool | null, browser: { id, name } | null }, agent: { tokens, used, name, last_used_at }, mods, done }`. `user_scripts` is Chrome's "Allow User Scripts" switch as the extension last reported it (null when unknown); `agent.used` is true once any agent or OAuth token has called the API. The dashboard's `/dashboard` opens Setup until `done`.

### Sites (mods synced from the extension)
- `GET /api/sites` → `{ sites: [ { domain, mods: [ { id, name, description, matches: string[], enabled, kinds: ("css"|"js")[], browser: { id, name } | null, created_at, updated_at } ], updated_at } ] }`, sites sorted by most recently changed.
- `GET /api/mods/:id` → `{ mod: { …above, css, js } }` (the code, for viewing).

### Activity and IPs
- `GET /api/activity?before=<ms>&limit=50&kind=<auth|agent|browser|security|mods>` → `{ events: [ Event ], next_before: number | null }`
  - `Event = { id, at, kind, action, ip, location: string | null, actor: { type: "web"|"agent"|"oauth"|"browser"|"system", id, name }, target: string | null, detail: object, ok: bool }`
  - examples of `action`: `signin`, `signin_failed`, `token_created`, `token_revoked`, `session_revoked`, `browser_linked`, `browser_connected`, `browser_disconnected`, `oauth_authorized`, `tool_call` (detail: `{ tool, tab_domain, ms }`), `mod_saved`, `mod_deleted`, `new_ip_alert`.
- `GET /api/ips` → `{ ips: [ { ip, first_seen, last_seen, count, actors: [ { type, id, name } ], last_action, trusted: bool } ] }`, sorted by `last_seen`.
- `POST /api/ips/trust` `{ ip }` → marks an IP as known so it stops alerting.

### Sessions, browsers, tokens (security)
- `GET /api/sessions` → `{ sessions: [ { id, current: bool, ip, user_agent, created_at, last_seen_at } ] }`
- `DELETE /api/sessions/:id` → revoke one. `POST /api/sessions/revoke-others` → revoke every session but this one.
- `GET /api/browsers` → `{ browsers: [ { id, name, user_agent, connected: bool, version, user_scripts: bool | null, last_ip, last_seen_at, created_at } ] }`
- `DELETE /api/browsers/:id` → unlink a browser (its token dies and its socket is closed).
- `GET /api/tokens` → `{ tokens: [ { id, name, prefix, kind: "agent"|"oauth", client: string | null, scopes: string[], created_at, last_used_at, last_ip, expires_at } ] }` (active only)
- `POST /api/tokens` `{ name, scopes?: string[] }` → `{ token: { …above }, secret: "bd_agent_…", setup: { claude_code, codex, gemini, cursor, generic_url, agent_prompt } }` (secret shown once). `agent_prompt` is one prompt to paste into any agent: it adds the MCP server to that agent's config, installs the launcher (`launcher/beedazzle-launcher.mjs`) as a login service so panel and menu messages are answered with no session open, asks for a restart, then calls `status`.
- `DELETE /api/tokens/:id` → revoke. `POST /api/panic` → revoke every agent and OAuth token and unlink every browser (their tokens die; link again from the extension).
- Scopes: `read` (pages, tabs, screenshots), `act` (click/type/navigate/tabs), `mods` (save/delete mods), `code` (run_js, raw DevTools protocol), `network` (network and console logs), `sensitive` (cookies). The default for a new token is all of them.

### Linking a browser (device flow, started by the extension)
- `GET /api/device/:user_code` → `{ user_code, browser_name, created_at, expires_at, ip }` (for the approval page).
- `POST /api/device/approve` `{ user_code }` → `{ ok: true }`. `POST /api/device/deny` `{ user_code }`.

### OAuth consent (for Claude.ai / ChatGPT connectors)
- `GET /api/oauth/request/:id` → `{ id, client: { id, name, redirect_host }, scopes: string[] }`
- `POST /api/oauth/approve` `{ id }` → `{ redirect: "https://client/callback?code=…&state=…" }`. `POST /api/oauth/deny` `{ id }` → `{ redirect }`.

## Extension endpoints (api.beedazzle.app)
- `POST /v1/device/start` `{ browser_name }` → `{ device_code, user_code: "ABCD-EFGH", verification_uri: "https://beedazzle.app/link?code=ABCD-EFGH", interval: 3, expires_in: 900 }`
- `POST /v1/device/poll` `{ device_code }` → `{ status: "pending" }` | `{ status: "denied" | "expired" }` | `{ status: "approved", token: "bd_browser_…", browser_id }`
- `GET wss://api.beedazzle.app/v1/browser` messages (JSON text frames):
  - extension → server: `{ type: "hello", token, version, browser_name, user_scripts }` (first message, within 10 s), `{ type: "state", user_scripts }` (when Allow User Scripts changes), `{ type: "result", id, content, isError, image? }`, `{ type: "chat", text, url, title, mods, errors }`, `{ type: "mods", mods: [ Mod ] }` (full list on connect and after each change), `{ type: "pong" }`
  - server → extension: `{ type: "ready", browser_id, user_email }`, `{ type: "call", id, tool, input }`, `{ type: "reply", id, text }`, `{ type: "agent", listening: bool }`, `{ type: "ping" }`, `{ type: "bye", reason }`

## Agent endpoint
- `POST /mcp` (MCP Streamable HTTP, JSON responses). Unauthenticated requests get 401 with `WWW-Authenticate: Bearer resource_metadata="https://api.beedazzle.app/.well-known/oauth-protected-resource"`.
- OAuth 2.1 for connectors: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `POST /oauth/register` (dynamic client registration), `GET /oauth/authorize` (PKCE S256 required; redirects to `https://beedazzle.app/oauth/consent?request=…`), `POST /oauth/token` (`authorization_code`, `refresh_token` with rotation). Access tokens last 1 hour, refresh tokens 30 days.
