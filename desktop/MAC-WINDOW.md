# The Mac window

For Diana, who owns the Mac side. Nothing here merges until you (or Paul) say yes.

## What changed

BeeDazzle.app's main window is now the same window Linux and Windows have (`desktop/host/ui`):

- chats per app in the sidebar, the home page with every change and its switch, and each app's Changes;
- live steps with timers and plain step names, the step viewer with the agent's screenshots, API-equivalent cost;
- dictation, attachments (choose, paste, drag), a model and thinking level per agent;
- the version badge, light and dark.

It opens at launch, from the Dock icon and from the menu bar's **Open BeeDazzle** (on Discord's or Notion's chat when
that app is in front). It is a normal Mac window: traffic lights, the title bar drawn by the page, ⌘W, ⌘+ ⌘- ⌘0, a
minimum of 800 × 540, and it remembers where it was.

Your parts stay, and nothing the Mac did is lost:

| Before (`HarnessView`) | Now |
| --- | --- |
| Show the side toggle, Enabled Mac apps (Disable) | Settings → **The bee beside your apps**: the switch, and **Apps you turned on** with Turn off |
| Choose an open app → Open bee panel (`RunningAppPicker`) | Same section: **Open the bee beside an app** (also the menu bar's *Choose an open app…*) |
| Accessibility (in the side composer) | Settings → **Accessibility**: allowed or not, Open System Settings, Check again, Show BeeDazzle in Finder. The side composer keeps its own. |
| Safari, Chrome & testing: Apple Events steps, Restore styles | Settings → **Safari and Chrome**, with the same switch |
| Open local reconstruction demo | Its own window, from **open the local demo** in the bee section |
| Discord & Notion connections and requests | The sidebar's Discord and Notion rows (Restart, Open, Reconnect, Undo, Restore original, Turn off) |
| Connect any agent, Connected agents | Settings → **Connect another agent** |
| Open BeeDazzle at login | Settings → **Open BeeDazzle when I log in** (still SMAppService) |
| Pairing code for the Chrome extension | The window's banner; a pairing request brings the window forward |

The menu bar bee, the side bee (`SideToggle.swift`, `DesktopGeometry.swift`) and its box are unchanged.

## Why, and how it fits together

There were two ways to do it. I took **(b)**: the Mac runs the same Node shell as Linux and Windows.

```
BeeDazzle.app (Swift) ──lines──▶ node desktop/host/mac-host.mjs ──lines──▶ node desktop/companion.mjs
  menu bar, side bee,              MacShell (mac.mjs) = Shell + relay        unchanged
  MainWindow (WKWebView) ◀─http──  ui-server.mjs on 127.0.0.1
```

- **(a)**, Swift as the window's backend through a WKScriptMessageHandler bridge, would have meant writing again in Swift
  everything `shell.mjs` does for the window (chats and their files, runs and steps, cost, uploads, media, the dictation
  relay, the account link, the model catalog: about 800 lines), and keeping two copies in step from then on.
- **(b)** reuses all of it unchanged. The new Swift is the window itself (`MainWindow.swift`, `MainWindowChrome.swift`)
  and a few message cases in `BeeDazzle.swift`. The window's page works as it does elsewhere (fetch, its event stream,
  its CSP), so nothing in it had to change for WebKit.

