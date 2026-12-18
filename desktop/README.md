# BeeDazzle for macOS · 0.19.3 preview

> This page is about the Mac app. The same companion (`*.mjs` here) also runs on Linux and Windows inside a Node shell: see [host/PLATFORMS.md](host/PLATFORMS.md).
> On Linux and Windows the app also updates itself: its window says **Latest** next to the version or offers **Update to …**, which downloads the release, checks it against its published SHA-256 and installs it in place with the installer the app carries (`installer/`, the website's own). With **Update BeeDazzle by itself** on (the default) it does that while you aren't using it. It never quits under a working agent, keeps the previous copy as `BeeDazzle-backup-*` (only the newest one), and starts again the way it was running. See [host/PLATFORMS.md](host/PLATFORMS.md#updates).

**The window:** BeeDazzle's main window is the same one Linux and Windows have: chats per app, a home page with every change and its switch, live steps with timers, the step viewer with the agent's screenshots, API-equivalent cost, dictation, a model and thinking level per agent, light and dark. It opens at launch, from the Dock and from the menu bar's **Open BeeDazzle**. The Mac apps you turned on with the bee are in its sidebar with their chats and changes. The Mac's own settings are sections of its Settings page: the floating bee and the Mac apps you turned on, Accessibility, Safari and Chrome. The bee's box is the same page in its compact view for Discord, Notion and Mac apps (live steps, screenshots, cost, dictation); Safari and Chrome keep their own box. It works on macOS 13 too. See [MAC-WINDOW.md](MAC-WINDOW.md) for how it is built.

**The floating bee.** One small honey bee floats above your apps, wherever you drag it, and never follows an app's windows. Click it → **What do you want to change?** → ask your agent; the box opens next to the bee for the last app you were using. Hide it with the badge on its corner (or right-click → **Hide the bee**); show it again from the menu bar's **Show the bee**, Settings, or by opening BeeDazzle from the Dock.

**A single request box for your Mac apps.** Native Mac apps use their own exposed controls through Accessibility; arbitrary native restyling is not supported. Requests from the bee cannot create substitute overlay windows. Discord/Notion retain direct renderer reconstruction. The request box supports file attachments, drag/drop and Finder paste. See [the floating bee's guide and capability limits](SIDE-TOGGLE.md). Built-in agent runs now have **no elapsed-time limit** with manual Stop.

**Shared engines:** new Electron apps use the generic renderer engine; native controls use agent-generated, versioned mappings. Built-in runners require local subscription sign-in and never fall back to API-key billing. See [engine and mapping guide](SHARED-ENGINES.md).

The native menu-bar companion attaches to the **installed Notion and Discord apps**, reconstructs their interface using any connected MCP-compatible agent, and restores saved changes when those apps reopen. Existing official-app sessions and accounts remain in those apps. The former embedded live-account webviews have been removed from the product flow. Local WebKit reconstructions remain explicit demo fixtures.

The supplied bee artwork is used for the Finder/Dock icon, menu bar, main window and floating bee. The Mac build generates standard and Retina `.icns` representations from `desktop/assets/BeeDazzle.png`, preserving its transparency.

## Safari and Chrome

With the bee showing, the first time you bring a Safari or Chrome window forward, a setup card appears next to the bee. Each browser shows it once. Close it with **Got it** or switch apps. Click the bee → **Setup** to see it again. The card only shows instructions. It never requests access or changes settings by itself.

1. In Safari, open Settings → Advanced and show features for web developers. In Settings → Developer, enable **Allow JavaScript from Apple Events**. In Chrome the same option is under View → Developer. Only enable it in the browser you want to use.
2. Open a website, click the floating bee and ask “Make the article text 20px with 1.6 line spacing.” Allow BeeDazzle to control the browser when macOS asks. You can review or revoke this under System Settings → Privacy & Security → Automation. The browser setting permits scripts from any app you grant Automation access to.
3. Keep that tab selected. Use **Undo** to step back through saved changes. Styles are stored locally by browser and site (scheme, host and port), across tabs and profiles. **Restore website styles on return** is off by default. Turning it on checks the foreground site in browsers you’ve styled while the bee shows. A new request also restores styles for the selected site.

The app uses Apple Events in the running browser. A fixed script returns visible layout metadata and computed styles to the selected agent and applies local CSS. The agent receives no raw HTML, form values or article text through these tools. A changed document, a restricted page or denied permission stops the operation. This route does not provide arbitrary JavaScript, screenshots, browser controls or access to restricted content. The optional Chrome extension retains its own side panel, tools, chats and saved changes.

## Use and build

See [the concrete test guide](../docs/QUICKSTART.md). Enable an installed app once, then use **Settings → Connect another agent → Create and copy setup** and make requests in that agent’s own chat. The Codex/Claude Code quick-request box remains optional. See [connection instructions](CONNECTING.md). The companion must remain running. **Open at login** uses Apple's SMAppService and is opt-in. Closing the window keeps the companion running; Quit stops it.

Build with macOS 13+, Swift command-line tools, and Node 22.13.1:

```sh
npm run test:quickstart
npm run build:macos
open dist/BeeDazzle.app
```

Node is bundled; recipients need no npm installation. The third-party notices correspond to Node 22.13.1. Build on the intended architecture; this checkout produces Apple Silicon binaries. `BEEDAZZLE_NODE=/path/to/node` overrides the runtime. The build uses an available Apple signing certificate when exactly one exists; set `BEEDAZZLE_SIGN_IDENTITY` to choose one. Without a certificate it produces an explicitly marked ad-hoc preview, which may need Accessibility reauthorization after each rebuild. For Developer ID signing and Apple notarization, use the notarized release mode described in [MACOS-DISTRIBUTION.md](../docs/MACOS-DISTRIBUTION.md). Chrome Web Store distribution is separate.

## Installed-app lifecycle

`InstalledApps.swift` discovers signed app bundles using bundle IDs and Electron framework presence. Discord's current launcher layout is supported: the actual Electron bundle can live in its versioned Application Support updater directory. No account database, session token, or cookie file is read. No installed application bundle is modified.

Enabling asks a running app to terminate normally, waits up to ten seconds, and launches its real bundle with `--remote-debugging-address=127.0.0.1` and a free high port. It keeps the normal profile. A refused quit becomes a visible blocker; there is no force-quit. The companion monitors running applications. A subsequent ordinary Dock/Finder launch receives the same controlled restart if needed. Closing an app never causes it to reopen. Restart storms pause automatically; updates rediscover the actual bundle. If BeeDazzle restarts while an app is connected, it reuses that process/port binding.

`cdp.mjs` verifies the listening socket belongs to the expected app PID and is bound exclusively to loopback before connecting. Only page targets with an approved app URL are selected. Reconstructions default to an isolated renderer world. An explicit `world: main` allows integration with the application’s JavaScript environment. Both modes support saved CSS/JS registered for document loads, and namespaced persistent local feature storage. Additional windows are discovered. Multiple open windows require focus for DOM inspection; saved changes apply across the selected app's windows. Redirecting to an external login provider or website blocks tools and startup injection there.

`installed.mjs` owns enablement/reconnection, and never restarts, attaches to or keeps a game, a game launcher or an app with anti-cheat (`games.mjs`: Steam, Battle.net, Epic, EA, Riot and their games, by bundle, path or files, with the same words on every OS; one enabled before is turned off); `core.mjs` owns serialized save/revision/undo/restore transactions and rolls back runtime or disk failures. Mods and 20 undo snapshots live in `~/Library/Application Support/BeeDazzle/state.json` with mode 0600. Demo and installed targets are separate. Disabling removes active changes and startup hooks while keeping saved patches. Quit/reopen the app afterward to close its debugging listener.

Persistence means **saved and automatically reapplied while BeeDazzle runs**. It does not rewrite the signed application on disk. An app release that blocks debugging or changes its DOM can require a reconnection or revised patch. Unsupported versions report a blocker; there is no substitute app disguised as a successful attachment.

## Agent and browser connections

The companion's authenticated MCP/browser service listens on `127.0.0.1:8798`, with Host/Origin checks, native six-digit pairing approval and a fixed extension origin. The quick-request launcher uses a temporary token pinned to one target. External agents use independently revocable persistent credentials at `/agent/mcp` and select `discord` or `notion` explicitly on each call. Stdio is supported by a bundled bridge, and a JSON CLI fallback is available. Agent configuration contains a connection ID and local executable paths; the token is read from a mode-0600 file. Registry entries contain token hashes, not plaintext tokens. Website origins and unexpected Host headers are rejected.

External agents have DOM inspection, arbitrary JavaScript (isolated or main world), screenshots, click/type/key/scroll interaction, saved CSS/JS reconstruction, app/window selection, Undo and Restore original. Main-world code can access application globals and exposed bridges; it is intentionally powerful and should be given only to agents the user trusts. Reconstruction supports new frontend components and behavior, not only visual styling. Changes cannot grant server-side permissions or paid features that the service does not allow. Undo covers saved reconstructions, not messages, document edits or backend actions.

Each connection is independent of the built-in Codex/Claude runner and survives restarting BeeDazzle. Revoke blocks further requests. Local-only endpoints are not reachable by hosted agents without an authenticated relay; this release does not deploy one.
Claude runs without built-in tools and with only a temporary MCP configuration. Codex's inherited servers are disabled for the child process; shell/computer/browser/app tools and web search are disabled. The user's CLI sign-in and usage limits apply. BeeDazzle does not create an API key or funded model account.

Reconstruction JavaScript remains powerful within the page. Agent instructions require performing the user’s requested changes, preserving account data, complete cleanup, and no unsolicited account actions. This is not a general sandbox for hostile JavaScript. The local renderer debugging endpoint is not an authenticated service; loopback binding prevents network exposure but other local processes remain inside the trust boundary.

## Verification

- The SwiftUI application builds for macOS arm64 and passes code-signature verification.
- [.github/workflows/mac-window.yml](../.github/workflows/mac-window.yml) builds the app on a macOS runner, checks the window's title bar (`scripts/test-mac-window.sh`), then runs the built app with a fake Claude Code (`test/mac-window-e2e.mjs`): a request from the window, its steps live, the answer and its cost, quitting and reopening, with screenshots in light and dark. `test/mac-host.test.mjs` checks the shell between Swift and the companion on any OS.
- The offline suite covers persistent agent credentials, independent revocation, app scoping, MCP schemas and image results, namespaced feature state, lifecycle, rollback and extension persistence.
- `test/connected-integration.test.mjs` checks independent clients using the official MCP SDK over both Streamable HTTP and stdio, with no built-in agent job.
- `test/installed-browser.test.mjs` exercises both Notion and Discord origin fixtures in a disposable browser: arbitrary main-world interactive features, local feature state, CSS under CSP, screenshots, real click/type input, preserved editor nodes, reload/reopen persistence and Undo. All fixture requests are fulfilled in memory; no real accounts are accessed.
- The local execution environment blocks listening sockets and automated local GUI previews. Transport and browser integration tests run on GitHub CI. A complete signed-in Discord/Notion plus agent acceptance test still requires the user’s Mac; Notion is not installed on the development Mac.

Primary API references: [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [Electron debugging switch](https://www.electronjs.org/docs/latest/api/command-line-switches), [renderer worlds](https://chromedevtools.github.io/devtools-protocol/tot/Page/), [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice).

## Native Cocoa/SwiftUI reconstruction

Requests from the bee change the original app through exposed settings/actions; they cannot restyle native views. Accessibility permission is checked before starting an agent. The popup reports the permission of the running copy and can reveal its exact app in Finder.

For explicitly requested previews through an external agent, [the optional native engine](NATIVE-RECONSTRUCTION.md) rebuilds a verified accessible region in a borderless surface attached over the original window, with real mapped controls, persistent designs, Escape and Undo. It does not modify native views or binaries. Unsupported controls remain visible in the original app.
