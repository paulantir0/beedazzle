# Chrome Web Store listing

Everything the Chrome Web Store developer dashboard asks for, ready to paste. Images are in
`store/images/` (re-render with `bash store/render.sh`, which also re-takes the extension screenshots in
`store/shots/`; the dashboard screenshots come from `docs/screenshots/`, made by `node test/visual/capture.mjs`);
the upload is `dist/beedazzle-<version>.zip` (`node scripts/pack-extension.mjs --store`).

## Package

Upload `dist/beedazzle-0.7.0.zip`. Name, summary, version and icons come from the manifest.

## Store listing

**Description**

```
Bee the change you want to see.

Change any website by asking. BeeDazzle connects the AI agent you already use (Claude Code, Codex, Gemini CLI, Cursor, Claude.ai or ChatGPT) to your own Chrome, so it can read the pages you see, operate them, and permanently restyle them.

ASK FROM ANY PAGE
Press Ctrl+Shift+K (Cmd+Shift+K on Mac) for a small menu: ask for a change, or switch this site's changes on and off. The side panel holds the full conversation and shows every step your agent takes.

CHANGES THAT STAY
Each change is a mod: a small piece of CSS and/or JavaScript that runs on that site on every visit until you turn it off. Hide the Shorts shelf on YouTube, make Hacker News dark, widen a cramped article, add a missing keyboard shortcut. Your dashboard at beedazzle.app lists every site you've changed and what each mod does.

REAL CONTROL, FOR DEBUGGING TOO
Your agent can list and open tabs, read a page as an outline or text, find elements, click and type with real input events, take screenshots (visible area, full page, one element, background tabs), read network requests and console errors, and send DevTools protocol commands. Ask "why does this checkout button do nothing?" and it can actually look.

LOCKED DOWN
- Email sign-in, no passwords.
- Agents connect only with a token or OAuth connector you approve, each limited to the permissions you choose (read, act, mods, code, network, cookies).
- Every agent action is logged with the site it touched and the IP address it came from.
- Email alerts the first time your account is used from a new address.
- Revoke one token, one browser, or everything at once.

HOW IT WORKS
1. Install the extension. It opens a page that links it to your BeeDazzle account; approve it.
2. Turn on "Allow User Scripts" for BeeDazzle in chrome://extensions (Details), so saved mods can run.
3. On beedazzle.app, copy the one-paste setup prompt into your agent, or add https://api.beedazzle.app/mcp as a custom connector in Claude.ai or ChatGPT.
4. Ask for a change.

No agent? In the side panel's settings you can use a model directly with your own API key from Anthropic, OpenAI, Google or OpenRouter instead.

Privacy: page content passes through BeeDazzle only on its way to the agent you connected and is not stored. Full policy: https://beedazzle.app/privacy
```

- **Category:** Developer Tools
- **Language:** English (United States)
- **Store icon:** `store/images/icon-store.png` (128x128, artwork 96x96 with transparent padding)
- **Screenshots (1280x800):** `shot-1-menu.png`, `shot-2-panel.png`, `shot-3-setup.png`, `shot-4-sites.png`, `shot-5-activity.png`
- **Small promo tile (440x280):** `tile-small.png`
- **Marquee promo tile (1400x560, optional):** `marquee.png`
- **Official URL / Homepage URL:** https://beedazzle.app
- **Support URL:** https://beedazzle.app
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
| storage | ```Stores the user's mods, the extension's settings, the token that links this browser to the user's BeeDazzle account, and, if the user chooses that mode, their own API keys for Anthropic, OpenAI, Google or OpenRouter. All in chrome.storage on the user's device; each key is sent only to its own provider.``` |
| sidePanel | ```The chat with the agent and the list of mods for the current site are shown in Chrome's side panel.``` |
| alarms | ```A 30-second alarm wakes the service worker so its connection to the user's agents stays open, and requests from the agent work while the side panel is closed.``` |
| debugger | ```Attached to a tab only when the user's agent asks for something that needs the DevTools protocol: real mouse and keyboard input events (many sites ignore synthetic events), screenshots of background tabs, full pages or single elements, and reading the page's network requests and console errors to debug it. It detaches after a minute without requests, and Chrome shows its debugging banner while attached.``` |
| cookies | ```Lets the user's agent see which cookies Chrome sends to a site (names, domain, expiry and flags; values only when explicitly requested) to debug sign-in and session problems. Only agent tokens the user granted the "Read cookies" permission can use it.``` |
| Host permission (<all_urls>) | ```The user can ask to change or operate any website they use, so mods and agent actions have to work on whatever site the user picks. Nothing runs on a page until the user or their agent acts on it, or the user saves a mod for that site.``` |

**Are you using remote code?** Yes.

```
All of the extension's own logic is packaged; nothing remote runs in its service worker or pages. Mods and one-off scripts are user scripts that the user writes or asks their own AI agent to write; they run only through the chrome.userScripts API (USER_SCRIPT world) on the sites the user chose. When the user's agent asks for it, DevTools protocol commands are sent through the chrome.debugger API. Both are the documented exceptions in the Manifest V3 remote code policy.
```

**Data usage: what the extension collects** (tick these)

- Personally identifiable information (the account email address)
- Authentication information (the browser link token; the user's own AI provider API keys if they choose that mode; cookie names/values the agent reads on request)
- Personal communications (page content the user asks the agent to read can include messages)
- Location (IP addresses in the activity log and security alerts)
- Web history (URLs and titles of open tabs the agent lists; site domains in the activity log)
- User activity (network requests the agent reads when debugging)
- Website content (page text, outlines and screenshots the agent reads)

Leave unticked: Health information, Financial and payment information.

**Certifications** (all three are true; see the privacy policy):

- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://beedazzle.app/privacy

## Distribution

- Payments: Free
- Visibility: Public
- Regions: All regions

## Test instructions (for the reviewer)

```
BeeDazzle needs a free account on beedazzle.app, which signs in with a one-time code sent to any email address (no password, no invite). Please use your own reviewer email address.

1. Install the extension. It opens beedazzle.app/link with a code. Sign in with your email, enter the 6-digit code we email you, then click Approve to link this browser.
2. In chrome://extensions, open BeeDazzle's Details and turn on "Allow User Scripts" (Chrome requires this for user-script managers; saved mods can't run without it).
3. To see the full flow, connect an agent: on beedazzle.app/dashboard/setup click "Copy setup prompt" and paste it into Claude Code, Codex, Gemini CLI or Cursor; or in Claude.ai or ChatGPT add a custom connector with the URL https://api.beedazzle.app/mcp and approve it. Then press Ctrl+Shift+K on any page (for example https://example.com) and ask "make the heading red". The agent saves a mod and the page changes; the mod is listed in the menu, the side panel and the dashboard, and can be switched off.
4. Without an agent: open the side panel (toolbar icon), open Settings, choose "A model of your choice, with your own API key", pick a provider (Anthropic, OpenAI, Google or OpenRouter), paste its API key, pick a model, and ask for a change in the panel.

Every agent action appears in the dashboard's Activity page. Settings > Delete account removes the account and its data.
```
