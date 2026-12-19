> **0.14.0 update:** Auxiliary windows are disabled for all user requests and connected agents. Legacy saved designs are archived, not displayed. Electron and supported CEF frontends use the original app window. The older overlay description below is retained as historical implementation context; it is not an available user feature. See [4 December changes](../docs/CHANGES-2026-12-04.md).

# BeeDazzle's floating bee · 0.20.0 preview

**0.13.2:** Requests from the bee must change the original app window. They use native controls/appearance settings where exposed and cannot call `save_panel` or `save_surface`. Arbitrary Cocoa/SwiftUI styling is not supported. The overlay engine described below remains an explicit preview capability through external MCP clients, outside a claimed request from the bee; it is not a native-window rewrite. Accessibility is checked before dispatch.

Open an app, click the floating bee, and type **What do you want to change?** There is one request box. Choose your signed-in local Codex or Claude Code, or an existing MCP agent connection. The box automatically chooses the app’s engine; there is no panel-mode selector, sample-panel button or Show-panel button.

## The floating bee

One small bee floats above your apps: a pale honey tile with the cat-bee. It is not tied to any app's window.

- **Where.** It starts at the right edge of your main screen, centred. Drag it anywhere and it stays exactly where you drop it. Each screen setup (a laptop alone, the same laptop with a monitor) keeps its own spot, also after a restart. If a screen goes away, the bee comes back onto the nearest one.
- **It stays put.** It never follows, docks on or shows beside an app's window, and never moves or shows by itself when you switch apps. It stays while BeeDazzle's own window is in front, floats over full-screen apps and on every Space, and hides while another user is switched in on this Mac.
- **The box.** Click the bee: the box opens next to it, for the last app you were using. It opens to the bee's left when there is room, else to its right, and stays on the bee's screen. Drag the bee and the box moves with it. Click the bee again, the box's X or Escape to close it. Before any app has been in front, and when you click the app's name at the top of the box, the box lists your open apps: choose one to change it. Safari and Chrome there open their own box for the website in front.
- **Hide it.** Hover the bee and click the small dark badge on its corner, or right-click it and choose **Hide the bee**. The menu bar's **Show the bee** and Settings → **The floating bee** turn it off too. It stays hidden after a restart.
- **Show it again.** Turn on **Show the bee** in the menu bar or in Settings, or open BeeDazzle again from the Dock or Finder: that shows the bee and BeeDazzle's window.

The menu bar also has **Change the current app…** (the box for the last app you were using), **Choose an open app…** (the box with its list of open apps), **Undo in the current app** and **Open BeeDazzle**. Right-clicking the bee offers **Open BeeDazzle** as well.

## Install and test

1. Quit the older BeeDazzle, replace it with this build, and open it.
2. For Safari or Chrome, [set up Apple Events](README.md#safari-and-chrome). Open a website and keep its tab selected.
3. For Electron apps, including Discord and Notion, **Enable & reopen** connects the real app’s frontend. For Cocoa/SwiftUI apps, choose **Enable for this app** and grant **Allow app controls…** for native reconstruction.
4. Type a request. Use **Attach files**, drag files onto the box, or paste files copied in Finder. Remove individual files with ×. Up to six files, 10 MiB each and 25 MiB total. See [attachment formats and lifetime](ATTACHMENTS.md).
5. Click **Make the change**. Requests and attachments stay tied to the selected app. A failed submission keeps the draft. Built-in agents use their local subscription login and have no overall time limit. **Stop** ends the current run.
6. Use **Undo** to restore the previous visual change. On a native reconstruction, **Escape** reveals the original region. Clicking the bee again restores a dismissed reconstruction. Undo does not undo document/account actions already performed in the real app.

In Safari or Chrome, try **“Make the headline navy blue and increase paragraph spacing.”** Enable **Restore website styles on return**, reload, then use **Undo**.

For a Cocoa app, try: **“Inspect this app’s exposed native controls. Reconstruct its sidebar with larger text and simpler controls. Use verified native mappings and keep the real app’s actions working. Tell me if the sidebar is not exposed.”**

## Available changes

| Target | Engine | Boundary |
| --- | --- | --- |
| Safari and Chrome | Mac app via Apple Events | CSS on regular HTTP/HTTPS sites. The optional Chrome extension has its own tools. |
| Electron apps | Shared DOM engine | Requires Enable & reopen and a usable renderer |
| Cocoa/SwiftUI apps | Reconstructed region over the original window | Requires an exposed, uniquely mapped Accessibility region |
| Extra UI explicitly requested | App-associated companion panel | App controls need Accessibility permission |

Native reconstruction does not modify app binaries or rewrite native views. Missing or ambiguous regions leave the original visible. Protected/custom-drawn UI may not provide a usable mapping. See [native reconstruction](NATIVE-RECONSTRUCTION.md) for exact limits and testing.

Clicking the bee restores a dismissed custom interface. Disable an app in BeeDazzle to stop its saved UI and tools.

## Other agents

Use **Connect any agent → Create & copy setup**, including **Mac apps I enable with the side toggle**. Select that connection in the popup and click **Send to agent**. Tell the client:

> Watch my BeeDazzle requests using next_request. Use the returned app target and attachment tools, implement and verify the requested change, then call complete_request. Wait between polls when the queue is empty.

MCP does not automatically wake an idle client. It must be running and watching the queue. External agents use their own account/billing configuration; BeeDazzle cannot enforce their provider choice. Pending requests have no elapsed expiry but are not retained across BeeDazzle restarts. Cancellation revokes access to attached files; it does not kill an external client process. Hosted clients need an authenticated relay to this Mac.

## Verification

Offline tests cover routing, request ownership, attachments, mappings, native region validation, persistence, Undo and failed writes. Swift fixtures cover image/PDF previews, semantic anchor resolution, and the bee's geometry on several screens (its first spot, a spot kept, brought back onto a screen, the box beside it, spots per screen setup). CI checks real MCP transport, the extension/runtime and an unfamiliar Electron origin.

Interactive file-picker/drag-and-drop, dragging the bee, its hover badge and right-click menu, floating-window focus, live native controls and a full subscription agent roundtrip still need hands-on Mac acceptance testing. The Mac window test (`test/mac-window-e2e.mjs`) checks the bee's first spot, that other apps coming to the front leave it where it is, the box opening next to it on the screen, and hiding and showing it again. The development environment blocks GUI/socket previews. This is an ad-hoc-signed preview, not a notarized release.
