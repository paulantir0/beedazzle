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
The Mac's bee is here too, as the floating bee (see "The floating bee" below). What the shell does
not have on Linux/Windows: Accessibility mappings, attached native surfaces, the WebKit demo
fixtures and Java runtime injection; Linux also has no native engine. Requests for those fail with a clear message; nothing pretends to work. Windows has the
native engine (`desktop/windows-native/engine`, Frida bundled in the download): apps with no
Electron or Chromium engine are changed inside their running process, never restarted.

## Minecraft Java Edition

The shared shell has a separate, opt-in path for private Minecraft Java Edition 26.1.2 worlds.
See [Gold & honey setup and test coverage](../../docs/SHOWCASE.md). One launcher option loads
the local add-on. F8 works independently of the shell. On Windows, Linux and macOS,
`minecraft.mjs` watches a short-lived status file in the game directory, without reading
accounts, launch options or saves. Set `BEEDAZZLE_MINECRAFT_HOME` to use a different game
directory. No process attachment or general Java tool is involved.

The desktop window sends `minecraft-preset` or `minecraft-rule` to the shared shell. A current
world ID is required on every write. Hub offers of type `minecraft-java` can supply only the
two fixed rules in `minecraft.json`, with an optional README and the usual manifest. The host
checks the file fingerprint on receipt and rechecks the selected world before writing. A game preset
never passes through the desktop script installer.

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
| `watchForeground(onChange, { toDip, moves })` (optional) | `stop()` | the window in front, for the floating bee (which app was last in front): calls `onChange(target \| null, why)` at once and whenever it changes. See "The foreground" below. |
| `foreground({ toDip })` (optional) | `target \| null` | one look, the same shape. Without `watchForeground` the shell asks this every second; with neither the bee still floats and its box asks which app, and nothing else changes. |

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

## The floating bee

One small bee that floats above other windows, anywhere on the screen: Diana's pale-honey tile with the
cat-bee (`desktop/SideToggle.swift` on the Mac). Click it for a box, "What do you want to change?", for
the app you were using, without leaving it. It never follows, docks on or shows beside app windows, and
never shows, hides or moves by itself when you switch apps.

- `sidebee.mjs` decides where the two go and which app the box is for. It is shared, and has no Electron
  or OS code.
- `sidebee-electron.mjs` draws the two windows.
- The box is the window's own page in a compact view (`/box`, `ui/app.js`). Other than its two windows
  it talks to BeeDazzle only through the window's API (one-time code, session header), so the Mac app
  can show it in a WKWebView.

**Where.** In Electron's screen DIPs:
- The bee's window is 64×64: a 48×48 tile with 16 px corners, and around it room for its shadow and its
  hide button.
