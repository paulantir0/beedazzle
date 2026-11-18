# TamperAgent

Change any website by asking. TamperAgent is a Chrome extension and a small hosted service that
let your AI agent read, operate and permanently restyle the pages you use, in your own signed-in
browser, with every action logged and revocable.

![The keybind menu over a page](docs/screenshots/menu.png)

- **Ask from anywhere.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on any page for a
  small menu: ask for a change, or switch this site's changes on and off. The side panel has the
  full conversation.
- **Changes stick.** Each change is a *mod*, a bit of CSS and/or JavaScript that runs on that site
  on every visit until you turn it off. Your dashboard lists every site you've changed and what
  each mod does.
- **Any agent.** Claude Code, Codex, Gemini CLI, Cursor, Claude.ai and ChatGPT connect to one MCP
  endpoint, `https://api.tamperagent.com/mcp`, with a token or OAuth.
- **Real control, for debugging too.** Agents can read pages, click and type with real input
  events, take screenshots (full page, background tabs), read network requests and console errors,
  and send raw DevTools commands.
- **Locked down.** Email sign-in, per-token permissions, an activity log with the IP address of
  every action, alerts when a token is used from a new address, and one-click revocation.

| Sites you've changed | Activity, with addresses |
|---|---|
| ![Sites](docs/screenshots/sites.png) | ![Activity](docs/screenshots/activity.png) |
| **Every address that touched your account** | **Sessions, browsers and tokens** |
| ![IPs](docs/screenshots/ips.png) | ![Security](docs/screenshots/security.png) |
| **Connect any agent** | **The side panel** |
| ![Connect](docs/screenshots/connect.png) | <img src="docs/screenshots/panel.png" alt="The side panel" width="320"> |

## How it works

```
 your agent ──MCP──▶ api.tamperagent.com ◀──WebSocket── TamperAgent extension ──▶ your tabs
 (Claude Code,        sign-in, tokens, OAuth,           (runs tools, saves mods
  ChatGPT, …)         audit log, relay                   as Chrome user scripts)
                             ▲
                      tamperagent.com: your dashboard
```

The extension keeps one WebSocket to the API from its background worker, so it works with the
panel closed and Chrome in the background. When an agent calls a tool, the API checks the token's
permissions, logs the call, and forwards it to your browser; the extension runs it and sends the
result back. Messages you type in the menu or panel reach the agent's `wait_for_message`.

## Get started

1. **Install the extension.** Clone this repo, run `npm install`, then in Chrome open
   `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `extension/`.
   On its Details page, turn on **Allow User Scripts**.
2. **Link it.** Open the TamperAgent side panel (toolbar button) → settings → **Link this
   browser**, and approve the code on tamperagent.com (you sign in with an emailed code).
3. **Connect an agent.** On the dashboard's Connect page, create a token and copy the setup line
   for your agent. For Claude Code:
   ```
   claude mcp add --scope user --transport http tamperagent https://api.tamperagent.com/mcp \
     --header "Authorization: Bearer ta_agent_…"
   ```
   Claude.ai and ChatGPT: add a custom connector with the URL `https://api.tamperagent.com/mcp`;
   they sign in with OAuth.
4. **Ask.** "Hide the Shorts shelf on YouTube", "make Hacker News dark", "why does this page's
   checkout button do nothing? check the console and network".

No account? Settings also offers **Claude, with your own API key** (the panel calls the Claude API
directly) and a **local bridge** for offline development (`npm run bridge`).

## Tools agents get

| | |
|---|---|
| Chat | `wait_for_message`, `reply` |
| Tabs | `list_tabs`, `open_tab`, `navigate` (also back/forward), `activate_tab`, `close_tab`, `reload_tab` |
| Reading | `get_page` (outline or text, scoped by selector), `query_page`, `find` (selectors for visible text), `screenshot` (visible, full page, one element, background tabs) |
| Acting | `act` (click, type, fill, press, select, check, scroll, hover, wait for), `run_js` |
| Mods | `list_mods`, `save_mod`, `toggle_mod`, `delete_mod` |
| Debugging | `network_log`, `console_log`, `cdp` (any DevTools protocol command), `cookies` |
| Efficiency | `batch` (several calls in one round trip), `status`, `browsers` |

Token permissions (`read`, `act`, `mods`, `code`, `network`, `sensitive`) decide which tools an
agent sees. See [docs/SECURITY.md](docs/SECURITY.md) for the full security model and
[docs/API.md](docs/API.md) for the API.

## Repository

| | |
|---|---|
| `extension/` | The Chrome extension (Manifest V3): background worker, keybind menu, side panel, page tools |
| `server/` | The API: Node 24, SQLite via `node:sqlite`, MCP, OAuth 2.1, browser relay, audit log |
| `web/` | tamperagent.com and the dashboard (Vite + React) |
| `bridge/` | A local MCP bridge for offline development |
| `ops/` | Server provisioning and deploy (AWS Lightsail, Caddy, systemd), DNS (Porkbun), email (Resend) |
| `test/` | End-to-end tests: the real server and extension code, a fake Chrome, a real MCP client |

```
npm install && npm --prefix server install && npm --prefix web install
npm test                       # bridge, cloud end-to-end and server API tests
npm --prefix server run dev    # API on 127.0.0.1:8787, emails printed to the console
npm --prefix web run dev:mock  # the site on demo data, no server needed
npm run deploy                 # tests, then ship the API and site
```
