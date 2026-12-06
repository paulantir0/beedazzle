# The Linux and Windows shell

On macOS the Swift app (`desktop/*.swift`) is the shell around the companion. On Linux and Windows
the shell is `desktop/host/host.mjs`, a Node process that plays the same part:

- It starts `desktop/companion.mjs` as a child process and speaks the same newline-delimited JSON
  over its stdin/stdout that `BeeDazzle.swift` speaks (see `HarnessModel.receive` and `handleHost`).
- It answers the companion's `host` requests through a platform adapter (`linux.mjs` or
  `windows.mjs`).
- It serves the window, a small web page on `127.0.0.1`, and opens it as an app window
  (Chrome/Chromium/Edge `--app=`) or in the default browser.

The companion (all of `desktop/*.mjs`) is shared with the Mac app and must keep working there.
What the shell does not have on Linux/Windows: the side toggle, Accessibility mappings, attached
native surfaces, the WebKit demo fixtures and Java/Frida runtime injection. Requests for those
fail with a clear message; nothing pretends to work.

## Platform adapter contract

`desktop/host/<os>.mjs` exports `createAdapter(options)`. Every option is injectable so tests run
on any OS without touching real processes: at least `env`, `home`, `fs` (node:fs/promises shape),
`run(file, args, opts) → { stdout, stderr }` (execFile), `spawn(file, args, opts) → ChildProcess`,
`now()`, `sleep(ms)` and `kill(pid, signal)`. Importing the module must not do any I/O.

The adapter object:

| Member | Returns | Notes |
| --- | --- | --- |
| `os` | `'linux'` / `'windows'` | |
| `label` | `'Linux'` / `'Windows'` | shown in the UI |
| `dataDir()` | string | must equal `defaultDataDir()` from `desktop/paths.mjs` |
| `agentPath()` | string[] | extra directories to put on PATH for the companion so it finds `claude`/`codex` and the `node` their shims need, when the shell was started from a launcher with a thin PATH |
| `inventory(apps)` | `[{ app, installed, path, pid }]` | one entry per requested id. `discord` and `notion` are the only supported ids; any other id gets `{ app, installed: false, path: '', pid: 0 }`. `path` is a stable install id string and must be identical in `inventory` and `launch` for the same install (installed.mjs compares them). `pid` is the app's main (browser) process, 0 when it isn't running. Called every 2 s: keep it cheap. |
| `launch({ app, expectedPID, port })` | `{ pid, path, resources? }` | If `expectedPID` > 0 it must still be the running main pid, else throw "The app restarted while connecting. Click Reconnect.". Ask it to quit normally and wait up to 10 s. Never force-quit: if it is still running, throw an actionable error (finish any save, quit it yourself, then Reconnect). Then start the real installed app, unmodified, normal profile, with exactly `--remote-debugging-address=127.0.0.1 --remote-debugging-port=<port>` added, and return the new main pid (found by its command line containing `--remote-debugging-port=<port>` and no `--type=`), waiting up to 15 s. |
| `focus(app)` | undefined | bring its window forward if possible; if it is not running start it normally (no debugging flags). Best effort, never throws for "could not raise window". Throws only when the app is not installed. |
| `metadata(app)` | object | `{ bundleID: app, name, path, executable, version, build, runtime: 'electron', pid, startedAt, accessibility: false, accessibilityClient: { granted: false, message } }`. `version` from the install when it can be read, else `'unknown'`. Throw for an unknown or missing app. |
| `preview({ data, mime })` | `{ image, width, height }` or `{ text, pages, truncated }` | same as `AttachmentPreview.make` in `Attachments.swift`: images become a PNG (base64) no larger than 1536 px on the long side; PDFs become text, at most 200 pages / 200,000 characters. Throw a clear error when the system has no tool for it. Never write the data anywhere but a private temp file that is removed. |
| `autostart.enabled()` | boolean | |
| `autostart.set(on, { command, args })` | undefined | start BeeDazzle at login with `args` (the shell passes `--background`) |
| `openWindow(url)` | undefined | prefer an app window (`--app=<url>`) in Chrome/Chromium/Edge, else the default browser |
| `openExternal(url)` | undefined | https URLs only |
| `reveal(dir)` | undefined | show a folder in the file manager |
| `openExtensionsPage()` | undefined | open `chrome://extensions` in Chrome when it is installed; throw a helpful error otherwise |
| `downloads` | `{ discord, notion }` | where to get each app for this OS (`notion` may be `null` on Linux, where Notion has no official app) |

Security rules that hold on every OS: only `discord`/`notion` ids are accepted; never kill or
signal a process that isn't the expected main pid of that app; never pass user or agent text to a
shell; never read app data, cookies or tokens; never modify an installed app.

## Ports and files

- Companion: `127.0.0.1:8798` (fixed; the Chrome extension and agent configs use it).
- Window: `127.0.0.1:<random>`; `ui.json` in the data folder (mode 0600) holds its port and token so
  a second launch opens the window of the running shell instead of starting another. The window
  opens with a one-time code that it trades for a session (see `ui-server.mjs`); on Linux every API
  call must also come from the same account (the connection's owner in `/proc/net/tcp`), since other
  accounts can read a browser's command line.
- Data folder: `desktop/paths.mjs`.

## Starting and stopping

`host.mjs` with no flag starts BeeDazzle, or opens the window of the copy that is already running;
`--background` starts it without a window (the login item); `--quit` asks the running copy to stop.
Started from a terminal on Linux, and always on Windows (node.exe is a console program), it starts
itself again detached and returns. Quitting ends the companion's stdin and waits for it, so the
companion's own shutdown (saving state, closing app connections) always runs.

## Packaging

| | Linux | Windows |
| --- | --- | --- |
| Build | `scripts/build-linux.mjs` → `BeeDazzle-linux-x64.tar.gz` | `scripts/build-windows.mjs` → `BeeDazzle-windows-x64.zip` |
| Bundle | `BeeDazzle/`: `node`, the `BeeDazzle` launcher (sh), `beedazzle.png` | `BeeDazzle\`: `node.exe`, `BeeDazzle.cmd`, `beedazzle.ico` |
| Both | `desktop/` without `*.swift`, `*.plist` and `injection/runtime`; `extension/`; `VERSION`; `THIRD_PARTY_LICENSES.txt` | |
| Installer | `web/public/install-linux.sh`: `~/.local/opt/BeeDazzle`, a menu entry, the `beedazzle` command, `--uninstall` | `web/public/install-windows.ps1`: `%LOCALAPPDATA%\Programs\BeeDazzle`, a Start menu shortcut |
| Login item | `~/.config/autostart/beedazzle.desktop` | `BeeDazzle.lnk` in the Startup folder |

Both builds bundle the official Node.js 22.13.1, checked against SHA-256 values pinned in the
build scripts, and give the same bytes for the same inputs. `scripts/stage-<os>-download.mjs`
checks the real archive before it is published; the installers check the archive's SHA-256 against
the release manifest before touching anything, keep the previous copy as a backup, ask a running
copy to quit (never force) and roll back if the swap fails. An agent app's MCP proxy
(`node desktop/mcp-stdio.mjs`) does not stop a Linux update; on Windows it holds `node.exe` open, so
the installer asks the person to close that app first. The Windows shell runs its two PowerShell
helpers (`windows-preview.ps1`, `windows-shortcut.ps1`) as `-EncodedCommand` text with values in
environment variables, because an execution policy set by Group Policy refuses `-File`.