- It starts at the right edge of the main screen, half way down, 6 px inside the work area.
- Drag it anywhere. BeeDazzle moves its window as the pointer goes, keeping the spot where it was
  grabbed under the pointer (the pointer's position comes from the system, not the page). Where it is
  dropped is kept 6 px inside the screen it is mostly on.
- That spot is remembered for each screen setup (its screens' bounds and scales, in any order) in
  `bee.json` in the data folder, the newest 12. When the screens change, the bee goes to the spot saved
  for the new setup; otherwise it stays where it is, and if its screen went away it comes back onto the
  nearest one.
- The box is 370×480, beside the bee: on its left when there is room, else on its right, centred on it,
  kept 8 px inside the bee's screen. Dragged while open, the box goes along.

**Which app.** The adapter's foreground watch is asked only which app is in front (`moves: false`).
- The box opens for the last app in front that isn't BeeDazzle: clicking the bee never makes it the app
  in front (it never takes focus). BeeDazzle's own windows, the desktop, the taskbar and panels, the lock
  screen and minimized windows leave the last app as it was.
- Apps the window lists under "Apps you can change": Discord, Notion, and listed apps with an engine (or,
  on Windows, `native`) that aren't refused. One that isn't enabled yet gets its box too; it offers
  Restart (or Turn on).
- A browser: websites (`Websites in Chrome`, through the extension).
- Anything else (refused apps, games, unknown windows), nothing in front yet, or a desktop that can't
  say (Wayland, a watch that couldn't start): the box starts on its list to choose from.
- Open, the box keeps its app whatever comes in front, until it closes. The app's name in its head goes
  back to the list: the open apps it can change, then Websites in Chrome.
- Until the window's app list is in (the first scan with icons can take a while), the adapter's word is
  taken, browsers still left out. The box says it is getting the apps ready.

**When it shows.**
- Always while "Show the floating bee" is on, with BeeDazzle's own window in front too.
- Not while an app is full screen on the bee's screen (a game, a video), unless its box is open.
- Hide it: the x that shows while the pointer is on the bee, its right-click menu (**Hide the bee**,
  **Open BeeDazzle**), the tray's **Show the bee**, or Settings. It is the window's `sideBee` setting, so
  hidden stays hidden across restarts. While hidden nothing watches the window in front.
- Show it again: the tray's **Show the bee**, Settings, or opening BeeDazzle again from its menu entry,
  Start menu or desktop icon. That second launch hands over to the running copy (Electron's single
  instance lock, or `/api/open?bee=1` for a copy without it), which opens its window and shows the bee.
  A first launch keeps the setting.

**The windows** (`sidebee-electron.mjs`), titled `BeeDazzle floating bee` and `BeeDazzle box`:
- Frameless, always on top, not in the taskbar or Alt+Tab.
- The bee never takes focus. It is shown with `showInactive()`. Its page, `ui/bee.html`, runs no script
  of its own: `ui/bee-preload.cjs` passes a press (and where in the bee it was), the drag, the release,
  the hide button and the right-click on.
- The box takes focus when it opens.
- Both are see-through with rounded corners where a compositor runs (always on Windows). On an X11
  desktop without one, they are plain rectangles: the bee's window is the tile.
- Windows: `type: 'toolbar'`, `setAlwaysOnTop(true, 'pop-up-menu')`, set again when another window
  comes forward.
- X11: a window that can't take focus is override-redirect, which the window manager leaves alone.
  So BeeDazzle moves it itself, and raises the two over X when they show and when another window comes
  forward. When another app's normal window is mapped or stacked over them, they go back on top (menus
  and tooltips stay above them: `keepOnTop` in `linux-x11.mjs`).
- Wayland: no app may place its windows there or keep them on top, so BeeDazzle always starts Electron
  with `--ozone-platform=x11` (XWayland) when a Wayland session has a `DISPLAY`. Without XWayland
  there is no bee, and Settings has no switch for it.

**The box** (`/box`):
- The app's icon, name (with the switch to the list) and state, and "What do you want to change?".
- The app's newest chat, from its last request on: the live steps with their clocks, the agents'
  screenshots, the cost, and Stop. The window's composer: agent, model and thinking level,
  attachments (paste, drag, pick), dictation with send-while-dictating, and Send.
- Undo, and "Open in BeeDazzle", which opens that chat in the main window (`show-chat`; the window
  follows the state's `show`).
- Escape, its X or the bee closes it.
- A host that names the app itself can open `/box?app=<id>`.

**The window's commands:**
- `side-bee { on }`: the setting, kept as `sideBee` in `window.json` in the data folder. On by
  default.
- `bee { op: 'toggle' | 'close' | 'pick' (app, or `web`) | 'choose' }`.
- `show-chat { app, chat? }`.
- The state stream's `bee` is `{ on, available, mode: 'float' | 'ask' | 'unavailable', app, open,
  opened, running? }`. `mode` is `ask` where the bee can't tell which app you were using; `opened`
  counts openings, so the page can focus the box's text.

**The tray** adds **Show the bee** (a check box), **Change the current app…** (the box for the app last
in front, or the list, next to the bee) and **Undo in the current app**.

**Quitting.** Electron takes SIGTERM, SIGINT and SIGHUP (and the session ending) before Node does;
its `before-quit` runs the shell's quit, so the box (which only hides when closed) never stops it.

### The foreground

`watchForeground(onChange, { toDip, moves = true }) → stop()` calls `onChange(target, why)` once at start,
then whenever something changes:
- another window comes forward;
- the window moves or resizes (at most about 60 calls a second while dragging), unless `moves: false`;
- it goes full screen or back;
- it is minimized or closes.

With `moves: false` (the floating bee) moves, resizes and title changes aren't watched: X11 leaves
out ConfigureNotify, and the Windows helper (`BEEDAZZLE_FOREGROUND_MOVES=0`) hooks no location or title
events and writes no line that differs only in place, size or title. A target still carries the bounds
read when it was reported.

Calls with nothing changed are dropped. `stop()` ends the watch and its helpers, and may be called
twice. The watch never throws into the shell. If it can't run, it calls `onChange(null,
'unavailable')` once, writes one line to stderr, and stops.

```
target = { app,        // listApps id of the app owning the window: its main process or a child of it, matched as inventory does;
                       // only listed apps that aren't refused (not yet enabled is fine)
           name,       // the app's list name
           pid,        // the window's process
           window,     // a string id of that top-level window, stable while it exists ('0x…' on X11, the HWND in decimal on Windows)
           title,      // at most 200 characters, for logs
           bounds,     // { x, y, width, height }: the visible frame (title bar and borders the system draws; no invisible borders or shadows),
                       // in Electron screen DIPs (toDip converts); null where the system can't say (docked)
           fullscreen, minimized }
```

`null` comes with `why`:
- `'none'`: no window, or the desktop.
- `'system'`: taskbar, panels, docks, Start, notifications, menus, tooltips.
- `'secure'`: the lock screen, UAC.
- `'self'`: a window of BeeDazzle's process tree.
- `'unknown'`: an app that isn't listed, or (Linux) one with no web engine.
- `'refused'`, `'elevated'`, `'minimized'`, `'fullscreen'`, `'unavailable'`.

`why` is for logs and tests; the shell decides from `target` (and keeps the last app for `null` with
`none`, `system`, `secure`, `self` or `minimized`). A full-screen target on the bee's screen hides the bee.

**Docked:** `{ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false,
minimized: false }` with why `'docked'`. Something is in front, but nobody can say what or where. A
target with an `app` and `bounds: null` is that app, at an unknown place.

**toDip** comes from the shell:
- Windows: `electron.screen.screenToDipRect(null, rect)`.
- X11: the primary display's scale factor, which Electron applies to every screen there.

### The window in front on Linux

`linux.mjs` and `linux-x11.mjs`: a small X11 client in Node, with no dependency and no helper
process. It connects to `DISPLAY`'s socket and signs in with the session's MIT-MAGIC-COOKIE-1 from
`XAUTHORITY` (or `~/.Xauthority`).

Why not xprop and xwininfo (x11-utils, on a stock Ubuntu desktop): xprop can watch
`_NET_ACTIVE_WINDOW`, but a window moving is a ConfigureNotify event, not a property. Following a
window would mean starting xwininfo four times a second for as long as BeeDazzle runs. Here, focus
changes, moves, resizes and state changes arrive as events, at most one look per 16 ms, and nothing
runs while nothing changes.

- **The window:**
  - `_NET_ACTIVE_WINDOW` on the root (PropertyNotify, with SubstructureNotify for the frames
    moving).
  - A dialog stands for its `WM_TRANSIENT_FOR` window.
  - `_NET_WM_WINDOW_TYPE` desktop, dock, menu, tooltip, notification and the like count as
    `'system'`.
  - `_NET_WM_STATE` gives full screen and hidden (minimized).
- **Its process:** X-Resource's client pid, as the X server sees the socket. Unlike `_NET_WM_PID`,
  this is right inside a flatpak's own pid namespace; `_NET_WM_PID` is used where X-Resource is
  missing.
- **Its app:** the listed app whose main process that is, or whose child it is (parents walked up,
  with inventory's matching). BeeDazzle's own pid is `'self'`. An app without a web engine is
  `'unknown'`, and a refused one is `'refused'`.
- **Bounds:** the window's position in the root, its size, plus `_NET_FRAME_EXTENTS` (the window
  manager's title bar and borders), minus `_GTK_FRAME_EXTENTS` (a client-side-decorated window's
  shadow margin).
- **A window that closed** before the window manager names another reads as `'none'`. The watch
  looks again in 500 ms: X servers reuse a gone client's ids, so a restarted app's window may come
  back with the same one.
- **The log says which case it is in.**
  - X11: "watching which app is in front".
  - GNOME on Wayland: the bee knows apps that run through XWayland, and asks which app for the others.
  - Wayland without XWayland: no X display, so no bee.
- **Wayland:** no app may place its windows there or keep them on top. So `host.mjs` always starts
  Electron with `--ozone-platform=x11` (XWayland) when a Wayland session has a `DISPLAY`, since the
  bee can be shown at any time. Apps that run through XWayland (Discord does by default) are named.
  With anything else in front, `_NET_ACTIVE_WINDOW` is empty and the watch reports docked: the box
  asks.

### The window in front on Windows

`watchForeground` starts one helper per watch, `windows-foreground.ps1`, the way the other helpers
run (powershell.exe -EncodedCommand, no inherited PSModulePath).
- It compiles `windows-foreground.cs` with Add-Type. The C# comes in BEEDAZZLE_SOURCE, since an
  -EncodedCommand has to fit in a 32,767-character command line.
- The helper runs until its stdin ends (the watch stops, or BeeDazzle quits; it is never killed). It
  prints one JSON line whenever what it sees changes.
- It only reads. No window is moved, raised or sent input. Other processes are opened for
  PROCESS_QUERY_LIMITED_INFORMATION only, and their token for TOKEN_QUERY only.

What the helper reads:
- **Events:** SetWinEventHook, out of context.
  - For every process: the foreground, minimize and restore, move/size start and end, desktop
    switches, cloaking.
  - For the process that owns the reported window only (hooked again when it changes): location,
    title, hide and destroy.
  - A 250 ms timer looks again in case an event was missed.
- **The window:** the foreground window. For a dialog, its visible owner in the same process, so the
  bee stays on the app's main window. `window` is that HWND in decimal.
- **Bounds:** DWM's extended frame bounds (the visible frame, without the invisible resize border
  and shadow), in physical pixels. The helper's thread is per-monitor DPI aware (v2), and it also
  reports the monitor, the work area and the effective DPI. `toDip` converts to DIPs, exact across
  monitors with different scaling. `fullscreen`: the frame covers its whole monitor and isn't a
  maximized window with a title bar.
- **The process:** a UWP app's ApplicationFrameWindow (ApplicationFrameHost's) holds the app's
  CoreWindow, whose process is the app (as in capture.ps1). The helper reports the program file,
  the start time and the parent (only one that started earlier). From the token it reports the
  integrity level, elevation, account and session. A token BeeDazzle may not read has integrity -1.
- **Secure desktops:** when OpenInputDesktop fails or names a desktop other than Default (UAC's
  secure desktop, the lock screen's sign-in, Ctrl+Alt+Del, an inactive session), it reports
  `{ type: 'none', reason: 'secure' }`.

`windows.mjs` turns each line into a target or a reason:

| Reason | When |
| --- | --- |
| `'self'` | BeeDazzle's own process (Electron's main process owns all its windows), or any BeeDazzle.exe. Not its children: the apps it starts are apps. |
| `'none'` | no window, the desktop (Progman, WorkerW), a hidden or cloaked window (another virtual desktop) |
| `'secure'` | another desktop has the input; LockApp, LogonUI, consent.exe (UAC on the normal desktop), CredentialUIBroker |
| `'system'` | the taskbar, Start, search, notifications and quick settings, Alt+Tab and Task View, menus, tooltips (by window class); Windows' own programs (the native policy's SYSTEM list) |
| `'minimized'` | minimized |
| `'elevated'` | a higher integrity level than BeeDazzle's, or a token it may not read (an elevated BeeDazzle accepts apps at its level) |
| `'refused'` | another account or session; a listed app that's refused: a game, launcher or anti-cheat (games.mjs), or an app with no web engine that the native engine refuses or this copy can't change |
| `'unknown'` | not in the list |

Which app the window belongs to:
- The list is the scan without icons, plus Discord and Notion without a shortcut. It is kept 10 s.
- The window's program file must be the app's exe, or inside the app's own folder: a Squirrel app's
  other app-* folder, an Electron/Chromium app's helper, a package's other program. Never a shared
  folder like the Windows folder; the deepest folder wins.
- Otherwise, if its parent is an Electron or Chromium app, the window is that app's.

If PowerShell may not compile the helper (constrained language mode, AppLocker/WDAC script rules),
it exits 3 and the watch reports `'unavailable'` once. A helper that stops is started again after
2, 4, 8 and 16 s. After five starts in two minutes, the watch gives up the same way.

### Tests

- `test/side-bee.test.mjs` (any OS, in `test:quickstart`) covers, on fakes:
  - the geometry: home, kept on a screen, back onto the nearest one, the box beside it;
  - that the bee never moves, shows or hides when apps come and go, and which app its box opens for;
  - dragging, remembering per screen setup and screens changing;
  - hiding and showing, full screen, the tray;
  - the setting and the box's commands in the shell, and the pages;
  - the X11 client, the watch (with and without moves), and the Linux adapter against a stand-in X
    server and /proc.
- `test/side-bee-linux.e2e.mjs` runs the real Electron shell on a private Xvfb display, with its
  own cookie and no D-Bus session, against a stand-in Electron app; the test plays the window
  manager. It checks:
  - the bee at the right edge of the screen before any app, staying put as the app comes forward,
    moves and resizes;
  - a real drag (XTEST) moving it, kept in `bee.json`;
  - a real click opening the box beside it, for the app last in front;
  - the box's switch to its list and back;
  - Restart in the box connecting the app (the box stays open, where it was);
  - a request typed in the box, with the agent's steps and screenshot streaming in;
  - Escape;
  - Open in BeeDazzle, with the bee still there in front of BeeDazzle's window, and Settings' words;
  - stepping aside for full screen;
  - its hide button, a second launch showing it again, the setting;
  - a restart keeping where it is, and keeping it hidden.

  Run it with `BEEDAZZLE_ELECTRON=<electron binary> node --test test/side-bee-linux.e2e.mjs`.
  `BEEDAZZLE_SHOTS=<folder>` saves screenshots, and `BEEDAZZLE_THEME=dark` makes them dark.
  `BEEDAZZLE_APP=<bundle>/BeeDazzle` runs a built bundle instead of `host.mjs`.
- Windows: `test/windows-foreground.test.mjs` (any OS, in `test:quickstart`), and
  `test/windows-foreground.windows.test.mjs` (real Windows: `.github/workflows/side-bee-windows.yml`
  and the test VM): the watch (also with `moves: false`), and the shipped BeeDazzle.exe's bee: home,
  staying put, a real drag, the box beside it, BeeDazzle's own window, full screen, its menu and hide
  button, a second launch, 150 % and two screens.

## Updates

`updater.mjs`: the app keeps itself up to date. The Mac app has no updater; this is Linux and Windows only.

**Check.** `https://beedazzle.app/download/<linux|windows>-release.json` (the manifest the stage scripts
write) is fetched:
- at start (after 15 s), then every 6 hours;
- when the window opens, at most once per 10 minutes.

Versions compare part by part, as numbers. `BEEDAZZLE_UPDATE_BASE` moves the base, for tests only:
https anywhere, or http on 127.0.0.1 only; anything else is refused. The manifest must name
`BeeDazzle-<os>-<version>-x64.<tar.gz|zip>`, `architecture: 'x64'` and a SHA-256; on Windows,
`signed: false`. These are the installers' own checks.

**The window.**
- By the version (upper left): a quiet **Latest** (click: check again), **Checking…**, or **Couldn’t check**.
- Under it, a button:
  - **Update to 0.x.y** (honey);
  - **Update when the agent finishes**: it never quits under a running agent; click to update later instead;
  - **Downloading 42%**, then **Restarting…**;
  - **Couldn’t update. Try again**, with the reason under it;
  - once after an update, **Updated to 0.x.y**.
- Settings shows the same status with its button, and **Update BeeDazzle by itself** (`autoUpdate` in
  `window.json`, on by default).
- The tray gets **Update to 0.x.y** while one is waiting.
- The window commands are `update-check`, `update-install`, `update-cancel`, `update-seen` and
  `update-auto { on }`. The state stream's `update` is `{ version, status, latest, progress, error,
  auto, installable, checkedAt, updated }`.

**Installing.** Only a copy an installer put in place can replace itself: the packaged app, in a folder
named `BeeDazzle` with `VERSION`, the companion, its launcher and `installer/install-<os>`. The
bundles carry the website's installer byte for byte; the build scripts add it, and the stage and verify
scripts refuse a bundle without it or with another one. A source checkout says so instead of updating.

To update, the host:
1. downloads the manifest and the archive itself, with progress;
2. checks the archive's SHA-256 against the manifest;
3. copies its installer to a temp folder;
4. writes `update.json` in the data folder (`from`, `to`, when, the temp folder, how it was running);
5. starts the installer on its own with `--archive`, `--manifest` and `--destination` (the folder that
   holds this copy). On Linux that is `bash`, detached (its own session, `setsid`), its output in
   `update.log`. On Windows it is a hidden `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass
   -File` with `-LogFile update.log`, started by a short PowerShell with `Start-Process -WindowStyle
   Hidden`. That puts it outside the job Node kills its children with (libuv lets grandchildren break
   away) and gives it a console of its own: a PowerShell started detached, with no console, doesn't
   run its script. The app watches the installer's process id.

The installer then does the rest, as it does for a person:
- it asks this copy to quit (`--quit`, never forced);
- it keeps the old copy as `BeeDazzle-backup-*`;
- it puts it back if anything fails, and then also starts it again;
- it starts the new copy the way this one ran. With its window: as normal. With only the tray and
  bee: `--background` (`-Background`), as the login item starts it.

An installer that refuses before it stops anything (a checksum, an agent app holding BeeDazzle open
on Windows) leaves this copy running, and the window shows the reason from `update.log`.

**By itself.** With the switch on, a waiting update installs only while BeeDazzle is idle:
- no agent is running;
- no key was pressed in its window or the bee's box for 10 minutes;
- the window doesn't have the focus;
- no box is open.

**After.** The new copy reads `update.json`:
- it says **Updated to …** once (the page marks it seen);
- it removes the temp folder;
- it removes every `BeeDazzle-backup-*` next to it but the newest. It removes only real folders that
  hold `VERSION` and `desktop/companion.mjs`, as the installers' `is_ours` checks; links, files and
  anything else stay.

A copy whose update didn't finish (the old one came back) says why.

**Tests.**
- `test/updater.test.mjs` (in `test:quickstart`), on fakes: version order, manifest and address checks,
  installed-copy detection, the idle rules, which backups go, and the check, download, start, wait and
  settle flows.
- `test/update-linux.e2e.mjs` (Xvfb, the official Electron zip): three real builds; the current one
  installed with `install-linux.sh` into temp folders (HOME and XDG_* too); a real click on
  **Update to …**; the automatic path with short timers.
- `test/update-windows.e2e.mjs`: the same on GitHub's Windows runner (`.github/workflows/update-windows.yml`).
- Test timers: `BEEDAZZLE_UPDATE_FIRST_MS`, `_EVERY_MS`, `_POLL_MS`, `_IDLE_MS`, `_THROTTLE_MS`.
  `BEEDAZZLE_DEVTOOLS_PORT` (tests only) opens DevTools on 127.0.0.1, also in the copy an update starts.

## Usage analytics

`desktop/analytics.mjs`, under the contract in `docs/ANALYTICS.md`. The companion counts `app_opened`,
requests and changes (for every shell, the Mac's too); the shell (`shell.mjs`, `host.mjs`) counts
`window_opened`, `side_bee_opened`, `update_installed`, `dictation_used`, `setting_changed` and its own
errors. Both keep `analytics.json` in the data folder (`installId`, `enabled`, `accountId`) and read it
again before each send.
- The shell tells the companion who asked: `ask` and `ask-browser` carry `from: 'window' | 'side bee'`
  (the box's page sends `from` with its `ask` command). A message without it (the Mac app) counts as `mac`.
- A request from the extension's panel (`/ext/chat`) is the extension's to count: its reply command
  in `/ext/poll` carries `stats: { seconds, steps, tokens?, cost_usd?, stopped }` instead.
- Settings has **Share usage analytics** (on by default): the window command `analytics { on }`, and
  the state stream's `analytics: { on, sends }` (`sends` is false where this copy never sends: a source
  checkout, a test run, CI, `BEEDAZZLE_NO_ANALYTICS=1`). The switch itself sends nothing.
- Signed in, the shell asks `GET /v1/me` at each start and sign-in for `{ user_id, share_analytics }` and
  identifies with the id (once per account); `share_analytics: false` (turned off on the website) turns
  the switch off here instead. Signing out goes back to the install id. A server without `/v1/me` (404)
  or no connection leaves it for the next start or sign-in.
- An update's `update.json` records `by: 'button' | 'automatic'`, so the new copy can say how it came.

## Links

The website's Install button for an app's mod opens `beedazzle://install?mod=…&version=…` (Chrome may
send `beedazzle://install/?…`). Each OS starts BeeDazzle with the link as an argument:
- **Linux:** `install-linux.sh`'s menu entry, `beedazzle.desktop`, has `MimeType=x-scheme-handler/beedazzle;`
  and `Exec="<dest>/BeeDazzle" %u`. The installer runs `update-desktop-database` and makes it the
  default with `xdg-mime default`, in this user's `~/.config/mimeapps.list`. `--uninstall` takes out
  only that line, and only once the menu entry is gone. The `BeeDazzle` launcher passes its arguments on.
