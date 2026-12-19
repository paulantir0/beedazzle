# BeeDazzle

Site https://beedazzle.app, API https://api.beedazzle.app. Everything is named BeeDazzle: the server's /opt/beedazzle,
/etc/beedazzle/env, beedazzle.service and beedazzle.db, `bd_` token and cookie prefixes, `beedazzle-*` runtime messages,
~/.config/beedazzle (Porkbun and Resend keys) and ~/.ssh/beedazzle_lightsail. The only old name left is the Lightsail
instance `tamperagent-prod` and its static IP `tamperagent-ip`: AWS can't rename either.

Change any website by asking. A Chrome extension (MV3, `extension/`) saves per-site CSS/JS "mods"
as `chrome.userScripts` and gives AI agents control of the browser. Agents connect to the hosted
API (`server/`, live at https://api.beedazzle.app/mcp) over MCP; the extension holds a WebSocket
to the same server. The website and dashboard (`web/`) live at https://beedazzle.app.
docs/API.md is the contract between the parts; docs/SECURITY.md is the security model.

## Layout
- `extension/`: background.js (connection to the cloud or the local bridge, runs agent tools,
  keybind menu), sync.js (keeps the same changes in every browser signed in to the account; server/src/sync.js is the other side), actions.js (tab, page and mod operations), cdp.js (DevTools protocol: real input,
  screenshots, network/console capture), page-tools.js (functions injected into pages; each must be
  self-contained), palette.js (the Ctrl+Shift+K menu), quickpanel.* (the side panel: one chat about the current site, a model picker with Local models (the
  app's Claude Code/Codex) and Cloud ones (BeeDazzle AI, an own key), the site's changes behind the site name, and dictation through dictate.js; mic.html asks
  for the microphone once, since the side panel can't), sidepanel.* (the older full panel, now "Advanced settings"),
  agent.js (the prompt, tools and Claude loop for API mode), providers.js (API mode with the user's own key: Anthropic,
  and OpenAI, Google Gemini and OpenRouter through one Chat Completions loop; and "BeeDazzle", BeeDazzle AI on the
  account's free credits, signed in with the panel's token, the default for a signed-in person without a key of their own),
  credits.js (the credits left, from GET /v1/ai/balance, for the panel and Advanced settings), shared.js (mod storage and
  user-script registration), analytics.js (usage analytics, docs/ANALYTICS.md: a fetch batcher to beedazzle.app/ph that pages hand
  their events to the background through; "Share usage analytics" in the panel's bee menu and Advanced settings; a
  development copy never sends). The panel offers "Use BeeDazzle AI" while the app isn't ready. The mod hub is hub.js + hub-install.*: beedazzle.app asks to install a mod through
  `externally_connectable`, the extension fetches that exact version, checks its sha and asks in its own window; hourly
  update checks offer new versions and turn off mods BeeDazzle took down; "Share publicly" hands a draft to the website.
  The panel and the menu wear the site's look (white, black type, honey yellow #FFD739, a serif for headings)
  and follow the system light/dark setting; the menu's glow is honey. store/art.html (the Chrome Web Store images,
  `bash store/render.sh`, which also screenshots the extension via store/capture.mjs) follows the same look.
- `extension/featured/`: the six built-in mods (Record room, Liftoff, Next up, Garden, Pollinate, Last light), shipped in the
  extension and the app (featured-mods.js, desktop/featured.mjs) and published in the marketplace as @paulantir0; docs/SHOWCASE.md
  has the details. Record room's script is built: edit script.js, space.js or the shaders, then `node scripts/build-record-room.mjs`.
  Its 3D data (record-room.bin) is also served by the site under /mod-sets/ by its SHA-256, so old copies keep working.
- `server/`: Node 24, no framework, SQLite through `node:sqlite`. main.js wires auth.js (email
  sign-in, sessions), google.js ("Continue with Google", run on the server; client in Google Cloud project
  beedazzle-516920, set up by ops/google/setup-google-signin.sh), tokens.js (agent/browser tokens, scopes), oauth.js (OAuth 2.1 for connectors),
  device.js (browser linking), relay.js (browser WebSockets), mcp.js + tools.js (the MCP endpoint
  and tool list), dashboard.js (website API), stats.js (`GET /api/stats`, "What you've done" on the dashboard's Home,
  counted from mods and events), security.js (audit log, IP tracking, alert emails), analytics.js
  (PostHog: `capture(userId, event, props)` from any file, batched in the background, off without POSTHOG_KEY,
  under tests and for accounts that turned off "Share usage analytics"), hub.js (the mod
  hub: public handles, repos whose versions are full file snapshots, suggestions, stars, remixes, installs, reports
  and takedowns, drafts from the extension/app, the app's install queue; mounted at /api/hub and /v1/hub) and
  hub-git.js (read-only `git clone` of a hub repo over git's dumb HTTP protocol, objects built in memory; Caddy
  routes beedazzle.app/mods/*/*.git there).
  servers.js is agent servers (docs/AGENT-SERVERS.md): Linux servers for people's agents, one Fargate task per running
  server behind a gateway on AWS (ops/servers/) or this machine's Docker (servers-docker.js), stopped when idle and woken by
  a web request, SSH or a tool call, counted in server hours per plan; off unless SERVERS_PROVIDER is set.
  ai.js is BeeDazzle AI: Claude and GPT for signed-in people on BeeDazzle's AWS account through Amazon Bedrock
  (ai-bedrock.js: SigV4 and the event stream, no AWS SDK), behind an Anthropic-Messages and an OpenAI-Chat-Completions
  endpoint (ai-anthropic.js, ai-openai.js: Converse translation), with a ledger that holds each request's worst case
  and settles it, $10 of credits for the first 100 accounts, and people's own keys sealed with AES-256-GCM
  (ai-keys.js). ai-chats.js keeps the text of those chats for the Usage page's history until the person deletes it
  (requests grouped into chats by hashes of their messages, since the extension sends no chat id; no pictures; 1 MB a chat). Prices are one dated table in ai-models.js. Tests run against server/test/fake-ai.js, never AWS.
  Live on AWS since 2026-12-18 (SERVERS_PROVIDER=aws) for plans that include servers and the accounts in SERVERS_ALLOW;
  gateway code ships with `bash ops/servers/deploy-gateway.sh`, not with the site's deploy.
  billing.js is paid plans through Stripe (no SDK: stripe.js makes the REST calls and checks webhook signatures itself):
  Checkout for a plan or a pack of prepaid credits, Stripe's customer portal, and the webhook at /v1/stripe/webhook,
  each event handled once. Every price, allowance, markup and agent-server limit is in plans.js (the website reads
  it through GET /api/billing/plans; ops/stripe/setup-stripe.mjs makes the Stripe prices from it); wallet.js spends
  BeeDazzle AI's credits in order: free, then the plan's monthly credits, then prepaid. `planLimits(userId)` is
  what the agent-servers part reads. Off (404, no prices on the site) until /etc/beedazzle/env has the STRIPE_
  lines (`bash ops/stripe/go-live.sh` asks for the key and does the rest; ops/stripe/README.md); tests run against server/test/fake-stripe.js, never Stripe.
- `web/`: Vite + React 19 site and dashboard in BeeDazzle's look, designed by Paul's girlfriend (GitHub di4rm4d4):
  white page, black type, honey yellow #FFD739 as a fill (buttons, active rows, badges; never as text), Fraunces
  headings with Inter for UI, self-hosted as subset WOFF2 in web/public/fonts (scripts/make-fonts.py makes them from web/src/assets/beedazzle/; bump the file number when they change, since Caddy caches /fonts/ for good), and her yellow "B" tile as the mark. Light AND dark
  everywhere: tokens in web/src/styles/tokens.css are light-dark() pairs; public/theme.js (blocking, before the CSS;
  the CSP forbids inline scripts) applies the saved choice from localStorage `bd-theme`, and src/lib/theme.ts +
  components/ThemeToggle.tsx (System / Light / Dark) sit in the landing nav, the /docs bar and every dashboard
  header. Every website page (landing nav, /docs bar, /privacy, 404) has the same components/DashboardButton.tsx:
  "Go to dashboard" when signed in, "Sign in" when not; lib/session.ts remembers the answer in localStorage
  `bd-signed-in` and checks /api/me once per page load after the first paint (the dashboard updates it on sign-in and
  sign-out). The dashboard opens on Home (app/DashboardHome.tsx: "What you've done" from /api/stats, a "Finish setting
  up" card until Setup is done, and "AI used" once /api/ai/balance answers); Security (app/SecurityView.tsx) holds
  sessions, browsers, dictation, agents, the IP addresses (app/IpsView.tsx's IpsSection, `#ips`; /dashboard/ips
  redirects there) and the email alerts. Words, the same as the extension panel and the app window: a saved CSS/JS
  change is a "change" (never "mod" on screen; `mods` stays in code and the API), the desktop program is "the BeeDazzle
  app", "IP address" not "IP". PostHog (web/src/lib/analytics.ts: pageviews, clicks, heatmaps, web vitals, errors, replays and the named
  events in docs/API.md, "Usage analytics") loads after the page is idle, through Caddy's first-party `/ph` proxy; every
  event and replay goes through lib/scrub.ts (emails, IPs, tokens, keys and codes never leave the page) and secrets
  are marked `ph-no-capture`; lib/session.ts's /api/me check identifies signed-in visitors on every page. It is off in development and the demo unless `VITE_POSTHOG=1`, for visitors with Do Not
  Track or Global Privacy Control while signed out, and for accounts with Settings' "Share usage analytics" off.
  `VITE_MOCK=1` runs it on demo data with no server (`?fresh` / `?fresh=install` on
  /dashboard/setup shows a half-set-up account, `?fresh=app` one that only uses the BeeDazzle app;
  `?credits=new|out|gone|off|busy` on /dashboard/usage shows each state of the AI credits). app/UsageView.tsx is the
  Usage page: credits left, spend by day and model, the kept BeeDazzle AI chats (`#chats`; each opens at
  /dashboard/usage/chats/:id, app/UsageChatView.tsx, with tool calls as plain-word steps from lib/chat.ts; chat words are
  `ph-no-capture`), recent requests, and adding or removing your own Anthropic/OpenAI key (`#keys`). Paid plans: pages/Pricing.tsx
  (/pricing: the plans, what a typical change costs per model in plain words, the per-million table behind a disclosure),
  app/PlanView.tsx (the dashboard's Plan: plan, free/monthly/prepaid credits, buying, Stripe's portal, invoices) and
  pages/Terms.tsx (/terms); lib/billing.ts asks GET /api/billing/plans once per page load, and the Pricing and Plan links
  show only while paid plans are on. Every number comes from the server (server/src/plans.js), never from the page;
  `?plan=free|payg|plus|pro|past_due|cancelling|off` on /dashboard/plan and `?billing=off` on /pricing show each state in
  the demo. The homepage renders pages/More.tsx (also available at /more), with the big
  "BeeDazzle" hero, draggable bee-cat mascots (components/BeeSky.tsx +
  bees/scene.js, using the transparent web/src/assets/beedazzle/bee-cat.png illustration selected by Diana), the agents row, docs and privacy content. The homepage shows the YouTube film (components/Film.tsx: our poster and controls over the embed, loaded on press); the examples row was taken off it on 2026-12-19 and is kept in the code. The examples (web/src/components/examples/Rows.tsx, a chunk of its own that components/Examples.tsx loads once the page is up):
  each file in web/src/components/examples/mocks is one before/after card of a site (the contract is in
  examples/README.md; /lab/examples in the demo build shows every mock at full size); the landing shows two pictures of
  each mock (examples/images, taken by `npm --prefix web run render:examples`, which the tests and the build require after
  any mock change), and the drift, the wipes and the bee-cats' float are Web Animations, never CSS animations (React's
  animationiteration listener makes Chrome wake the main thread for every CSS animation); they stop off screen and in a
  background tab, and can be dragged. `npm --prefix web run perf:landing` measures the landing after a build. /docs (web/src/pages/Docs.tsx) is
  the public setup guide. The mod hub's pages are in web/src/hub/ (api.ts is its client; HubLayout the public frame):
  /mods (Sites | Apps), /mods/<handle>/<slug> (repo/RepoPage.tsx: code, history and diffs, suggestions, install),
  /mods/new (publish, from ?mod=<dashboard mod> or ?draft=<id>), /u/<handle>; the demo data is web/src/mock-hub.ts.
  Everything people write there renders as text (hub/Markdown.tsx builds React elements, never HTML); hub/extension.ts
  asks the extension to install (it confirms in its own window). The bee-cat is the only mascot: small ones are components/BeeCat.tsx (web/public/brand/cat-bee.png),
  extension/icons/cat-bee.png (panel, palette, setup pages, the app window's working sign) and the extension icons; the
  old bee crew sprites are gone. Preserve the archived square bee and its attribution in web/src/assets/beedazzle/BEE-MODEL.md.
  scripts/bees/make_bee.py generates the earlier rounded mascot, not the archived square model.
- `scripts/pack-extension.mjs`: zips extension/ for the site's download (web's prebuild runs it). `--store` writes the Chrome
  Web Store upload (dist/beedazzle-<version>.zip) after checking what the store would refuse; store/LISTING.md holds every
  answer the store dashboard asks for, and a new permission or version needs its row/zip name there or the store pack stops.
- `scripts/publish-extension.mjs` sends that zip to the Chrome Web Store through its API: .github/workflows/publish-extension.yml
  runs it on every push to main that touches extension/, and it uploads and submits for review only when the manifest
  version is one the store hasn't seen, so a release is a version bump. The workflow's header says how it signs in (no key).
- The mark is her yellow rounded square with a black "B" (a hand-tuned cut for 16px).
  web/src/components/Brand.tsx draws it; extension/icons/icon.svg and icon-small.svg, web/public/brand/ and
  store/art.html hold copies. The extension's own icons are the bee-cat instead (toolbar, side panel, setup page):
  `bash scripts/render-icons.sh` renders them, cat-bee.png and the website's brand images from desktop/assets/CatBee.png.
- `desktop/`: the BeeDazzle app (Diana's macOS companion; she owns the Mac side). `companion.mjs` and the other `*.mjs`
  are shared by every OS (local MCP on 127.0.0.1:8798, extension pairing, Codex/Claude Code runs, installed Discord/Notion
  over CDP with listener ownership checks in cdp.mjs, listeners.mjs and listeners-windows.mjs; native-host.mjs registers the Chrome
  native messaging host that lets the paired extension start the app); `*.swift` is the Mac shell, whose main window shows the same
  page as Linux and Windows: `desktop/host/mac-host.mjs` runs `Shell` between the Swift app and the companion (desktop/MAC-WINDOW.md). On Linux and
  Windows the shell is `desktop/host/host.mjs` (Node: starts the companion, answers its host requests through
  `linux.mjs`/`windows.mjs`, and serves its window as a local page in `host/ui/`, opened as a Chrome/Edge app window).
  host/PLATFORMS.md is the adapter contract. Linux and Windows also have the floating bee (host/sidebee.mjs: one bee above
  other windows wherever it is dragged, its spot remembered per screen setup in bee.json, its box for the last app in front
  from the adapter's `watchForeground`; sidebee-electron.mjs draws the bee and the box, which is the window's page at `/box`)
  and update themselves (host/updater.mjs checks /download/<os>-release.json, downloads and checks the SHA-256, then
  runs the installer the bundle carries in installer/, which quits the app, keeps one backup and restarts it).
  test/update-linux.e2e.mjs and .github/workflows/update-windows.yml update a real installed copy twice. Native Windows apps (not Electron) are changed while they run by
  `desktop/windows-native/`: engine/ (the pinned Frida 17 that build-windows.mjs bundles, attached from a helper process;
  pe.mjs/policy.mjs read an app and refuse system, security, elevated, anti-cheat and game apps, with desktop/games.mjs)
  and kits/ (win32, qt, xaml, dotnet, uia: how each UI framework is restyled). Each folder's README is its contract.
  .github/workflows/windows-native.yml drives real BeeDazzle.exe against fixture apps on windows-latest;
  ops/windows-test-vm/ runs the same on a throwaway Windows VM. Data folder: desktop/paths.mjs. Usage analytics:
  desktop/analytics.mjs (docs/ANALYTICS.md), one per process for the companion and the Linux/Windows shell, sharing analytics.json and
  never sending from a source checkout, a test run or CI. Never force-quit an app: SIGTERM or
  `taskkill` without /F only. Builds: `npm run build:macos|build:linux|build:windows`, then `scripts/stage-<os>-download.mjs`;
  Linux and Windows bundle the pinned official Electron 45.6.1 (zip and binary SHA-256s in the build scripts, cached in
  dist/cache) with resources/app/main.mjs importing host.mjs: Linux's `beedazzle` is Electron's binary, unchanged, behind the
  `BeeDazzle` sh launcher (adds --no-sandbox only where Chromium's sandbox can't start); Windows' BeeDazzle.exe is electron.exe
  with our icon and version info set by resedit (pinned devDependency, so `npm ci` first). Anything that runs the bundled
  binary as Node needs ELECTRON_RUN_AS_NODE=1. Installers are web/public/install-{macos.sh,linux.sh,windows.ps1};
  `scripts/smoke-desktop.mjs <app>` checks an installed copy (on Linux under xvfb-run when there is no display).
  Linux/Windows run on the same companion version (`scripts/companion-version.mjs` reads it from companion.mjs).
  The mod hub's desktop half: desktop/hub.mjs (companion, every OS: a saved change as hub files, a confirmed hub version
  saved as a change, which change came from or went to the hub, in state.hub) and desktop/host/hub.mjs (the Linux/Windows
  window: the install queue, `beedazzle://install?…` links, the confirm pinned to a version and its sha, authors' updates,
  "Share publicly" drafts, "Browse mods for <app>"). The installers register `beedazzle://` for the user; the link reaches
  the running copy through Electron's second instance or ui-server's /api/link. test/hub-apps.test.mjs uses a fake hub.
- `launcher/beedazzle-launcher.mjs`: one dependency-free file people run on their computer (`npm run launcher`, served at
  /download/ by web's prebuild). It listens with wait_for_message and starts their agent CLI headless for each message
  (Claude Code with only BeeDazzle's tools, Codex read-only, Cursor, Gemini, or any --command), then posts its answer
  with reply. test/cloud.test.mjs drives it with test/fake-agent.mjs.
- `bridge/`: the older local MCP bridge for offline development (`npm run bridge`).
- `ops/`: provision.sh and deploy.sh (Lightsail + Caddy + systemd; the Caddyfile also forwards beedazzle.app/ph to
  PostHog), Porkbun DNS, Resend setup. support@beedazzle.app (the
  privacy policy's and the Chrome Web Store's contact) is a Porkbun email forward: keep the apex MX and SPF (see ops/email/dns-records.json).

## Working on it
- Any text people read (site, dashboard, extension, app, emails, docs) uses the words in docs/WORDS.md: one name for
  each thing, the dashboard's words as the reference.
- `npm test` at the root runs everything: the local-bridge test, the cloud end-to-end test (real
  server + real extension background against a fake `chrome`, driven by an MCP client) and the
  server's API tests. Run it after any change to extension/, server/ or tool shapes.
- New agent tool: add it to server/src/tools.js (schema, scope, where), implement it in
  extension/actions.js (`execTool` for page tools, `browserTool` otherwise), give it chat labels in
  `LABELS`, and add a check to test/cloud.test.mjs.
- `npm run build` re-bundles the Claude SDK into extension/lib/anthropic.mjs after an SDK upgrade.
- After changing extension files the user reloads their development copy in chrome://extensions. Everyone else gets the
  extension from the Chrome Web Store (store/LISTING.md has the listing): a change reaches them only after its `--store` zip
  is uploaded and passes review.
- Deploy: `npm run deploy` (`--api-only` / `--web-only`); it runs the server tests first. Secrets
  live only on the server in /etc/beedazzle/env (with POSTHOG_KEY, the public PostHog project token the server sends with). Without SSH access (Diana, or away from home): the Deploy
  button in GitHub Actions, or `gh workflow run deploy.yml -f part=everything|website|api`; it deploys main and
  runs the same script. .github/workflows/deploy.yml says how it gets through the firewall and how to revoke it. SSH: `ssh -i ~/.ssh/beedazzle_lightsail
  -o IdentitiesOnly=yes -o IdentityAgent=none ubuntu@beedazzle.app` (port 22 is open only to the
  operator's address in the Lightsail firewall).
- Launched on 2026-11-29: `/` is the landing, unknown paths are <NotFound />, and Caddy serves the extension zip at
  `/download/`. The extension is in the Chrome Web Store (https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba);
  the site, both app windows and the Mac app link there and no longer offer Load unpacked. Signups are
  open; adding `SIGNUPS=closed` to /etc/beedazzle/env and restarting the service closes them again (existing
  accounts still sign in, unknown emails get no code). web/src/pages/ComingSoon.tsx is kept but not routed.
- Keep personal data out of the repo: no real emails, addresses or page content in code, tests,
  fixtures or screenshots (use example.com and documentation IP ranges).
