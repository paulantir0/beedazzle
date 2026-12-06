# Security model

BeeDazzle gives AI agents real control of a real, signed-in browser. Everything below exists to
keep that control in the owner's hands, make every use of it visible, and make it quick to cut off.

## Who can do what

| Credential | Looks like | Stored as | Can |
|---|---|---|---|
| Dashboard session | `ta_session` cookie (HttpOnly, Secure, SameSite=Lax, 30 days) | SHA-256 hash | Use the dashboard: see activity, create and revoke tokens, approve browsers and connectors |
| Agent token | `ta_agent_` + 40 random characters | SHA-256 hash, shown once | Call the MCP tools its permissions allow |
| OAuth access token | `ta_oauth_…`, 1 hour | SHA-256 hash | Same, for connectors (Claude.ai, ChatGPT…) |
| OAuth refresh token | `ta_refresh_…`, 30 days, single use | SHA-256 hash | Get a new access token; reusing an old one revokes the whole grant and emails the owner |
| Browser token | `ta_browser_…` | SHA-256 hash | Connect one linked extension to the relay; can't call tools |

Tokens are 40 base62 characters from the OS random generator (rejection-sampled, so unbiased).
Agent tokens carry permissions: `read`, `act`, `mods`, `code` (run JavaScript, raw DevTools
commands), `network` (network and console logs) and `sensitive` (cookies). An agent sees only the
tools its token allows, and every call is checked on the server before it reaches the browser.

## Signing in
- Email: a 6-digit code and a one-time link in the same message, both stored hashed, valid
  for 15 minutes, usable once (consumed atomically). Five wrong codes burn the code.
- Continue with Google: the server runs the authorization code flow with PKCE and a nonce, and the
  browser never holds a Google token. The state is single use, expires after 10 minutes, and must
  match an HttpOnly cookie set for that browser, so nobody can finish a sign-in in someone else's
  browser. Only an email Google has verified signs in, to the account with that address; with
  sign-ups closed it never creates one. Google gives us the email address and nothing else
  (`scope=openid email`). The client secret lives only in /etc/tamperagent/env.
- The link is verified by a POST from the page, so email scanners that prefetch links can't use it up.
- Rate limits per address, per email and globally. The start endpoint never reveals whether an
  account exists.

## Browser linking
The extension starts a device flow; the owner approves the code while signed in on
beedazzle.app, and sees the browser's name and the address it asked from. The browser token is
handed out once. Linking a browser emails the owner. Unlinking it from the dashboard closes its
connection immediately, and the extension forgets the token.

## OAuth for connectors
OAuth 2.1 with dynamic client registration and PKCE (S256 only). Every client is public; redirect
URIs must be https, or http on localhost. Consent happens on beedazzle.app with the client's name,
its redirect host and the permissions in plain words.

## Seeing everything
- Every sign-in, failed code, token, session, link, connector approval, mod change and tool call
  is written to the activity log with the address, the client and the actor. Tool calls record
  the tool, the site it ran on and how long it took, never the arguments (which can hold secrets).
- Every address an account is used from is tracked (per IPv4 address, per IPv6 /64), with which
  sessions, tokens and browsers used it.
- The first time a token, session or browser is used from a new address, the owner gets an email
  with the address, what was used, and a link to revoke it. Addresses can be marked trusted.

## Cutting it off
Revoke one session, sign out every other session, revoke a token or connector, unlink a browser,
or press "Disconnect everything" (revokes every agent token and connector, and drops every browser).

## The server
- Caddy terminates TLS (automatic certificates), sets HSTS and security headers, a strict CSP on
  the website, and passes the client address in a header the API trusts only from Caddy.
- The API runs as an unprivileged system user under systemd sandboxing (read-only filesystem except
  its data, no new privileges, no capabilities, memory and task limits) and listens on 127.0.0.1.
- Cookie requests that change state must come from the website's origin; agent and extension
  endpoints never use cookies.
- SQLite in WAL mode with daily `VACUUM INTO` snapshots kept for 14 days, plus daily server snapshots.
- SSH is key-only and open only to the operator's address; unattended security updates are on.

## In the browser
- Mods run as Chrome user scripts in an isolated world unless an agent asks for the page's world.
- Pages Chrome protects (`chrome://`, the Web Store) can't be touched.
- DevTools-protocol tools (real input, network and console capture, raw commands) attach Chrome's
  debugger, which shows its "started debugging this browser" bar while attached; it detaches after
  a minute of quiet.
- Cookie values are returned only when an agent asks for them explicitly, and only with the
  `sensitive` permission.
