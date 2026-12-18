// In-browser stand-in for the BeeDazzle server (VITE_MOCK=1 / `npm run dev:mock`).
// request() in api.ts hands every call here instead of fetch(). Demo data only: the user is
// demo@example.com, IPs come from the documentation ranges (192.0.2.x, 198.51.100.x, 203.0.113.x,
// 2001:db8::/32), and nothing leaves the page. State lives in memory; sign-in survives reloads.
//
// Handy inputs: code 000000 is "wrong", ?token=expired is an expired link, link codes starting
// with ZZZZ are expired, link codes starting with DESK are a sign-in for dictation (the BeeDazzle app or
// the extension's side panel), and OAuth requests whose id contains "chatgpt" come from ChatGPT.

import type { ActivityEvent, Actor, AiBalance, AiChatDetail, AiChatMessage, AiChatPage, AiChatPart, AiKeys, AiModel, AiProvider, AiRequest, AiUsage, AiVia, Billing, BillingPlans, CreatedServerKey, CreatedToken, EventKind, IpEntry, LinkedBrowser, LinkedDesktop, Me, ModDetail, Scope, Server, ServerEvent, Servers, ServerSize, Session, SetupState, Site, Stats, Token } from './api'
import { MCP_URL, SCOPES } from './api'

const NOW = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ago = (ms: number) => NOW - ms

const SIGNED_OUT_KEY = 'ta:mock:signed-out'

function signedIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY) !== '1'
  } catch {
    return true
  }
}

/** The demo's "Continue with Google" (components/GoogleButton.tsx): signed in at once. */
export function mockSignIn() {
  setSignedIn(true)
}

function setSignedIn(on: boolean) {
  try {
    if (on) localStorage.removeItem(SIGNED_OUT_KEY)
    else localStorage.setItem(SIGNED_OUT_KEY, '1')
  } catch {
    /* storage unavailable: sign-in lasts for this page load */
  }
}

// People and places
const HOME = '203.0.113.24'
const WORK = '198.51.100.7'
const PHONE = '2001:db8:4f2a::17'
const OPENAI = '192.0.2.88'
const STRANGER = '203.0.113.250'

const LOCATION: Record<string, string> = {
  [HOME]: 'Lisbon, PT',
  [WORK]: 'Lisbon, PT',
  [PHONE]: 'Lisbon, PT',
  [OPENAI]: 'Ashburn, US',
  [STRANGER]: 'Frankfurt, DE',
}

const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'
const UA_LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'

const A = {
  web: { type: 'web', id: 'ses_k2Qm8vT1xR', name: 'Chrome on macOS' },
  phone: { type: 'web', id: 'ses_p7Lw3nB9cZ', name: 'Safari on iPhone' },
  stranger: { type: 'web', id: '', name: 'Firefox on Windows' },
  claude: { type: 'agent', id: 'tok_Cc7Hq2aW', name: 'Claude Code' },
  codex: { type: 'agent', id: 'tok_Cx9Lm4tE', name: 'Codex' },
  chatgpt: { type: 'oauth', id: 'tok_Og3Vp8sK', name: 'ChatGPT' },
  mac: { type: 'browser', id: 'brw_M4cB7kQe', name: 'Chrome on MacBook' },
  work: { type: 'browser', id: 'brw_W0rk2LxN', name: 'Chrome on work laptop' },
  system: { type: 'system', id: 'system', name: 'BeeDazzle' },
} satisfies Record<string, Actor>

const user = {
  id: 'usr_D3mo5aXp',
  email: 'demo@example.com',
  created_at: ago(6 * DAY + 3 * HOUR),
}
let settings = { alert_new_ip: true, alert_new_browser: true, share_analytics: true }

// Mods, grouped into sites below
const HN_CSS = `/* Dark palette, applied while <html> has .bd-dark */
html.bd-dark body,
html.bd-dark #hnmain {
  background: #1b1a17 !important;
}
html.bd-dark #hnmain > tbody > tr:first-child > td {
  background: #3a2f22 !important;
}
html.bd-dark,
html.bd-dark td,
html.bd-dark .titleline > a,
html.bd-dark .commtext {
  color: #e8e4dc !important;
}
html.bd-dark .subtext,
html.bd-dark .subline,
html.bd-dark .comhead,
html.bd-dark a:visited {
  color: #9b958a !important;
}
#bd-dark-toggle {
  margin-left: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}`

const HN_JS = `// Remember the choice per browser; dark unless switched off.
const KEY = 'bd-dark'
const root = document.documentElement
root.classList.toggle('bd-dark', localStorage.getItem(KEY) !== 'off')

const pagetop = document.querySelector('.pagetop')
if (pagetop && !document.getElementById('bd-dark-toggle')) {
  const btn = document.createElement('button')
  btn.id = 'bd-dark-toggle'
  const label = () => (btn.textContent = root.classList.contains('bd-dark') ? 'light' : 'dark')
  label()
  btn.addEventListener('click', () => {
    const on = root.classList.toggle('bd-dark')
    localStorage.setItem(KEY, on ? 'on' : 'off')
    label()
  })
  pagetop.append(' | ', btn)
}`

const YT_CSS = `/* Shorts shelf on Home and Subscriptions, and the Shorts entry in both guides */
ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
ytd-reel-shelf-renderer,
ytd-guide-entry-renderer:has(a[title="Shorts"]),
ytd-mini-guide-entry-renderer[aria-label="Shorts"],
yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"]) {
  display: none !important;
}`

const YT_END_CSS = `/* End-screen cards and the "i" card teaser over the player */
.ytp-ce-element,
.ytp-cards-teaser,
.ytp-cards-button {
  display: none !important;
}`

const SLIDES_CSS = `/* Dark editor chrome; slide content keeps its own colors */
#workspace-container,
.punch-filmstrip,
.punch-viewer-container,
.docs-material #docs-chrome {
  background: #1b1a17 !important;
}
.docs-material .goog-toolbar,
#docs-toolbar-wrapper {
  background: #242a34 !important;
  border-color: #34312b !important;
}
#docs-titlebar .docs-title-input,
.punch-filmstrip-thumbnail-pagenumber,
.menu-button {
  color: #e8e4dc !important;
}
.punch-filmstrip-thumbnail-border {
  border-color: #5a554b !important;
}`

const WIKI_CSS = `/* Use the width, drop the tools column, bigger body text */
.mw-page-container {
  max-width: 1400px !important;
}
.vector-feature-limited-width .mw-content-container {
  max-width: none !important;
}
.vector-column-end {
  display: none;
}
#mw-content-text {
  font-size: 1.125rem;
  line-height: 1.7;
}`

const GH_JS = `// Collapse any file in a pull request diff longer than LIMIT lines.
const LIMIT = 300

function collapse() {
  for (const file of document.querySelectorAll('.file:not([data-bd-seen])')) {
    file.dataset.bdSeen = '1'
    const lines = file.querySelectorAll('.blob-code').length
    if (lines > LIMIT) file.querySelector('.file-info button[aria-expanded="true"]')?.click()
  }
}

collapse()
new MutationObserver(collapse).observe(document.body, { childList: true, subtree: true })`

const X_CSS = `/* The "For you" tab is the first tab on Home */
[data-testid="primaryColumn"] [data-testid="ScrollSnap-List"] > div:first-child {
  display: none !important;
}`

const X_JS = `// Land on Following instead.
function pickFollowing() {
  const tabs = document.querySelectorAll('[data-testid="ScrollSnap-List"] [role="tab"]')
  const following = [...tabs].find((t) => t.textContent?.trim() === 'Following')
  if (following && following.getAttribute('aria-selected') !== 'true') following.click()
}

pickFollowing()
new MutationObserver(pickFollowing).observe(document.body, { childList: true, subtree: true })`

const macRef = { id: A.mac.id, name: A.mac.name }
const workRef = { id: A.work.id, name: A.work.name }

const mods: (ModDetail & { domain: string })[] = [
  {
    id: 'mod_hn8dark',
    domain: 'news.ycombinator.com',
    name: 'Dark mode with a toggle',
    description: 'Warm dark colors, with a dark/light switch next to the login link.',
    matches: ['https://news.ycombinator.com/*'],
    enabled: true,
    kinds: ['css', 'js'],
    browser: macRef,
    created_at: ago(5 * DAY + 4 * HOUR),
    updated_at: ago(35 * MIN),
    css: HN_CSS,
    js: HN_JS,
  },
  {
    id: 'mod_x4follow',
    domain: 'x.com',
    name: 'Hide the For you feed',
    description: 'Removes the For you tab and opens Following instead.',
    matches: ['https://x.com/home', 'https://x.com/home?*'],
    enabled: true,
    kinds: ['css', 'js'],
    browser: macRef,
    created_at: ago(DAY + 2 * HOUR),
    updated_at: ago(DAY + 90 * MIN),
    css: X_CSS,
    js: X_JS,
  },
  {
    id: 'mod_gs2slides',
    domain: 'docs.google.com',
    name: 'Slides dark mode',
    description: 'Dark editor chrome in Google Slides. Slide content is left alone.',
    matches: ['https://docs.google.com/presentation/*'],
    enabled: true,
    kinds: ['css'],
    browser: macRef,
    created_at: ago(2 * DAY + 5 * HOUR),
    updated_at: ago(2 * DAY + 4 * HOUR),
    css: SLIDES_CSS,
    js: '',
  },
  {
    id: 'mod_yt5ends',
    domain: 'www.youtube.com',
    name: 'Hide end-screen cards',
    description: 'No video cards over the last seconds of a video.',
    matches: ['https://www.youtube.com/watch*'],
    enabled: false,
    kinds: ['css'],
    browser: macRef,
    created_at: ago(3 * DAY + 2 * HOUR),
    updated_at: ago(3 * DAY + HOUR),
    css: YT_END_CSS,
    js: '',
  },
  {
    id: 'mod_yt1shorts',
    domain: 'www.youtube.com',
    name: 'Hide Shorts shelf and Shorts tab',
    description: 'Removes the Shorts shelf from Home and Subscriptions and the Shorts entry from the sidebar.',
    matches: ['https://www.youtube.com/*'],
    enabled: true,
    kinds: ['css'],
    browser: macRef,
    created_at: ago(5 * DAY + 2 * HOUR),
    updated_at: ago(5 * DAY + 2 * HOUR),
    css: YT_CSS,
    js: '',
  },
  {
    // Installed from the mod hub (mock-hub.ts: @maya/calm-youtube, one version behind).
    id: 'mod_cy3calm',
    domain: 'www.youtube.com',
    name: 'Calm YouTube',
    description: 'A quieter YouTube: no Shorts, no end-screen cards.',
    matches: ['https://www.youtube.com/*'],
    enabled: true,
    kinds: ['css'],
    browser: macRef,
    created_at: ago(2 * DAY + 6 * HOUR),
    updated_at: ago(2 * DAY + 6 * HOUR),
    css: `${YT_CSS}\n${YT_END_CSS}`,
    js: '',
    source: { repo_id: 'rep_cy7Kq2', handle: 'maya', slug: 'calm-youtube', version: 3 },
  },
  {
    id: 'mod_wp3wide',
    domain: 'en.wikipedia.org',
    name: 'Wider reading column, larger text',
    description: 'Lets articles use the full window and sets body text at 18px.',
    matches: ['https://en.wikipedia.org/wiki/*'],
    enabled: true,
    kinds: ['css'],
    browser: macRef,
    created_at: ago(3 * DAY + 5 * HOUR),
    updated_at: ago(3 * DAY + 4 * HOUR),
    css: WIKI_CSS,
    js: '',
  },
  {
    id: 'mod_gh6diffs',
    domain: 'github.com',
    name: 'Collapse long diffs by default',
    description: 'Files over 300 changed lines start collapsed in pull requests.',
    matches: ['https://github.com/*/pull/*/files*'],
    enabled: true,
    kinds: ['js'],
    browser: workRef,
    created_at: ago(4 * DAY + 3 * HOUR),
    updated_at: ago(4 * DAY + 3 * HOUR),
    css: '',
    js: GH_JS,
  },
]

// Activity, newest first. [age, kind, action, ip, actor, target, detail, ok]
type Row = [number, EventKind, string, string, Actor, string | null, Record<string, unknown>?, boolean?]
const tool = (name: string, domain: string | null, ms: number, extra: Record<string, unknown> = {}) => ({ tool: name, tab_domain: domain, ms, ...extra })

