# Test BeeDazzle 0.13.2

## New: shared engines and mappings

Start with [the engine guide](../desktop/SHARED-ENGINES.md) to test an unfamiliar app. Built-in agents use local subscription sign-ins, reject API-key fallbacks and run until finished or stopped.

## The side toggle

Quit the previous BeeDazzle, open this build, and switch to an app. Click its bee tab and use **What do you want to change?**. There is one request box: type your change and optionally use **Attach files**, drag/drop or paste files copied in Finder. [Attachment limits and supported previews](../desktop/ATTACHMENTS.md).

For Chrome, requests now change the current website through the paired extension. Reload the extension in `chrome://extensions` after updating BeeDazzle. If it is not connected, the popup asks you to connect; it does not create a separate companion window.

Select a signed-in Codex/Claude Code agent, enable the target and click **Make the change** for automatic requests. Runs have **no elapsed-time limit**, and you can Stop at any time. Other connected agents receive queued requests while they actively poll BeeDazzle. Cocoa/SwiftUI apps use exposed native controls and actual appearance settings. Side-toggle requests do not create overlay windows, and arbitrary native background colours are unsupported when the app exposes no corresponding setting.

## Accessibility after upgrading to 0.13.2

Quit the old BeeDazzle and open the new build. Open Notes and its bee popup. It should say **Accessibility: granted to this copy**. If it says **not granted**, use **Show this app** to identify the running copy. In **System Settings → Privacy & Security → Accessibility**, remove the old BeeDazzle entry, add this exact app using **+**, and enable it. Quit and reopen BeeDazzle, then use **Recheck**. Do not grant permissions to Notes, Node or an agent as a substitute. The host BeeDazzle app performs Accessibility calls.

Local builds now prefer a stable Apple signing certificate. Switching from the old ad-hoc build needs a fresh grant once; ordinary future builds using the same certificate identity can retain it. The popup and host errors check the actual running process, and a missing grant stops a native request before launching its agent.

For a harmless native check, ask **“Inspect Notes and tell me whether its Search control is accessible. Do not edit any note.”** A background-colour request can still be unsupported: permission does not add a styling API. Existing preview overlays from older builds can be dismissed with Escape or removed with Undo. No notes or photos are deleted by this update.

## Uploaded background image

Quit the older BeeDazzle and open 0.13.2. In Discord’s bee popup, attach the original image and ask **“Make this image the background. Keep text readable.”** The agent now has a direct image tool, so it only passes the file ID and short styling instructions. The popup shows reading/applying/checking progress instead of only “Working”. Saved images return after reopening; Undo restores the previous appearance. No overall agent timeout was added.

## Browser: target setup under two minutes

Prerequisites: Chrome 135+ and a signed-in Claude Code or Codex CLI. Installing/signing in to an agent for the first time is additional setup. Your subscription's normal usage limits apply.

1. Open **BeeDazzle.app**. The window should show **Your agent is ready**. If not, sign in through your agent and click **Refresh agents**.
2. Expand **Browser extension & testing** and click **Set up browser extension**. Finder shows the bundled extension folder and Chrome opens its extensions page. Enable **Developer mode**, choose **Load unpacked**, and select that folder. Keep the app in a stable location; move it to Applications before installing the extension if you intend to keep it.
3. Click BeeDazzle in Chrome's extension menu, then **Connect to my agent**. Approve the matching six-digit code in the Mac app.
4. In the extension, expand **Try it in 10 seconds**, click **Open test page**, then **Calm colors**. The page should turn cream/green. Click **Hide clutter**: the ad and trending sidebar should disappear. Refresh: both changes should persist. **Undo last change** should restore the sidebar; another Undo should restore the colors.
5. Ask: **“Make the article text larger, use a cream background, and remove the ad and trending sidebar.”** Your agent should start automatically and the panel should show the actual result. Refresh, then Undo to check persistence and rollback.

