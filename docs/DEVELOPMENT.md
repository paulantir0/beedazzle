# Builds, releases and tools

## Run it from source

```sh
npm install && npm --prefix server install && npm --prefix web install
npm test                       # the app, the extension, an end-to-end test and the server
npm --prefix web test          # the website
npm --prefix server run dev    # API on 127.0.0.1:8787, emails printed to the console
npm --prefix web run dev:mock  # the website on demo data, no server needed
npm run dev:window             # the app's window on demo data: http://127.0.0.1:8797/start
node desktop/host/host.mjs     # the Linux or Windows app itself
```

A running BeeDazzle app owns `127.0.0.1:8798`. The tests use a spare port and a temporary data folder,
so they are safe to run beside it.

For the extension, open `chrome://extensions`, turn on Developer mode and load the `extension/` folder.

`node test/visual/capture.mjs` takes the README's and the store's screenshots (start `dev:mock` and
`dev:window` first).

## Build the app

```sh
npm run build:macos     # on a Mac with Swift tools: dist/BeeDazzle.app and the zip
npm run build:linux     # on any OS: dist/BeeDazzle-linux-x64.tar.gz
npm run build:windows   # on any OS: dist/BeeDazzle-windows-x64.zip
```

The Mac app bundles Node.js 22.13.1; Linux and Windows bundle Electron 45.6.1. Both are checked against
pinned SHA-256 values.

`node scripts/stage-<os>-download.mjs` checks a build and copies it with its release manifest to
`web/public/download`. `node scripts/smoke-desktop.mjs <app>` starts an installed Linux or Windows copy,
checks it and quits it (under `xvfb-run` without a display).

The installers check the download's SHA-256 against the release manifest, install for one user only, keep
the previous copy as a backup and never force-quit anything.

## CI and releases

| Workflow | When | What |
|---|---|---|
| Companion preview (`companion-preview.yml`) | Pushes to `main`, and pull requests that touch more than the website or docs | Builds, installs and tests the app on macOS, Linux and Windows |
| Deploy (`deploy.yml`) | By hand, from `main`: `gh workflow run deploy.yml -f part=everything\|website\|api` | Reuses that commit's builds, runs the tests, publishes, then compares the live files byte for byte |
| Publish extension (`publish-extension.yml`) | Pushes to `main` that touch `extension/` | Sends a new extension version to the Chrome Web Store for review |

- An app release is a new version in `desktop/companion.mjs`, then a deploy.
- An extension release is a new version in `extension/manifest.json` and its zip name in `store/LISTING.md`.

See [WEBSITE-DEPLOYMENT.md](WEBSITE-DEPLOYMENT.md) and [MACOS-DISTRIBUTION.md](MACOS-DISTRIBUTION.md).

## Tools agents get

| | |
|---|---|
| Chat | `wait_for_message`, `reply` |
| Tabs | `list_tabs`, `open_tab`, `navigate`, `activate_tab`, `close_tab`, `reload_tab` |
| Reading | `get_page`, `query_page`, `find`, `screenshot` |
| Acting | `act` (click, type, press, scroll…), `run_js` |
| Changes | `list_mods`, `save_mod`, `toggle_mod`, `delete_mod` |
| Debugging | `network_log`, `console_log`, `cdp`, `cookies` |
| Several at once | `batch`, `status`, `browsers` |

A token's permissions (`read`, `act`, `mods`, `code`, `network`, `sensitive`) decide which of these an agent
sees. The app has its own tools for desktop apps: see [CONNECTING.md](../desktop/CONNECTING.md). Agent servers
add theirs: see [AGENT-SERVERS.md](AGENT-SERVERS.md).