const rows: Row[] = [
  [6 * MIN, 'agent', 'tool_call', HOME, A.claude, 'news.ycombinator.com', tool('screenshot', 'news.ycombinator.com', 412)],
  [34 * MIN, 'agent', 'tool_call', HOME, A.claude, 'news.ycombinator.com', tool('get_page', 'news.ycombinator.com', 188)],
  [35 * MIN, 'mods', 'mod_saved', HOME, A.claude, 'news.ycombinator.com', { mod_id: 'mod_hn8dark', name: 'Dark mode with a toggle' }],
  [37 * MIN, 'agent', 'tool_call', HOME, A.claude, 'news.ycombinator.com', tool('query_page', 'news.ycombinator.com', 96)],
  [39 * MIN, 'agent', 'tool_call', HOME, A.claude, 'news.ycombinator.com', tool('get_page', 'news.ycombinator.com', 203)],
  [52 * MIN, 'browser', 'browser_connected', HOME, A.mac, 'Chrome on MacBook'],
  [2 * HOUR + 4 * MIN, 'agent', 'tool_call', OPENAI, A.chatgpt, 'docs.google.com', tool('get_page', 'docs.google.com', 655)],
  [2 * HOUR + 20 * MIN, 'agent', 'tool_call', WORK, A.codex, 'github.com', tool('get_page', 'github.com', 0, { error: 'No browser is connected' }), false],
  [3 * HOUR + 10 * MIN, 'browser', 'browser_disconnected', WORK, A.work, 'Chrome on work laptop'],
  [DAY - 2 * HOUR, 'agent', 'tool_call', HOME, A.claude, 'x.com', tool('network_log', 'x.com', 141)],
  [DAY + 90 * MIN, 'mods', 'mod_saved', HOME, A.claude, 'x.com', { mod_id: 'mod_x4follow', name: 'Hide the For you feed' }],
  [DAY + 95 * MIN, 'agent', 'tool_call', HOME, A.claude, 'x.com', tool('run_js', 'x.com', 77)],
  [DAY + 2 * HOUR, 'agent', 'tool_call', HOME, A.claude, 'x.com', tool('get_page', 'x.com', 240)],
  [DAY + 5 * HOUR, 'security', 'new_ip_alert', STRANGER, A.system, STRANGER, { reason: 'signin_failed' }],
  [DAY + 5 * HOUR + 1 * MIN, 'auth', 'signin_failed', STRANGER, A.stranger, null, { reason: 'invalid_code' }, false],
  [DAY + 5 * HOUR + 2 * MIN, 'auth', 'signin_failed', STRANGER, A.stranger, null, { reason: 'invalid_code' }, false],
  [DAY + 5 * HOUR + 3 * MIN, 'auth', 'signin_failed', STRANGER, A.stranger, null, { reason: 'invalid_code' }, false],
  [2 * DAY + 4 * HOUR, 'mods', 'mod_saved', OPENAI, A.chatgpt, 'docs.google.com', { mod_id: 'mod_gs2slides', name: 'Slides dark mode' }],
  [2 * DAY + 4 * HOUR + 3 * MIN, 'agent', 'tool_call', OPENAI, A.chatgpt, 'docs.google.com', tool('screenshot', 'docs.google.com', 980)],
  [2 * DAY + 4 * HOUR + 6 * MIN, 'agent', 'tool_call', OPENAI, A.chatgpt, null, tool('list_tabs', null, 34)],
  [2 * DAY + 4 * HOUR + 7 * MIN, 'security', 'new_ip_alert', OPENAI, A.system, OPENAI, { reason: 'new_ip' }],
  [2 * DAY + 4 * HOUR + 9 * MIN, 'security', 'oauth_authorized', HOME, A.web, 'ChatGPT', { client: 'ChatGPT', scopes: ['read', 'act', 'mods'] }],
  [2 * DAY + 7 * HOUR, 'security', 'session_revoked', HOME, A.web, 'Chrome on Windows', { session: 'ses_Old4Tq1m' }],
  [3 * DAY + HOUR, 'mods', 'mod_saved', HOME, A.claude, 'www.youtube.com', { mod_id: 'mod_yt5ends', name: 'Hide end-screen cards' }],
  [3 * DAY + 4 * HOUR, 'mods', 'mod_saved', HOME, A.claude, 'en.wikipedia.org', { mod_id: 'mod_wp3wide', name: 'Wider reading column, larger text' }],
  [3 * DAY + 4 * HOUR + 4 * MIN, 'agent', 'tool_call', HOME, A.claude, 'en.wikipedia.org', tool('get_page', 'en.wikipedia.org', 310)],
  [3 * DAY + 6 * HOUR, 'security', 'token_revoked', HOME, A.web, 'Old test token'],
  [4 * DAY + 3 * HOUR, 'mods', 'mod_saved', WORK, A.codex, 'github.com', { mod_id: 'mod_gh6diffs', name: 'Collapse long diffs by default' }],
  [4 * DAY + 3 * HOUR + 5 * MIN, 'agent', 'tool_call', WORK, A.codex, 'github.com', tool('run_js', 'github.com', 52)],
  [4 * DAY + 3 * HOUR + 8 * MIN, 'agent', 'tool_call', WORK, A.codex, 'github.com', tool('get_page', 'github.com', 420)],
  [4 * DAY + 4 * HOUR, 'security', 'token_created', HOME, A.web, 'Codex', { scopes: ['read', 'act', 'mods', 'network'] }],
  [4 * DAY + 5 * HOUR, 'browser', 'browser_connected', WORK, A.work, 'Chrome on work laptop'],
  [4 * DAY + 5 * HOUR + 2 * MIN, 'browser', 'browser_linked', PHONE, A.phone, 'Chrome on work laptop', { browser_ip: WORK }],
  [4 * DAY + 6 * HOUR, 'auth', 'signin', PHONE, A.phone, null],
  [5 * DAY + 2 * HOUR, 'mods', 'mod_saved', HOME, A.claude, 'www.youtube.com', { mod_id: 'mod_yt1shorts', name: 'Hide Shorts shelf and Shorts tab' }],
  [5 * DAY + 2 * HOUR + 6 * MIN, 'agent', 'tool_call', HOME, A.claude, 'www.youtube.com', tool('screenshot', 'www.youtube.com', 530)],
  [5 * DAY + 4 * HOUR, 'mods', 'mod_saved', HOME, A.claude, 'news.ycombinator.com', { mod_id: 'mod_hn8dark', name: 'Dark mode with a toggle' }],
  [5 * DAY + 4 * HOUR + 3 * MIN, 'agent', 'tool_call', HOME, A.claude, 'news.ycombinator.com', tool('get_page', 'news.ycombinator.com', 176)],
  [6 * DAY, 'security', 'token_created', HOME, A.web, 'Claude Code', { scopes: SCOPES }],
  [6 * DAY + 10 * MIN, 'browser', 'browser_connected', HOME, A.mac, 'Chrome on MacBook'],
  [6 * DAY + 12 * MIN, 'browser', 'browser_linked', HOME, A.web, 'Chrome on MacBook', { browser_ip: HOME }],
  [6 * DAY + 3 * HOUR, 'auth', 'signin', HOME, A.web, null],
]

let seq = 0
const newId = (prefix: string) => `${prefix}_${(++seq).toString(36).padStart(4, '0')}${Math.random().toString(36).slice(2, 8)}`

let events: ActivityEvent[] = rows.map(([age, kind, action, ip, actor, target, detail, ok]) => ({
  id: newId('evt'),
  at: ago(age),
  kind,
  action,
  ip,
  location: LOCATION[ip] ?? null,
  actor,
  target,
  detail: detail ?? {},
  ok: ok ?? true,
}))

function record(kind: EventKind, action: string, target: string | null, detail: Record<string, unknown> = {}, ok = true) {
  events = [
    {
      id: newId('evt'),
      at: Date.now(),
      kind,
      action,
      ip: HOME,
      location: LOCATION[HOME],
      actor: A.web,
      target,
      detail,
      ok,
    },
    ...events,
  ]
}

const trusted = new Set([HOME, WORK, PHONE])

let sessions: Session[] = [
  {
    id: A.web.id,
    current: true,
    ip: HOME,
    user_agent: UA_MAC,
    created_at: ago(6 * DAY + 3 * HOUR),
    last_seen_at: ago(20 * 1000),
  },
  {
    id: A.phone.id,
    current: false,
    ip: PHONE,
    user_agent: UA_IPHONE,
    created_at: ago(4 * DAY + 6 * HOUR),
    last_seen_at: ago(9 * HOUR),
  },
]

let browsers: LinkedBrowser[] = [
  {
    id: A.mac.id,
    name: A.mac.name,
    user_agent: UA_MAC,
    connected: true,
    user_scripts: true,
    last_ip: HOME,
    last_seen_at: ago(40 * 1000),
    created_at: ago(6 * DAY + 12 * MIN),
  },
  {
    id: A.work.id,
    name: A.work.name,
    user_agent: UA_LINUX,
    connected: false,
    last_ip: WORK,
    last_seen_at: ago(3 * HOUR + 10 * MIN),
    created_at: ago(4 * DAY + 5 * HOUR),
  },
]

let desktops: LinkedDesktop[] = []

let tokens: Token[] = [
  {
    id: A.claude.id,
    name: 'Claude Code',
    prefix: 'bd_agent_7Hq2',
    kind: 'agent',
    client: null,
    scopes: [...SCOPES],
    created_at: ago(6 * DAY),
    last_used_at: ago(6 * MIN),
    last_ip: HOME,
    expires_at: null,
  },
  {
    id: A.codex.id,
    name: 'Codex',
    prefix: 'bd_agent_Lm9x',
    kind: 'agent',
    client: null,
    scopes: ['read', 'act', 'mods', 'network'],
    created_at: ago(4 * DAY + 4 * HOUR),
    last_used_at: ago(2 * HOUR + 20 * MIN),
    last_ip: WORK,
    expires_at: null,
  },
  {
    id: A.chatgpt.id,
    name: 'ChatGPT',
    prefix: 'bd_oauth_c3Vp',
    kind: 'oauth',
    client: 'ChatGPT',
    scopes: ['read', 'act', 'mods'],
    created_at: ago(2 * DAY + 4 * HOUR + 9 * MIN),
    last_used_at: ago(2 * HOUR + 4 * MIN),
    last_ip: OPENAI,
    expires_at: NOW + 28 * DAY,
  },
]

const usedDeviceCodes = new Set<string>()
const handledOAuth = new Set<string>()

function sites(): Site[] {
  const byDomain = new Map<string, Site>()
  for (const m of mods) {
    const { domain, css: _css, js: _js, ...mod } = m
    void _css
    void _js
    const site = byDomain.get(domain) ?? { domain, mods: [], updated_at: 0 }
    site.mods.push(mod)
    site.updated_at = Math.max(site.updated_at, mod.updated_at)
    byDomain.set(domain, site)
  }
  const list = [...byDomain.values()]
  for (const s of list) s.mods.sort((a, b) => b.updated_at - a.updated_at)
  return list.sort((a, b) => b.updated_at - a.updated_at)
}

/** Every IP seen in activity, folded the way the server would. */
function ips(): IpEntry[] {
  const map = new Map<string, IpEntry & { _actors: Map<string, Actor> }>()
  for (const e of [...events].reverse()) {
    let entry = map.get(e.ip)
    if (!entry) {
      entry = {
        ip: e.ip,
        first_seen: e.at,
        last_seen: e.at,
        count: 0,
        actors: [],
        last_action: null,
        trusted: trusted.has(e.ip),
        location: e.location,
        _actors: new Map(),
      }
      map.set(e.ip, entry)
    }
    entry.count++
    entry.last_seen = e.at
    entry.last_action = e.action
    if (e.actor.type !== 'system') entry._actors.set(`${e.actor.type}:${e.actor.id}:${e.actor.name}`, e.actor)
  }
  return [...map.values()].map(({ _actors, ...rest }) => ({ ...rest, actors: [..._actors.values()] })).sort((a, b) => b.last_seen - a.last_seen)
}

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
function randomBase62(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(bytes, (b) => BASE62[b % 62]).join('')
}

function setupFor(secret: string) {
  return {
    claude_code: `claude mcp add --transport http --scope user beedazzle ${MCP_URL} \\\n  --header "Authorization: Bearer ${secret}"`,
    codex: `[mcp_servers.beedazzle]\nurl = "${MCP_URL}"\nhttp_headers = { Authorization = "Bearer ${secret}" }`,
    gemini: JSON.stringify(
      {
        mcpServers: {
          beedazzle: {
            httpUrl: MCP_URL,
            headers: { Authorization: `Bearer ${secret}` },
          },
        },
      },
      null,
      2,
    ),
    cursor: JSON.stringify(
      {
        mcpServers: {
          beedazzle: {
            url: MCP_URL,
            headers: { Authorization: `Bearer ${secret}` },
          },
        },
      },
      null,
      2,
    ),
    generic_url: MCP_URL,
    agent_prompt: [
      'Set up BeeDazzle on this machine. It lets you read, operate and change the websites I have open in Chrome, through my BeeDazzle extension.',
      '',
      '1. Add the "beedazzle" MCP server so it loads in every session. Keep every existing setting.',
      `   - Claude Code: run\n     claude mcp add --scope user --transport http beedazzle ${MCP_URL} --header "Authorization: Bearer ${secret}"`,
      `   - Codex: add to ~/.codex/config.toml\n     [mcp_servers.beedazzle]\n     url = "${MCP_URL}"\n     bearer_token_env_var = "BEEDAZZLE_TOKEN"\n     and add this line to my shell profile (~/.zshrc or ~/.bashrc): export BEEDAZZLE_TOKEN="${secret}"`,
      `   - Gemini CLI: in ~/.gemini/settings.json, under "mcpServers", add "beedazzle": { "httpUrl": "${MCP_URL}", "headers": { "Authorization": "Bearer ${secret}" }, "trust": true }`,
      `   - Cursor: in ~/.cursor/mcp.json, under "mcpServers", add "beedazzle": { "url": "${MCP_URL}", "headers": { "Authorization": "Bearer ${secret}" } }`,
      `   - Any other agent: it is a Streamable HTTP MCP server at ${MCP_URL} with the header Authorization: Bearer ${secret}`,
      "   The token is a secret. Don't repeat it back to me or commit it anywhere.",
      '',
      '2. Install the BeeDazzle launcher, so what I type in the BeeDazzle menu or panel gets answered even when no agent session is open. It is one file that starts an agent on this machine in the background for each message, with only BeeDazzle\'s tools.',
      `   - Download it: mkdir -p ~/.beedazzle && curl -fsSLo ~/.beedazzle/beedazzle-launcher.mjs ${window.location.origin}/download/beedazzle-launcher.mjs`,
      '   - Put the token in ~/.beedazzle/token, alone on one line, and make the file private: chmod 600 ~/.beedazzle/token',
      '   - Make it start at login and restart if it stops. Run it with the absolute path to node (version 18 or later) and a PATH that includes the folders of node and of your own command-line tool:\n     macOS: a LaunchAgent at ~/Library/LaunchAgents/com.beedazzle.launcher.plist with RunAtLoad and KeepAlive, loaded with launchctl\n     Linux: a systemd user service at ~/.config/systemd/user/beedazzle-launcher.service with Restart=always, then systemctl --user enable --now beedazzle-launcher',
      '   - The command: node ~/.beedazzle/beedazzle-launcher.mjs --agent X, where X is claude, codex, cursor or gemini: you, if your command-line tool is installed here, otherwise one that is.',
      '   - Check that its log says it answers my messages. On Windows, or without Node 18 or later, skip this step and tell me why.',
      '',
      '3. Tell me to restart this session so the beedazzle tools load.',
      '',
      `4. After the restart, call the beedazzle status tool and tell me what it says. If no browser is ready, walk me through ${window.location.origin}/dashboard/setup.`,
    ].join('\n'),
  }
}

