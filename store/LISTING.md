# Chrome Web Store listing

Everything the Chrome Web Store developer dashboard asks for, ready to paste. Images are in
`store/images/` (re-render with `bash store/render.sh`, which also re-takes the extension screenshots in
`store/shots/`; the dashboard screenshots come from `docs/screenshots/`, made by `node test/visual/capture.mjs`
with the site's mock server running); the upload is `dist/beedazzle-<version>.zip`
(`node scripts/pack-extension.mjs --store`). That command first checks what the store would refuse (manifest
limits, missing files, the icon, code loaded from elsewhere, and a permission with no row in the table below)
and stops if anything is wrong, so keep this file in step with the manifest.

## Before the first submission

Things only the account owner can do, once:

1. Sign in at https://chrome.google.com/webstore/devconsole with the Google account that will own BeeDazzle,
   turn on 2-Step Verification for it, and pay the one-time US$5 registration fee.
2. In Account: set the publisher name (BeeDazzle), verify the contact email (support@beedazzle.app), and
   declare trader or non-trader status (EU Digital Services Act). A trader's address and phone are shown on
   the listing.
3. Deploy the website (`npm run deploy -- --web-only`) so https://beedazzle.app/privacy has the current
   policy before the reviewer reads it.
4. Make a separate Anthropic API key with a small spend limit for the reviewer (see Test instructions).
   It goes only into the dashboard's test-instructions field, never into this repo. Delete it after review.

Then: Add new item, upload the zip, fill in the tabs below, and Submit for review. A first review with
`debugger`, `userScripts` and all-sites access usually takes days, not hours.

Published 2026-12-15 (0.9.1, public): https://chromewebstore.google.com/detail/beedazzle/jmoopafffmkmfelghfnokdpeinhifgba
(item ID jmoopafffmkmfelghfnokdpeinhifgba). The website, the Linux/Windows app window and the Mac app
link there instead of offering the unpacked zip. People who loaded the unpacked copy get a new extension
ID from the store install: they link the browser and pair the app again, and their saved mods don't move
over by themselves. A new extension version goes out by uploading its `--store` zip in the dashboard.

## Package

Upload `dist/beedazzle-0.13.0.zip`. Name, summary, version and icons come from the manifest.

## Store listing

**Description**

```
Bee the change you want to see.

Change any website by asking. BeeDazzle connects Chrome to your AI agent so it can read the pages you see, operate them, and permanently restyle them. Use Claude Code or Codex on your own computer through the BeeDazzle app, connect another agent through your BeeDazzle account, or use a model directly with your own API key. Signed in to BeeDazzle, you can also use Claude and GPT through BeeDazzle AI, with free credits for the first 100 accounts.

ASK FROM ANY PAGE
Open BeeDazzle from the toolbar and say what you want changed, by typing or dictating. Each site gets its own chat in the BeeDazzle panel, and you see every step your agent takes. Press Ctrl+Shift+K (Cmd+Shift+K on Mac) for a small menu on the page itself.

CHANGES THAT STAY
Each change is a small piece of CSS and/or JavaScript that runs on that site on every visit until you turn it off. Hide the Shorts shelf on YouTube, make Hacker News dark, widen a cramped article, add a missing keyboard shortcut. Click the site's name at the top of the panel to turn a change off, delete it, or undo the last change. Sign in to BeeDazzle and your changes are in Chrome on all your computers.

SHARE AND INSTALL MODS
Publish a mod to beedazzle.app/mods so others can use it, or browse what others made. Every public mod shows its full code and its history, and anyone can suggest a change to it or make their own copy. Install one in a click: BeeDazzle first shows you the code and the sites it will run on, and saves nothing until you confirm.

REAL CONTROL, FOR DEBUGGING TOO
Your agent can list and open tabs, read a page as an outline or text, find elements, click and type with real input events, take screenshots (visible area, full page, one element, background tabs), read network requests and console errors, and send DevTools protocol commands. Ask "why does this checkout button do nothing?" and it can actually look.

YOUR AGENT, YOUR COMPUTER
With the BeeDazzle app (macOS, Windows and Linux), requests run in Claude Code or Codex on your own computer, signed in with your own account, and pages go straight from Chrome to the app. The extension can start the app when it's closed.

LOCKED DOWN
- The app works only with the extension it is connected to: the BeeDazzle extension from the Chrome Web Store connects on its own, and any other copy needs a code you approve in the app.
- Agents connect to your BeeDazzle account only with an agent token or connector you approve, each limited to the permissions you choose (read, act, changes, code, network, cookies).
- Everything those agents do is logged with the site it touched and the IP address it came from, and you get an email the first time your account is used from a new IP address.
- Revoke one agent token, unlink one browser, or disconnect everything at once.

HOW IT WORKS
1. Install the extension. The page that opens walks you through the rest and ticks each step off.
2. Install the BeeDazzle app (beedazzle.app/docs) and sign in to Claude Code or Codex. Chrome connects to the app by itself.
3. Click Turn on next to "Allow User Scripts" and switch it on in Chrome, so saved changes can run.
4. Ask for a change.

No app or AI subscription? Pick a Cloud model in the panel: BeeDazzle AI runs it with your credits. Prefer another agent through your BeeDazzle account, or a model with your own API key? Add it in Advanced settings.

Privacy: with the app, pages go from Chrome to your own computer and then only to your agent's provider. Signed in to BeeDazzle, the changes you save are kept in your account so your other computers have them. Through your BeeDazzle account, page content passes through our server on its way to the agent you connected and is not stored. With BeeDazzle AI, your conversation and the page content it needs go through our server to Amazon Bedrock, which runs the model and doesn't store it; we keep the chat's text so you can read it on your dashboard, until you delete it. BeeDazzle counts which of its features are used (never what you type or the pages you visit) to make it better; turn off "Share usage analytics" in the panel's menu to stop it. Full policy: https://beedazzle.app/privacy
```

- **Category:** Developer Tools
- **Language:** English (United States)
- **Store icon:** `store/images/icon-store.png` (128x128, the bee-cat at 96x96 with transparent padding)
- **Screenshots (1280x800):** `shot-1-menu.png`, `shot-2-panel.png`, `shot-3-setup.png`, `shot-4-sites.png`, `shot-5-activity.png`
- **Small promo tile (440x280):** `tile-small.png`
- **Marquee promo tile (1400x560, optional):** `marquee.png`
- **Official URL / Homepage URL:** https://beedazzle.app
- **Support URL:** https://beedazzle.app/docs
- **Mature content:** No

## Privacy practices

**Single purpose**

```
BeeDazzle lets you change and operate the websites you use by asking an AI agent: the agent reads the page you're on, acts on it, and saves lasting per-site CSS and JavaScript changes ("mods") that you can switch on and off.
```

**Permission justifications**

| Permission | Justification |
|---|---|
| userScripts | ```Saved mods are user scripts: the user writes them or asks their own AI agent to write them, for sites the user chooses. chrome.userScripts registers each enabled mod for its site and runs one-off scripts the user's agent sends (run_js) in the isolated USER_SCRIPT world. This is the extension's core feature.``` |
| scripting | ```Injects the extension's own packaged functions into the tab the user's agent is working on, to read the page as an outline or text, find elements by their text, and show the Ctrl+Shift+K menu on the current page.``` |
| storage | ```Stores the user's mods, per-site chats, the extension's settings, the token that pairs this browser with the user's BeeDazzle app or links it to their BeeDazzle account, and, if the user chooses that mode, their own API keys for Anthropic, OpenAI, Google or OpenRouter. All in chrome.storage on the user's device; each key is sent only to its own provider. While the user is signed in to their BeeDazzle account, their mods are also synced through it to the other browsers they are signed in on.``` |
| sidePanel | ```The chat with the agent and the list of mods for the current site are shown in Chrome's side panel.``` |
| alarms | ```A 30-second alarm wakes the service worker so its connection to the user's agent (the BeeDazzle app on their computer, or BeeDazzle Cloud) stays open, and requests keep working while the side panel is closed.``` |
| debugger | ```Attached to a tab only when the user's agent asks for something that needs the DevTools protocol: real mouse and keyboard input events (many sites ignore synthetic events), screenshots of background tabs, full pages or single elements, and reading the page's network requests and console errors to debug it. It detaches after a minute without requests, and Chrome shows its debugging banner while attached.``` |
| cookies | ```Lets the user's agent see which cookies Chrome sends to a site (names, domain, expiry and flags; values only when explicitly requested) to debug sign-in and session problems. Through BeeDazzle Cloud, only agent tokens the user granted the "Read cookies" permission can use it.``` |
| nativeMessaging | ```Used for one thing: starting the user's BeeDazzle desktop app when it is closed and the user sends a request or clicks Open in the side panel. The BeeDazzle app registers the native host (app.beedazzle.open) itself when the user pairs it with this extension, and allows only that extension. The host starts the app and exits: it reads nothing the extension sends and returns nothing.``` |
| Host permission (<all_urls>) | ```The user can ask to change or operate any website they use, so mods and agent actions have to work on whatever site the user picks. A small packaged content script applies the user's saved CSS mods on the sites they were saved for; it reads only the extension's own storage and sends nothing. Everything else runs on a page only when the user or their agent acts on it. The same access lets the extension reach the user's BeeDazzle app on 127.0.0.1, and BeeDazzle's own server at beedazzle.app.``` |

**Are you using remote code?** Yes.

```
All of the extension's own logic is packaged; nothing remote runs in its service worker or pages (its usage analytics are plain requests from packaged code; no analytics script is loaded). Mods and one-off scripts are user scripts that the user writes or asks their own AI agent to write (Claude Code or Codex through the BeeDazzle app on their computer, an agent connected to their BeeDazzle account, or a model they call with their own API key), or that the user installs from the public mod library on beedazzle.app after the extension's own confirmation window has shown them the full code and the sites it runs on; they run only through the chrome.userScripts API (USER_SCRIPT world) on the sites the user chose. When the user's agent asks for it, DevTools protocol commands are sent through the chrome.debugger API. Both are the documented exceptions in the Manifest V3 remote code policy.
```

**Data usage: what the extension collects** (tick these)

- Personally identifiable information (the account email address)
- Authentication information (the browser link and app pairing tokens; the user's own AI provider API keys if they choose that mode; cookie names/values the agent reads on request)
- Personal communications (page content the user asks the agent to read can include messages; requests the user types or dictates, including the microphone audio while dictating)
- Location (IP addresses in the activity log and security alerts)
- Web history (URLs and titles of open tabs the agent lists; site domains in the activity log and, for changes saved, in usage analytics)
- User activity (network requests the agent reads when debugging; usage analytics: which BeeDazzle features are used and when, such as the panel opening, requests sent and how long they took, changes saved and switched, settings changed, by name only)
- Website content (page text, outlines and screenshots the agent reads; the CSS and JavaScript of the user's own changes, synced to their account while signed in)

Leave unticked: Health information, Financial and payment information.

Usage analytics (docs/ANALYTICS.md): an anonymous install id, linked to the BeeDazzle account id once the extension is
signed in, with the events above, the extension's version, the operating system and the browser's name, and the domain
of a site where a change is saved. They go to beedazzle.app/ph, which hands them to PostHog, the service that stores them
for us. They never include prompts or replies, page addresses, titles or content, API keys, tokens or email addresses. On by
default; "Share usage analytics" in the panel's bee menu and in Advanced settings turns them off (and so does the account's
own switch on the website), and a copy loaded unpacked never sends them. The "Web history" tick above covers the domain.

**Limited Use** (the wording for the dashboard's data-use answers and the privacy policy; https://beedazzle.app/privacy
must say the same):

```
BeeDazzle's use of information received through the extension adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. We use it only to provide and improve BeeDazzle's single purpose: to carry out what the user asks their agent to do, to keep their account and devices secure, and, unless the user turns off "Share usage analytics", to count which features are used and where requests fail so we can fix and improve them. Usage analytics never include prompts, page addresses, titles, page content, keys or email addresses. We don't sell user data, don't use it for advertising, creditworthiness or lending, don't use it to train AI models, and transfer it only to the services that run BeeDazzle for us (hosting, email, dictation, the AI models of BeeDazzle AI through Amazon Bedrock and, for usage analytics, PostHog), as the privacy policy lists, or when the law requires it. No person reads it except with the user's permission, for security, or as the law requires.
```

**Certifications** (all three are true; see the privacy policy):

- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://beedazzle.app/privacy

## Distribution

- Payments: Free
- Visibility: Public (or Unlisted for a first release that only people with the link can find)
- Regions: All regions

## Test instructions (for the reviewer)

Paste the reviewer's Anthropic key where it says so, in the dashboard only.

```
BeeDazzle needs an AI agent to answer requests. Most people use the BeeDazzle desktop app with Claude Code or Codex; the quickest way to review the extension without installing anything else is its own-API-key mode, with the test key below.

1. Install the extension. A "Set up BeeDazzle" page opens with a checklist for the desktop app setup; you can close it.
2. Click BeeDazzle in the toolbar; it opens in the side panel. Click "Turn on" next to "Allow User Scripts": Chrome opens BeeDazzle's details page, where you switch on "Allow User Scripts" (Chrome requires it for extensions that run user scripts; saved JavaScript changes can't run without it).
3. In the panel, open the bee menu at the top right > Advanced settings. Under "Who answers", choose "BeeDazzle AI, or your own API key", leave Provider on Anthropic, paste the test key below, keep the suggested model, and click Save, then "Back to the panel" at the top. The panel now says "Using your Anthropic API key".
4. Open https://example.com, type "make the heading red" in the panel and send it. The model reads the page and saves a change, and the heading turns red. It stays red after a reload; click "example.com" at the top of the panel to turn the change off or delete it.
5. On any page, press Ctrl+Shift+K (Cmd+Shift+K on Mac) for the in-page menu, which lists that site's changes and takes requests too.

Test API key (Anthropic, for this review only): <KEY>

The usual setup, with the BeeDazzle app: install the app from https://beedazzle.app/docs#install and sign in to Claude Code or Codex on that computer; the extension then connects to the app by itself. Dictation (the microphone button) needs a free BeeDazzle account: click the microphone (or bee menu > Sign in) and sign in with a one-time code sent to any email address.
```

## New versions

Pushing to main with a new version in extension/manifest.json (and its zip name under Package above) sends it:
.github/workflows/publish-extension.yml runs the tests, uploads the `--store` zip and submits it for review through the
Chrome Web Store API. A listing, image or permission-text change still goes through the dashboard (the API can't edit the
listing). Keep brand names in the description to the two agents the app runs (Claude Code, Codex): a list of other
products got 0.10.0 rejected as keyword spam ("Yellow Argon"). If a version is still
in review, cancel it in the dashboard before sending the next one. `gh workflow run publish-extension.yml -f mode=status`
shows what the store has.
