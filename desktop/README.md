# BeeDazzle for macOS · 0.9 preview

The native menu-bar companion attaches to the **installed Notion and Discord apps**, reconstructs their interface using the user's signed-in Claude Code or Codex agent, and restores saved changes when those apps reopen. Existing official-app sessions and accounts remain in those apps. The former embedded live-account webviews have been removed from the product flow. Local WebKit reconstructions remain explicit demo fixtures.

## Use and build

See [the concrete test guide](../docs/QUICKSTART.md). Enable an installed app once; ask for a change from the BeeDazzle window or its menu-bar shortcut. The companion must remain running. **Open at login** uses Apple's SMAppService and is opt-in. Closing the window keeps the companion running; Quit stops it.

Build with macOS 13+, Swift command-line tools, and Node 22.13.1:

```sh
npm run test:quickstart
npm run build:macos
open dist/BeeDazzle.app
```

Node is bundled; recipients need no npm installation. The third-party notices correspond to Node 22.13.1. Build on the intended architecture; this checkout produces Apple Silicon binaries. `BEEDAZZLE_NODE=/path/to/node` overrides the runtime. The development build is ad-hoc signed. Public distribution still needs Developer ID signing/notarization and a Chrome Web Store listing.

## Installed-app lifecycle

`InstalledApps.swift` discovers signed app bundles using bundle IDs and Electron framework presence. Discord's current launcher layout is supported: the actual Electron bundle can live in its versioned Application Support updater directory. No account database, session token, or cookie file is read. No installed application bundle is modified.

Enabling asks a running app to terminate normally, waits up to ten seconds, and launches its real bundle with `--remote-debugging-address=127.0.0.1` and a free high port. It keeps the normal profile. A refused quit becomes a visible blocker; there is no force-quit. The companion monitors running applications. A subsequent ordinary Dock/Finder launch receives the same controlled restart if needed. Closing an app never causes it to reopen. Restart storms pause automatically; updates rediscover the actual bundle. If BeeDazzle restarts while an app is connected, it reuses that process/port binding.

`cdp.mjs` verifies the listening socket belongs to the expected app PID and is bound exclusively to loopback before connecting. Only page targets with an approved app URL are selected. Each renderer gets an isolated world, with no Node or native bridge. Saved CSS/JS patches are applied there and registered for document loads. Additional windows are discovered. Multiple open windows require focus for DOM inspection; saved changes apply across the selected app's windows. Redirecting to an external login provider or website blocks tools and startup injection there.

`installed.mjs` owns enablement/reconnection; `core.mjs` owns serialized save/revision/undo/restore transactions and rolls back runtime or disk failures. Mods and 20 undo snapshots live in `~/Library/Application Support/BeeDazzle/state.json` with mode 0600. Demo and installed targets are separate. Disabling removes active changes and startup hooks while keeping saved patches. Quit/reopen the app afterward to close its debugging listener.

Persistence means **saved and automatically reapplied while BeeDazzle runs**. It does not rewrite the signed application on disk. An app release that blocks debugging or changes its DOM can require a reconnection or revised patch. Unsupported versions report a blocker; there is no substitute app disguised as a successful attachment.

## Agent and browser connections

The companion's authenticated MCP/browser service listens on `127.0.0.1:8798`, with Host/Origin checks, native six-digit pairing approval and a fixed extension origin. Each agent request receives a temporary bearer token and one immutable target. Its six tools read/query DOM and list/save/toggle/delete patches. Tools do not expose raw CDP, cookies, general navigation, filesystem operations or message sending. Native launch operations use standard input/output, never an HTTP admin endpoint.

Claude runs without built-in tools and with only a temporary MCP configuration. Codex's inherited servers are disabled for the child process; shell/computer/browser/app tools and web search are disabled. The user's CLI sign-in and usage limits apply. BeeDazzle does not create an API key or funded model account.

Reconstruction JavaScript remains powerful within the page. Agent instructions require presentation-only changes, preservation of editors/composers, cleanup, and no network requests or content submission. This is not a general sandbox for hostile JavaScript. The local renderer debugging endpoint is not an authenticated service; loopback binding prevents network exposure but other local processes remain inside the trust boundary.

## Verification

- The SwiftUI application builds for macOS arm64, and its ad-hoc signature is verified during packaging.
- Thirty-one offline checks cover agent scoping, browser persistence, rollback, pairing, real child-process output, installed-app lifecycle, refused quits, restart limits, socket/origin restrictions, isolated-world restoration, and cleanup.
- The full existing test suite and web production build passed on GitHub CI. `test/installed-browser.test.mjs` also passed there; it runs against a fresh Chromium profile. All fixture navigations are fulfilled in memory. It checks actual CSS/JS application with CSP, editor-node preservation, full reload, reopening from disk, Undo, world isolation and rejection after foreign navigation. It never signs into a real account.
- The local execution environment blocks listening sockets and automated local GUI previews. This environment cannot complete an installed Discord/Notion → companion → signed-in agent acceptance test. Notion is not installed on the development Mac. Native app compatibility and login-item behavior need the smoke test on the user's Mac; they are not claimed as verified.

Primary API references: [Electron debugging switch](https://www.electronjs.org/docs/latest/api/command-line-switches), [isolated worlds and startup scripts](https://chromedevtools.github.io/devtools-protocol/tot/Page/), [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice).
