# Usage analytics (PostHog)

BeeDazzle counts how its parts are used, in PostHog (US Cloud, project 826646), so we can see what
works and what breaks. This file is the contract for the Chrome extension and the BeeDazzle app
(`extension/analytics.js`, `desktop/analytics.mjs`); the website and the server have their own
(posthog-js on beedazzle.app, server/src/analytics.js; docs/SECURITY.md, "Usage analytics"). Every
part uses the same snake_case event names for the same things (`mod_saved`, `dictation_used`…), so
one person's events read as one story; `surface` says which part sent an event.

## What is never sent

No prompts or replies, no page URLs, titles or page content, no file names or files, no window titles
or anything read from the apps being changed, no API keys or tokens, no email addresses. A site is
sent as its domain only (`example.com`). Error messages are our own words, cut to 200 characters,
with anything that looks like an address, an email or a key replaced (`<url>`, `<email>`, `<key>`).
Both clients keep only the properties listed below and drop everything else.

## Where it goes

`POST https://beedazzle.app/ph/batch/` (Caddy proxies `/ph/*` to `us.i.posthog.com`), JSON
`{ api_key, batch: [ { event, distinct_id, properties, timestamp, uuid } ] }`, with the project's
public write-only token `phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3`. No PostHog script is
loaded (no remote code, no session recording): both clients are small fetch-based batchers. Events
wait in a queue (the extension's in `chrome.storage.local`, the app's in memory) and go in batches
every few seconds; a failed send is tried again later, and a queue never holds more than 200.

## Who

- `distinct_id` is an anonymous install id, a random UUID made once: the extension keeps it in
  `chrome.storage.local` (`analyticsId`), the app in its data folder (`analytics.json`, shared by the
  companion and the Linux/Windows shell).
- Once the client knows the BeeDazzle account it is signed in to, it sends one `$identify` with
  `distinct_id: <account id>` and `$anon_distinct_id: <install id>`, and uses the account id from then
  on, so its events meet the website's (which identifies with the same id) in one person. Signing
  out goes back to the install id.
- The account id comes from `GET https://api.beedazzle.app/v1/me` with the client's own token
  (`Authorization: Bearer bd_desktop_…` for a dictation sign-in, `bd_browser_…` for a linked
  browser) → `{ user_id: "usr_…", share_analytics: bool }` (see docs/API.md). The extension asks
  once a day per sign-in, the app at each start and sign-in; until the server answers, events stay on
  the install id. `$identify` goes out once per account.

## Turning it off

- "Share usage analytics" in the panel's bee menu and in Advanced settings (extension), and in
  the app window's Settings (Linux/Windows). On by default. Off means nothing is sent and the queue
  is emptied at once; the switch itself sends nothing either way.
- The account's own "Share usage analytics" (the website's Settings) wins: when `/v1/me` answers
  `share_analytics: false`, the client turns its switch off too and identifies nothing.
- The extension sends only from a Chrome Web Store install: a development copy (Load unpacked) never
  sends, unless `analyticsEndpoint` in `chrome.storage.local` points it somewhere (tests).
- The app never sends with `BEEDAZZLE_NO_ANALYTICS=1`, under CI (`CI`), in a test run
  (`NODE_TEST_CONTEXT`, `npm test`), or when it runs from a source checkout, unless
  `BEEDAZZLE_ANALYTICS_URL` points it somewhere (tests). The Mac app has no switch yet: the companion
  honours `analytics.json` (`"enabled": false`) and `BEEDAZZLE_NO_ANALYTICS`.

## Properties on every event

| Property | Extension | App |
|---|---|---|
| `surface` | `extension` | `app` |
| `version` | the extension's version | the app's version |
| `os` | `macOS`, `Windows`, `Linux`, `ChromeOS` | `macOS`, `Windows`, `Linux` |
| `arch` | | `x64`, `arm64` |
| `browser` | `Chrome`, `Edge`, `Brave`… | |
| `$lib` | `beedazzle-extension` | `beedazzle-app` |

## Events