- **Windows:** `HKCU\Software\Classes\beedazzle` (`URL:BeeDazzle`, `URL Protocol`, `DefaultIcon`,
  `shell\open\command` = `"<dir>\BeeDazzle.exe" "%1"`), written by `install-windows.ps1` once the new
  copy is in place. The packaged app also writes it at start when the command names another exe
  (Electron's `setAsDefaultProtocolClient`), so copies installed before links get it too. The installer
  has no uninstall yet; one should remove the key only when its command names that copy.

`host.mjs` takes the first argument that starts with `beedazzle:` (any case, at most 2000
characters). It is never mistaken for a script path, and it always opens the window (only `--no-window`
keeps it closed). Electron on Windows refuses to start when anything follows a link argument, so a
restart from a terminal keeps it last. From there it goes to `shell.openLink(url)`, which checks it,
opens the window and asks about it there:
- a first start calls it once the shell has started;
- a second launch of the app reaches the running copy through Electron's single-instance lock (`second-instance`);
- a copy found through `ui.json` (plain Node, or one started before an update) gets `POST /api/link
  { url }` with the master token. If that fails (a refused link, or a copy from before links), it gets
  `/api/open` instead.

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
| Installer | `web/public/install-linux.sh`: `~/.local/opt/BeeDazzle`, a menu entry (also for `beedazzle://` links), the `beedazzle` command, `--uninstall` | `web/public/install-windows.ps1`: `%LOCALAPPDATA%\Programs\BeeDazzle`, a Start menu shortcut, `beedazzle://` links |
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
