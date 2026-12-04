> **0.14.0 update:** Auxiliary windows are disabled for all user requests and connected agents. Legacy saved designs are archived, not displayed. Electron and supported CEF frontends use the original app window. The older overlay description below is retained as historical implementation context; it is not an available user feature. See [4 December changes](../docs/CHANGES-2026-12-04.md).

# BeeDazzle side toggle · 0.13 preview

**0.13.2:** Side-toggle requests must change the original app window. They use native controls/appearance settings where exposed and cannot call `save_panel` or `save_surface`. Arbitrary Cocoa/SwiftUI styling is not supported. The overlay engine described below remains an explicit preview capability through external MCP clients, outside a claimed side-toggle request; it is not a native-window rewrite. Accessibility is checked before dispatch.

Open an app, click the bee near its right edge, and type **What do you want to change?** There is one request box. Choose your signed-in local Codex or Claude Code, or an existing MCP agent connection. The popup automatically chooses the app’s engine; there is no panel-mode selector, sample-panel button or Show-panel button.

## Install and test

1. Quit the older BeeDazzle, replace it with this build, and open it.
2. For Chrome, reload the bundled extension in `chrome://extensions`, pair it if needed, then open a normal website. Requests from the Chrome bee toggle edit that tab through the extension. They never fall back to a separate companion window. Chrome settings and other restricted pages cannot be edited.
3. For Electron apps, including Discord and Notion, **Enable & reopen** connects the real app’s frontend. For Cocoa/SwiftUI apps, choose **Enable for this app** and grant **Allow app controls…** for native reconstruction.
4. Type a request. Use **Attach files**, drag files onto the box, or paste files copied in Finder. Remove individual files with ×. Up to six files, 10 MiB each and 25 MiB total. See [attachment formats and lifetime](ATTACHMENTS.md).
5. Click **Make the change**. Requests and attachments stay tied to the selected app. A failed submission keeps the draft. Built-in agents use their local subscription login and have no overall time limit. **Stop** ends the current run.
6. Use **Undo** to restore the previous visual change. On a native reconstruction, **Escape** reveals the original region. Clicking the bee again restores a dismissed reconstruction. Undo does not undo document/account actions already performed in the real app.

For Chrome, try: **“Add a small yellow reading-progress indicator inside this page. Do not open another window.”** Reload the website to test persistence.

For a Cocoa app, try: **“Inspect this app’s exposed native controls. Reconstruct its sidebar with larger text and simpler controls. Use verified native mappings and keep the real app’s actions working. Tell me if the sidebar is not exposed.”**

## Available changes

| Target | Engine | Boundary |
| --- | --- | --- |
| Chrome websites | Paired browser extension in the current tab | Regular HTTP/HTTPS pages only; reload the updated extension |
| Electron apps | Shared DOM engine | Requires Enable & reopen and a usable renderer |
| Cocoa/SwiftUI apps | Reconstructed region over the original window | Requires an exposed, uniquely mapped Accessibility region |
| Extra UI explicitly requested | App-associated companion panel | App controls need Accessibility permission |

Native reconstruction does not modify app binaries or rewrite native views. Missing or ambiguous regions leave the original visible. Protected/custom-drawn UI may not provide a usable mapping. See [native reconstruction](NATIVE-RECONSTRUCTION.md) for exact limits and testing.

The toggle follows foreground apps and hides while BeeDazzle itself is foreground or the user session is inactive. Hide it from the menu bar with **Show side toggle**. Clicking its bee restores a dismissed custom interface. Disable an app in BeeDazzle to stop its saved UI and tools.

## Other agents

Use **Connect any agent → Create & copy setup**, including **Mac apps I enable with the side toggle**. Select that connection in the popup and click **Send to agent**. Tell the client:

> Watch my BeeDazzle requests using next_request. Use the returned app target and attachment tools, implement and verify the requested change, then call complete_request. Wait between polls when the queue is empty.

MCP does not automatically wake an idle client. It must be running and watching the queue. External agents use their own account/billing configuration; BeeDazzle cannot enforce their provider choice. Pending requests have no elapsed expiry but are not retained across BeeDazzle restarts. Cancellation revokes access to attached files; it does not kill an external client process. Hosted clients need an authenticated relay to this Mac.

## Verification

Offline tests cover routing, request ownership, attachments, mappings, native region validation, persistence, Undo and failed writes. Swift fixtures cover image/PDF previews, semantic anchor resolution and multi-monitor geometry. CI checks real MCP transport, the extension/runtime and an unfamiliar Electron origin.

Interactive file-picker/drag-and-drop, floating-window focus, live native controls and a full subscription agent roundtrip still need hands-on Mac acceptance testing. The development environment blocks GUI/socket previews. This is an ad-hoc-signed preview, not a notarized release.
