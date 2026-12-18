# The Mac window, the floating bee and its box

For Diana, who owns the Mac side. Nothing here merges until you (or Paul) say yes.

## What changed

**The main window** of BeeDazzle.app is now the same window Linux and Windows have (`desktop/host/ui`):

- chats per app in the sidebar, the home page with every change and its switch, and each app's Changes;
- live steps with timers and plain step names, the step viewer with the agent's screenshots, API-equivalent cost;
- dictation, attachments (choose, paste, drag), a model and thinking level per agent;
- the version badge, light and dark.

It opens at launch, from the Dock icon and from the menu bar's **Open BeeDazzle** (on Discord's or Notion's chat when
that app is in front). It is a normal Mac window: traffic lights, the title bar drawn by the page, ⌘W, ⌘+ ⌘- ⌘0, a
minimum of 800 × 540, and it remembers where it was.

**Mac apps in the sidebar.** The apps you turned on with your bee (`mac:<bundle id>`) are listed under "Apps you can
change", with their icons, chats, live steps and answers. One connected through its web frontend (Enable & reopen) also
has its changes, their switches, Undo and Restore original look, like Discord; one changed through its own controls
(Accessibility) or a Java runtime shows as ready while it runs, and its Undo is the runtime's, as in your box. Turn off
is your `disable-mac-app`.

**The floating bee.** Your honey tab no longer sits at the edge of every app's window. There is one small bee, your
pale honey tile with the cat-bee (`FloatingBee.swift`), that floats above every app and on every Space, where you put it:

- It starts at the right edge of the main screen, centred. Drag it anywhere; it stays exactly where you drop it. Its
  spot is kept for each screen setup (`BeeSpots`, keyed by the screens' frames), across restarts. When the screens
  change it goes to the spot kept for the new setup, else stays where it is while that is still on a screen, else comes
  back onto the nearest one (`DesktopGeometry.bee`).
- It never follows, docks on or shows beside an app's window, and never moves or shows by itself when you switch apps.
  BeeDazzle only watches which app comes to the front (`didActivateApplicationNotification`, no timer) to know the last
  one that isn't BeeDazzle: that is the app the box is for. It stays while BeeDazzle's own window is in front, and hides
  while the session is inactive.
- Click it: the box opens next to it, to its left when there is room, else to its right, level with it and kept on its
  screen (`DesktopGeometry.box`). Click it again, or the box's X or Escape, to close the box. Dragged while the box is
  open, the box moves with it. With no app yet, the box opens on its list of open apps.
- On hover a small dark badge on its corner hides it; so does **Hide the bee** in its right-click menu (which also has
  **Open BeeDazzle**), the menu bar's **Show the bee** and Settings' switch. Hidden stays hidden across restarts (the
  `sideToggleEnabled` setting it always had, so people's choice carries over). The menu bar's **Show the bee**, the
  switch, or opening BeeDazzle again from the Dock or Finder brings it back.
- Safari and Chrome still restore website styles on return (checked when the browser comes forward and every 1.5 s while
  it stays there), and still show their setup guide once, beside the bee.

**Your bee's box** is the window's own page in its compact view (`/box`, the box Linux and Windows show), so the bee
gets live steps, screenshots, cost and dictation for Discord, Notion and Mac apps. The Mac's own parts stay in the box
(from `desktop/host/ui/mac.js`):

- **Choose an open app** when the box has no app: the box's switch button in its header, the menu bar's *Choose an open
  app…*, or nothing in front yet. It lists the running apps (with their icons where BeeDazzle has them); choosing one
  brings it forward and opens the box for it. Safari and Chrome there open their own box, which is how websites are
  changed on a Mac.
- **Turn on for** an app you haven't turned on yet (or **Restart** for one BeeDazzle reaches through its web frontend),
  with the app's own icon;
- the **Accessibility** line for an app changed through its own controls ("Accessibility is off for BeeDazzle ·
  Settings…", which changes by itself once it is allowed);
- the **Java** note.

**Safari and Chrome keep your SwiftUI box** (`SideComposer`): it styles the site in front over Apple Events, with the
Setup card and "Restore website styles on return", which the shared box has no part for.

**macOS 13 keeps working.** `LSMinimumSystemVersion` stays 13.0. The page's colours have a fallback for WebKit without
`light-dark()` (before Safari 17.5) and its More menu one for WebKit without `popover` (before Safari 17). Chromium has
both, so Linux and Windows never use either and look exactly as before.

Nothing the Mac did is lost:

| Before (`HarnessView`) | Now |
| --- | --- |
| Show the side toggle, Enabled Mac apps (Disable) | Settings → **The floating bee**: **Show the bee**, and **Apps you turned on** with Turn off. The apps are also in the sidebar. |
| Choose an open app → Open bee panel (`RunningAppPicker`) | The box's list of open apps (its switch button, the menu bar's *Choose an open app…*), and in the same section **Change an app that won't come to the front** |
| Accessibility (in the side composer) | Settings → **Accessibility**, and the box's Accessibility line |
| Safari, Chrome & testing: Apple Events steps, Restore styles | Settings → **Safari and Chrome**, with the same switch. Safari's and Chrome's box is unchanged. |
| Open local reconstruction demo | Its own window, from **open the local demo** in the bee section |
| Discord & Notion connections and requests | The sidebar's Discord and Notion rows (Restart, Open, Reconnect, Undo, Restore original, Turn off) |
| Connect any agent, Connected agents | Settings → **Connect another agent** |
| Open BeeDazzle at login | Settings → **Open BeeDazzle when I log in** (still SMAppService) |
| Pairing code for the Chrome extension | The window's banner; a pairing request brings the window forward |

## Why, and how it fits together

There were two ways to do it. I took **(b)**: the Mac runs the same Node shell as Linux and Windows.

```
BeeDazzle.app (Swift) ──lines──▶ node desktop/host/mac-host.mjs ──lines──▶ node desktop/companion.mjs
  menu bar, your bee,              MacShell (mac.mjs) = Shell + relay        unchanged but one line
  MainWindow, SideBox (WKWebView) ◀─http── ui-server.mjs on 127.0.0.1
```

- **(a)**, Swift as the window's backend through a WKScriptMessageHandler bridge, would have meant writing again in Swift
  everything `shell.mjs` does for the window (chats and their files, runs and steps, cost, uploads, media, the dictation
  relay, the account link, the model catalog: about 800 lines), and keeping two copies in step from then on.
- **(b)** reuses all of it. The new Swift is the two web views (`MainWindow.swift`, `MainWindowChrome.swift`,
  `SideBox.swift`) and a few message cases in `BeeDazzle.swift`; the box needed a few lines in `SideToggle.swift`.
  The floating bee came later (`FloatingBee.swift`, and the bee's half of `SideToggle.swift`).

Swift is still the companion's host. `mac.mjs` passes every host request from the companion to Swift unchanged
(inventory, launching apps, Accessibility, the bee's `mac-*` calls, Apple Events, attachment previews) and passes
everything Swift sends the companion (the bee's requests, Undo, enable-mac-app…) through. The only host request the
shell answers itself is `account-share` (dictation's account lives in the shell). So `handleHost`, the bee and
`InstalledApps.swift` work as before.

The lines between Swift and the shell are the companion's own, plus these:

| From | Line | Meaning |
| --- | --- | --- |
| shell | `shell-ready { port, link, box, print? }` | the window server is up (again, after a crash): load `link` if the window is open or wanted, and `box` in the box |
| Swift | `shell-link { view? }` → shell `shell-link { view?, link }` | a fresh one-time link to the page, or to `/box` |
| shell | `shell-open` | `/api/open` (or the box's Open in BeeDazzle) asked to show the window |
| Swift | `shell-mac { state }` | what the Mac sections show: Show the bee, restore styles, Accessibility, running apps, app icons (every 2 s when it changes) |
| Swift | `shell-bee { app?, name, kind, icon?, open, picking? }` | the bee's box: its app (`discord`, `notion`, `mac:…`), or none with `picking` (its list of open apps), and whether it is open; the box page follows it |
| shell | `host { id: "shell-…", name: "window-mac" \| "window-login-item" \| "window-bee" }` | the Mac settings, Open at login, the box's close; Swift answers with `host-result` |
| shell | `shell-activity { busy?, done? }` | an answer landed while BeeDazzle was in the background: the Dock icon asks for attention |
| shell | `shell-quit`, then exit 0 | Quit from the window. Any other exit is a crash, restarted up to three times a minute |
| Swift | closes the shell's stdin | quitting: the companion saves and closes its app connections, then BeeDazzle quits (6 s at most) |

**Security**, the same as on Linux and Windows: the pages are on `127.0.0.1` with a random port, every request must carry
that Host, each web view gets a one-time code that it trades for a session header, and the CSP allows only the page's own
files. On a Mac the code only ever travels through the pipe from the shell to Swift and into the WKWebView, never on a
command line, so other accounts on the Mac cannot read it (Linux additionally checks each connection's owner, which macOS
can't do without `/proc`). The web views show only that origin (`LocalPage` in `MainWindow.swift`); other links open in
the browser, https only. They may use the microphone (for that origin's page only) and the file picker, nothing else.
Swift accepts `window-*` requests only with a `shell-` id, and the shell never passes a `window-*` request on from the
companion.

## What looks different on a Mac

- **Title bar.** The traffic lights sit on the sidebar's brand row, centred on it, and the brand moves right of them
  (`mac.css`). `MainWindowChrome.placeTrafficLights` does it the way Electron's `trafficLightPosition` does: it makes
  AppKit's title bar container taller and moves the three buttons, again after each resize, focus change and full
  screen. Pressing on the brand row or a header moves the window and a double click does what *Desktop & Dock* says
  (`mac.js` asks Swift through the `beedazzleWindow` message handler, which accepts only those two words from the page).
- **Settings' Mac sections** and the box's Mac parts come from `desktop/host/ui/mac.js`; they show only when the state
  has `mac`, which only the Mac shell sends.
- **Another app** answers with the bee: on a Mac any other app is changed with the floating bee.
- **The box's list of open apps** is `mac.js`'s: on a Mac `app.js` leaves `#box-picker` to it. The state's bee is
  `{ on, available: false, mode: 'float', app, open, opened, picking, mac }`; the box's switch button (`bee { op:
  'choose' }`) shows the list without asking Swift, until Swift next says which app the box is for.
- **The bee and the window share chats.** A request from the box is in that app's chat in the window, and the box shows
  the app's newest chat from its last request on. "Open in BeeDazzle" in the box opens that chat in the window.

## The changes outside the Mac files

All small, and marked `[mac]` where they are code:

- `desktop/host/shell.mjs`: two methods a shell can override, `isAppId` and `knownApp` (the Mac shell adds `mac:` ids),
  `targetOf` passes `mac:` ids through (only the Mac shell lets one in), and `IDEAS_ANY` is exported.
- `desktop/companion.mjs`: `modsTarget` keeps an Electron Mac app's mods under `mac:…:installed`, where `enable-engine`
  saves them, so the window's switches and Restore original look reach them. `mac:` ids exist only on a Mac.
- `desktop/host/ui/app.js`: the `frame=mac` value, a `beedazzle:render` event (also in the box), and
  `window.beeDazzleWindow.open`.
- `index.html` loads `mac.css` and `mac.js`; `ui-server.mjs` serves them.
- `style.css`, the box's rules: the trace's line (agent, time, steps, model, cost) broke into columns in the 370-pixel
  box, on every OS. It stays one line now, without the model, which the trace's first step names.
- `ui-server.mjs`, one fix for every WebKit: WebKit can keep the end of what a stream last received from the page until
  more data arrives, and the window's state lines are often tens of KB, so the window sat on "Connecting…" (reproduced
  with WebKitGTK 2.52). It now sends an empty line 30 ms after each burst of lines, as its 15-second heartbeat already
  did; the page skips empty lines.
- `test/linux-host.test.mjs`: one assertion allows that empty line. `package.json`: `test/mac-host.test.mjs` in
  `test:quickstart`.
- The older-WebKit colours are generated into `mac.css` by `scripts/webkit-colors.mjs` from `style.css`'s `light-dark()`
  pairs; `test/mac-host.test.mjs` fails if they drift, and the message says to run the script.

## Build, run, test

```sh
npm run test:quickstart          # includes test/mac-host.test.mjs: the shell between Swift and the companion, on any OS
npm run build:macos && open dist/BeeDazzle.app
bash scripts/test-mac-window.sh  # the title bar on a real window: traffic lights in place, clicks under it reach the page
node test/mac-window-e2e.mjs     # the built app, a fake Claude Code, screenshots in dist/mac-window-shots
```

`test/mac-window-e2e.mjs` starts `dist/BeeDazzle.app/Contents/MacOS/BeeDazzle --window-test` with a temp data folder
(`BEEDAZZLE_DATA_DIR`), a free companion port (`BEEDAZZLE_PORT`) and `BEEDAZZLE_APPEARANCE=light|dark`. `--window-test`
makes the app print a session link, the main screen (`BEEDAZZLE_SCREEN`), the window's number, and the bee's and the
box's numbers and frames each time they show or move (`BEEDAZZLE_BEE`, `BEEDAZZLE_BOX`), and take `show <place>`,
`probe` and `bee <bundle id> | close | choose | show | hide | move <x> <y> | where` lines on stdin. Under `--window-test` the bee's
spot and Show the bee live in a throwaway defaults suite, emptied at start, so the test never changes the bee of the Mac
it runs on. With Calculator turned on and running, it asks for changes in Discord and in Calculator through the window's
API, checks the floating bee (its first spot, Calculator and Finder coming to the front without moving it, a spot it is
moved to with the box opening next to it on the screen, the box's list of open apps, hidden and shown again at the
same spot), opens the bee's box
for Calculator, watches the steps arrive, and takes the screenshots: the window (home, chats, Settings, Calculator's
chat), the floating bee (`floating-bee-*`, `floating-bee-box-*`, `floating-bee-list-*`, `floating-bee-screen-*`) and the box (idle, working,
answered), light and dark. Your own BeeDazzle and its data are never touched.

To look at the pages without building: `node desktop/host/dev/mac-preview.mjs`, then open
`http://127.0.0.1:8796/start?frame=mac` (the window) or `http://127.0.0.1:8796/start?box` (the box; `--bee paint` for an
app not turned on, `--bee game` for a Java one) in Safari. Demo data; no traffic lights in a browser.

CI: `.github/workflows/mac-window.yml` does all of the above on `macos-15` for every push to `mac-window*` and uploads the
screenshots as the `mac-window-shots` artifact. Its WebKit (macOS 15) gave the page everything it uses: a secure context,
`crypto.randomUUID`, the microphone API, MediaRecorder with WebM/Opus (the format dictation sends), popovers,
`light-dark()` and the clipboard, with no page errors. The older-WebKit fallbacks were checked in a page where
`light-dark()` and `popover` are missing (headless Chrome with both taken out): the same pixels in dark, the same look in
light, and the More menu opens.

## What to look at when reviewing

1. `BeeDazzle.swift`: the app delegate owns the model (and the Dock icon shows the bee again); `startWorker` starts
   `mac-host.mjs`; `receive` has the `shell-*` cases; `handleHost` has `window-login-item`, `window-mac` and
   `window-bee`; `windowSetting` is what the Mac sections and the box's Turn on do; `sideBeeChanged` tells the shell
   which app the box is for; `icon` makes the sidebar's icons. `HarnessView` and `RunningAppPicker` are gone, with the
   model members only they used.
2. `FloatingBee.swift`: the bee's panel and its AppKit view (click, drag, hover, right-click) with your look in SwiftUI.
   `SideToggle.swift`: where the bee is and when it shows, the app the box is for (`activated`, `follow`), and the box
   beside the bee: `openBox` puts the shared box in the panel for apps and your `SideComposer` for Safari and Chrome;
   `closeBox` is the one way it closes; the focus goes to the web view. `DesktopGeometry.swift`: `bee`, `box` and
   `BeeSpots`.
3. `SideBox.swift` (the box's web view), `MainWindow.swift` (the window's, and `LocalPage`), `MainWindowChrome.swift`.
4. `DemoWindow.swift`: your demo sheet, now a window.
5. `scripts/build-macos.sh` and `app.entitlements.plist`: a microphone usage text and the audio-input entitlement
   (needed under the hardened runtime of a notarized build).
6. The page's Mac pieces, `desktop/host/ui/mac.js` and `mac.css`.

Still to check on a real Mac (CI has no person or microphone): dragging and double-clicking the title bar, the
microphone prompt and a dictation, typing in the box over a full-screen game, attaching a file from the box, dragging
the bee (and the box moving with it), its hover badge and right-click menu, the bee over a full-screen app and on
another Space, plugging in a screen, the Dock icon showing a hidden bee, Quit from the window and from the menu bar,
and Open at login.

## Not done yet

- **Websites in the shared box.** Safari and Chrome keep your SwiftUI box. Moving them to the shared one needs the page
  to know Apple Events websites (a target per browser tab, and its Setup and restore switch).
- **Connected agents in the box.** Your box could send a request to a connected agent's queue (`queue-request`); the
  shared box sends to Claude Code or Codex only. Adding connected agents to its agent menu is a change to the shared
  composer.
- **The wording for Accessibility apps.** The shared welcome says changes "come back whenever the app reopens", which
  fits apps with saved changes better than ones changed through their own controls.