Requests are counted once, where the person asked: a request sent from the extension's panel or menu
is the extension's, also when the app runs it (the app adds `stats: { seconds, steps, tokens, cost_usd,
stopped }` to the reply it hands the extension); a request from the app's window or its floating bee (on a Mac, its bee) is the app's.

| Event | Sent by | Properties |
|---|---|---|
| `extension_installed` | extension | `reason: "install"` |
| `extension_updated` | extension | `reason: "update"`, `previous_version` |
| `app_opened` | app | `shell` (`mac`, `linux`, `windows`) |
| `panel_opened` | extension | `view`: `chat` (the panel), `advanced settings` or `setup` (the page a new install opens) |
| `app_paired` | extension | `kind`: `store` (approved at once) or `code` (a copy that showed a code) |
| `palette_opened` | extension | |
| `window_opened` | app (Linux/Windows) | |
| `side_bee_opened` | app (Linux/Windows) | |
| `request_sent` | both | `via` (`app`, `cloud`, `api`, `local`), `from` (`panel`, `palette`, `window`, `side bee`, `mac`), `agent` (`claude`, `codex`; or the API provider: `beedazzle`, `anthropic`, `openai`, `google`, `openrouter`), `model`, `effort`, `attachments` (a count), `app` (app requests: `discord`, `notion`, `spotify`, `chrome`…), `interrupted` (sent while the same chat was working) |
| `request_finished` | both | the same as `request sent`, plus `ok`, `stopped` (the person stopped it), `seconds`, `steps` (tool calls), `tokens` and `cost_usd` (when the agent reports them) |
| `mod_saved` | both | `domain` (extension) or `app`, `kind` (`css`, `js`, `css+js`), `new` (a new change rather than a revision) |
| `mod_toggled` | both | `domain` or `app`, `on` |
| `mod_deleted` | both | `domain` or `app` |
| `mod_undone` | both | `domain` or `app` |
| `mod_install_offered` | both | `domain` (extension) or `app` (the app: the hub's name for it, `discord`, `spotify`…), `kind` (`css`, `js`, `css+js`), `update` (a newer version of one already installed); the app adds `via` (`link`: a beedazzle:// link, `queue`: the website's "Send to my BeeDazzle app", `update`: an author's update) and `ok` (false when it can't be installed on this computer): the confirm for a mod from the hub opened |
| `mod_installed` | both | the same, once the person clicked Install (the server also sends `mod_installed`, without `surface`, when the website counts it) |
| `mod_install_cancelled` | both | the same, when the confirm was cancelled or closed (the app's Not now or Close) |
| `mod_share_started` | both | `domain` or `app`, `kind`: "Share publicly" handed a change to beedazzle.app as a draft |
| `mod_taken_down` | both | `domain` or `app`: an installed hub mod BeeDazzle took down, switched off |
| `update_installed` | app (Linux/Windows) | `from`, `to`, `by` (`button` or `automatic`) |
| `dictation_used` | both | `seconds`, `language` |
| `setting_changed` | both | `setting` (its name only, never its value) |
| `ai_provider_chosen` | extension | `provider` (`beedazzle`, `anthropic`, `openai`, `google`, `openrouter`), when Advanced settings saves a different provider or the panel's model picker switches to one |
| `use_beedazzle_ai_clicked` | extension | (the panel's "Use BeeDazzle AI", offered while the app isn't ready; it switches to BeeDazzle AI) |
| `add_own_key_clicked` | extension | `from` (`panel`, `advanced settings`): "Add your own key" once BeeDazzle AI's free credits are gone |
| `error` | both | `type` (a short machine word, like `request`, `pairing`, `dictation`, `update`, `hub`), `message` (our own words) |
| `$identify` | both | `$anon_distinct_id`, `$set: { has_extension: true }` or `{ has_app: true }` |

BeeDazzle AI's requests, grants, refusals and own keys are counted on the server (`ai_request`,
`ai_credits_granted`, `ai_out_of_credits`, `ai_key_added`, `ai_key_removed`; docs/API.md); the
extension's `request_sent` / `request_finished` with `agent: "beedazzle"` count the same requests from
the panel's side.

The mod hub's server events (server/src/hub.js) use the same words: `mod_published`, `mod_version_published`,
`suggestion_opened`, `suggestion_accepted`, `mod_remixed`, `mod_starred`, `mod_installed`, `mod_reported`,
`mod_share_started`, `handle_changed`, with `target` (`site` or `app`) and never a mod's name, author or code
(docs/API.md lists their properties).

Agent servers (server/src/servers.js) send `server_created`, `server_started` and `server_deleted`, with the
server's kind and size, what woke it or why it was deleted, and never its name, address or commands (docs/API.md).

The server sends some of the same names from its side (`mod_saved` when a linked browser syncs its
changes to the BeeDazzle account, `dictation_used` when a dictation stream ends), without `surface`; count one
or the other, filtering on `surface`.
