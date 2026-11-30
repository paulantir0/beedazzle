# TamperAgent

Change any website by asking. A Chrome extension (MV3, `extension/`) saves per-site CSS/JS "mods"
as `chrome.userScripts` and gives AI agents control of the browser. Agents connect to the hosted
API (`server/`, live at https://api.tamperagent.com/mcp) over MCP; the extension holds a WebSocket
to the same server. The website and dashboard (`web/`) live at https://tamperagent.com.
docs/API.md is the contract between the parts; docs/SECURITY.md is the security model.

## Layout
- `extension/`: background.js (connection to the cloud or the local bridge, runs agent tools,
  keybind menu), actions.js (tab, page and mod operations), cdp.js (DevTools protocol: real input,
  screenshots, network/console capture), page-tools.js (functions injected into pages; each must be
  self-contained), palette.js (the Ctrl+Shift+K menu), sidepanel.* (chat, mod list, settings),
  agent.js (the prompt, tools and Claude loop for API mode), providers.js (API mode with the user's own key: Anthropic,
  and OpenAI, Google Gemini and OpenRouter through one Chat Completions loop), shared.js (mod storage and user-script
  registration).
  The panel and the menu wear the site's black and white whatever the system setting; the ring of color
  around the menu and the purple mark are their only color. store/art.html (the Chrome Web Store images,
  `bash store/render.sh`) follows the same look.
- `server/`: Node 24, no framework, SQLite through `node:sqlite`. main.js wires auth.js (email
  sign-in, sessions), tokens.js (agent/browser tokens, scopes), oauth.js (OAuth 2.1 for connectors),
  device.js (browser linking), relay.js (browser WebSockets), mcp.js + tools.js (the MCP endpoint
  and tool list), dashboard.js (website API), security.js (audit log, IP tracking, alert emails).
- `web/`: Vite + React 19 site and dashboard. The look is black and white, modelled on resend.com: pure black,
  white type, grey hairline cards, glass buttons, big headings in a serif (Instrument Serif) that fades to grey,
  and no accent color (only the mark keeps its purple). index.html sets `data-theme="dark"`, so the dark roles are
  the ones everyone sees; the dashboard stays dense. All colors, radii and shadows are tokens in
  web/src/styles/tokens.css. `VITE_MOCK=1` runs it on demo data with no
  server (`?fresh` / `?fresh=install` on /dashboard/setup shows a half-set-up account;
  `#intro=5.4` on the landing freezes its makeover at that second, `#intro=off` skips it). The landing demos the
  product on itself (web/src/components/Makeover.tsx): it loads under an "old web" skin laid exactly over the real
  hero, the menu drops in, an ask types itself, and a crew of Clawds (the five leads and six smaller helpers, each
  riding a cursor) fixes it: every piece that changes is changed by one of them, before the real page is wiped in; any scroll, key or click skips it. Under the hero are the agents row
  (web/src/components/Agents.tsx, marks from Simple Icons) and the examples (web/src/components/Examples.tsx): each
  file in web/src/components/examples/mocks is one before/after card of a site (the contract is in
  examples/README.md; /lab/examples in the demo build shows every mock at full size). The rows are most of the
  landing's elements, so they draw their mocks only near the screen, pause off screen and move only by transforms. /docs
  (web/src/pages/Docs.tsx) is the public setup guide. The crew sprites are in web/public/crew (MIT); the extension
  carries two of them in extension/crew.
- `scripts/pack-extension.mjs`: zips extension/ for the site's download (web's prebuild runs it).
- The mark (a white wrench crossed with a paintbrush, cut out of a purple tile) has two cuts: detailed for 40px and
  up, plain below.
  web/src/components/Brand.tsx draws both; extension/icons/icon.svg and icon-small.svg, web/public/brand/ and
  store/art.html hold copies. `bash scripts/render-icons.sh` re-renders the extension's PNG icons.
- `launcher/tamperagent-launcher.mjs`: one dependency-free file people run on their computer (`npm run launcher`, served at
  /download/ by web's prebuild). It listens with wait_for_message and starts their agent CLI headless for each message
  (Claude Code with only TamperAgent's tools, Codex read-only, Cursor, Gemini, or any --command), then posts its answer
  with reply. test/cloud.test.mjs drives it with test/fake-agent.mjs.
- `bridge/`: the older local MCP bridge for offline development (`npm run bridge`).
- `ops/`: provision.sh and deploy.sh (Lightsail + Caddy + systemd), Porkbun DNS, Resend setup.

## Working on it
- `npm test` at the root runs everything: the local-bridge test, the cloud end-to-end test (real
  server + real extension background against a fake `chrome`, driven by an MCP client) and the
  server's API tests. Run it after any change to extension/, server/ or tool shapes.
- New agent tool: add it to server/src/tools.js (schema, scope, where), implement it in
  extension/actions.js (`execTool` for page tools, `browserTool` otherwise), give it chat labels in
  `LABELS`, and add a check to test/cloud.test.mjs.
- `npm run build` re-bundles the Claude SDK into extension/lib/anthropic.mjs after an SDK upgrade.
- After changing extension files the user reloads the extension in chrome://extensions.
- Deploy: `npm run deploy` (`--api-only` / `--web-only`); it runs the server tests first. Secrets
  live only on the server in /etc/tamperagent/env. SSH: `ssh -i ~/.ssh/tamperagent_lightsail
  -o IdentitiesOnly=yes -o IdentityAgent=none ubuntu@tamperagent.com` (port 22 is open only to the
  operator's address in the Lightsail firewall).
- Launched on 2026-11-29: `/` is the landing, unknown paths are <NotFound />, and Caddy serves the extension zip at
  `/download/`. The extension isn't in the Chrome Web Store yet, so people load it unpacked (see /docs). Signups are
  open; adding `SIGNUPS=closed` to /etc/tamperagent/env and restarting the service closes them again (existing
  accounts still sign in, unknown emails get no code). web/src/pages/ComingSoon.tsx is kept but not routed.
- Keep personal data out of the repo: no real emails, addresses or page content in code, tests,
  fixtures or screenshots (use example.com and documentation IP ranges).