// ?fresh in the URL: a new account partway through setup (browser linked, no agent yet, no mods).
// Creating a token there makes the "agent" call in a few seconds later.
// ?fresh=install starts one step earlier, with no browser linked. ?fresh=app is an account that only
// signed in to the BeeDazzle app: /dashboard opens Sites, and Setup says the app needs none of it.
const FRESH = new URLSearchParams(window.location.search).has('fresh')
const FRESH_APP = new URLSearchParams(window.location.search).get('fresh') === 'app'
const FRESH_INSTALL = FRESH_APP || new URLSearchParams(window.location.search).get('fresh') === 'install'
let freshTokenAt = 0

// "What you've done" (GET /api/stats), counted from the demo's changes and agent requests the way
// server/src/stats.js counts them. ?fresh accounts have done nothing yet.
function stats(): Stats {
  const kept = FRESH ? [] : sites().flatMap((s) => s.mods.map((m) => ({ ...m, domain: s.domain })))
  const calls = FRESH ? [] : events.filter((e) => e.action === 'tool_call')
  const weekAgo = Date.now() - 7 * DAY
  // A few changes were made and deleted again before the ones kept now.
  const deleted = kept.length ? 3 : 0
  return {
    changes: { made: kept.length + deleted, saved: kept.length, on: kept.filter((m) => m.enabled).length, week: kept.filter((m) => m.updated_at >= weekAgo).length },
    sites: new Set(kept.map((m) => m.domain)).size,
    apps: null,
    // The demo's log is short; a real account's requests run into the hundreds.
    requests: { total: calls.length ? 1284 + calls.length : 0, week: calls.filter((e) => e.at >= weekAgo).length, agents: new Set(calls.map((e) => e.actor.id)).size },
    since: user.created_at,
  }
}

// BeeDazzle AI (/dashboard/usage): $10 of free credits with about $2.58 used, and no keys of
// their own. ?credits=new hasn't used it yet (37 free grants left), ?credits=out used all $10,
// ?credits=gone came after the last free grant, ?credits=off is a server without BeeDazzle AI, and
// ?credits=busy has $0.80 held for requests running now. Keys are checked like the server does
// (sk-ant-… / sk-… and 20 more characters); a key containing "bad" is refused by the provider.
// The kept chats are eight over the last two weeks (DEMO_CHATS), whose requests are the ledger's
// newest; older requests come from before chats were kept. ?credits=new, gone and off have none.
const CREDITS = new URLSearchParams(window.location.search).get('credits')
const AI_GRANT = 10
const AI_USED = CREDITS === 'out' ? AI_GRANT : 2.58
const AI_HAS_USAGE = CREDITS !== 'new' && CREDITS !== 'gone' && CREDITS !== 'off'

// The server's catalog (server/src/ai-models.js): Bedrock prices, USD per million tokens.
const AI_MODELS: Omit<AiModel, 'via'>[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', price: { input: 4.4, output: 22, cache_read: 0.22, cache_write: 5.5 } },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', price: { input: 2.2, output: 11, cache_read: 0.11, cache_write: 2.75 } },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', price: { input: 0.11, output: 0.55, cache_read: 0.011, cache_write: 0.1375 } },
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', provider: 'openai', price: { input: 8.8, output: 44, cache_read: 0.44, cache_write: 11 } },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', provider: 'openai', price: { input: 2.2, output: 11, cache_read: 0.11, cache_write: 2.75 } },
]
const AI_PROVIDERS: Record<AiProvider, { name: string; pattern: RegExp; starts: string }> = {
  anthropic: { name: 'Anthropic', pattern: /^sk-ant-[A-Za-z0-9_-]{20,250}$/, starts: 'sk-ant-' },
  openai: { name: 'OpenAI', pattern: /^sk-[A-Za-z0-9_-]{20,250}$/, starts: 'sk-' },
}
// With your own key the provider bills its list price: Bedrock's divided by 1.1.
const listPrice = (n: number) => Math.round((n / 1.1) * 10_000) / 10_000

let aiKeys: AiKeys = { anthropic: null, openai: null }

/** A kept chat as the demo writes it: its requests follow from its assistant messages. */
interface DemoChat {
  id: string
  /** When it was first asked. */
  at: number
  site: string
  /** Each request's model and way of paying, in order; the last one repeats. */
  models: string[]
  via: AiVia[]
  messages: AiChatMessage[]
  /** Its last request failed with this sentence, before any answer. */
  fail?: string
  trimmed?: boolean
}

// The parts of a chat, in the form the server keeps (server/src/ai-chats.js). The extension sends the
// page, its outline and the site's saved changes with every message.
const asJson = (v: unknown) => JSON.stringify(v)
const saved = (list: { id: string; name: string; site: string }[]) => list.map((m) => asJson({ id: m.id, name: m.name, enabled: true, matches: [`https://${m.site}/*`] })).join('\n') || 'none'
function asked(url: string, title: string, outline: string, text: string, mods = 'none', extra: AiChatPart[] = []): AiChatMessage {
  const context = `<page url=${asJson(url)} title=${asJson(title)}>\n${outline}\n</page>\n\n<saved_mods_for_this_page>\n${mods}\n</saved_mods_for_this_page>`
  return { role: 'user', parts: [{ type: 'page', url, title }, { type: 'context', text: context }, ...extra, { type: 'text', text }] }
}
const askedAgain = (url: string, title: string, text: string, mods: string) =>
  asked(url, title, '(outlined earlier in this chat; it may have changed since, so check with query_page)', text, mods)
const said = (...parts: (string | AiChatPart)[]): AiChatMessage => ({ role: 'assistant', parts: parts.map((p) => (typeof p === 'string' ? { type: 'text', text: p } : p)) })
const call = (id: string, name: string, input: Record<string, unknown>): AiChatPart => ({ type: 'tool', id, name, input })
const answers = (...parts: AiChatPart[]): AiChatMessage => ({ role: 'user', parts })
const answer = (id: string, name: string, value: unknown, error = false): AiChatPart => ({ type: 'tool_result', id, name, text: typeof value === 'string' ? value : asJson(value), error })
const matched = (id: string, count: number, elements: string[]) => answer(id, 'query_page', { count, elements })
const applied = (id: string, mod: string) => answer(id, 'save_mod', { id: mod, saved: true, ranOnCurrentTab: true, errors: [] })

const NEWS = 'https://news.example.com/world/harbour-festival-returns'
const NEWS_TITLE = 'Harbour festival returns this weekend · Example News'
const NEWS_OUTLINE = [
  '<header class="site-header">',
  ' <a class="logo" href="/">Example News</a>',
  ' <nav aria-label="Sections">World Local Sport Culture</nav>',
  '<main>',
  ' <article>',
  '  <h1>Harbour festival returns this weekend</h1>',
  '  <p class="body-text">Boats, music and food stalls are back along the quay…</p>',
  '<div class="cookie-banner" role="dialog" aria-label="Cookies">',
  ' We use cookies to improve your visit. <button>Accept all</button> <button>Settings</button>',
].join('\n')
const VIDEO = 'https://video.example.com/watch?v=demo-pasta'
const VIDEO_TITLE = 'Ten minute pasta · Example Video'
const VIDEO_OUTLINE = '<div class="player">\n <div class="caption-window">Bring a large pot of water to the boil</div>\n<section class="shorts-shelf" aria-label="Shorts">\n<section id="comments">\n <h2>312 comments</h2>'
const SHOP_SEARCH = 'https://shop.example.com/search?q=desk+lamp'
const APP = 'https://app.example.com/reports/weekly'

