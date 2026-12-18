# BeeDazzle

Change any website, and desktop apps like Discord, Slack or VS Code, by asking. BeeDazzle gives the AI
agent you already use (Claude Code, Codex and others) a way to read, operate and permanently restyle what
you see, in your own signed-in browser and apps, with every change saved and undoable.

![The beedazzle.app homepage: the BeeDazzle title between two bee-cats, above before-and-after cards of Discord, ChatGPT and a government form](docs/screenshots/landing.png)

- **Ask from anywhere.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on any page for a small
  menu: ask for a change, or turn this site's changes on and off. The panel has the whole chat,
  and the app's window keeps a chat per app. Type or dictate.
- **Changes stick.** Each change is CSS and/or JavaScript that runs on that site, or in that app,
  every time until you turn it off. **Undo** steps back.
- **Your agent, your subscription.** The BeeDazzle app runs your signed-in Claude Code or Codex
  CLI. No API key, and no BeeDazzle account unless you want dictation.
- **Share them.** [beedazzle.app/mods](https://beedazzle.app/mods) is a public hub of mods for sites and
  apps. Each one is a small repo: its code, its history of versions with diffs, suggested changes the
  author can accept, remixes, and `git clone`. Install in one click, after seeing the code.
- **Real control, for debugging too.** Agents can read pages, click and type with real input
  events, take screenshots, read network requests and console errors, and send DevTools commands.
- **Locked down.** Codes to approve local connections, and per-connection tokens. A BeeDazzle account
  adds email sign-in, per-token permissions, an activity log with the IP address of every action and
  one-click revocation.

## Get it

Install the [BeeDazzle app](https://beedazzle.app/docs) for your computer. On a Mac it changes Safari
and Chrome pages by itself; on Windows and Linux, websites go through the Chrome extension.

| | Download | Or install from a terminal |
|---|---|---|
| **macOS** 13+, Apple Silicon | [beedazzle.app](https://beedazzle.app/docs#macos) | `curl -fsSL https://beedazzle.app/install-macos.sh \| bash -s -- --allow-unnotarized` |
| **Linux** desktop, x86-64, glibc 2.28+ | [beedazzle.app](https://beedazzle.app/docs#linux) | `curl -fsSL https://beedazzle.app/install-linux.sh \| bash` |
| **Windows** 10/11, x64 | [beedazzle.app](https://beedazzle.app/docs#windows) | `irm https://beedazzle.app/install-windows.ps1 \| iex` (PowerShell) |

All three are previews: the Mac app is not notarized yet and the Windows build is not code-signed.
Each installer checks the download's SHA-256 against the release manifest, installs for your user
only, keeps the previous copy as a backup and never force-quits anything. Each app brings what it runs
on (Node.js on macOS, Electron on Linux and Windows), so there is nothing else to install.

**Safari or Chrome on a Mac, without the extension:** turn on **Allow JavaScript from Apple Events**
(Safari settings → Developer, or Chrome → View → Developer), click the bee on a website and approve
BeeDazzle's Automation request. See [browser setup and permissions](desktop/README.md#safari-and-chrome).

**The BeeDazzle extension:** with the BeeDazzle app open, click **Add to Chrome** on
[BeeDazzle in the Chrome Web Store](https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba).
The setup page Chrome opens connects to the app by itself (a copy not from the store shows a code to
approve in the app). For JavaScript changes, also turn on **Allow User Scripts**; the setup page has the button.

### What works where

| | macOS | Linux | Windows |
|---|:-:|:-:|:-:|
| CSS changes to websites in Safari and Chrome, without the extension | ✓ | – | – |
| Websites, through the Chrome extension | ✓ | ✓ | ✓ |
| The installed Discord app | ✓ | ✓ (deb, tar and snap; Flatpak not yet tested) | ✓ |
| The installed Notion app | ✓ | Notion has no Linux app | ✓ |
| Other apps built on Electron, Chromium or CEF (Slack, VS Code, Obsidian, Spotify…) | ✓ | ✓ | ✓ |
| The floating bee: one small bee above your windows, wherever you drag it, with a box to ask for a change to the app you were using (live steps, cost, dictation); hide it and show it again from the tray or by opening BeeDazzle | ✓ (the box for websites styles Safari and Chrome over Apple Events) | ✓ (X11, and Wayland through XWayland, where it asks which app) | ✓ |
| Native apps: Accessibility mappings, Java runtime injection | ✓ | – | – |
| Native apps changed while they run, no restart (Win32, WinForms and WPF, .NET Framework, Qt, WinUI and Store apps such as Calculator, Notepad and Paint) | – | – | ✓ |
| Connect any MCP agent to the app (stdio or HTTP) | ✓ | ✓ | ✓ |
| The app's window: chats per app, every change with its switch, live steps, cost, dictation | ✓ its own window (WebKit), plus the menu bar | ✓ its own window (Electron) | ✓ its own window (Electron) |
| Open at login | ✓ | ✓ | ✓ |
| Updates itself: “Update to …” by its version, or by itself while you aren't using it | – | ✓ | ✓ |
| The mod hub: share an app change publicly, install other people's app mods (Install on beedazzle.app, or a `beedazzle://` link), authors' updates offered | ✓ in its window (Install on beedazzle.app; no `beedazzle://` links yet) | ✓ | ✓ |

To change an installed app, BeeDazzle reopens it once with a debugging port bound to `127.0.0.1`,
checks that the port really belongs to that app, and connects. It asks the app to quit normally and
never force-quits: if an app hides in the tray instead, quit it there and click **Reconnect**. Changes
come back whenever the app reopens while BeeDazzle is running, and the app on disk is never modified.

## How it works

```
                     your Claude Code / Codex (your subscription)
                                    │ MCP
 Chrome extension ──pairing──▶ BeeDazzle app (127.0.0.1:8798) ──DevTools──▶ Discord, Notion, …
 (your tabs, mods)              companion + window                          (loopback only)
```

The **companion** (`desktop/companion.mjs` and its modules) and the **window** (`desktop/host/`: a
local page and the Node shell that serves it) are the same on every OS. On macOS the Swift app
(`desktop/*.swift`) shows that page in its main window and answers the companion's requests for the
Mac (apps, Accessibility, the floating bee, Safari and Chrome); on Linux and Windows a small Electron shell
does. See [desktop/README.md](desktop/README.md) and [desktop/MAC-WINDOW.md](desktop/MAC-WINDOW.md) for
the Mac app and [desktop/host/PLATFORMS.md](desktop/host/PLATFORMS.md) for Linux and Windows.

### Your BeeDazzle account (hosted mode)

The extension can also connect to the hosted API instead of the app, for agents that can't run on
your computer (Claude.ai, ChatGPT) or several agents at once:

```
 your agent ──MCP──▶ api.beedazzle.app ◀──WebSocket── BeeDazzle extension ──▶ your tabs
 (Claude Code,        sign-in, tokens, OAuth,           (runs tools, saves mods
  ChatGPT, …)         audit log, relay                   as Chrome user scripts)
                             ▲
                      beedazzle.app: your dashboard
```

Sign in at [beedazzle.app](https://beedazzle.app) with your email or Google (every page of the
site has a **Go to dashboard** button once you're signed in). The dashboard's **Home** shows what
you've done so far: changes made, sites changed, the requests your agents ran. Its
**Setup** checklist links your browser to your account, and **Copy setup prompt** creates an agent token
and a prompt that tells Claude Code, Codex, Gemini CLI or Cursor how to add BeeDazzle to its config.
Claude.ai and ChatGPT add a custom connector with the URL `https://api.beedazzle.app/mcp` and sign in
with OAuth.

- No agent session open? The **launcher** (`launcher/beedazzle-launcher.mjs`, also at
  beedazzle.app/download/beedazzle-launcher.mjs) waits for your messages and starts your agent CLI
  in the background for each one.
- **BeeDazzle AI**: signed in, the extension can use Claude (Opus, Sonnet, Haiku) and GPT through
  BeeDazzle, with no subscription or key. The first 100 accounts that use it get $10 of credits; the
  dashboard's **Usage** page shows what's left and what each request cost, and takes your own Anthropic
  or OpenAI key for when they run out (stored encrypted, used by BeeDazzle's server for you).
- **Usage analytics:** the site, the dashboard and the server send usage events to PostHog through
  beedazzle.app/ph, with what you type and anything secret masked; **Share usage analytics** in
  Settings turns it off ([what is sent](docs/SECURITY.md#usage-analytics-posthog)).
- **The mod hub** (`server/src/hub.js`, pages in `web/src/hub/`): "Share publicly" on a mod (dashboard Sites,
  or the panel's list of changes) publishes it as a repo at `beedazzle.app/mods/<handle>/<slug>`. Others
  read the code and history, suggest changes, remix it or install it: the extension shows the code and the
  sites it runs on in its own window before anything is saved, and offers later versions without applying
  them. App mods install through the BeeDazzle app the same way. The API is in docs/API.md, "Mod hub".
- The extension's **Advanced settings** also offer **your own API key** (Anthropic, OpenAI, Google Gemini or
  OpenRouter, called straight from the panel) and a **local bridge** for offline development.

| What you've done | Sites you've changed |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Sites](docs/screenshots/sites.png) |
| **Security: sessions, browsers and agents** | **…and every IP address that used your account** |
| ![Security](docs/screenshots/security.png) | ![IP addresses in Security](docs/screenshots/ips.png) |
| **Activity, with IP addresses** | |
| ![Activity](docs/screenshots/activity.png) | |
| **Connect any agent** | **The menu (Ctrl+Shift+K)** |
| ![Connect](docs/screenshots/connect.png) | ![The Ctrl+Shift+K menu](docs/screenshots/menu.png) |

## Tools agents get

| | |
|---|---|
| Chat | `wait_for_message`, `reply` |
| Tabs | `list_tabs`, `open_tab`, `navigate` (also back/forward), `activate_tab`, `close_tab`, `reload_tab` |
| Reading | `get_page` (outline or text, scoped by selector), `query_page`, `find`, `screenshot` (visible, full page, one element, background tabs) |
| Acting | `act` (click, type, fill, press, select, check, scroll, hover, wait for), `run_js` |
| Changes | `list_mods`, `save_mod`, `toggle_mod`, `delete_mod` |
| Debugging | `network_log`, `console_log`, `cdp` (any DevTools protocol command), `cookies` |
| Efficiency | `batch` (several calls in one round trip), `status`, `browsers` |

The app adds its own tools for installed apps (`list_apps`, `screenshot_app`, `undo` and more; see
[desktop/CONNECTING.md](desktop/CONNECTING.md)). In hosted mode, token permissions (`read`, `act`,
`mods`, `code`, `network`, `sensitive`) decide which tools an agent sees. See
[docs/SECURITY.md](docs/SECURITY.md) for the security model and [docs/API.md](docs/API.md) for the API.

The extension and the app send anonymous usage counts (which features are used, how requests went;
never prompts, pages, files or keys) unless you turn off **Share usage analytics** in their settings.
[docs/ANALYTICS.md](docs/ANALYTICS.md) lists every event.

## Repository

| | |
|---|---|
| `extension/` | The Chrome extension (Manifest V3): background worker, the menu (Ctrl+Shift+K), the panel, page tools |
| `desktop/` | The BeeDazzle app: the shared companion (`*.mjs`), the window and its Node shell for every OS (`host/`), and the macOS app (`*.swift`) |
| `server/` | The hosted API: Node 24, SQLite via `node:sqlite`, MCP, OAuth 2.1, browser relay, audit log, BeeDazzle AI (Bedrock) |
| `web/` | beedazzle.app, the docs and the dashboard (Vite + React) |
| `store/` | The Chrome Web Store listing (`LISTING.md`) and its images |
| `docs/` | The API contract, the security model, deployment and distribution notes, screenshots |
| `launcher/` | One-file launcher that answers hosted-mode messages with your agent CLI |
| `bridge/` | A local MCP bridge for offline development |
| `scripts/` | Builds, staging and checks for the three app downloads, the extension zip, icons and fonts |
| `ops/` | Server provisioning and deploy (AWS Lightsail, Caddy, systemd), DNS (Porkbun), email (Resend) |
| `test/` | Unit and end-to-end tests: the real server, extension and companion code, fakes for Chrome and each OS |

## Development

```sh
npm install && npm --prefix server install && npm --prefix web install
npm test                       # companion, shells, packaging, extension, cloud end-to-end and server tests
npm --prefix server run dev    # API on 127.0.0.1:8787, emails printed to the console
npm --prefix web run dev:mock  # the site on demo data, no server needed (PostHog off; VITE_POSTHOG=1 turns it on)
npm run dev:window             # the Linux/Windows app window on demo data: http://127.0.0.1:8797/start
node desktop/host/host.mjs     # run the Linux/Windows app from the checkout (Node 22+)
```

A running BeeDazzle app owns `127.0.0.1:8798`; the tests run their own companion on a spare port and
a temporary data folder, so they are safe to run beside it.

Building the app (macOS bundles Node.js 22.13.1, Linux and Windows Electron 45.6.1, each checked
against pinned SHA-256 values; the Windows build needs `npm install` for `resedit`):

```sh
npm run build:macos     # on a Mac with Swift tools: dist/BeeDazzle.app and the zip
npm run build:linux     # on any OS: dist/BeeDazzle-linux-x64.tar.gz
npm run build:windows   # on any OS: dist/BeeDazzle-windows-x64.zip
```

`node scripts/stage-<os>-download.mjs` checks a build and copies it with its release manifest to
`web/public/download`; `node scripts/smoke-desktop.mjs <app>` starts an installed Linux
(`BeeDazzle/BeeDazzle`, under `xvfb-run` without a display) or Windows (`BeeDazzle\BeeDazzle.exe`)
copy, checks it end to end and quits it.

### CI and releases

- **Companion preview** (`.github/workflows/companion-preview.yml`, every push to `main` and every
  pull request that touches more than the website, `docs/` or top-level notes) builds and tests all
  three: macOS on `macos-15`, Linux on `ubuntu-22.04` (installed with `install-linux.sh`, started,
  updated while running, uninstalled), Windows on `windows-2022` (real process, quit, shortcut and
  preview checks, the installer under Windows PowerShell 5.1 and 7, the installed copy started and
  updated). The website is built with all three downloads. Its jobs run side by side; a new push
  stops a pull request's older run.
- **Deploy** (`.github/workflows/deploy.yml`, run by hand from `main`) takes the three downloads
  from main's Companion preview run of the same commit (waiting for it if needed), or builds them
  when there is none, runs the tests, publishes the site and API, then compares the live
  manifests, downloads and installers byte for byte. `npm run deploy` does the same from a laptop
  once the downloads are staged. See [docs/WEBSITE-DEPLOYMENT.md](docs/WEBSITE-DEPLOYMENT.md) and
  [docs/MACOS-DISTRIBUTION.md](docs/MACOS-DISTRIBUTION.md).
- **Publish extension** (`.github/workflows/publish-extension.yml`, pushes to `main` that touch
  `extension/`) sends a new extension version to the Chrome Web Store for review. A release is a
  version bump in `extension/manifest.json` plus its zip name in `store/LISTING.md`.

Older change logs: [3 December](docs/CHANGES-2026-12-03.md), [4 December](docs/CHANGES-2026-12-04.md).

## Credits

- **Design:** the site and the look of the app and extension are by di4rm4d4. Headings use Fraunces
  (OFL) and the interface Inter (OFL).
- **Mascot:** the bee-cat, selected by di4rm4d4 (`web/src/assets/beedazzle/bee-cat.png`), is the
  homepage's draggable bee-cats, the small ones on the site, in the extension and the app window, and
  the extension's icons. The earlier 3D bee came from the scripts in `scripts/bees/`.
- **Earlier landing:** its cursor swarm was inspired by Joel Califa's
  [Swarm](https://github.com/califa/swarm-site); the choreography and code were our own.
- **Design passes** used Anthropic's [frontend-design](https://github.com/anthropics/skills) skill,
  [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0), Vercel's
  [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) and Apple's Human
  Interface Guidelines via [apple-hig-skills](https://github.com/raintree-technology/apple-hig-skills).
