# Test BeeDazzle 0.8

## Browser: target setup under two minutes

Prerequisites: Chrome 135+ and a signed-in Claude Code or Codex CLI. Installing/signing in to an agent for the first time is additional setup. Your subscription's normal usage limits apply.

1. Open **BeeDazzle.app**. The left panel should show **Your agent is ready**. If not, sign in through your agent and click **Refresh agents**.
2. Click **Set up browser extension**. Finder shows the bundled extension folder and Chrome opens its extensions page. Enable **Developer mode**, choose **Load unpacked**, and select that folder. Keep the app in a stable location; move it to Applications before installing the extension if you intend to keep it.
3. Click BeeDazzle in Chrome's extension menu, then **Connect to my agent**. Approve the matching six-digit code in the Mac app.
4. In the extension, expand **Try it in 10 seconds**, click **Open test page**, then **Calm colors**. The page should turn cream/green. Click **Hide clutter**: the ad and trending sidebar should disappear. Refresh: both changes should persist. **Undo last change** should restore the sidebar; another Undo should restore the colors.
5. Ask: **“Make the article text larger, use a cream background, and remove the ad and trending sidebar.”** Your agent should start automatically and the panel should show the actual result. Refresh, then Undo to check persistence and rollback.

No BeeDazzle sign-up, API key, token copy, terminal command or global MCP edit is required in this flow. Keep the Mac app open. If the old BeeDazzle extension is installed, load this version or use Reload on the extension page after pointing it at the updated folder.

CSS needs no extra toggle. If a request needs JavaScript, the extension tells you to enable **Extensions → BeeDazzle → Details → Allow User Scripts**. Enable it and resend that request. Chrome blocks changes to its own settings pages and the Web Store.

## Mac: reconstruct Notion and Discord

1. Open **BeeDazzle.app**, choose **Notion → Local demo**. Edit a document and add a page.
2. Expand **Instant presets**, click **Reconstruct navigation**. The sidebar should become a top navigation rail. Switch pages using that rail; the editor should still work. Click **Undo** to restore the sidebar.
3. Choose **Discord → Local demo**. Change channels, add a message using **Add locally**, then try **Reconstruct navigation** and **Undo**. Demo messages never leave this Mac.
4. Ask your agent: **“Rebuild the navigation as a compact top bar, keep the editor or composer working, and give the interface a warm, quiet theme.”** Verify the changed view, reload, and undo.
5. Choose **Live account** for either app and sign in yourself. Live uses the real service. Start with a presentation-only request such as **“Make the sidebar compact and increase the message/document text to 16px.”** No messages or document edits are needed to test a UI change.

Demo and live changes are stored separately, as are Notion and Discord changes. **Restore original** clears that view's patch set; **Undo** can restore it.

## If something fails

| What you see | Action |
| --- | --- |
| Mac app is blocked as an unidentified developer | This is an ad-hoc-signed development build. Approve the known build in macOS Privacy & Security, or build it from source. Do not disable Gatekeeper. |
| No ready agent | Run your existing Claude Code/Codex sign-in flow, then Refresh agents. A desktop app alone may not install the agent CLI. |
| Pairing cannot connect | Keep BeeDazzle.app open. Port 8798 must be free. Check the error shown in its left panel. |
| Pair code expires | Click Connect again and approve the new matching code within two minutes. |
| Tab changed site during a request | The request is blocked intentionally. Send it again on the intended site. |
| Live login fails | Try the service's email sign-in. Some OAuth providers block embedded WebKit. Live-account compatibility is not yet verified. |
| A preset does nothing on the live service | Its layout may differ. Use an agent request so it inspects the actual DOM first. |
| Agent errors or runs out of usage | The error is shown directly. Check the agent itself; BeeDazzle does not provide a funded model account. |

The two-minute target has not yet been timed with a new user. The source tests and native compilation pass; full live browser/agent/account acceptance testing remains to be performed on the user's Mac.
