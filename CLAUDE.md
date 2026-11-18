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
  agent.js (Claude API mode prompt/tools/loop), shared.js (mod storage and user-script registration).
- `server/`: Node 24, no framework, SQLite through `node:sqlite`. main.js wires auth.js (email
  sign-in, sessions), tokens.js (agent/browser tokens, scopes), oauth.js (OAuth 2.1 for connectors),
  device.js (browser linking), relay.js (browser WebSockets), mcp.js + tools.js (the MCP endpoint
  and tool list), dashboard.js (website API), security.js (audit log, IP tracking, alert emails).
- `web/`: Vite + React 19 site and dashboard (dense, hairline, warm-neutral design system). `VITE_MOCK=1` runs it on
  demo data with no server (`?fresh` / `?fresh=install` on /dashboard/setup shows a half-set-up account; `#scene=3.3`
  on the landing freezes the crew animation at that second). The crew sprites are in web/public/crew (MIT); the
  extension carries two of them in extension/crew.
- `scripts/pack-extension.mjs`: zips extension/ for the site's download (web's prebuild runs it).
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
- Keep personal data out of the repo: no real emails, addresses or page content in code, tests,
  fixtures or screenshots (use example.com and documentation IP ranges).
