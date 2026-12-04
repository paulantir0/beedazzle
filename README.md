# BeeDazzle

Change any website by asking. BeeDazzle is a Chrome extension and a small hosted service that
let your AI agent read, operate and permanently restyle the pages you use, in your own signed-in
browser, with every action logged and revocable.

![beedazzle.app fixing itself: it loads as an ugly old site, and a swarm of cursors led by five little Clawds restyles it](docs/screenshots/landing.png)

- **Ask from anywhere.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on any page for a
  small menu: ask for a change, or switch this site's changes on and off. The side panel has the
  full conversation.
- **Changes stick.** Each change is a *mod*, a bit of CSS and/or JavaScript that runs on that site
  on every visit until you turn it off. Your dashboard lists every site you've changed and what
  each mod does.
- **Any agent.** Claude Code, Codex, Gemini CLI, Cursor, Claude.ai and ChatGPT connect to one MCP
  endpoint, `https://api.beedazzle.app/mcp`, with a token or OAuth.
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
| **Connect any agent** | **The keybind menu** |
| ![Connect](docs/screenshots/connect.png) | ![The keybind menu](docs/screenshots/menu.png) |
| **The side panel** | |
| <img src="docs/screenshots/panel.png" alt="The side panel" width="320"> | |

## New: original-window requests and simple setup

The 0.14.0 preview adds CEF detection (including the Minecraft launcher), disables substitute popups, routes Chrome/Safari to browser setup, and simplifies the website to the carousel and installation. See [4 December changes](docs/CHANGES-2026-12-04.md).

### Earlier companion features

The 0.13.2 preview adds shared DOM and Accessibility engines with agent-generated app mappings. See [the engine guide](desktop/SHARED-ENGINES.md) and [the 3 December change log](docs/CHANGES-2026-12-03.md).

The preview uses your signed-in **Claude Code or Codex**. No BeeDazzle account, API key, copied token, or global MCP configuration is needed. Start with [the concrete test guide](docs/QUICKSTART.md).

**A yellow side toggle follows your active Mac app.** Click it, type into **What do you want to change?**, optionally attach files, and send the request to your agent. Built-in runs have **no elapsed-time limit** and retain Stop. Discord/Notion support direct frontend reconstruction. Native Cocoa/SwiftUI apps use their own exposed controls and appearance settings; arbitrary native styling is not implemented, and side-toggle requests cannot substitute overlay windows. See [the side-toggle guide](desktop/SIDE-TOGGLE.md) for capabilities and third-party agent queue setup.

1. Open **BeeDazzle.app**. It detects your agent.
2. Click **Set up browser extension**. In Chrome, enable Developer mode, click Load unpacked, and choose the extension folder shown in Finder.
3. Open the extension panel → **Connect to my agent** → approve the matching code in the Mac app. Open a website and ask for a change.

The setup target is about two minutes **with Chrome and a signed-in agent CLI already installed**; it has not yet been timed with a new user. The extension is still unpacked. The Mac build prefers an available Apple signing certificate, with an explicitly marked ad-hoc fallback when none exists; this preview is not notarized. CSS works without Chrome's User Scripts switch; JavaScript reconstruction needs that additional switch.

The Mac companion exposes a **persistent MCP server for any compatible agent on your Mac**, using stdio or authenticated Streamable HTTP. Click **Connect any agent → Create & copy setup**, connect it in your own agent, and make requests there. This supports arbitrary frontend reconstruction: CSS/JavaScript, app-world logic, new controls, local features, interaction behavior, screenshots and Undo. See [agent connection instructions](desktop/CONNECTING.md).

The Mac companion also attaches to **the actual installed Discord and Notion apps**. Click Enable & reopen once, then give your agent a request from BeeDazzle’s menu bar. Changes are saved and restored when those apps reopen normally. The helper must remain running; Open at login is available. It preserves the existing app session and reconstructs its interface in an isolated renderer world. Local demos remain available for testing. See the test guide for current verification limits.

Build on macOS with Swift command-line tools and Node 22.13.1+:

```sh
npm run test:quickstart
npm run build:macos
open dist/BeeDazzle.app
```