No BeeDazzle sign-up, API key, token copy, terminal command or global MCP edit is required in this flow. Keep the Mac app open. If the old BeeDazzle extension is installed, load this version or use Reload on the extension page after pointing it at the updated folder.

CSS needs no extra toggle. If a request needs JavaScript, the extension tells you to enable **Extensions → BeeDazzle → Details → Allow User Scripts**. Enable it and resend that request. Chrome blocks changes to its own settings pages and the Web Store.

## Mac: change your installed apps

1. Put **BeeDazzle.app** in a stable location, open it, and select **Discord** or **Notion**. The selected official app must be installed. Your existing session stays in that app; there is no separate BeeDazzle sign-in.
2. Finish any unsaved work, then click **Enable & reopen Discord/Notion**. BeeDazzle asks the app to quit normally and reopens it with a local renderer connection. It never force-quits. Wait for **Connected to installed Discord/Notion**.
3. Under **Connect any agent**, name your agent and click **Create & copy setup**. Paste into your agent and have it add the local MCP server. After the connection appears, make requests in that agent’s own chat. This does not require the Codex/Claude quick-request picker to be signed in. Alternatively, that picker still lets a signed-in Codex/Claude Code CLI answer inside BeeDazzle.
4. Ask your connected agent: **“In Discord, add a compact command palette for the existing channel controls and save it so it returns after reopening. Preserve the composer.”** Or: **“In Notion, rebuild the sidebar as a top navigation bar and add a locally saved focus toggle.”** The agent can inspect, run arbitrary frontend JavaScript, use the app’s JS world when necessary, interact with controls, capture screenshots and save persistent changes. No message or document submission is needed to test these examples.
5. Quit the selected app with **⌘Q**. It should stay closed. Open its usual Dock icon. BeeDazzle may reopen it once to attach, then should restore the saved change without another agent request.
6. Close the BeeDazzle window. Use its **bee icon in the menu bar → Change Discord/Notion** for the next request. **Undo** restores the preceding patch set; **Restore original** removes all changes for that app.
7. Turn on **Open BeeDazzle at login** if you want this after restarting your Mac. The helper must be running to restore changes. Moving/replacing the development app may require enabling login again.

Connections can access both enabled apps and can be revoked independently under **Connected agents**. See [connection formats and capabilities](../desktop/CONNECTING.md). Changes apply to the selected app’s windows. Notion, Discord and local demos have separate saved patches. If several app windows are open, focus the intended window when the agent asks to inspect it.

For an offline test, expand **Browser extension & testing → Open local reconstruction demo**, then click **Reconstruct navigation** and **Undo**. This is an explicitly separate test fixture.

## If something fails

| What you see | Action |
| --- | --- |
| Mac app is blocked as an unidentified developer | This is an ad-hoc-signed development build. Approve the known build in macOS Privacy & Security, or build it from source. Do not disable Gatekeeper. |
| No ready agent | Run your existing Claude Code/Codex sign-in flow, then Refresh agents. A desktop app alone may not install the agent CLI. |
| Pairing cannot connect | Keep BeeDazzle.app open. Port 8798 must be free. Check the error shown in its left panel. |
| Pair code expires | Click Connect again and approve the new matching code within two minutes. |
| Tab changed site during a request | The request is blocked intentionally. Send it again on the intended site. |
| Installed app never connects | Finish signing in in the official app, then Reconnect. The app must expose a local renderer endpoint. Versions that block it show a blocker; BeeDazzle does not patch their binaries. |
| App declined to quit | Finish any save or confirmation, quit it yourself, then Reconnect. BeeDazzle does not force-quit it. |
| Agent errors or runs out of usage | The error is shown directly. Check the agent itself; BeeDazzle does not provide a funded model account. |

The two-minute target has not yet been timed with a new user. Offline tests and native compilation pass. The automated renderer test exercises an isolated fixture, not a signed-in Discord/Notion account. The final real-app/agent acceptance test still needs to be performed on the user’s Mac.