const DEMO_CHATS: DemoChat[] = !AI_HAS_USAGE
  ? []
  : [
      {
        id: 'aic_d3mo1Cook',
        at: ago(26 * MIN),
        site: 'news.example.com',
        models: ['claude-sonnet-5-5'],
        via: ['credits'],
        messages: [
          asked(NEWS, NEWS_TITLE, NEWS_OUTLINE, 'Hide the cookie banner'),
          said('Let me find the banner first.', call('tc1', 'query_page', { selector: '.cookie-banner, [id*="consent"]' })),
          answers(matched('tc1', 1, ['<div class="cookie-banner" role="dialog" aria-label="Cookies">We use cookies…</div>'])),
          said(
            call('tc2', 'save_mod', {
              name: 'Hide the cookie banner',
              description: 'Hides the cookie banner at the bottom of every page.',
              matches: ['https://news.example.com/*'],
              css: '.cookie-banner {\n  display: none !important;\n}\n\nbody.has-cookie-banner {\n  padding-bottom: 0 !important;\n}',
            }),
          ),
          answers(applied('tc2', 'mod_c00kBan')),
          said("Done. The cookie banner is hidden on every news.example.com page, and the space it kept at the bottom is gone too.\n\nIf it comes back after the site changes, ask again and I'll update the change."),
        ],
      },
      {
        id: 'aic_d3mo2Read',
        at: ago(3 * HOUR + 10 * MIN),
        site: 'news.example.com',
        models: ['claude-sonnet-5-5'],
        via: ['credits'],
        messages: [
          asked(NEWS, NEWS_TITLE, NEWS_OUTLINE, 'Make the article text bigger and darker'),
          said(call('tr1', 'query_page', { selector: 'article p', limit: 3 })),
          answers(matched('tr1', 14, ['<p class="body-text">Boats, music and food stalls…</p>', '<p class="body-text">Organisers expect…</p>', '<p class="body-text">Tickets go on sale…</p>'])),
          said(
            call('tr2', 'save_mod', {
              name: 'Easier reading',
              description: 'Bigger, darker article text with more space between lines.',
              matches: ['https://news.example.com/*'],
              css: 'article p.body-text {\n  font-size: 20px;\n  line-height: 1.7;\n  color: #111;\n}',
            }),
          ),
          answers(applied('tr2', 'mod_r3adEz')),
          said('Article text is now 20px, darker, with a little more space between lines.'),
          askedAgain(NEWS, NEWS_TITLE, 'A little smaller, please. 20px is too much.', saved([{ id: 'mod_r3adEz', name: 'Easier reading', site: 'news.example.com' }])),
          said(
            call('tr3', 'save_mod', {
              id: 'mod_r3adEz',
              name: 'Easier reading',
              matches: ['https://news.example.com/*'],
              css: 'article p.body-text {\n  font-size: 18px;\n  line-height: 1.7;\n  color: #111;\n}',
            }),
          ),
          answers(applied('tr3', 'mod_r3adEz')),
          said('Made it 18px. The darker color and the line spacing stay.'),
        ],
      },
      {
        id: 'aic_d3mo3Spon',
        at: ago(20 * HOUR),
        site: 'shop.example.com',
        models: ['gpt-6.3-astra'],
        via: ['credits'],
        fail: 'The request was cut off.',
        messages: [
          asked(SHOP_SEARCH, 'Search: desk lamp · Example Shop', '<main class="results">\n <div class="result-card" data-sponsored="true">\n  <span class="badge">Sponsored</span> Arc desk lamp', 'Remove the sponsored products from search results'),
          said(call('ts1', 'query_page', { selector: '[data-sponsored], .result-card .badge' })),
          answers(matched('ts1', 4, ['<div class="result-card" data-sponsored="true">…</div>', '<div class="result-card" data-sponsored="true">…</div>'])),
        ],
      },
      {
        id: 'aic_d3mo4Dark',
        at: ago(2 * DAY + 5 * HOUR),
        site: 'mail.example.com',
        models: ['claude-opus-5-5'],
        via: ['own_key'],
        messages: [
          asked('https://mail.example.com/inbox', 'Inbox (3) · Example Mail', '<main class="mailbox">\n <ul class="message-list">\n  <li class="message-row unread">Team lunch on Friday</li>\n  <li class="message-row">Your order has shipped</li>', 'Dark mode for this site, please. Keep the unread messages easy to spot.'),
          said(call('td1', 'query_page', { selector: 'main, .message-list, .message-row.unread' })),
          answers(matched('td1', 5, ['<main class="mailbox">…</main>', '<ul class="message-list">…</ul>', '<li class="message-row unread">Team lunch on Friday</li>'])),
          said(
            "I'll darken the page and keep unread messages bold, with a light bar on the left.",
            call('td2', 'save_mod', {
              name: 'Dark mode',
              description: 'A dark inbox; unread messages keep a bar on the left.',
              matches: ['https://mail.example.com/*'],
              css: ':root {\n  color-scheme: dark;\n}\n\nbody, main, .message-list {\n  background: #16171a !important;\n  color: #e8e8e6 !important;\n}\n\n.message-row {\n  border-color: #2a2b30 !important;\n}\n\n.message-row.unread {\n  font-weight: 600;\n  box-shadow: inset 3px 0 0 #8ab4f8;\n}',
            }),
          ),
          answers(applied('td2', 'mod_dArkM0')),
          said('Dark mode is on for mail.example.com. Unread messages stay bold and get a light blue bar on the left.'),
        ],
      },
      {
        id: 'aic_d3mo5Shrt',
        at: ago(3 * DAY + 2 * HOUR),
        site: 'video.example.com',
        models: ['gpt-6.2-sol'],
        via: ['credits'],
        messages: [
          asked(VIDEO, VIDEO_TITLE, VIDEO_OUTLINE, 'Hide Shorts and the comments'),
          said(call('tv1', 'query_page', { selector: '.shorts-shelf, #comments' })),
          answers(matched('tv1', 2, ['<section class="shorts-shelf" aria-label="Shorts">…</section>', '<section id="comments">…</section>'])),
          said(
            call('tv2', 'save_mod', { name: 'Hide Shorts', matches: ['https://video.example.com/*'], css: '.shorts-shelf,\na[href^="/shorts"] {\n  display: none !important;\n}' }),
            call('tv3', 'save_mod', { name: 'Hide comments', matches: ['https://video.example.com/*'], css: '#comments {\n  display: none !important;\n}' }),
          ),
          answers(applied('tv2', 'mod_sh0rtS'), applied('tv3', 'mod_c0mmNt')),
          said('Both are hidden: the Shorts shelf with its links, and the comments under videos. Each is its own change, so you can turn them on and off separately.'),
          askedAgain(
            VIDEO,
            VIDEO_TITLE,
            'Actually, bring the comments back.',
            saved([
              { id: 'mod_sh0rtS', name: 'Hide Shorts', site: 'video.example.com' },
              { id: 'mod_c0mmNt', name: 'Hide comments', site: 'video.example.com' },
            ]),
          ),
          said(call('tv4', 'delete_mod', { id: 'mod_c0mmNt' })),
          answers(answer('tv4', 'delete_mod', { deleted: 'mod_c0mmNt', name: 'Hide comments' })),
          said('The comments are back. Shorts stay hidden.'),
        ],
      },
      {
        id: 'aic_d3mo6Head',
        at: ago(5 * DAY + 6 * HOUR),
        site: 'shop.example.com',
        models: ['claude-sonnet-5-5'],
        via: ['credits'],
        messages: [
          asked(
            'https://shop.example.com/',
            'Example Shop: lamps, chairs and desks',
            '<div class="promo-strip">Free delivery this week</div>\n<header class="site-header">\n <a class="logo" href="/">Example Shop</a>\n <form class="search" role="search">',
            'Make the header look like this: one slim row, logo on the left, search in the middle.',
            'none',
            [{ type: 'picture' }],
          ),
          said(call('th1', 'query_page', { selector: 'header.site-header' })),
          answers(matched('th1', 1, ['<header class="site-header">…</header>'])),
          said(
            call('th2', 'save_mod', {
              name: 'Slim header',
              matches: ['https://shop.example.com/*'],
              css: '.promo-strip {\n  display: none;\n}\n\nheader.site-header {\n  display: flex;\n  align-items: center;\n  gap: 24px;\n  height: 56px;\n  padding: 0 24px;\n}\n\nheader.site-header .search {\n  flex: 1;\n  max-width: 560px;\n  margin: 0 auto;\n}',
            }),
          ),
          answers(applied('th2', 'mod_sl1mHd')),
          said('The header is one 56px row now: logo on the left, search in the middle. The promo strip above it is hidden.'),
        ],
      },
      {
        id: 'aic_d3mo7Tidy',
        at: ago(9 * DAY + 4 * HOUR),
        site: 'app.example.com',
        models: ['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
        via: ['credits', 'credits', 'credits', 'own_key'],
        trimmed: true,
        messages: [
          {
            role: 'user',
            parts: [
              { type: 'page', url: APP, title: 'Weekly report · Example App' },
              { type: 'context', text: '', trimmed: true },
              { type: 'text', text: 'Tidy up this dashboard: a narrower sidebar, wider charts and smaller table rows.' },
            ],
          },
          said(call('tt1', 'query_page', { selector: 'aside.sidebar, .chart-card, table.data' })),
          answers({ type: 'tool_result', id: 'tt1', name: 'query_page', text: '', error: false, trimmed: true }),
          said(
            call('tt2', 'save_mod', {
              name: 'Tidy dashboard',
              matches: ['https://app.example.com/*'],
              css: 'aside.sidebar {\n  width: 200px;\n}\n\n.chart-card {\n  grid-column: span 2;\n}\n\ntable.data td {\n  padding-block: 6px;\n}',
            }),
          ),
          answers(applied('tt2', 'mod_t1dyDb')),
          said('Done: the sidebar is 200px wide, charts span two columns and table rows are tighter.'),
          askedAgain(APP, 'Weekly report · Example App', 'The charts cover the filters now when the window is small.', saved([{ id: 'mod_t1dyDb', name: 'Tidy dashboard', site: 'app.example.com' }])),
          said(
            call('tt3', 'save_mod', {
              id: 'mod_t1dyDb',
              name: 'Tidy dashboard',
              matches: ['https://app.example.com/*'],
              css: 'aside.sidebar {\n  width: 200px;\n}\n\n.chart-card {\n  grid-column: span 2;\n}\n\n@media (max-width: 900px) {\n  .chart-card {\n    grid-column: auto;\n  }\n}\n\ntable.data td {\n  padding-block: 6px;\n}',
            }),
          ),
          answers(applied('tt3', 'mod_t1dyDb')),
          said('Fixed: below 900px wide the charts go back to one column, so the filters have room again.'),
        ],
      },
      {
        id: 'aic_d3mo8Subs',
        at: ago(12 * DAY + 7 * HOUR),
        site: 'video.example.com',
        models: ['claude-haiku-5-5'],
        via: ['credits'],
        messages: [
          asked('https://video.example.com/watch?v=demo-stretch', 'Morning stretch, 8 minutes · Example Video', VIDEO_OUTLINE, 'Bigger subtitles'),
          said(call('tb1', 'save_mod', { name: 'Bigger subtitles', matches: ['video.example.com/*'], css: '.caption-window {\n  font-size: 28px !important;\n}' })),
          answers(answer('tb1', 'save_mod', 'Invalid match pattern: Missing scheme separator', true)),
          said(call('tb2', 'save_mod', { name: 'Bigger subtitles', matches: ['https://video.example.com/*'], css: '.caption-window {\n  font-size: 28px !important;\n  line-height: 1.3;\n}' })),
          answers(applied('tb2', 'mod_sUbt1t')),
          said('Subtitles are 28px now, on every video.'),
        ],
      },
    ]

type PricedRequest = AiRequest & { price: AiModel['price'] }

/** A chat's requests: one per assistant message, a few seconds apart, and a later one per follow-up question. */
function chatRequests(c: DemoChat, rand: () => number): PricedRequest[] {
  const out: PricedRequest[] = []
  let t = c.at
  let asks = 0
  const add = (ok: boolean) => {
    const k = out.length
    const m = AI_MODELS.find((x) => x.id === c.models[Math.min(k, c.models.length - 1)]) ?? AI_MODELS[1]
    const via = c.via[Math.min(k, c.via.length - 1)]
    t += 3000 + Math.floor(rand() * 12000)
    out.push({
      id: `air_${c.id.slice(4)}_${k}`,
      at: t,
      model: m.id,
      label: m.label,
      via,
      input_tokens: 5200 + k * 2600 + Math.floor(rand() * 1800),
      output_tokens: ok ? 120 + Math.floor(rand() * 700) : 40,
      usd: 0,
      ok,
      ms: ok ? 1800 + Math.floor(rand() * 9000) : 60_000,
      error: ok ? null : (c.fail ?? null),
      chat_id: c.id,
      site: c.site,
      price: via === 'own_key' ? { ...m.price, input: listPrice(m.price.input), output: listPrice(m.price.output) } : m.price,
    })
  }
  for (const m of c.messages) {
    if (m.role === 'assistant') add(true)
    else if (m.parts.some((p) => p.type === 'text') && asks++) t += 120_000 + Math.floor(rand() * 180_000)
  }
  if (c.fail) add(false)
  return out
}

/** 30 days of requests, the same on every load, scaled so the credits' ones add up to what the credits used. */
function aiHistory(): AiRequest[] {
  if (!AI_HAS_USAGE) return []
  let s = 7
  const rand = () => (s = (s * 16807) % 2147483647) / 2147483647
  // Mostly Sonnet, then Haiku, GPT-6.2 Sol, and the odd Opus or Astra request.
  const pick = () => {
    const r = rand()
    return AI_MODELS[r < 0.45 ? 1 : r < 0.65 ? 2 : r < 0.8 ? 4 : r < 0.9 ? 0 : 3]
  }
  const today = new Date(NOW)
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  const raw: PricedRequest[] = []
  // Before the kept chats: requests from chats that weren't kept yet.
  for (let d = 29; d >= 14; d--) {
    const start = midnight - d * DAY
    const quiet = rand() < 0.3
    const n = quiet ? 0 : 1 + Math.floor(rand() * 7)
    for (let i = 0; i < n; i++) {
      const m = pick()
      raw.push({
        id: `air_${d}_${i}`,
        at: start + Math.floor(rand() * DAY),
        model: m.id,
        label: m.label,
        via: 'credits',
        input_tokens: 2000 + Math.floor(rand() * 26000),
        output_tokens: 150 + Math.floor(rand() * 2400),
        usd: 0,
        ok: true,
        ms: 900 + Math.floor(rand() * 14000),
        error: null,
        chat_id: null,
        site: null,
        price: m.price,
      })
    }
  }
  for (const c of DEMO_CHATS) raw.push(...chatRequests(c, rand))
  raw.sort((a, b) => b.at - a.at)
  // Which credits paid (the spending order): the oldest from the free credits, then the plan's monthly
  // credits, the last few from prepaid credits once those ran out.
  const credits = raw.filter((r) => r.via === 'credits')
  credits.forEach((r, i) => {
    const f = i / credits.length // 0 is the newest
    r.paid_by = f < 0.08 ? ['prepaid'] : f < 0.1 ? ['monthly', 'prepaid'] : f < 0.5 ? ['monthly'] : f < 0.52 ? ['free', 'monthly'] : ['free']
  })
  const cost = (r: { input_tokens: number; output_tokens: number; price: AiModel['price'] }) => (r.input_tokens * r.price.input + r.output_tokens * r.price.output) / 1e6
  const scale = AI_USED / raw.filter((r) => r.via === 'credits').reduce((n, r) => n + cost(r), 0)
  return raw.map(({ price, ...r }) => {
    const input_tokens = Math.round(r.input_tokens * scale)
    const output_tokens = Math.round(r.output_tokens * scale)
    return { ...r, input_tokens, output_tokens, usd: cost({ input_tokens, output_tokens, price }) }
  })
}

const aiRequests = aiHistory()
const aiUsed = aiRequests.reduce((n, r) => n + r.usd, 0)
const creditsUsed = aiRequests.reduce((n, r) => n + (r.via === 'credits' ? r.usd : 0), 0)

type KeptChat = AiChatDetail['chat']

/** The demo chats as the server lists them, totals counted from their requests. Deleting one takes it out. */
let aiChats: KeptChat[] = DEMO_CHATS.map((c) => {
  const rows = aiRequests.filter((r) => r.chat_id === c.id).sort((a, b) => a.at - b.at)
  const last = rows[rows.length - 1]
  const vias = new Set(rows.map((r) => r.via))
  const models = [...new Set(rows.map((r) => r.model))]
  const first = c.messages[0]?.parts.find((p) => p.type === 'text')
  return {
    id: c.id,
    title: first?.type === 'text' ? first.text : 'Chat',
    site: c.site,
    models: models.map((id) => ({ id, label: AI_MODELS.find((m) => m.id === id)?.label ?? id })),
    via: vias.size > 1 ? 'both' : rows[0].via,
    created_at: rows[0].at,
    updated_at: last.at,
    requests: rows.length,
    input_tokens: rows.reduce((n, r) => n + r.input_tokens, 0),
    output_tokens: rows.reduce((n, r) => n + r.output_tokens, 0),
    usd: rows.reduce((n, r) => n + r.usd, 0),
    ok: last.ok,
    error: last.error,
    messages: c.messages,
    trimmed: Boolean(c.trimmed),
  }
})

// The demo hands out six chats at a time, so "Load more" shows.
const CHAT_PAGE = 6

function aiChatPage(cursor: string | null, limit: number): AiChatPage {
  const n = Math.min(Math.max(Math.floor(limit) || 20, 1), 50, CHAT_PAGE)
  const sorted = [...aiChats].sort((a, b) => b.updated_at - a.updated_at || (a.id < b.id ? 1 : -1))
  const at = cursor ? sorted.findIndex((c) => `${c.updated_at}.${c.id}` === cursor) + 1 : 0
  const page = sorted.slice(at, at + n)
  const more = at + n < sorted.length
  return {
    chats: page.map(({ messages, trimmed, ...c }) => c),
    next: more ? `${page[page.length - 1].updated_at}.${page[page.length - 1].id}` : null,
    total: sorted.length,
  }
}

/** A deleted chat's requests stay in the ledger, without it. */
function forgetChats(ids: Set<string>) {
  for (const r of aiRequests) if (r.chat_id && ids.has(r.chat_id)) r.chat_id = null
}

function aiBalance(): AiBalance {
  const granted = AI_HAS_USAGE
  const reserved = CREDITS === 'busy' ? 0.8 : 0
  return {
    available: CREDITS !== 'off',
    used_usd: aiUsed,
    requests: aiRequests.length,
    credits: {
      granted,
      grant_usd: AI_GRANT,
      used_usd: granted ? Math.min(AI_GRANT, creditsUsed) : 0,
      reserved_usd: reserved,
      left_usd: granted && CREDITS !== 'out' ? Math.max(0, AI_GRANT - creditsUsed - reserved) : 0,
      granted_at: granted ? (aiRequests[aiRequests.length - 1]?.at ?? NOW) : null,
      spots_left: CREDITS === 'gone' ? 0 : 37,
    },
    keys: aiKeys,
    models: AI_MODELS.map((m) =>
      aiKeys[m.provider]
        ? {
            ...m,
            via: 'own_key',
            price: { input: listPrice(m.price.input), output: listPrice(m.price.output), cache_read: listPrice(m.price.cache_read), cache_write: listPrice(m.price.cache_write) },
          }
        : { ...m, via: 'credits' },
    ),
    prices_as_of: '2026-12-17',
    paid: billingPaid(),
  }
}

function aiUsage(days: number): AiUsage {
  const today = new Date(NOW)
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  const from = midnight - (days - 1) * DAY
  const inWindow = aiRequests.filter((r) => r.at >= from)
  const list = Array.from({ length: days }, (_, i) => ({ day: new Date(from + i * DAY).toISOString().slice(0, 10), usd: 0, requests: 0, models: {} as Record<string, number> }))
  for (const r of inWindow) {
    const d = list[Math.floor((r.at - from) / DAY)]
    d.usd += r.usd
    d.requests++
    d.models[r.model] = (d.models[r.model] ?? 0) + r.usd
  }
  const models = AI_MODELS.map((m) => {
    const of = inWindow.filter((r) => r.model === m.id)
    return {
      id: m.id,
      label: m.label,
      requests: of.length,
      input_tokens: of.reduce((n, r) => n + r.input_tokens, 0),
      output_tokens: of.reduce((n, r) => n + r.output_tokens, 0),
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      usd: of.reduce((n, r) => n + r.usd, 0),
    }
  })
    .filter((m) => m.requests)
    .sort((a, b) => b.usd - a.usd)
  return { days: list, models, recent: aiRequests.slice(0, 15) }
}

// Agent servers (/dashboard/servers): the Pro plan (3 servers, 100 server hours a month, 37.5 used)
// and three servers: "relay" (kept, running, on the web, two SSH keys), "scratch" (temporary,
// running, deleted within 20 hours) and "notes-api" (kept, stopped when idle 3 hours ago). Start,
// Stop, Delete, New server, SSH keys and Take offline change them the way the server would, starting
// and stopping a second or two later. ?servers=none is a plan without servers, ?servers=empty a plan
// with none made yet, and ?servers=off an account without the feature (no Servers in the nav).
const SERVERS_MODE = new URLSearchParams(window.location.search).get('servers')
const SERVERS_ON = SERVERS_MODE !== 'off'
const SERVERS_PLAN = SERVERS_ON && SERVERS_MODE !== 'none'
const SERVER_HANDLE = 'ada'
const SERVER_SSH = { host: 'ssh.run.beedazzle.app', port: 22, user: 'bd' }
const SERVER_SIZES: ServerSize[] = [{ id: 'small', label: 'Small', vcpus: 0.5, memory_gb: 1, disk_gb: 5 }]
const SERVER_MAX = 3
// How many can run at once.
const SERVER_RUNNING = 3
const SERVER_HOURS = 100
const SERVER_IDLE_MIN = 30
const SERVER_LIFETIME_H = 24

const BY_CLAUDE = { type: 'agent', name: 'Claude Code' }
const BY_CODEX = { type: 'agent', name: 'Codex' }
const BY_YOU = { type: 'web', name: 'dashboard' }
const BY_BEEDAZZLE = { type: 'system', name: 'BeeDazzle' }

const serverUrl = (name: string) => `https://${name}-${SERVER_HANDLE}.run.beedazzle.app`

let agentServers: Server[] =
  SERVERS_PLAN && SERVERS_MODE !== 'empty'
    ? [
        {
          id: 'srv_R3lay8xQ',
          name: 'relay',
          kind: 'keep',
          size: 'small',
          state: 'running',
          url: serverUrl('relay'),
          port: 8080,
          service: { command: 'node relay.mjs' },
          created_at: ago(5 * DAY + 2 * HOUR),
          started_at: ago(2 * HOUR + 14 * MIN),
          stopped_at: ago(2 * HOUR + 20 * MIN),
          last_active_at: ago(2 * MIN),
          idle_stop_at: ago(2 * MIN) + SERVER_IDLE_MIN * MIN,
          expires_at: null,
          stop_reason: null,
          error: null,
          hours: 21.4836,
          created_by: { type: 'agent', name: 'Claude Code' },
          keys: [
            { id: 'key_L4ptop2Q', name: 'laptop', fingerprint: 'SHA256:q8uV3m0Xc2Lr7Jt9pNw4ZkYb1HsAe6Df5GiOoTlRyUc', created_at: ago(4 * DAY), last_used_at: ago(2 * HOUR + 5 * MIN) },
            { id: 'key_Ph0ne7Wx', name: 'phone', fingerprint: 'SHA256:Zt4pW9xQe2Rk7Lm1Nv8Bc3Hy6Ja0Sd5Gf2Ku9Io4PlMw', created_at: ago(2 * DAY), last_used_at: null },
          ],
        },
        {
          id: 'srv_Scr4tch1',
          name: 'scratch',
          kind: 'ephemeral',
          size: 'small',
          state: 'running',
          url: null,
          port: null,
          service: null,
          created_at: ago(4 * HOUR),
          started_at: ago(4 * HOUR),
          stopped_at: null,
          last_active_at: ago(6 * MIN),
          idle_stop_at: ago(6 * MIN) + SERVER_IDLE_MIN * MIN,
          expires_at: ago(4 * HOUR) + SERVER_LIFETIME_H * HOUR,
          stop_reason: null,
          error: null,
          hours: 3.9517,
          created_by: { type: 'agent', name: 'Codex' },
          keys: [],
        },
        {
          id: 'srv_N0tesApi',
          name: 'notes-api',
          kind: 'keep',
          size: 'small',
          state: 'stopped',
          url: serverUrl('notes-api'),
          port: 3000,
          service: { command: 'npm start' },
          created_at: ago(9 * DAY),
          started_at: ago(3 * HOUR + 52 * MIN),
          stopped_at: ago(3 * HOUR),
          last_active_at: ago(3 * HOUR + SERVER_IDLE_MIN * MIN),
          idle_stop_at: null,
          expires_at: null,
          stop_reason: 'idle',
          error: null,
          hours: 12.0647,
          created_by: { type: 'agent', name: 'Claude Code' },
          keys: [{ id: 'key_W0rk5tat', name: 'laptop', fingerprint: 'SHA256:Hc5Rn1Tq8Vw3Xy6Za9Bd2Ef4Gh7Jk0Lm3Np6Qs9Tu2V', created_at: ago(8 * DAY), last_used_at: ago(26 * HOUR) }],
        },
      ]
    : []

// Hours this period by server, deleted ones included.
const serverHours = agentServers.map((s) => ({ id: s.id, name: s.name, hours: s.hours }))

const serverHistory = new Map<string, ServerEvent[]>(
  Object.entries({
    srv_R3lay8xQ: [
      [2 * MIN, 'server_exec', BY_CLAUDE, { command: 'curl -s localhost:8080/health', exit_code: 0 }],
      [2 * HOUR + 14 * MIN, 'server_started', BY_BEEDAZZLE, { via: 'https' }],
      [2 * HOUR + 20 * MIN, 'server_stopped', BY_BEEDAZZLE, { reason: 'idle' }],
      [2 * DAY, 'server_key_created', BY_YOU, { key: 'key_Ph0ne7Wx', fingerprint: 'SHA256:Zt4pW9xQe2Rk7Lm1Nv8Bc3Hy6Ja0Sd5Gf2Ku9Io4PlMw' }],
      [4 * DAY, 'server_key_created', BY_YOU, { key: 'key_L4ptop2Q', fingerprint: 'SHA256:q8uV3m0Xc2Lr7Jt9pNw4ZkYb1HsAe6Df5GiOoTlRyUc' }],
      [5 * DAY + 1 * HOUR, 'server_exposed', BY_CLAUDE, { port: 8080, url: serverUrl('relay') }],
      [5 * DAY + 1 * HOUR + 2 * MIN, 'server_service', BY_CLAUDE, { command: 'node relay.mjs' }],
      [5 * DAY + 1 * HOUR + 9 * MIN, 'server_exec', BY_CLAUDE, { command: 'node --test', exit_code: 0 }],
      [5 * DAY + 1 * HOUR + 14 * MIN, 'server_exec', BY_CLAUDE, { command: 'node --test', exit_code: 1 }],
      [5 * DAY + 1 * HOUR + 30 * MIN, 'server_exec', BY_CLAUDE, { command: 'npm install', exit_code: 0 }],
      [5 * DAY + 1 * HOUR + 40 * MIN, 'server_file', BY_CLAUDE, { path: '/srv/relay/relay.mjs', bytes: 4182 }],
      [5 * DAY + 2 * HOUR, 'server_started', BY_CLAUDE, { via: 'agent' }],
      [5 * DAY + 2 * HOUR, 'server_created', BY_CLAUDE, { kind: 'keep', size: 'small' }],
    ],
    srv_Scr4tch1: [
      [6 * MIN, 'server_exec', BY_CODEX, { command: 'python3 bench.py --rounds 20', exit_code: 0 }],
      [1 * HOUR, 'server_exec', BY_CODEX, { command: 'pip install -r requirements.txt', exit_code: 0 }],
      [1 * HOUR + 3 * MIN, 'server_file', BY_CODEX, { path: '/srv/bench/bench.py', bytes: 1630 }],
      [4 * HOUR, 'server_started', BY_CODEX, { via: 'agent' }],
      [4 * HOUR, 'server_created', BY_CODEX, { kind: 'ephemeral', size: 'small' }],
    ],
    srv_N0tesApi: [
      [3 * HOUR, 'server_stopped', BY_BEEDAZZLE, { reason: 'idle' }],
      [3 * HOUR + 52 * MIN, 'server_started', BY_BEEDAZZLE, { via: 'ssh' }],
      [8 * DAY, 'server_key_created', BY_YOU, { key: 'key_W0rk5tat', fingerprint: 'SHA256:Hc5Rn1Tq8Vw3Xy6Za9Bd2Ef4Gh7Jk0Lm3Np6Qs9Tu2V' }],
      [9 * DAY - 20 * MIN, 'server_exposed', BY_CLAUDE, { port: 3000, url: serverUrl('notes-api') }],
      [9 * DAY - 25 * MIN, 'server_service', BY_CLAUDE, { command: 'npm start' }],
      [9 * DAY, 'server_started', BY_CLAUDE, { via: 'agent' }],
      [9 * DAY, 'server_created', BY_CLAUDE, { kind: 'keep', size: 'small' }],
    ],
  } as Record<string, [number, string, ServerEvent['by'], Record<string, unknown>][]>).map(([id, rows]) => [id, rows.map(([age, action, by, detail]) => ({ at: ago(age), action, by, detail }))]),
)

function serverEvent(id: string, action: string, by: ServerEvent['by'], detail: Record<string, unknown> = {}) {
  serverHistory.set(id, [{ at: Date.now(), action, by, detail }, ...(serverHistory.get(id) ?? [])])
}

const findServer = (id: string) => agentServers.find((s) => s.id === decodeURIComponent(id))

function patchServer(id: string, patch: Partial<Server>): Server | undefined {
  agentServers = agentServers.map((s) => (s.id === id ? { ...s, ...patch } : s))
  return findServer(id)
}

const runningServers = () => agentServers.filter((s) => s.state === 'running' || s.state === 'starting').length
const tooManyRunning = () => fail(409, `${runningServers()} of your servers are running, as many as your plan runs at once. Stop one first.`, 'too_many_running')

const serverHoursUsed = () => Math.round(serverHours.reduce((n, s) => n + s.hours, 0) * 10_000) / 10_000

// The servers' lines in the account's activity log (kind "servers"), target = the server's name.
if (agentServers.length) {
  const [relay, scratch, notes] = agentServers
  const serverRows: Row[] = [
    [4 * HOUR, 'servers', 'server_created', WORK, A.codex, scratch.name, { server: scratch.id, kind: 'ephemeral' }],
    [2 * DAY, 'servers', 'server_key_created', HOME, A.web, relay.name, { server: relay.id, fingerprint: relay.keys[1].fingerprint }],
    [4 * DAY, 'servers', 'server_key_created', HOME, A.web, relay.name, { server: relay.id, fingerprint: relay.keys[0].fingerprint }],
    [5 * DAY + 1 * HOUR, 'servers', 'server_exposed', HOME, A.claude, relay.name, { server: relay.id, port: 8080, url: relay.url }],
    [5 * DAY + 2 * HOUR, 'servers', 'server_created', HOME, A.claude, relay.name, { server: relay.id, kind: 'keep' }],
  ]
  // notes-api is older than the demo account's log, apart from its key.
  serverRows.push([8 * DAY, 'servers', 'server_key_created', HOME, A.web, notes.name, { server: notes.id, fingerprint: notes.keys[0].fingerprint }])
  events = [
    ...events,
    ...serverRows.map(([age, kind, action, ip, actor, target, detail]) => ({ id: newId('evt'), at: ago(age), kind, action, ip, location: LOCATION[ip] ?? null, actor, target, detail: detail ?? {}, ok: true })),
  ].sort((a, b) => b.at - a.at)
}

/** Starting takes a moment, then it runs until it's idle for SERVER_IDLE_MIN. */
function bootServer(id: string, via: string, by: ServerEvent['by']) {
  window.setTimeout(() => {
    if (findServer(id)?.state !== 'starting') return
    const now = Date.now()
    patchServer(id, { state: 'running', last_active_at: now, idle_stop_at: now + SERVER_IDLE_MIN * MIN })
    serverEvent(id, 'server_started', by, { via })
  }, 1500)
}

/** A private key in OpenSSH's format, random apart from the format's own header. */
function demoPrivateKey(): string {
  const body = `b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW${randomBase62(330)}`
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`
}

function serversBody(): Servers {
  if (!SERVERS_ON) return { enabled: false, servers: [] }
  const d = new Date()
  const used = serverHoursUsed()
  return {
    enabled: true,
    plan: {
      allowed: SERVERS_PLAN,
      name: SERVERS_PLAN ? 'Pro' : 'Free',
      max: SERVERS_PLAN ? SERVER_MAX : 0,
      running: SERVERS_PLAN ? SERVER_RUNNING : 0,
      hours_per_month: SERVERS_PLAN ? SERVER_HOURS : 0,
      overage: false,
      sizes: SERVERS_PLAN ? SERVER_SIZES : [],
      kinds: SERVERS_PLAN ? ['keep', 'ephemeral'] : [],
      idle_minutes: SERVER_IDLE_MIN,
      ephemeral_hours: SERVER_LIFETIME_H,
    },
    usage: {
      hours: used,
      hours_left: SERVERS_PLAN ? Math.max(0, SERVER_HOURS - used) : 0,
      period_start: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1),
      period_end: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1),
      by_server: serverHours,
    },
    ssh: SERVER_SSH,
    servers: agentServers,
  }
}

// Paid plans (/pricing and /dashboard/plan). The numbers stand in for server/src/plans.js, which
// holds the real ones; pages show only what the API answers. ?plan=free|payg|plus|pro|past_due|cancelling
// picks the account (Plus by default): free never bought anything, payg bought credits but has no
// plan, past_due's last payment failed, cancelling ends at the end of the period. ?plan=off or
// ?billing=off is a server without Stripe: the plans call answers `available: false` and the rest 404.
// Checkout and the portal come back to /dashboard/plan; after a checkout what was bought shows up a
// few seconds later, the way the webhook brings it. ?prices=mixed gives the plans markups of their own
// (the price table then has a column per plan instead of one "Paid credits").
const BILLING_Q = new URLSearchParams(window.location.search)
const BILLING_OFF = BILLING_Q.get('plan') === 'off' || BILLING_Q.get('billing') === 'off'
const MIXED = BILLING_Q.get('prices') === 'mixed'
const PAYG = { id: 'payg' as const, name: 'Pay as you go', markup: 0.3 }
const PACKS = [
  { id: 'credits_10', usd: 10 },
  { id: 'credits_25', usd: 25 },
  { id: 'credits_50', usd: 50 },
]
const PLANS: NonNullable<BillingPlans['plans']> = [
  { id: 'plus', name: 'Plus', blurb: 'Every BeeDazzle AI model, with credits every month.', monthly_usd: 15, ai_usd: 15, markup: MIXED ? 0.25 : 0.3, servers: null },
  {
    id: 'pro',
    name: 'Pro',
    blurb: 'More AI every month, and servers for your agents.',
    monthly_usd: 40,
    ai_usd: 40,
    markup: MIXED ? 0.2 : 0.3,
    servers: { max: 2, hours_per_month: 100, storage_gb: 10, extra_hour_usd: 0.03, sizes: [{ id: 'small', label: 'Small', vcpus: 0.5, memory_gb: 1 }] },
  },
]
const FREE_ACCOUNTS = 100
const CHECKOUT_KEY = 'ta:mock:checkout'
/** About what one change takes, for the examples on /pricing. */
const TYPICAL_CHANGE = { input_tokens: 70_000, output_tokens: 3_500 }
/** Bedrock's price times (1 + markup), to a hundredth of a cent, as the server rounds it. */
const markedUp = (n: number, markup: number) => Math.round(n * (1 + markup) * 10_000) / 10_000
/** What a typical change costs at a model's price times (1 + markup), to the tenth of a cent. */
const typicalChange = (p: { input: number; output: number }, markup: number) =>
  Math.round(((TYPICAL_CHANGE.input_tokens * p.input + TYPICAL_CHANGE.output_tokens * p.output) * (1 + markup)) / 1e6 * 1000) / 1000

function billingPlans(): BillingPlans {
  const free = { usd: AI_GRANT, accounts: FREE_ACCOUNTS, spots_left: CREDITS === 'gone' ? 0 : 37 }
  if (BILLING_OFF) return { available: false, currency: 'usd', free }
  const ways = [PAYG, ...PLANS]
  return {
    available: true,
    currency: 'usd',
    free,
    payg: PAYG,
    packs: PACKS,
    plans: PLANS,
    typical_change: TYPICAL_CHANGE,
    models: AI_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      provider: m.provider,
      price: { input: m.price.input, output: m.price.output },
      paid: Object.fromEntries(ways.map((w) => [w.id, { input: markedUp(m.price.input, w.markup), output: markedUp(m.price.output, w.markup) }])),
      typical_change_usd: typicalChange(m.price, PAYG.markup),
      typical_change_free_usd: typicalChange(m.price, 0),
    })),
    prices_as_of: '2026-12-17',
  }
}

type MockAccount = 'free' | 'payg' | 'plus' | 'pro' | 'past_due' | 'cancelling'
type Bought = { plan: string } | { pack: string }

// After a demo checkout: what was bought and the account it was bought from, until it "arrives".
const pendingCheckout = ((): { item: Bought; from: MockAccount } | null => {
  try {
    const saved = sessionStorage.getItem(CHECKOUT_KEY)
    if (BILLING_Q.get('checkout') !== 'done') sessionStorage.removeItem(CHECKOUT_KEY)
    return BILLING_Q.get('checkout') === 'done' && saved ? JSON.parse(saved) : null
  } catch {
    return null
  }
})()
const BILLING_ACCOUNT: MockAccount = pendingCheckout?.from ?? ((['free', 'payg', 'plus', 'pro', 'past_due', 'cancelling'] as const).find((a) => a === BILLING_Q.get('plan')) ?? 'plus')
const arrivesAt = NOW + 4000

let billing: Billing | null = BILLING_OFF ? null : billingFor(BILLING_ACCOUNT)

function billingFor(account: MockAccount): Billing {
  const day = (n: number) => NOW - n * DAY
  // Periods start on a day 12 days ago and run for 30 days.
  const start = Math.floor(day(12) / DAY) * DAY
  const end = start + 30 * DAY
  const invoiceUrl = (id: string) => `https://example.com/invoices/${id}`
  const usedUp = { granted: true, usd: AI_GRANT, used_usd: AI_GRANT, left_usd: 0 }
  if (account === 'free') {
    const left = Math.max(0, AI_GRANT - 2.58)
    return {
      plan: { id: 'free', name: 'Free', status: null, monthly_usd: null, markup: PAYG.markup, cancel_at_period_end: false, period_start: null, period_end: null, servers: null },
      monthly: null,
      prepaid: { left_usd: 0, bought_usd: 0 },
      free: { granted: true, usd: AI_GRANT, used_usd: 2.58, left_usd: left },
      left_usd: left,
      payment_problem: false,
      can_manage: false,
      extra_server_hours: null,
      purchases: [],
      invoices: [],
    }
  }
  if (account === 'payg') {
    return {
      plan: { id: 'payg', name: PAYG.name, status: null, monthly_usd: null, markup: PAYG.markup, cancel_at_period_end: false, period_start: null, period_end: null, servers: null },
      monthly: null,
      prepaid: { left_usd: 18.64, bought_usd: 25 },
      free: usedUp,
      left_usd: 18.64,
      payment_problem: false,
      can_manage: true,
      extra_server_hours: null,
      purchases: [{ id: 'crd_0001k3x9', at: day(9), pack: 'credits_25', usd: 25, credit_usd: 25, refunded_usd: 0 }],
      invoices: [{ id: 'in_0001p7q2', at: day(9), number: 'E6F2A1C0-0001', usd: 25, status: 'paid', kind: 'credits', url: invoiceUrl('in_0001p7q2') }],
    }
  }
  const p = PLANS.find((x) => x.id === (account === 'pro' ? 'pro' : 'plus'))!
  const active = account !== 'past_due'
  const used = p.id === 'pro' ? 18.4 : 7.62
  // Pro's servers ran 12 hours past the included ones this month, paid from the prepaid credits.
  const extra = p.servers ? { hours: 12, usd: 12 * p.servers.extra_hour_usd } : null
  const prepaid = { left_usd: 10 - (extra?.usd ?? 0), bought_usd: 10 }
  const monthly = active ? { usd: p.ai_usd, used_usd: used, reserved_usd: 0, left_usd: p.ai_usd - used, period_start: start, resets_at: end } : null
  return {
    plan: {
      id: p.id,
      name: p.name,
      status: active ? 'active' : 'past_due',
      monthly_usd: p.monthly_usd,
      markup: p.markup,
      cancel_at_period_end: account === 'cancelling',
      period_start: start,
      period_end: end,
      servers: p.servers,
    },
    monthly,
    prepaid,
    free: usedUp,
    left_usd: (monthly?.left_usd ?? 0) + prepaid.left_usd,
    payment_problem: !active,
    can_manage: true,
    extra_server_hours: extra,
    purchases: [{ id: 'crd_0002m4w1', at: day(47), pack: 'credits_10', usd: 10, credit_usd: 10, refunded_usd: 0 }],
    invoices: [
      { id: 'in_0004r8s3', at: start, number: 'E6F2A1C0-0004', usd: p.monthly_usd, status: active ? 'paid' : 'open', kind: 'plan', url: invoiceUrl('in_0004r8s3') },
      { id: 'in_0003n2v6', at: start - 30 * DAY, number: 'E6F2A1C0-0003', usd: p.monthly_usd, status: 'paid', kind: 'plan', url: invoiceUrl('in_0003n2v6') },
      { id: 'in_0002h5j8', at: day(47), number: 'E6F2A1C0-0002', usd: 10, status: 'paid', kind: 'credits', url: invoiceUrl('in_0002h5j8') },
    ],
  }
}

/** What a demo checkout brings once "Stripe's webhook" arrives: the plan, or the credits on top. */
function afterCheckout(b: Billing, item: Bought): Billing {
  const at = Date.now()
  const id = newId('in')
  if ('plan' in item) {
    const p = PLANS.find((x) => x.id === item.plan)!
    const monthly = { usd: p.ai_usd, used_usd: 0, reserved_usd: 0, left_usd: p.ai_usd, period_start: at, resets_at: at + 30 * DAY }
    return {
      ...b,
      plan: { id: p.id, name: p.name, status: 'active', monthly_usd: p.monthly_usd, markup: p.markup, cancel_at_period_end: false, period_start: at, period_end: at + 30 * DAY, servers: p.servers },
      monthly,
      left_usd: b.free.left_usd + monthly.left_usd + b.prepaid.left_usd,
      can_manage: true,
      extra_server_hours: p.servers ? { hours: 0, usd: 0 } : null,
      invoices: [{ id, at, number: 'E6F2A1C0-0005', usd: p.monthly_usd, status: 'paid', kind: 'plan', url: `https://example.com/invoices/${id}` }, ...b.invoices],
    }
  }
  const pack = PACKS.find((x) => x.id === item.pack)!
  return {
    ...b,
    plan: b.plan.id === 'free' ? { ...b.plan, id: 'payg', name: PAYG.name } : b.plan,
    prepaid: { left_usd: b.prepaid.left_usd + pack.usd, bought_usd: b.prepaid.bought_usd + pack.usd },
    left_usd: b.left_usd + pack.usd,
    can_manage: true,
    purchases: [{ id: newId('crd'), at, pack: pack.id, usd: pack.usd, credit_usd: pack.usd, refunded_usd: 0 }, ...b.purchases],
    invoices: [{ id, at, number: 'E6F2A1C0-0005', usd: pack.usd, status: 'paid', kind: 'credits', url: `https://example.com/invoices/${id}` }, ...b.invoices],
  }
}

let checkoutArrived = false

function currentBilling(): Billing | null {
  if (billing && pendingCheckout && !checkoutArrived && Date.now() >= arrivesAt) {
    checkoutArrived = true
    billing = afterCheckout(billing, pendingCheckout.item)
    try {
      sessionStorage.removeItem(CHECKOUT_KEY)
    } catch {
      /* nothing kept */
    }
  }
  return billing
}

/** GET /api/ai/balance's `paid`: null while paid plans are off. */
function billingPaid(): AiBalance['paid'] {
  const b = currentBilling()
  return b ? { plan: b.plan.id, plan_name: b.plan.name, monthly_left_usd: b.monthly?.left_usd ?? null, prepaid_left_usd: b.prepaid.left_usd, left_usd: b.left_usd } : null
}

// Responses
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
const ok = (body: unknown = { ok: true }) => json(200, body)
const fail = (status: number, error: string, code: string) => json(status, { error, code })
const signedOut = () => fail(401, 'You are signed out.', 'signed_out')
const billingUnavailable = () => fail(404, 'Paid plans are coming soon.', 'billing_unavailable')

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

type Body = Record<string, unknown> | undefined
type Handler = (m: RegExpMatchArray, body: Body, q: URLSearchParams) => Response
type Route = [method: string, pattern: RegExp, handler: Handler, open?: boolean]

const routes: Route[] = [
  ['GET', /^\/api\/auth\/providers$/, () => ok({ google: true }), true],
  [
    'POST',
    /^\/api\/auth\/start$/,
    (_m, b) => {
      const email = String(b?.email ?? '')
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Enter a valid email address.', 'invalid_email')
      return ok()
    },
    true,
  ],
  [
    'POST',
    /^\/api\/auth\/verify$/,
    (_m, b) => {
      if (typeof b?.token === 'string') {
        if (b.token === 'expired') return fail(400, 'This sign-in link has expired.', 'expired')
        setSignedIn(true)
        return ok({ user })
      }
      const code = String(b?.code ?? '')
      if (!/^\d{6}$/.test(code) || code === '000000') return fail(400, 'That code is not right.', 'invalid_code')
      setSignedIn(true)
      return ok({ user })
    },
    true,
  ],
  [
    'POST',
    /^\/api\/auth\/signout$/,
    () => {
      setSignedIn(false)
      return ok()
    },
    true,
  ],
  ['GET', /^\/api\/me$/, () => ok({ user, settings, servers: SERVERS_ON } satisfies Me)],
  [
    'PATCH',
    /^\/api\/settings$/,
    (_m, b) => {
      settings = {
        alert_new_ip: typeof b?.alert_new_ip === 'boolean' ? b.alert_new_ip : settings.alert_new_ip,
        alert_new_browser: typeof b?.alert_new_browser === 'boolean' ? b.alert_new_browser : settings.alert_new_browser,
        share_analytics: typeof b?.share_analytics === 'boolean' ? b.share_analytics : settings.share_analytics,
      }
      record('security', 'settings_updated', null, { ...settings })
      return ok({ settings })
    },
  ],
  ['GET', /^\/api\/sites$/, () => ok({ sites: sites() })],
  [
    'GET',
    /^\/api\/mods\/([^/]+)$/,
    (m) => {
      const mod = mods.find((x) => x.id === decodeURIComponent(m[1]))
      if (!mod) return fail(404, 'That mod no longer exists.', 'not_found')
      const { domain: _domain, ...rest } = mod
      void _domain
      return ok({ mod: rest })
    },
  ],
  [
    'GET',
    /^\/api\/activity$/,
    (_m, _b, q) => {
      const before = Number(q.get('before')) || Infinity
      const limit = Math.min(Number(q.get('limit')) || 50, 200)
      const kind = q.get('kind')
      const matching = events.filter((e) => e.at < before && (!kind || e.kind === kind))
      const page = matching.slice(0, limit)
      const more = matching.length > limit
      return ok({
        events: page,
        next_before: more ? page[page.length - 1].at : null,
      })
    },
  ],
  ['GET', /^\/api\/ips$/, () => ok({ ips: ips() })],
  [
    'POST',
    /^\/api\/ips\/trust$/,
    (_m, b) => {
      const ip = String(b?.ip ?? '')
      if (!ips().some((x) => x.ip === ip)) return fail(404, 'That IP is not in your activity.', 'not_found')
      trusted.add(ip)
      record('security', 'ip_trusted', ip)
      return ok()
    },
  ],
  ['GET', /^\/api\/sessions$/, () => ok({ sessions })],
  [
    'DELETE',
    /^\/api\/sessions\/([^/]+)$/,
    (m) => {
      const s = sessions.find((x) => x.id === decodeURIComponent(m[1]))
      if (!s) return fail(404, 'That session has already ended.', 'not_found')
      if (s.current) return fail(400, 'Use Sign out to end this session.', 'current_session')
      sessions = sessions.filter((x) => x !== s)
      record('security', 'session_revoked', null, { session: s.id })
      return ok()
    },
  ],
  [
    'POST',
    /^\/api\/sessions\/revoke-others$/,
    () => {
      sessions = sessions.filter((x) => x.current)
      record('security', 'sessions_revoked', null)
      return ok()
    },
  ],
  ['GET', /^\/api\/stats$/, () => ok(stats())],
  [
    'GET',
    /^\/api\/setup$/,
    () => {
      const live = browsers.find((b) => b.connected) ?? null
      const used = FRESH ? (freshTokenAt && Date.now() - freshTokenAt > 4000 ? tokens[0] : null) : (tokens.find((t) => t.last_used_at) ?? null)
      const mods = FRESH ? 0 : sites().reduce((n, s) => n + s.mods.length, 0)
      const extension = FRESH_INSTALL
        ? { linked: false, connected: false, user_scripts: null, browser: null }
        : {
            linked: browsers.length > 0,
            connected: !!live,
            user_scripts: live ? (live.user_scripts ?? null) : null,
            browser:
              (live ?? browsers[0])
                ? {
                    id: (live ?? browsers[0]).id,
                    name: (live ?? browsers[0]).name,
                  }
                : null,
          }
      const agent = {
        tokens: tokens.length,
        used: !!used,
        name: used?.name ?? null,
        last_used_at: used ? (used.last_used_at ?? Date.now()) : null,
      }
      return ok({
        extension,
        agent,
        app: FRESH_APP ? { linked: true, name: 'BeeDazzle on Linux' } : { linked: !FRESH && desktops.length > 0, name: FRESH ? null : (desktops[0]?.name ?? null) },
        mods,
        done: extension.linked && agent.used && mods > 0,
      } satisfies SetupState)
    },
  ],
  ['GET', /^\/api\/browsers$/, () => ok({ browsers })],
  [
    'DELETE',
    /^\/api\/browsers\/([^/]+)$/,
    (m) => {
      const b = browsers.find((x) => x.id === decodeURIComponent(m[1]))
      if (!b) return fail(404, 'That browser is already unlinked.', 'not_found')
      browsers = browsers.filter((x) => x !== b)
      record('browser', 'browser_unlinked', b.name)
      return ok()
    },
  ],
  ['GET', /^\/api\/desktops$/, () => ok({ desktops, dictation: { day: new Date().toISOString().slice(0, 10), seconds: desktops.length ? 14 * 60 : 0, streams: desktops.length ? 9 : 0, limit_seconds: 120 * 60 } })],
  [
    'DELETE',
    /^\/api\/desktops\/([^/]+)$/,
    (m) => {
      const d = desktops.find((x) => x.id === decodeURIComponent(m[1]))
      if (!d) return fail(404, 'That sign-in is already unlinked.', 'not_found')
      desktops = desktops.filter((x) => x !== d)
      record('security', 'desktop_unlinked', d.name)
      return ok()
    },
  ],
  ['GET', /^\/api\/tokens$/, () => ok({ tokens })],
  [
    'POST',
    /^\/api\/tokens$/,
    (_m, b) => {
      const name = String(b?.name ?? '').trim()
      if (!name) return fail(400, 'Give the token a name.', 'invalid_name')
      const scopes = Array.isArray(b?.scopes) ? (b.scopes as Scope[]).filter((s) => SCOPES.includes(s)) : [...SCOPES]
      if (!scopes.length) return fail(400, 'Pick at least one scope.', 'invalid_scopes')
      const secret = `bd_agent_${randomBase62(40)}`
      const token: Token = {
        id: newId('tok'),
        name: name.slice(0, 60),
        prefix: secret.slice(0, 13),
        kind: 'agent',
        client: null,
        scopes,
        created_at: Date.now(),
        last_used_at: null,
        last_ip: null,
        expires_at: null,
      }
      tokens = [token, ...tokens]
      if (FRESH) freshTokenAt = Date.now()
      record('security', 'token_created', token.name, { scopes })
      return ok({
        token,
        secret,
        setup: setupFor(secret),
      } satisfies CreatedToken)
    },
  ],
  [
    'DELETE',
    /^\/api\/tokens\/([^/]+)$/,
    (m) => {
      const t = tokens.find((x) => x.id === decodeURIComponent(m[1]))
      if (!t) return fail(404, 'That token is already revoked.', 'not_found')
      tokens = tokens.filter((x) => x !== t)
      record('security', 'token_revoked', t.name)
      return ok()
    },
  ],
  [
    'DELETE',
    /^\/api\/account$/,
    (_m, b) => {
      if (String(b?.confirm ?? '').trim().toLowerCase() !== user.email) return fail(400, 'Type your account email to confirm.', 'confirm_email')
      setSignedIn(false)
      return ok()
    },
  ],
  [
    'POST',
    /^\/api\/panic$/,
    () => {
      const n = tokens.length
      const nb = browsers.length
      tokens = []
      browsers = []
      desktops = []
      record('security', 'panic', null, { tokens: n, browsers: nb })
      return ok()
    },
  ],
  ['GET', /^\/api\/ai\/balance$/, () => ok(aiBalance())],
  ['GET', /^\/api\/ai\/usage$/, (_m, _b, q) => ok(aiUsage(Math.min(Math.max(Number(q.get('days')) || 30, 1), 90)))],
  ['GET', /^\/api\/ai\/chats$/, (_m, _b, q) => ok(aiChatPage(q.get('cursor'), Number(q.get('limit'))))],
  [
    'GET',
    /^\/api\/ai\/chats\/([^/]+)$/,
    (m) => {
      const chat = aiChats.find((c) => c.id === decodeURIComponent(m[1]))
      if (!chat) return fail(404, 'No such chat.', 'not_found')
      return ok({ chat, requests: aiRequests.filter((r) => r.chat_id === chat.id).toReversed() } satisfies AiChatDetail)
    },
  ],
  [
    'DELETE',
    /^\/api\/ai\/chats\/([^/]+)$/,
    (m) => {
      const chat = aiChats.find((c) => c.id === decodeURIComponent(m[1]))
      if (!chat) return fail(404, 'No such chat.', 'not_found')
      aiChats = aiChats.filter((c) => c !== chat)
      forgetChats(new Set([chat.id]))
      record('security', 'ai_chat_deleted', null, { requests: chat.requests })
      return ok()
    },
  ],
  [
    'DELETE',
    /^\/api\/ai\/chats$/,
    () => {
      const deleted = aiChats.length
      forgetChats(new Set(aiChats.map((c) => c.id)))
      aiChats = []
      record('security', 'ai_chats_deleted', null, { count: deleted })
      return ok({ ok: true, deleted })
    },
  ],
  [
    'POST',
    /^\/api\/ai\/keys$/,
    (_m, b) => {
      const provider = String(b?.provider ?? '') as AiProvider
      const p = Object.hasOwn(AI_PROVIDERS, provider) ? AI_PROVIDERS[provider] : null
      if (!p) return fail(400, 'Pick Anthropic or OpenAI.', 'bad_provider')
      const key = String(b?.key ?? '').trim()
      if (!p.pattern.test(key)) return fail(400, `That doesn't look like an ${p.name} key. They start with ${p.starts}.`, 'bad_key')
      if (/bad/i.test(key)) return fail(400, `${p.name} didn't accept that key.`, 'bad_key')
      aiKeys = { ...aiKeys, [provider]: { last4: key.slice(-4), added_at: Date.now() } }
      return ok({ keys: aiKeys })
    },
  ],
  [
    'DELETE',
    /^\/api\/ai\/keys\/([^/]+)$/,
    (m) => {
      const provider = decodeURIComponent(m[1]) as AiProvider
      if (!Object.hasOwn(AI_PROVIDERS, provider) || !aiKeys[provider]) return fail(404, 'No such key.', 'not_found')
      aiKeys = { ...aiKeys, [provider]: null }
      return ok({ keys: aiKeys })
    },
  ],
  ['GET', /^\/api\/servers$/, () => ok(serversBody())],
  [
    'POST',
    /^\/api\/servers$/,
    (_m, b) => {
      if (!SERVERS_PLAN) return fail(403, 'Your plan doesn’t include servers.', 'plan_no_servers')
      const name = String(b?.name ?? '').trim()
      if (!/^[a-z][a-z0-9-]{0,23}$/.test(name)) return fail(400, 'Use 1 to 24 lower-case letters, digits and dashes, starting with a letter.', 'bad_name')
      if (agentServers.some((s) => s.name === name)) return fail(409, `You already have a server called “${name}”.`, 'name_taken')
      if (agentServers.length >= SERVER_MAX) return fail(409, `Your plan has room for ${SERVER_MAX} servers. Delete one to make another.`, 'too_many_servers')
      if (serverHoursUsed() >= SERVER_HOURS) return fail(402, 'Your server hours for this month are used up.', 'out_of_hours')
      if (runningServers() >= SERVER_RUNNING) return tooManyRunning()
      const kind = b?.kind === 'ephemeral' ? 'ephemeral' : 'keep'
      const now = Date.now()
      const server: Server = {
        id: newId('srv'),
        name,
        kind,
        size: SERVER_SIZES.some((z) => z.id === b?.size) ? String(b?.size) : SERVER_SIZES[0].id,
        state: 'starting',
        url: null,
        port: null,
        service: null,
        created_at: now,
        started_at: now,
        stopped_at: null,
        last_active_at: now,
        idle_stop_at: null,
        expires_at: kind === 'ephemeral' ? now + SERVER_LIFETIME_H * HOUR : null,
        stop_reason: null,
        error: null,
        hours: 0,
        created_by: { type: 'web', name: BY_YOU.name },
        keys: [],
      }
      agentServers = [...agentServers, server]
      serverHours.push({ id: server.id, name, hours: 0 })
      serverEvent(server.id, 'server_created', BY_YOU, { kind, size: server.size })
      record('servers', 'server_created', name, { server: server.id, kind })
      bootServer(server.id, 'you', BY_YOU)
      return ok({ server })
    },
  ],
  [
    'POST',
    /^\/api\/servers\/([^/]+)\/start$/,
    (m) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      if (s.state === 'running' || s.state === 'starting') return ok({ server: s })
      if (s.state !== 'stopped' && s.state !== 'failed') return fail(409, 'Wait until it has stopped, then start it again.', 'busy')
      if (serverHoursUsed() >= SERVER_HOURS) return fail(402, 'Your server hours for this month are used up.', 'out_of_hours')
      if (runningServers() >= SERVER_RUNNING) return tooManyRunning()
      const server = patchServer(s.id, { state: 'starting', started_at: Date.now(), stop_reason: null, error: null })
      bootServer(s.id, 'you', BY_YOU)
      return ok({ server })
    },
  ],
  [
    'POST',
    /^\/api\/servers\/([^/]+)\/stop$/,
    (m) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      if (s.state === 'stopped' || s.state === 'stopping') return ok({ server: s })
      if (s.state !== 'running' && s.state !== 'starting') return fail(409, 'It isn’t running.', 'busy')
      const server = patchServer(s.id, { state: 'stopping', idle_stop_at: null })
      window.setTimeout(() => {
        if (findServer(s.id)?.state !== 'stopping') return
        patchServer(s.id, { state: 'stopped', stopped_at: Date.now(), stop_reason: 'you' })
        serverEvent(s.id, 'server_stopped', BY_YOU, { reason: 'you' })
      }, 1200)
      return ok({ server })
    },
  ],
  [
    'DELETE',
    /^\/api\/servers\/([^/]+)$/,
    (m) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      patchServer(s.id, { state: 'deleting', idle_stop_at: null })
      record('servers', 'server_deleted', s.name, { server: s.id })
      window.setTimeout(() => {
        agentServers = agentServers.filter((x) => x.id !== s.id)
        serverHistory.delete(s.id)
      }, 1500)
      return ok()
    },
  ],
  [
    'POST',
    /^\/api\/servers\/([^/]+)\/keys$/,
    (m, b) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      const name = String(b?.name ?? '').trim().slice(0, 40) || 'Dashboard'
      const key = { id: newId('key'), name, fingerprint: `SHA256:${randomBase62(43)}`, created_at: Date.now(), last_used_at: null }
      patchServer(s.id, { keys: [...s.keys, key] })
      serverEvent(s.id, 'server_key_created', BY_YOU, { key: key.id, fingerprint: key.fingerprint })
      record('servers', 'server_key_created', s.name, { server: s.id, fingerprint: key.fingerprint })
      return ok({
        key: { id: key.id, fingerprint: key.fingerprint, private_key: demoPrivateKey(), public_key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${randomBase62(43)} ${name}` },
        ssh: { ...SERVER_SSH, command: `ssh -i ~/.ssh/${s.name}-key -p ${SERVER_SSH.port} ${SERVER_SSH.user}@${SERVER_SSH.host}` },
      } satisfies CreatedServerKey)
    },
  ],
  [
    'DELETE',
    /^\/api\/servers\/([^/]+)\/keys\/([^/]+)$/,
    (m) => {
      const s = findServer(m[1])
      const key = s?.keys.find((k) => k.id === decodeURIComponent(m[2]))
      if (!s || !key) return fail(404, 'That key is already revoked.', 'not_found')
      const server = patchServer(s.id, { keys: s.keys.filter((k) => k !== key) })
      serverEvent(s.id, 'server_key_revoked', BY_YOU, { key: key.id, fingerprint: key.fingerprint })
      record('servers', 'server_key_revoked', s.name, { server: s.id, fingerprint: key.fingerprint })
      return ok({ server })
    },
  ],
  [
    'POST',
    /^\/api\/servers\/([^/]+)\/expose$/,
    (m, b) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      const port = typeof b?.port === 'number' ? b.port : null
      const server = patchServer(s.id, { port, url: port ? serverUrl(s.name) : null })
      serverEvent(s.id, 'server_exposed', BY_YOU, { port, url: server?.url ?? null })
      record('servers', 'server_exposed', s.name, { server: s.id, port, url: server?.url ?? null })
      return ok({ server })
    },
  ],
  [
    'GET',
    /^\/api\/servers\/([^/]+)\/events$/,
    (m) => {
      const s = findServer(m[1])
      if (!s) return fail(404, 'That server no longer exists.', 'not_found')
      return ok({ events: serverHistory.get(s.id) ?? [] })
    },
  ],
  ['GET', /^\/api\/billing\/plans$/, () => ok(billingPlans()), true],
  [
    'GET',
    /^\/api\/billing$/,
    () => {
      const b = currentBilling()
      return b ? ok(b) : billingUnavailable()
    },
  ],
  [
    'POST',
    /^\/api\/billing\/checkout$/,
    (_m, body) => {
      const b = currentBilling()
      if (!b) return billingUnavailable()
      const plan = typeof body?.plan === 'string' ? body.plan : null
      const pack = typeof body?.pack === 'string' ? body.pack : null
      if (plan !== null) {
        if (!PLANS.some((p) => p.id === plan)) return fail(400, 'There is no such plan.', 'bad_plan')
        if (b.plan.id === 'plus' || b.plan.id === 'pro') return fail(409, 'You already have a plan. Change it from the Plan page.', 'already_subscribed')
      } else if (!PACKS.some((p) => p.id === pack)) {
        return fail(400, 'There is no such credits pack.', 'bad_pack')
      }
      try {
        sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ item: plan !== null ? { plan } : { pack }, from: BILLING_ACCOUNT }))
      } catch {
        /* storage off: the demo comes back to the same account */
      }
      // Stripe's Checkout page would come first; the demo goes straight to where Stripe sends you back.
      return ok({ url: '/dashboard/plan?checkout=done' })
    },
  ],
  [
    'POST',
    /^\/api\/billing\/portal$/,
    () => {
      const b = currentBilling()
      if (!b) return billingUnavailable()
      if (!b.can_manage) return fail(409, 'Buy a plan or credits first.', 'no_customer')
      // Stripe's portal comes back to the Plan page; the demo keeps the same account.
      const plan = BILLING_Q.get('plan')
      return ok({ url: `/dashboard/plan${plan ? `?plan=${encodeURIComponent(plan)}` : ''}` })
    },
  ],
  [
    'GET',
    /^\/api\/device\/([^/]+)$/,
    (m) => {
      const code = decodeURIComponent(m[1]).toUpperCase()
      if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) || code.startsWith('ZZZZ') || usedDeviceCodes.has(code)) {
        return fail(404, 'This link code has expired or was already used.', 'not_found')
      }
      const desktop = code.startsWith('DESK')
      return ok({
        user_code: code,
        client: desktop ? 'desktop' : 'browser',
        name: desktop ? 'BeeDazzle extension in Chrome on Linux' : 'Chrome on Linux',
        browser_name: desktop ? 'BeeDazzle extension in Chrome on Linux' : 'Chrome on Linux',
        created_at: ago(70 * 1000),
        expires_at: NOW + 14 * MIN,
        ip: WORK,
      })
    },
  ],
  [
    'POST',
    /^\/api\/device\/(approve|deny)$/,
    (m, b) => {
      const code = String(b?.user_code ?? '').toUpperCase()
      if (!code || usedDeviceCodes.has(code) || code.startsWith('ZZZZ')) return fail(404, 'This link code has expired or was already used.', 'not_found')
      usedDeviceCodes.add(code)
      if (code.startsWith('DESK')) {
        const name = 'BeeDazzle extension in Chrome on Linux'
        if (m[1] === 'approve') desktops = [{ id: newId('dsk'), name, user_agent: UA_LINUX, dictating: false, last_ip: WORK, last_used_at: Date.now(), created_at: Date.now() }, ...desktops]
        record('security', m[1] === 'approve' ? 'desktop_linked' : 'desktop_link_denied', name, { from_ip: WORK })
        return ok()
      }
      if (m[1] === 'approve') {
        const id = newId('brw')
        browsers = [
          {
            id,
            name: 'Chrome on Linux',
            user_agent: UA_LINUX,
            connected: true,
            last_ip: WORK,
            last_seen_at: Date.now(),
            created_at: Date.now(),
          },
          ...browsers,
        ]
        record('browser', 'browser_linked', 'Chrome on Linux', {
          browser_ip: WORK,
        })
      } else {
        record('browser', 'link_denied', 'Chrome on Linux', {
          browser_ip: WORK,
        })
      }
      return ok()
    },
  ],
  [
    'GET',
    /^\/api\/oauth\/request\/([^/]+)$/,
    (m) => {
      const id = decodeURIComponent(m[1])
      if (handledOAuth.has(id) || id === 'expired') return fail(404, 'This request has expired. Start again from the app you were connecting.', 'not_found')
      const chatgpt = /chatgpt/i.test(id)
      return ok({
        id,
        client: chatgpt
          ? { id: 'cli_Gp7Qm2', name: 'ChatGPT', redirect_host: 'chatgpt.com' }
          : { id: 'cli_Cl4Rn8', name: 'Claude', redirect_host: 'claude.ai' },
        scopes: ['read', 'act', 'mods', 'network'],
      })
    },
  ],
  [
    'POST',
    /^\/api\/oauth\/(approve|deny)$/,
    (m, b) => {
      const id = String(b?.id ?? '')
      if (!id || handledOAuth.has(id)) return fail(404, 'This request has expired. Start again from the app you were connecting.', 'not_found')
      handledOAuth.add(id)
      const name = /chatgpt/i.test(id) ? 'ChatGPT' : 'Claude'
      if (m[1] === 'approve') {
        tokens = [
          {
            id: newId('tok'),
            name,
            prefix: `bd_oauth_${randomBase62(4)}`,
            kind: 'oauth',
            client: name,
            scopes: ['read', 'act', 'mods', 'network'],
            created_at: Date.now(),
            last_used_at: null,
            last_ip: null,
            expires_at: Date.now() + 30 * DAY,
          },
          ...tokens,
        ]
        record('security', 'oauth_authorized', name, { client: name })
      } else {
        record('security', 'oauth_denied', name, { client: name })
      }
      // A real client callback would leave the site; the mock comes back to the dashboard.
      return ok({ redirect: `${window.location.origin}/dashboard/security` })
    },
  ],
]

/** Answers one API call the way the server would, after a short, slightly random delay. */
export async function mockFetch(method: string, path: string, body: unknown): Promise<Response> {
  const url = new URL(path, window.location.origin)
  await wait(140 + Math.random() * 220)
  if (url.pathname.startsWith('/api/hub/')) return (await import('./mock-hub')).hubFetch(method, url, body, signedIn())
  for (const [m, pattern, handler, open] of routes) {
    if (m !== method) continue
    const match = url.pathname.match(pattern)
    if (!match) continue
    if (!open && !signedIn()) return signedOut()
    return handler(match, body as Body, url.searchParams)
  }
  return fail(404, 'Not found.', 'not_found')
}
