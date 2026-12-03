# BeeDazzle for macOS · 0.8 preview

A native SwiftUI window, a dependency-free Node companion, and an isolated WebKit reconstruction runtime. This builds its own app views; installed Notion and Discord applications are not required.

## What is implemented

- **Notion demo:** editable document titles/body, multiple pages, search, new pages, a notes template, local persistence.
- **Discord demo:** channel switching, creating local channels, composing local-only messages, local persistence.
- **Live accounts:** independent WebKit views of the official Notion and Discord web clients. Users sign in themselves. Sessions remain in macOS WebKit's data store. Agents do not receive cookies or credentials.
- **Reconstruction:** CSS and JavaScript patches in a separate WebKit content world. The included reconstruction preset builds new navigation from existing app controls and preserves the editor/composer nodes. Free-form requests invoke the user's agent against the selected view.
- **Persistence:** app/mode-specific mods, transactional save, 20 undo snapshots, disable/delete through agent tools, restore original, reapply after navigation and restart. Failed application or disk saves restore the prior patch set.
- **Browser companion:** one-time code approval, local authenticated polling, pinned tab/origin, automatic per-request agent process, stop, no global MCP edits.

Live views use the services' web frontends for real data, editing and messaging. The local demos reconstruct their familiar interface and behavior for offline testing. This is not a full independent implementation of Notion's or Discord's private APIs, and does not modify their signed installed bundles.

## Build

Requires macOS 13+, Swift command-line tools, and Node 22.13.1 or newer. The script bundles the machine's Node architecture and its third-party license notices. The supplied license file corresponds to Node 22.13.1; use that runtime for redistributable builds, or update the notices when changing Node.

```sh
npm run test:quickstart
bash scripts/build-macos.sh
open dist/BeeDazzle.app
```

The result includes the extension. On this checkout the built binary is Apple Silicon. Intel builds require running the build on Intel with an Intel Node binary. `BEEDAZZLE_NODE=/path/to/node` selects a runtime. No npm install is required to run or build the companion itself.

The preview uses an ad-hoc signature. Public distribution still needs Developer ID signing/notarization and a Chrome Web Store listing. Until then, users load the extension unpacked and may need to approve the downloaded app in macOS Privacy & Security. Do not disable Gatekeeper.

## Boundaries

The companion listens on `127.0.0.1:8798`. It rejects unexpected Host/Origin headers. Pairing requires a code approval in the native UI; tokens persist with mode 0600. The extension sends its token only to the fixed loopback address. Re-pairing replaces the previous browser token.

Each agent request has a fresh bearer token, valid only while its child process runs, and one immutable target. Only six tools are exposed: read DOM, query DOM, list/save/toggle/delete mods. No tool grants arbitrary tab navigation, raw CDP, cookies, filesystem access or message sending. DOM code is still powerful: user-requested JavaScript can interact with the page, so the agent instructions require presentation-only changes, cleanup, and no network requests or data submission. Treat generated JavaScript as trusted only to the degree you trust your agent. No blanket script-safety claim is made.

Claude runs without built-in tools, with only a temporary MCP configuration and no user/project settings sources. Codex's existing MCP server names/transports are discovered, then disabled for the child process; its per-request server name is unique, shell/computer/browser/app tools are disabled, web search is disabled, and its filesystem sandbox is read-only. CLI subscriptions, enterprise policy and rate limits continue to apply. No key is created, copied, or billed through BeeDazzle.

Native commands travel over the companion's standard input/output, not an unauthenticated HTTP admin endpoint. Live-page tools reject login-provider origins outside the selected app. Website content cannot call the native command bridge. Changes and pairing state are stored under `~/Library/Application Support/BeeDazzle`; there is no login-service installation. Quit the app to stop the companion.

## Verification and remaining checks

- Native app compiled for macOS arm64; ad-hoc signature verified.
- Offline tests cover pairing expiry/origin binding, host checks, MCP validation, relay timeout cleanup, target isolation, revision/undo, rollback, concurrent saves, real child-process output, temporary config cleanup, and CSS persistence without User Scripts.
- Codex configuration inspected using its real CLI: unrelated MCP servers were disabled for the child configuration. No paid inference was needed for this check.
- All 19 new tests and the existing provider checks passed locally. GitHub CI then passed the full legacy suite (bridge, cloud, providers, server API) and the web production build on Node 24. The cloud Mac runner was cancelled before executing; the arm64 app was compiled and packaged locally instead.
- This environment blocks local listening sockets and automated file-URL previews. A full Chrome → companion → real agent turn and rendered native UI still need the user's local smoke test. Live account authentication and editing have not been verified here.
- Some providers reject embedded OAuth. Try email sign-in. This version does not promise voice/video, notifications, OAuth popup parity, or every feature of the official desktop apps. Unsupported sign-in flows remain visible blockers.

See [the smoke test](../docs/QUICKSTART.md) for exact steps and expected results.
