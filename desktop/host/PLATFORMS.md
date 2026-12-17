# The Linux and Windows shell

On macOS the Swift app (`desktop/*.swift`) is the companion's host. Its window is this same page and
`Shell`, run by `desktop/host/mac-host.mjs` between Swift and the companion: `mac.mjs`'s `MacShell` passes
the companion's host requests to Swift and Swift's own lines to the companion (see
[../MAC-WINDOW.md](../MAC-WINDOW.md)). On Linux and Windows the shell is `desktop/host/host.mjs`, a Node
process that plays the whole part:

- It starts `desktop/companion.mjs` as a child process and speaks the same newline-delimited JSON
  over its stdin/stdout that `BeeDazzle.swift` speaks (see `HarnessModel.receive` and `handleHost`).
- It answers the companion's `host` requests through a platform adapter (`linux.mjs` or
  `windows.mjs`).
- It serves the window, a small web page on `127.0.0.1`, and opens it as an app window
  (Chrome/Chromium/Edge `--app=`) or in the default browser.

The companion (all of `desktop/*.mjs`) is shared with the Mac app and must keep working there.
What the shell does not have on Linux/Windows: the side toggle, Accessibility mappings, attached
native surfaces, the WebKit demo fixtures and Java runtime injection; Linux also has no native
engine. Requests for those fail with a clear message; nothing pretends to work. Windows has the
native engine (`desktop/windows-native/engine`, Frida bundled in the download): apps with no
Electron or Chromium engine are changed inside their running process, never restarted.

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
| `listApps({ refresh = false })` | `[{ id, name, icon, engine, path, running, native?, refused? }]` | every app installed on the computer, sorted by name (see "The app list" below). `id` is `discord` / `notion` for those two when installed, else `app:<slug>`. `icon` is a `data:image/png` (or `image/svg+xml`, Linux only) URL of at most 40 KB, or `null`. `engine` is `'electron'` or `'chromium'` (Chromium, CEF, and the browsers built on Chromium) when BeeDazzle can connect over a DevTools port, else `null`. `path` is the same install id `inventory` gives. Windows only, when this copy carries the native engine, an app with `engine: null` has `native`: `{ framework, arch, note }` (it can be changed while it runs; `note` is the window's line about it) or `{ refused }` (why not: a browser, part of Windows, anti-cheat, …), from its files alone. An `app:<slug>` with an `engine` that is a game, a game launcher or has anti-cheat (`desktop/games.mjs`: Steam, Battle.net, Epic, EA, Riot, their games, …) has `refused` (the message): the window lists it with that reason and offers no Enable. The list and icons are cached until `refresh: true`; `running` is looked up on every call. |
| `inventory(apps)` | `[{ app, installed, path, pid, refused? }]` | one entry per requested id. `discord`, `notion` and the `app:<slug>` ids of the current list are supported (the list is built, without icons, if `listApps` has not run yet); any other id gets `{ app, installed: false, path: '', pid: 0 }`. `path` is a stable install id string and must be identical in `inventory` and `launch` for the same install (installed.mjs compares them). `pid` is the app's main (browser) process, 0 when it isn't running. `refused` as in `listApps`: installed.mjs never restarts, attaches to or keeps such an app, and turns off one enabled before. Called every 2 s: keep it cheap. |
| `launch({ app, expectedPID, port })` | `{ pid, path, resources? }` | If `expectedPID` > 0 it must still be the running main pid, else throw "The app restarted while connecting. Click Reconnect.". Ask it to quit normally and wait up to 10 s. Never force-quit: if it is still running, throw an actionable error (finish any save, quit it yourself, then Reconnect). Then start the real installed app, unmodified, normal profile, with exactly `--remote-debugging-address=127.0.0.1 --remote-debugging-port=<port>` added, and return the new main pid (found by its command line containing `--remote-debugging-port=<port>` and no `--type=`, or, for `app:<slug>`, as the app's process that owns the loopback listener on that port), waiting up to 15 s. An `app:<slug>` starts through its own launcher (the desktop entry's Exec, `flatpak run`, the snap's command, the shortcut's target and arguments; a Squirrel app's newest `app-*\<exe>`), with the flags placed before any bare `--`; one whose `engine` is `null`, or that is `refused`, is refused before anything is quit. `resources` is the folder holding `app.asar` (Electron) or the Chromium files, with a trailing separator. |
| `focus(app, { port })` | undefined | bring its window forward if possible; if it is not running start it normally, or, with a `port` (an enabled app whose launchers are kept, never a `refused` one), with the two debugging flags for that port. Best effort, never throws for "could not raise window". Throws only when the app is not installed. |
| `launcher` (optional) | `{ keep({ app, port }) → { kept: [files] }, forget({ app }) → { restored: [files] } }` | Linux only so far; `keep` refuses a `refused` app. `keep` makes the app's launchers (its menu entry and login entries) open it with the two debugging flags for `port`, so an app opened from them is connected without a restart; installed.mjs calls it after every launch and every reconnect. `forget` (on disable) puts every file back. Without it, an app opened by hand waits for Restart. See linux.mjs, "kept launchers". |
| `capture(app, { pid, window, list })` (Windows) | `{ windows: [{ id, title, x, y, width, height, owned, minimized, frame }], id, title, width, height, image }` | an engine-less `app:<slug>`'s own windows (for a UWP app, ApplicationFrameHost's frames that hold its CoreWindow: `frame: true`), from outside (`windows-native/engine/capture.ps1`: PrintWindow with PW_RENDERFULLCONTENT, DPI aware, at most 1568 px): the list, or one window (`window`, else the largest unowned one) as a base64 PNG. Only for the process the adapter identifies as the app, which must be `pid` (a restart in between is refused). Behind the native `screenshot_app` and `list_windows`. |
| `metadata(app, { fresh })` | object | `{ bundleID: app, name, path, executable, version, build, runtime: 'electron', pid, startedAt, accessibility: false, accessibilityClient: { granted: false, message } }`. `version` from the install when it can be read, else `'unknown'`. For `app:<slug>`, `runtime` is `'electron'`, `'cef'` (engine `'chromium'`) or `'native'` (no engine), and `engine` is added. Windows, `runtime: 'native'`: also `framework` (`win32`, `qt5`, `qt6`, `wpf`, `winforms`, `xaml`, `java`, `flutter`, `vcl`, `wx`, `gtk`, `game`), `evidence`, `arch` (`x64`, `x86`, `arm64`), `elevated`, `kits` and `native: { available, note, refusal?: { code, message }, modules: 'process' \| 'program' }` (windows-native/engine/inspect.mjs; the running process is probed once per pid and start time, again when `fresh`, which the engine passes just before attaching). A running process CIM shows no path for (one above BeeDazzle) is reported only if Windows confirms its program file. Throw for an unknown or missing app. |
| `preview({ data, mime })` | `{ image, width, height }` or `{ text, pages, truncated }` | same as `AttachmentPreview.make` in `Attachments.swift`: images become a PNG (base64) no larger than 1536 px on the long side; PDFs become text, at most 200 pages / 200,000 characters. Throw a clear error when the system has no tool for it. Never write the data anywhere but a private temp file that is removed. |
| `autostart.enabled()` | boolean | |
| `autostart.set(on, { command, args })` | undefined | start BeeDazzle at login with `args` (the shell passes `--background`) |
| `openWindow(url)` | undefined | prefer an app window (`--app=<url>`) in Chrome/Chromium/Edge, else the default browser |
| `openExternal(url)` | undefined | https URLs only |
| `reveal(dir)` | undefined | show a folder in the file manager |
| `openInChrome(url)` | undefined | open an https URL (the extension's Chrome Web Store page) in Chrome even when another browser is the default; throw a helpful error when Chrome isn't installed |
| `downloads` | `{ discord, notion }` | where to get each app for this OS (`notion` may be `null` on Linux, where Notion has no official app) |

Security rules that hold on every OS: only `discord`/`notion` and `app:<slug>` ids of the scanned list are accepted; never kill or
signal a process that isn't the expected main pid of that app; never pass user or agent text to a
shell; never read app data, cookies or tokens; never modify an installed app.

## The app list

`listApps` (both adapters, helpers in `apps.mjs`) lists what the system's app menu lists, and says
which apps are built on Electron or Chromium/CEF. Nothing is started, signalled or changed to find
out: only files are read.

- **Linux** (`linux-apps.mjs`): Desktop Entry files from `$XDG_DATA_HOME/applications`, each
  `$XDG_DATA_DIRS/applications` (default `/usr/local/share:/usr/share`), the flatpak exports
  (`~/.local/share/flatpak/exports/share`, `/var/lib/flatpak/exports/share`) and
  `/var/lib/snapd/desktop/applications`; the first file with a desktop file id wins. Skipped:
  `NoDisplay`/`Hidden`, `Type` other than Application, `Terminal=true`, `OnlyShowIn`/`NotShowIn`
  against `XDG_CURRENT_DESKTOP`, a missing `TryExec` or Exec program, a browser's web-app shortcut
  (`--app-id=`), BeeDazzle itself. Name is `Name[<LC_MESSAGES/LANG>]` or `Name`. The slug is the
  desktop file id without `.desktop` (lower case, `-` for anything else; `-2`, `-3` on a clash).
  Icons: an absolute `Icon` as is, else the icon theme (gsettings' theme if any, its `Inherits`,
  then hicolor; 64, 256, 48 px, then scalable), then pixmaps; an icon over 40 KB is scaled to
  64 px with `gdk-pixbuf-thumbnailer`, `rsvg-convert` or ImageMagick when one is installed, else
  left out. The engine comes from the program the entry runs, followed through `env`, symlinks
  and shell-script launchers (`exec "$HERE/app"`, `$(dirname "$(readlink -f "$0")")`, simple
  `VAR=value`): Electron when `resources/app.asar` (or `electron.asar`, `default_app.asar`) is
  beside the binary or its `bin/`'s parent, Chromium when `libcef.so`, or `chrome_100_percent.pak`
  with `resources.pak`/`snapshot_blob.bin`, is. A snap is followed through its `snap.yaml`
  command and a flatpak through its `metadata` command (inside `files/`); only when that command
  cannot be followed are its first four folder levels searched (a CEF plugin beside a native
  binary, like OBS's browser source, does not count). The main process is matched by its real
  executable (`/proc/<pid>/exe`: the binary, the snap's path under any revision, `/app/…` inside
  the flatpak whose `/.flatpak-info` names it). An app run by an interpreter (`python3 main.py`)
  has `path` = the script and is never matched by process. Not detected: AppImages (packed),
  apps whose frontend is downloaded elsewhere (except Minecraft's launcher, `~/.minecraft/launcher`,
  as on the Mac), launchers that do not pass their arguments on.
- **Windows** (`windows-apps.ps1`, one PowerShell run with a 2 min timeout, 1 min without
  icons): every `.lnk` under `%APPDATA%` and `%ProgramData%`'s Start Menu\Programs, read with
  WScript.Shell, with its icon (the shortcut's IconLocation, else the target's; 64 px through
  PrivateExtractIcons, or 32 px through ExtractAssociatedIcon where Add-Type is not allowed) as a
  PNG. `windows.mjs` keeps `.exe` targets that exist, skips uninstallers, help/readme/website and
  licence entries, system hosts (explorer, mmc, rundll32, msiexec…), web-app shortcuts and
  duplicates (same exe and arguments; the user's Start menu first), follows Squirrel's
  `Update.exe --processStart X.exe [--process-start-args …]` to the newest `app-*\X.exe` (the
  Squirrel folder is `path`), and finds the engine beside the exe (`resources\app.asar`,
  `libcef.dll`, `chrome_100_percent.pak`) or in its newest `<version>` folder (Chrome, Edge). The
  slug is the shortcut's name. `running` compares process names (`tasklist`); `inventory` still
  checks each pid's path (CIM). Paths are compared in their long form on both sides (`fs.realpath`): a
  shortcut may name its folder by the 8.3 short name (`C:\Users\RUNNER~1\…`) where CIM reports the long one. A relaunched app whose main process has another exe name than the
  shortcut's target is found through `netstat` (the listener on the port) and remembered. When the
  native engine is in this copy, `windows-packaged.ps1` (same way of running) adds the Start menu's
  packaged apps (Store apps and Windows' own Notepad, Paint, Terminal…: `Get-StartApps` and each
  package's AppxManifest.xml) after the shortcuts, always with `engine: null`; one opens through
  `explorer.exe shell:AppsFolder\<id>` and its process is matched by its program file in the package.
  A package Windows has only as a stub (`Package.IsStub`: a placeholder that downloads the app when
  first opened, as Windows 11 ships Dev Home) is listed but refused (`stub`), never described by its
  placeholder program.
- Every PowerShell program runs without an inherited `PSModulePath` (one from PowerShell 7 makes
  Windows PowerShell load modules it cannot use) and survives constrained language mode where it
  can: JSON goes out ASCII-escaped when UTF-8 output is refused. Under constrained language (AppLocker
  or WDAC script enforcement) the process queries and probe.ps1 work, but the Start menu's shortcuts
  (WScript.Shell) and packaged apps (Get-StartApps) cannot be read: the scan says so.
- Browsers are listed with `engine: 'chromium'`; whether to offer them is the caller's choice
  (Chrome 136 and later ignore `--remote-debugging-port` on the default profile).

## Ports and files

- Companion: `127.0.0.1:8798` (fixed; the Chrome extension and agent configs use it).
  BEEDAZZLE_PORT (an integer 1024–65535, tests only) moves it; see portFrom in desktop/core.mjs.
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
| Native engine | none | `frida\`: Frida 17.32.1's npm `frida.js` and win32-x64 Node-API binary, pinned in `scripts/build-windows.mjs`, with stand-ins for its `bindings` and `minimatch` imports. The binary travels brotli-compressed with its size and SHA-256 in `binding.json` (about 44 MB of the zip) and is unpacked, checked against that hash, on first use (170 MB; `windows-native/engine/binding.mjs`) |
| Installer | `web/public/install-linux.sh`: `~/.local/opt/BeeDazzle`, a menu entry, the `beedazzle` command, `--uninstall` | `web/public/install-windows.ps1`: `%LOCALAPPDATA%\Programs\BeeDazzle`, a Start menu shortcut |
| Login item | `~/.config/autostart/beedazzle.desktop` | `BeeDazzle.lnk` in the Startup folder |

Both builds bundle the official Node.js 22.13.1, checked against SHA-256 values pinned in the
build scripts, and give the same bytes for the same inputs. `scripts/stage-<os>-download.mjs`
checks the real archive before it is published; the installers check the archive's SHA-256 against
the release manifest before touching anything, keep the previous copy as a backup, ask a running
copy to quit (never force) and roll back if the swap fails. An agent app's MCP proxy
(`node desktop/mcp-stdio.mjs`) does not stop a Linux update; on Windows it holds `node.exe` open, so
the installer asks the person to close that app first. The Windows shell runs its three PowerShell
helpers (`windows-preview.ps1`, `windows-shortcut.ps1`, `windows-apps.ps1`) as `-EncodedCommand` text with values in
environment variables, because an execution policy set by Group Policy refuses `-File`.