Node is bundled into the app, so recipients do not install Node or npm packages. See [desktop/README.md](desktop/README.md) for architecture and verification limits. Existing cloud/API modes remain in advanced settings; the documentation below describes that older path.

## How it works

```
 your agent ──MCP──▶ api.beedazzle.app ◀──WebSocket── BeeDazzle extension ──▶ your tabs
 (Claude Code,        sign-in, tokens, OAuth,           (runs tools, saves mods
  ChatGPT, …)         audit log, relay                   as Chrome user scripts)
                             ▲
                      beedazzle.app: your dashboard
```

The extension keeps one WebSocket to the API from its background worker, so it works with the
panel closed and Chrome in the background. When an agent calls a tool, the API checks the token's
permissions, logs the call, and forwards it to your browser; the extension runs it and sends the
result back. Messages you type in the menu or panel reach the agent's `wait_for_message`.

## Get started

Sign in at [beedazzle.app](https://beedazzle.app) with your email. The dashboard opens on
**Setup**, a checklist that ticks itself off as you go:

1. **Add the extension.** Download it from Setup (it isn't in the Chrome Web Store yet), unzip it,
   and in `chrome://extensions` turn on Developer mode and choose **Load unpacked**. On first run
   it opens a page to link itself to your account: check the code and approve.
2. **Turn on Allow User Scripts** on the extension's Details page, so saved changes can run.
3. **Paste one prompt into your agent.** **Copy setup prompt** creates a token and copies a prompt
   that tells Claude Code, Codex, Gemini CLI or Cursor how to add BeeDazzle to its own config,
   restart, and check the connection with the `status` tool. Claude.ai and ChatGPT add a custom
   connector with the URL `https://api.beedazzle.app/mcp` and sign in with OAuth.
4. **Ask.** <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on any page, or tell your agent: "hide the
   Shorts shelf on YouTube", "make Hacker News dark", "why does this page's checkout button do
   nothing? check the console and network".

![Setup](docs/screenshots/setup.png)

No agent session open? Run the **launcher** (`launcher/beedazzle-launcher.mjs`, also at
beedazzle.app/download/beedazzle-launcher.mjs) with an agent token: it listens for your messages
and starts Claude Code, Codex, Cursor's agent or Gemini CLI in the background for each one, with only
BeeDazzle's tools.

No account? Settings also offers **a model of your choice, with your own API key** (the panel calls
Anthropic, OpenAI, Google Gemini or OpenRouter directly) and a **local bridge** for offline development
(`npm run bridge`).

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
| `web/` | beedazzle.app and the dashboard (Vite + React) |
| `bridge/` | A local MCP bridge for offline development |
| `ops/` | Server provisioning and deploy (AWS Lightsail, Caddy, systemd), DNS (Porkbun), email (Resend) |
| `test/` | End-to-end tests: the real server and extension code, a fake Chrome, a real MCP client |

```
npm install && npm --prefix server install && npm --prefix web install
npm test                       # bridge, cloud end-to-end and server API tests
npm --prefix server run dev    # API on 127.0.0.1:8787, emails printed to the console
npm --prefix web run dev:mock  # the site on demo data, no server needed
npm run deploy                 # tests, then ship the API and site
node scripts/pack-extension.mjs   # zip extension/ for the site's download (web's build runs it)
```

## Credits

The bees are original BeeDazzle art: the 3D bee on the landing and the five sprite sheets in
`web/public/crew` and `extension/crew` are generated by the scripts in `scripts/bees/` (the landing design is
by di4rm4d4; headings use Fraunces, OFL). The older landing's cursor swarm was inspired by
Joel Califa's [Swarm](https://github.com/califa/swarm-site), a site that builds itself with a flock
of cursors; the choreography and code here are our own. Design passes used Anthropic's
[frontend-design](https://github.com/anthropics/skills) skill, [unslop](https://github.com/heydamir/unslop)
by Damir Sokolovsky (CC BY 4.0), Vercel's [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)
and Apple's Human Interface Guidelines via [apple-hig-skills](https://github.com/raintree-technology/apple-hig-skills).