Swift is still the companion's host. `mac.mjs` passes every host request from the companion to Swift unchanged
(inventory, launching apps, Accessibility, the side bee's `mac-*` calls, Apple Events, attachment previews) and passes
everything Swift sends the companion (the side bee's requests, Undo, enable-mac-app…) through. The only host request the
shell answers itself is `account-share` (dictation's account lives in the shell). So `handleHost`, the side bee and
`InstalledApps.swift` work as before.

The lines between Swift and the shell are the companion's own, plus these:

| From | Line | Meaning |
| --- | --- | --- |
| shell | `shell-ready { port, link, print? }` | the window server is up (again, after a crash): load `link` if the window is open or wanted |
| Swift | `shell-link` → shell `shell-link { link }` | a fresh one-time link to the page |
| shell | `shell-open` | `/api/open` asked to show the window |
| Swift | `shell-mac { state }` | what Settings' Mac sections show: side bee, restore styles, Accessibility, running apps |
| shell | `host { id: "shell-…", name: "window-mac" \| "window-login-item" }` | the window's Mac settings and Open at login; Swift answers with `host-result` |
| shell | `shell-activity { busy?, done? }` | an answer landed while BeeDazzle was in the background: the Dock icon asks for attention |
| shell | `shell-quit`, then exit 0 | Quit from the window. Any other exit is a crash, restarted up to three times a minute |
| Swift | closes the shell's stdin | quitting: the companion saves and closes its app connections, then BeeDazzle quits (6 s at most) |

**Security**, the same as on Linux and Windows: the page is on `127.0.0.1` with a random port, every request must carry
that Host, the window gets a one-time code that it trades for a session header, and the CSP allows only the page's own
files. On a Mac the code only ever travels through the pipe from the shell to Swift and into the WKWebView, never on a
command line, so other accounts on the Mac cannot read it (Linux additionally checks each connection's owner, which macOS
can't do without `/proc`). The WKWebView shows only that origin; other links open in the browser, https only. It may use
the microphone (for that origin's page only) and the file picker, nothing else. Swift accepts `window-*` requests only
with a `shell-` id, and the shell never passes a `window-*` request on from the companion.

## What looks different on a Mac

- **Title bar.** The traffic lights sit on the sidebar's brand row, centred on it, and the brand moves right of them
  (`mac.css`). `MainWindowChrome.placeTrafficLights` does it the way Electron's `trafficLightPosition` does: it makes
  AppKit's title bar container taller and moves the three buttons, again after each resize, focus change and full
  screen. Pressing on the brand row or a header moves the window and a double click does what *Desktop & Dock* says
  (`mac.js` asks Swift through the `beedazzleWindow` message handler, which accepts only those two words from the page).
- **Settings' Mac sections** come from `desktop/host/ui/mac.js`; they show only when the state has `mac`, which only
  the Mac shell sends.
- **Another app** answers with the bee: on a Mac any other app is changed from the bee beside it.
- **The side bee and the window.** A side bee request to Discord or Notion shows its live steps in the window too, and
  its answer lands in that app's chat as a note. Requests to Mac apps (`mac:…`) and to Safari stay in the side bee; the
  window doesn't list Mac apps yet (see the last section).

## Build, run, test

```sh
npm run test:quickstart          # includes test/mac-host.test.mjs: the shell between Swift and the companion, on any OS
npm run build:macos && open dist/BeeDazzle.app
bash scripts/test-mac-window.sh  # the title bar on a real window: traffic lights in place, clicks under it reach the page
node test/mac-window-e2e.mjs     # the built app, a fake Claude Code, screenshots in dist/mac-window-shots
```

`test/mac-window-e2e.mjs` starts `dist/BeeDazzle.app/Contents/MacOS/BeeDazzle --window-test` with a temp data folder
(`BEEDAZZLE_DATA_DIR`), a free companion port (`BEEDAZZLE_PORT`) and `BEEDAZZLE_APPEARANCE=light|dark`. `--window-test`
makes the app print a session link and its window's number, and take `show <place>` and `probe` lines on stdin; it then
asks for a change in Discord through the window's API, watches the steps arrive and takes the screenshots. Your own
BeeDazzle and its data are never touched.

To look at the page without building: `node desktop/host/dev/mac-preview.mjs`, then open
`http://127.0.0.1:8796/start?frame=mac` in Safari (demo data; no traffic lights in a browser).

CI: `.github/workflows/mac-window.yml` does all of the above on `macos-15` for every push to `mac-window*` and uploads
the screenshots as the `mac-window-shots` artifact. Run 49999432004 passed all of it. Its WebKit (macOS 15) gave the page
everything it uses: a secure context, `crypto.randomUUID`, the microphone API, MediaRecorder with WebM/Opus (the format
dictation sends), popovers, `light-dark()` and the clipboard, with no page errors.

## What to look at when reviewing

1. `BeeDazzle.swift`: the app delegate owns the model; `startWorker` starts `mac-host.mjs`; `receive` has the `shell-*`
   cases; `handleHost` has `window-login-item` and `window-mac`; `windowSetting` is what Settings' Mac sections do.
   `HarnessView` and `RunningAppPicker` are gone, with the model members only they used.
2. `MainWindow.swift` (the WKWebView window and its delegates) and `MainWindowChrome.swift` (its look).
3. `DemoWindow.swift`: your demo sheet, now a window.
4. `scripts/build-macos.sh` and `app.entitlements.plist`: a microphone usage text and the audio-input entitlement
   (needed under the hardened runtime of a notarized build).
5. The page's Mac pieces, `desktop/host/ui/mac.js` and `mac.css`, and the marked `[mac]` lines in `app.js`,
   `index.html` and `ui-server.mjs`.

6. One fix in the shared server for every WebKit: WebKit can keep the end of what a stream last received from the
   page until more data arrives, and the window's state lines are often tens of KB, so the window sat on
   "Connecting…" (reproduced with WebKitGTK 2.52). `ui-server.mjs` now sends an empty line 30 ms after each burst of
   lines, as its 15-second heartbeat already did; the page skips empty lines.

Outside the Mac files, these changed (all small and marked `[mac]` where they are code): `desktop/host/ui/app.js`
(the `frame=mac` value, a `beedazzle:render` event, `window.beeDazzleWindow.open`), `index.html` (mac.css and
mac.js), `ui-server.mjs` (serving them, and the empty line above), `test/linux-host.test.mjs` (one assertion allows
that empty line), `package.json` (`test/mac-host.test.mjs` in `test:quickstart`), and the docs.

Still to check on a real Mac (CI has no person, microphone or Accessibility grant): dragging and double-clicking the
title bar, the microphone prompt and a dictation, Accessibility from the new section, the side bee with Discord and a
Mac app, Quit from the window and from the menu bar, and Open at login.

## Not done yet

- **Mac apps in the sidebar.** The window lists Discord, Notion and Websites in Chrome. Listing the Mac apps you turned
  on (`mac:<bundle id>`), with their chats and changes, needs `shell.mjs` and the companion to accept `mac:` ids (its
  switches and Undo use other message types for them). Ask the lead before doing it.
- **The side bee's box** could show the shared box page `side-bee` is building, so the Mac bee also gets live steps and
  cost (the brief's step 4). Not started.
- **Older WebKit.** The page's colours use `light-dark()` (Safari 17.5) and its menus `popover` (Safari 17). A Mac on
  macOS 13 or 14 with an older Safari shows the window without its colours. Either raise `LSMinimumSystemVersion` or
  add fallbacks; your call.
