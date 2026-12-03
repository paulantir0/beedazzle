# BeeDazzle side toggle · 0.12 preview

For shared runtime detection and agent-generated control mappings, see [the engine guide](SHARED-ENGINES.md). Built-in agents now require local subscription sign-in and have no elapsed-time deadline.

Open an app, click the yellow tab near its right edge, and type into **What do you want to change?** The request remains tied to that app even if you switch windows. The toggle follows ordinary foreground Mac apps. It hides while BeeDazzle itself is foreground or the user session is inactive. Hide it any time from BeeDazzle’s menu bar → **Show side toggle**.

## Try it immediately

1. Quit the older BeeDazzle, replace it with this build, and open it.
2. Switch to TextEdit, Preview, or another ordinary Mac app. Click its yellow side toggle.
3. Click **Try sample panel**. This enables the app and adds a small **Quick notes** panel without an agent or Accessibility permission.
4. Write a note and click **Save note**. Switch to a different app; the panel should disappear. Switch back; it should return with the note. Quit/reopen BeeDazzle and the target app to test persistence.
5. Click **Undo** in the side popup’s panel mode to remove the sample. Panel code and notes have separate persistence: Undo changes the panel, not the note data. Closing a panel temporarily hides it; **Show panel** brings it back. **Disable** in BeeDazzle’s enabled-app list prevents its tools and panel from running.

To ask for a change, enable the target, select a signed-in **Codex** or **Claude Code** CLI, type your request, and click **Make the change**. These agents start automatically. Each run has **no elapsed-time limit**; **Stop** remains available. The same limit applies to requests from the browser extension and main window.

Example: **“Add a compact Pomodoro timer panel beside Preview. Give it Start, Pause, and Reset, and save my chosen duration locally.”**

For Discord/Notion, choose **App interface** for direct reconstruction or **Add a panel** for companion UI. Direct reconstruction for Electron apps requires **Enable & reopen** connection.

## What each app supports

| Target | Available changes | Limit |
| --- | --- | --- |
| Installed Electron app, connected renderer | Persistent CSS/JS, layout reconstruction, components, interaction logic and existing frontend tools | App version and service permissions still apply. |
| Other ordinary Mac apps | Persistent custom HTML/CSS/JS panels, local tools, and controls/workflows using exposed Accessibility elements | This does not grant arbitrary access to native Cocoa/SwiftUI source, colors, or layout. |
| Apps with poor/no Accessibility support | Custom panels still work | Unsupported controls return an error; deeper integration requires an app-provided API or another shared engine. |
| Protected system surfaces, login/lock screens | No customization promised | macOS controls these surfaces. |

For real app controls, click **Allow app controls…** and grant BeeDazzle permission in macOS **Privacy & Security → Accessibility**. This permission is unnecessary for a timer or local notes panel. Only apps explicitly enabled through BeeDazzle are exposed. Existing Discord/Notion agent credentials do not silently gain access to other apps; create a connection with **Include Mac apps I enable with the side toggle** checked.

## Other agents

Connect through **Connect any agent → Create & copy setup**. Choose that named connection in the popup and click **Send to agent**. Tell the agent:

> Watch my BeeDazzle side-toggle requests using next_request. When a request arrives, use its app target, implement and verify the change, then call complete_request. Wait between polls when the queue is empty.

MCP is a tool protocol, not an agent launcher: an idle third-party client is **not automatically woken**. It must be running and polling `next_request`. The UI reports queued, picked up, and completed states. Cancelling an already claimed request does not revoke the agent’s whole connection or stop its process; tell it to stop in its own chat, or revoke its connection. Hosted agents still need a relay to this Mac.

## Native-app tool contract

`list_apps` returns enabled native targets as `mac:<bundleID>`; for example `mac:com.apple.TextEdit`. These use:

- `inspect_app` → short-lived element IDs, supported actions and editable values. Secure text is excluded. Inspect again after a relaunch or changed UI.
- `perform_action`, `set_value` → only elements belonging to that target and current process. These operate real app content; they are not undone by panel Undo.
- `get_panel`, `save_panel`, `inspect_panel`, `remove_panel`, `undo_panel` → one persistent custom panel per app with 20 history snapshots. Read its current version before saving to avoid lost concurrent edits.
- `focus_app` → bring an enabled running app forward.

Panel JS is an async function body. It receives `BeeDazzle.inspect({depth,max_elements})`, `BeeDazzle.act(element_id,action)`, `BeeDazzle.setValue(element_id,value)`, and async `BeeDazzle.storage.get(key,fallback)` / `.set(key,value)`. App-changing controls require a real user click; no app actions run automatically on startup. Panels run in separate nonpersistent WebKit views with network/file navigation, forms, frames and inline HTML scripts blocked. Explicit local panel storage has a 256 KB limit per app and survives panel revisions.

## Verification and remaining acceptance work

The offline suite covers app enablement, per-agent permissions, queue ownership/cancellation, panel persistence and rollback, concurrent edits and pinned tools. Swift geometry checks cover multiple monitors, offscreen windows and constrained panel placement. Native compilation and signing verification run locally. CI exercises MCP requests through the real companion and the shipped panel HTML/JS in a disposable Chromium renderer.

The native floating-window focus behavior, macOS Accessibility prompt/controls, full-screen placement, and a complete real agent request still require interactive testing on a Mac. The development environment blocks local socket/GUI previews. A Chromium fixture does not prove WebKit/AppKit behavior. This is an ad-hoc-signed preview, not a notarized public release.

API references: [nonactivating panels](https://developer.apple.com/documentation/appkit/nswindow/stylemask-swift.struct/nonactivatingpanel), [Accessibility objects](https://developer.apple.com/documentation/applicationservices/axuielement_h), [WebKit reply bridge](https://developer.apple.com/documentation/webkit/wkscriptmessagehandlerwithreply).
