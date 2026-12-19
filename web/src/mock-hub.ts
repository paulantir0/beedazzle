// In-browser stand-in for the mod hub API (/api/hub/*, hub/api.ts) in the demo build (VITE_MOCK=1).
// mock.ts hands every /api/hub/ call here. Fictional people and code only; state lives in memory and
// resets on reload. The signed-in demo user is @demo (the site's admin in the demo, so
// /dashboard/hub-reports has something to show). Handy inputs: /mods/new?draft=dft_demo (a site mod
// from the extension), ?draft=dft_update (a new version of @demo/hn-big-text), ?draft=dft_app (an
// app mod from the BeeDazzle app), ?mod=mod_wp3wide (a dashboard mod already shared as @demo/wiki-wide).

import type { Comment, Draft, Files, HubKind, Repo, Report, Suggestion, SuggestionStatus, Version } from './hub/api'
import { filesSha, LICENSES } from './hub/api'

const NOW = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ago = (ms: number) => NOW - ms
const days = (d: number) => ago(d * DAY)
const PAGE = 12
const ORIGIN = 'https://beedazzle.app'

// People. Keys never change; the demo user can change their handle (PATCH me).
const users: Record<string, { handle: string; joined_at: number }> = {
  maya: { handle: 'maya', joined_at: days(118) },
  'sam-r': { handle: 'sam-r', joined_at: days(104) },
  juno: { handle: 'juno', joined_at: days(97) },
  tobi: { handle: 'tobi', joined_at: days(88) },
  lin: { handle: 'lin', joined_at: days(76) },
  aru: { handle: 'aru', joined_at: days(71) },
  kofi: { handle: 'kofi', joined_at: days(52) },
  ines: { handle: 'ines', joined_at: days(44) },
  noor: { handle: 'noor', joined_at: days(39) },
  pablo: { handle: 'pablo', joined_at: days(27) },
  fennel: { handle: 'fennel', joined_at: days(15) },
  demo: { handle: 'demo', joined_at: ago(6 * DAY + 3 * HOUR) },
}
const ME = 'demo'
const RESERVED = new Set(['admin', 'api', 'beedazzle', 'dashboard', 'docs', 'mods', 'new', 'settings', 'support', 'help'])

const ref = (key: string) => ({ handle: users[key]?.handle ?? key })
const keyOf = (handle: string) => Object.keys(users).find((k) => users[k].handle === handle) ?? null

// Model
interface MVersion {
  n: number
  message: string
  sha: string
  commit: string
  author: string
  accepted_by: string | null
  suggestion: number | null
  changed: string[]
  created_at: number
  files: Files
}

interface MComment {
  id: string
  author: string
  body: string
  created_at: number
}

interface MSuggestion {
  n: number
  title: string
  body: string
  author: string
  status: SuggestionStatus
  base: number
  accepted_version: number | null
  files: Files
  created_at: number
  updated_at: number
  comments: MComment[]
}

interface MRepo {
  id: string
  owner: string
  slug: string
  kind: HubKind
  name: string
  description: string
  license: string
  screenshot: string | null
  visibility: 'public' | 'private'
  remixed_from: string | null
  removed: { at: number; reason: string } | null
  source_id: string | null
  created_at: number
  updated_at: number
  stars: number
  starred: boolean
  installs: number
  installed: boolean
  versions: MVersion[]
  suggestions: MSuggestion[]
}

// Screenshots: small drawings of the changed page, as SVG data URLs.
function seeded(seed: number) {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
}
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`
const svg = (body: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" width="640" height="400">${body}</svg>`)}`

function lines(x: number, y: number, w: number, n: number, gap: number, fill: string, seed: number, h = 6) {
  const rnd = seeded(seed)
  let out = ''
  for (let i = 0; i < n; i++) out += rect(x, y + i * gap, Math.round(w * (0.55 + rnd() * 0.45)), h, fill, h / 2)
  return out
}

const SHOTS = {
  youtube: svg(
    rect(0, 0, 640, 400, '#ffffff') +
      rect(0, 0, 640, 44, '#ffffff') +
      rect(18, 15, 26, 16, '#ff0033', 4) +
      rect(50, 18, 46, 10, '#0f0f0f', 3) +
      rect(200, 11, 240, 22, '#f2f2f2', 11) +
      rect(0, 44, 640, 1, '#e5e5e5') +
      [0, 1, 2, 3, 4].map((i) => rect(18, 66 + i * 30, 70, 8, i === 0 ? '#0f0f0f' : '#c9c9c9', 4)).join('') +
      [0, 1, 2]
        .map((c) =>
          [0, 1]
            .map((r) => rect(116 + c * 174, 64 + r * 166, 160, 90, '#e8e8e8', 8) + rect(116 + c * 174, 162 + r * 166, 140, 8, '#0f0f0f', 4) + rect(116 + c * 174, 178 + r * 166, 96, 7, '#909090', 4))
            .join(''),
        )
        .join(''),
  ),
  hn: svg(
    rect(0, 0, 640, 400, '#1b1a17') +
      rect(24, 16, 592, 26, '#3a2f22', 2) +
      rect(32, 23, 12, 12, '#e8e4dc', 1) +
      rect(52, 25, 110, 8, '#e8e4dc', 4) +
      rect(540, 25, 66, 8, '#9b958a', 4) +
      Array.from({ length: 11 })
        .map((_, i) => {
          const rnd = seeded(i + 7)
          return rect(36, 58 + i * 30, 10, 8, '#6f6a60', 3) + rect(54, 58 + i * 30, Math.round(220 + rnd() * 260), 8, '#e8e4dc', 4) + rect(54, 71 + i * 30, Math.round(120 + rnd() * 90), 6, '#9b958a', 3)
        })
        .join(''),
  ),
  wikipedia: svg(
    rect(0, 0, 640, 400, '#ffffff') +
      rect(24, 18, 32, 32, '#eaecf0', 16) +
      rect(70, 28, 90, 10, '#202122', 5) +
      rect(380, 24, 236, 22, '#f8f9fa', 3) +
      rect(24, 66, 592, 1, '#c8ccd1') +
      rect(24, 86, 250, 22, '#202122', 4) +
      rect(24, 118, 592, 1, '#a2a9b1') +
      lines(24, 136, 592, 6, 18, '#3c4043', 3, 8) +
      rect(24, 258, 170, 14, '#202122', 4) +
      lines(24, 284, 592, 5, 18, '#3c4043', 9, 8),
  ),
  discord: svg(
    rect(0, 0, 640, 400, '#313338') +
      rect(0, 0, 58, 400, '#1e1f22') +
      [0, 1, 2, 3, 4, 5].map((i) => rect(11, 12 + i * 44, 36, 36, i === 0 ? '#5865f2' : '#313338', 12)).join('') +
      rect(58, 0, 150, 400, '#2b2d31') +
      lines(72, 20, 120, 14, 22, '#949ba4', 4, 7) +
      Array.from({ length: 13 })
        .map((_, i) => {
          const rnd = seeded(i + 30)
          return rect(224, 22 + i * 28, 16, 16, '#4e5058', 8) + rect(248, 24 + i * 28, 56, 6, '#f2f3f5', 3) + rect(312, 24 + i * 28, Math.round(140 + rnd() * 160), 6, '#b5bac1', 3)
        })
        .join('') +
      rect(222, 368, 404, 24, '#383a40', 8),
  ),
  spotify: svg(
    rect(0, 0, 640, 400, '#000000') +
      rect(8, 8, 150, 384, '#121212', 8) +
      lines(22, 26, 110, 5, 22, '#b3b3b3', 11, 7) +
      rect(166, 8, 466, 384, '#121212', 8) +
      rect(184, 28, 150, 14, '#ffffff', 5) +
      [0, 1, 2, 3]
        .map((c) => [0, 1].map((r) => rect(184 + c * 110, 60 + r * 160, 96, 96, ['#3d5a4a', '#5b3a52', '#3a4a68', '#6a5131'][(c + r) % 4], 6) + rect(184 + c * 110, 164 + r * 160, 80, 7, '#ffffff', 3) + rect(184 + c * 110, 178 + r * 160, 60, 6, '#a7a7a7', 3)).join(''))
        .join(''),
  ),
  obsidian: svg(
    rect(0, 0, 640, 400, '#f6f1e7') +
      rect(0, 0, 160, 400, '#ece5d8') +
      lines(18, 24, 120, 12, 24, '#8a7f6c', 21, 7) +
      rect(160, 0, 1, 400, '#d9cfbd') +
      rect(220, 44, 220, 18, '#3b3127', 4) +
      lines(220, 86, 360, 6, 20, '#5b5043', 33, 7) +
      rect(220, 216, 140, 12, '#3b3127', 4) +
      lines(220, 244, 360, 6, 20, '#5b5043', 41, 7),
  ),
}

// Code and history. A version lists the files it changed; mod.json is written from the repo's details.
interface VDef {
  m: string
  at: number
  files?: Record<string, string | null>
  by?: string
  accepted?: string
  suggestion?: number
  matches?: string[]
}
interface SDef {
  n: number
  title: string
  body: string
  by: string
  status: SuggestionStatus
  base: number
  /** For open and closed ones: what they change, on top of the base version. Accepted ones take their version's files. */
  files?: Record<string, string>
  accepted_version?: number
  at: number
  comments?: [by: string, body: string, at: number][]
}
interface RDef {
  id: string
  owner: string
  slug: string
  kind: HubKind
  name: string
  description: string
  matches?: string[]
  app?: string
  app_name?: string
  license?: string
  screenshot?: string | null
  visibility?: 'public' | 'private'
  remixed_from?: string
  removed?: { at: number; reason: string }
  source_id?: string
  stars: number
  installs: number
  starred?: boolean
  installed?: boolean
  versions: VDef[]
  suggestions?: SDef[]
}

function modJson(r: { kind: HubKind; name: string; license: string; app?: string | null; app_name?: string | null }, matches: string[]): string {
  const body = r.kind === 'site' ? { kind: 'site', name: r.name, matches, license: r.license } : { kind: 'app', name: r.name, app: r.app, app_name: r.app_name, license: r.license }
  return `${JSON.stringify(body, null, 2)}\n`
}

// calm-youtube
const CY_SHORTS = `/* Shorts: the shelf on Home and Subscriptions, and the Shorts tab in the sidebar */
ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
ytd-reel-shelf-renderer,
ytd-guide-entry-renderer:has(a[title="Shorts"]),
yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"]) {
  display: none !important;
}
`
const CY_END = `
/* End-screen cards and the "i" teaser over the last seconds of a video */
.ytp-ce-element,
.ytp-cards-teaser,
.ytp-cards-button {
  display: none !important;
}
`
const CY_MINI = `
/* The narrow sidebar has its own Shorts entry */
ytd-mini-guide-entry-renderer[aria-label="Shorts"] {
  display: none !important;
}
`
const CY_FOLD = `
/* The button that folds "Up next" away */
#bd-upnext {
  margin: 12px 0;
  padding: 6px 14px;
  border: 1px solid var(--yt-spec-10-percent-layer);
  border-radius: 18px;
  background: none;
  color: var(--yt-spec-text-primary);
  font: 500 14px/20px Roboto, Arial, sans-serif;
  cursor: pointer;
}
#secondary[hidden] {
  display: none !important;
}
`
const CY_JS = `// Fold the "Up next" column behind a button under the video. Remembers your choice.
const KEY = 'bd-calm-upnext'

function setup() {
  const secondary = document.querySelector('#secondary')
  const below = document.querySelector('#below')
  if (!secondary || !below || document.getElementById('bd-upnext')) return
  const btn = document.createElement('button')
  btn.id = 'bd-upnext'
  const render = () => {
    const open = localStorage.getItem(KEY) === 'open'
    secondary.toggleAttribute('hidden', !open)
    btn.textContent = open ? 'Hide Up next' : 'Show Up next'
  }
  btn.addEventListener('click', () => {
    localStorage.setItem(KEY, localStorage.getItem(KEY) === 'open' ? 'closed' : 'open')
    render()
  })
  below.prepend(btn)
  render()
}

// YouTube changes pages without reloading, so run again after each one.
document.addEventListener('yt-navigate-finish', setup)
setup()
`
const CY_COMMENTS = `
/* No comments under videos */
ytd-comments#comments {
  display: none !important;
}
`
const CY_SHORTS_HOME = CY_SHORTS.replace(
  'ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),\nytd-reel-shelf-renderer,',
  '/* Only on Home and Subscriptions: channel pages keep their Shorts */\nytd-browse[page-subtype="home"] ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),\nytd-browse[page-subtype="subscriptions"] ytd-reel-shelf-renderer,',
)

// hn-warm-dark
const HN_CSS1 = `/* Warm dark colors for Hacker News */
body,
#hnmain {
  background: #1b1a17 !important;
}
#hnmain > tbody > tr:first-child > td {
  background: #3a2f22 !important;
}
td,
.titleline > a,
.commtext {
  color: #e8e4dc !important;
}
.subtext,
.subline,
.comhead {
  color: #9b958a !important;
}
`
const HN_CSS2 = HN_CSS1.replaceAll('body,\n#hnmain', 'html.bd-dark body,\nhtml.bd-dark #hnmain')
  .replace('#hnmain > tbody > tr:first-child > td {', 'html.bd-dark #hnmain > tbody > tr:first-child > td {')
  .replace('td,\n.titleline > a,\n.commtext', 'html.bd-dark td,\nhtml.bd-dark .titleline > a,\nhtml.bd-dark .commtext')
  .replace('.subtext,\n.subline,\n.comhead', 'html.bd-dark .subtext,\nhtml.bd-dark .subline,\nhtml.bd-dark .comhead')
  .replace('/* Warm dark colors for Hacker News */', '/* Warm dark colors, while <html> has .bd-dark */')
  .concat(`#bd-dark-toggle {
  margin-left: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
`)
const HN_CSS3 = HN_CSS2.concat(`html.bd-dark a:visited,
html.bd-dark .titleline > a:visited {
  color: #b8ad98 !important;
}
`)
const HN_JS = `// A dark/light switch next to the login link. Dark unless you switch it off.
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
}
`
const HN_JS_SYSTEM = HN_JS.replace(
  "root.classList.toggle('bd-dark', localStorage.getItem(KEY) !== 'off')",
  "// No choice saved yet: follow the computer's light or dark setting.\nconst saved = localStorage.getItem(KEY)\nconst system = matchMedia('(prefers-color-scheme: dark)').matches\nroot.classList.toggle('bd-dark', saved ? saved === 'on' : system)",
).replace('// A dark/light switch next to the login link. Dark unless you switch it off.', '// A dark/light switch next to the login link. Follows the system until you choose.')

// github-calm-diffs
const GH_JS1 = `// Collapse any file in a pull request diff longer than LIMIT lines.
const LIMIT = 300

function collapse() {
  for (const file of document.querySelectorAll('copilot-diff-entry, .file')) {
    if (file.dataset.bdChecked) continue
    file.dataset.bdChecked = '1'
    const lines = file.querySelectorAll('tr.diff-line-row, td.blob-code').length
    if (lines > LIMIT) file.querySelector('button[aria-label^="Collapse"], .js-details-target')?.click()
  }
}

new MutationObserver(collapse).observe(document.body, { childList: true, subtree: true })
collapse()
`
const GH_JS2 = GH_JS1.replace(
  'const LIMIT = 300\n',
  "const LIMIT = 300\n// Generated files start collapsed whatever their size.\nconst ALWAYS = /(^|\\/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|Cargo\\.lock|go\\.sum)$/\n",
).replace(
  "    if (lines > LIMIT)",
  "    const path = file.getAttribute('data-tagsearch-path') ?? file.querySelector('[data-path]')?.getAttribute('data-path') ?? ''\n    if (lines > LIMIT || ALWAYS.test(path))",
)
const GH_CSS = `/* A quiet note on files this mod folded */
[data-bd-checked] .file-header {
  scroll-margin-top: 72px;
}
`

// wikipedia-reader
const WR1 = `/* Wikipedia reading mode: one calm column */
.vector-column-start,
.vector-column-end,
#vector-page-tools-pinned-container {
  display: none !important;
}
.mw-body {
  max-width: 46rem;
  margin: 0 auto !important;
}
`
const WR2 = WR1.concat(`
.mw-parser-output p,
.mw-parser-output li {
  font-size: 18px;
  line-height: 1.65;
}
`)
const WR3 = WR2.concat(`
/* Serif headings like a printed page */
.mw-heading h2,
.mw-heading h3,
#firstHeading {
  font-family: Georgia, 'Times New Roman', serif;
}
`)
const WR4 = WR3.replace('max-width: 46rem;', 'max-width: 48rem;')
const WR5 = WR4.concat(`
/* Infoboxes float out of the way on narrow windows */
@media (max-width: 900px) {
  .infobox {
    float: none !important;
    margin: 1em auto !important;
  }
}
`)

// compact-reddit
const CR1 = `/* Compact Reddit: more posts on one screen */
shreddit-post {
  margin-block: 2px !important;
  padding-block: 6px !important;
}
shreddit-post [slot="text-body"] {
  max-height: 4.5em;
  overflow: hidden;
}
`
const CR2 = CR1.concat(`
/* Thumbnails instead of full-width images in the feed */
shreddit-post [slot="post-media-container"] {
  max-height: 140px;
  overflow: hidden;
}
`)

// x-following-first
const XF_CSS = `/* The "For you" tab is the first tab on Home */
[role="tablist"] [role="presentation"]:first-child:has(a[href="/home"]) {
  display: none !important;
}
`
const XF_JS1 = `// Land on Following instead of For you.
function pickFollowing() {
  const tab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Following')
  if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click()
}

new MutationObserver(pickFollowing).observe(document.body, { childList: true, subtree: true })
`
const XF_JS2 = XF_JS1.replace('new MutationObserver', "// Only on Home: other pages have their own tabs.\nconst onHome = () => location.pathname === '/home'\nnew MutationObserver(() => onHome() && pickFollowing())").replace('(pickFollowing).observe', '.observe')
const XF_CSS3 = XF_CSS.concat(`
/* "Who to follow" in the side column */
[data-testid="sidebarColumn"] aside[aria-label="Who to follow"] {
  display: none !important;
}
`)

// gmail-focus
const GM_CSS = `/* Gmail without the side panels: no Meet and Chat rail, no add-ons column */
[role="navigation"] [aria-label="Chat"],
[role="navigation"] [aria-label="Meet"],
.brC-brG,
.bq9 {
  display: none !important;
}
/* Let the inbox use the room */
.bkK {
  margin-right: 0 !important;
}
`

// docs-on-paper
const DP1 = `/* Google Docs on warm paper */
.kix-page-paginated,
.kix-page-paginated .kix-page-content-wrapper {
  background: #fbf7ee !important;
}
.kix-appview-editor {
  background: #ece6d8 !important;
}
`
const DP2 = DP1.concat(`
/* Softer page edges */
.kix-page-paginated {
  box-shadow: 0 1px 3px rgba(60, 45, 20, 0.18) !important;
}
`)

// quiet-linkedin
const QL_CSS1 = `/* Quiet LinkedIn: no news module, no "Add to your feed" */
#feed-news-module,
.feed-follows-module,
aside .ad-banner-container {
  display: none !important;
}
`
const QL_JS = `// Hide promoted posts in the feed. They only differ by the word "Promoted".
function hidePromoted() {
  for (const post of document.querySelectorAll('.feed-shared-update-v2:not([data-bd-seen])')) {
    post.dataset.bdSeen = '1'
    const sub = post.querySelector('.update-components-actor__sub-description')
    if (sub && /^\\s*Promoted\\b/.test(sub.textContent)) post.style.display = 'none'
  }
}

new MutationObserver(hidePromoted).observe(document.body, { childList: true, subtree: true })
hidePromoted()
`
const QL_CSS3 = QL_CSS1.concat(`
/* Premium upsell cards in the side column */
.premium-upsell-link,
aside [data-view-name="premium-upsell"] {
  display: none !important;
}
`)

// amazon-unit-price
const AU_JS1 = `// Show the price per unit (per 100 g, per liter, per item) on search results.
const UNIT = /\\(([\\d.,]+)\\s*(?:€|\\$|£)?\\s*\\/\\s*([\\w ]+)\\)/

function label() {
  for (const card of document.querySelectorAll('[data-component-type="s-search-result"]:not([data-bd])')) {
    card.dataset.bd = '1'
    const text = card.querySelector('.a-price + .a-size-base, .a-row .a-size-base.a-color-secondary')?.textContent ?? ''
    const m = text.match(UNIT)
    if (!m) continue
    const tag = document.createElement('span')
    tag.className = 'bd-unit'
    tag.textContent = m[1] + ' / ' + m[2].trim()
    card.querySelector('.a-price')?.after(tag)
  }
}

new MutationObserver(label).observe(document.body, { childList: true, subtree: true })
label()
`
const AU_CSS = `.bd-unit {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #f0f2f2;
  color: #0f1111;
  font-size: 12px;
}
`
const AU_JS2 = AU_JS1.concat(`
// Nothing leaves the page: the mod only reads the prices Amazon already shows.
`)

// stack-overflow-answers
const SO_CSS = `/* Stack Overflow, just the answers: no side column, no "Hot Network Questions" */
#sidebar,
#hot-network-questions,
.js-consent-banner,
.s-sidebarwidget {
  display: none !important;
}
#mainbar {
  width: 100% !important;
}
.answercell .s-prose {
  font-size: 16px;
  line-height: 1.6;
}
`

// twitch-readable-chat
const TC1 = `/* Readable Twitch chat */
.chat-line__message {
  font-size: 15px !important;
  line-height: 1.5 !important;
}
`
const TC2 = TC1.concat(`
/* Fewer badges in front of names */
.chat-line__message .chat-badge:nth-of-type(n + 2) {
  display: none !important;
}
`)

// calendar-dense-week
const CD_CSS = `/* A denser Google Calendar week: shorter hours, smaller event text */
[role="main"] [data-view-heading] [role="row"] {
  --gm3-calendar-grid-hour-height: 36px;
}
[data-eventchip] {
  font-size: 11px !important;
  line-height: 14px !important;
}
`

// demo's own
const HB1 = `/* Hacker News, bigger text */
.titleline {
  font-size: 15px !important;
}
.subtext,
.subline {
  font-size: 11px !important;
}
`
const HB2 = HB1.replace('15px', '16px').concat(`
/* More room between stories */
.athing + tr .subtext {
  padding-bottom: 6px;
}
`)
const HB3_DRAFT = HB2.replace('16px', '17px').concat(`
/* The same in comments */
.commtext {
  font-size: 15px !important;
  line-height: 1.5;
}
`)
const HB_SUGGEST = HB2.concat(`
/* Comments get bigger too */
.commtext {
  font-size: 14.5px !important;
}
`)
const WW1 = `/* Use the width, drop the tools column, bigger body text */
.mw-page-container {
  max-width: none !important;
}
.vector-column-end {
  display: none !important;
}
.mw-body-content {
  font-size: 18px;
}
`
const PW_JS = `// Removes the subscription overlay and unlocks scrolling.
document.querySelectorAll('[class*="paywall"], [id*="gateway"]').forEach((el) => el.remove())
document.body.style.overflow = 'auto'
`

// App mods
const DC1 = `/* Compact Discord: tighter messages and a slimmer member list */
[class*="message_"][class*="cozy_"] {
  padding-top: 1px !important;
  padding-bottom: 1px !important;
  margin-top: 0 !important;
}
[class*="membersWrap_"] {
  min-width: 200px !important;
  width: 200px !important;
}
`
const DC2 = DC1.concat(`
/* Smaller avatars next to messages */
[class*="message_"] [class*="avatar_"] {
  width: 28px !important;
  height: 28px !important;
}
`)
const DC3 = DC2.concat(`
/* The server list scrolls with less space between icons */
[class*="guilds_"] [class*="listItem_"] {
  margin-bottom: 4px !important;
}
`)
const NN1 = `/* No Nitro nudges: the gift button, the shop and the "Nitro" tab */
button[aria-label="Send a gift"],
[class*="shopLink_"],
a[href="/store"],
a[href="/shop"] {
  display: none !important;
}
`
const NN2 = NN1.concat(`
/* Super reactions upsell in the emoji picker */
[class*="premiumPromo_"],
[class*="upsellContainer_"] {
  display: none !important;
}
`)
const SP_CSS1 = `/* Spotify, music only: no podcast or audiobook rows on Home */
section[data-testid="component-shelf"]:has(a[href^="/show/"]),
section[data-testid="component-shelf"]:has(a[href^="/audiobook/"]),
button[aria-label="Podcasts"],
button[aria-label="Audiobooks"] {
  display: none !important;
}
`
const SP_JS = `// Pick the "Music" filter on Home when it opens.
function pickMusic() {
  if (location.pathname !== '/') return
  const chip = [...document.querySelectorAll('button[role="checkbox"]')].find((b) => b.textContent.trim() === 'Music')
  if (chip && chip.getAttribute('aria-checked') !== 'true') chip.click()
}

new MutationObserver(pickMusic).observe(document.body, { childList: true, subtree: true })
pickMusic()
`
const SP_CSS2 = SP_CSS1.concat(`
/* "Episodes for you" in the library */
[data-testid="your-episodes"] {
  display: none !important;
}
`)
const BL_CSS = `/* Big Spotify lyrics, readable from across the room */
[data-testid="fullscreen-lyric"],
[data-testid="lyrics-line"] {
  font-size: 44px !important;
  line-height: 1.25 !important;
}
`
const SC1 = `/* Calm Slack sidebar: muted channels fade, unread ones stay bold */
.p-channel_sidebar__channel--muted {
  opacity: 0.45;
}
.p-channel_sidebar__section_heading {
  text-transform: none !important;
  letter-spacing: 0 !important;
}
`
const SC2 = SC1.concat(`
/* Hide the "Huddles" and "Canvases" rows */
[data-qa="channel_sidebar_huddles"],
[data-qa="channel_sidebar_canvases"] {
  display: none !important;
}
`)
const NF_CSS = `/* Notion pages use the full width */
.notion-page-content,
.notion-frame .layout-content {
  max-width: none !important;
  width: 100% !important;
  padding-inline: 64px !important;
}
`
const NF_JS = `// Turn on Notion's own "Full width" for every page you open.
function fullWidth() {
  const frame = document.querySelector('.notion-frame')
  if (frame && !frame.classList.contains('layout-full')) frame.classList.add('layout-full')
}

new MutationObserver(fullWidth).observe(document.body, { childList: true, subtree: true })
fullWidth()
`
const VS1 = `/* Quiet VS Code: no minimap, no breadcrumbs, a calmer activity bar */
.monaco-editor .minimap,
.breadcrumbs-below-tabs {
  display: none !important;
}
.activitybar .action-item:not(.checked) {
  opacity: 0.55;
}
`
const VS2 = VS1.concat(`
/* The status bar only shows what you hover */
.statusbar-item:not(:hover) {
  opacity: 0.7;
}
`)
const OP1 = `/* Paper for Obsidian: warm paper, ink text */
.theme-light {
  --background-primary: #f6f1e7;
  --background-secondary: #ece5d8;
  --text-normal: #3b3127;
  --text-muted: #8a7f6c;
}
`
const OP2 = OP1.concat(`
.markdown-preview-view,
.markdown-source-view.mod-cm6 .cm-content {
  font-family: 'Iowan Old Style', Georgia, serif;
  font-size: 18px;
}
`)
const OP3 = OP2.concat(`
/* A dark paper for the dark theme */
.theme-dark {
  --background-primary: #22201c;
  --background-secondary: #1b1916;
  --text-normal: #e6dfd2;
  --text-muted: #a2988a;
}
`)
const OP4 = OP3.replace('font-size: 18px;', 'font-size: 18px;\n  line-height: 1.6;')
const OP_SUGGEST = OP4.concat(`
/* Headings in the same serif */
.markdown-rendered h1,
.markdown-rendered h2 {
  font-family: 'Iowan Old Style', Georgia, serif;
}
`)

const DEFS: RDef[] = [
  {
    id: 'rep_cy7Kq2',
    owner: 'maya',
    slug: 'calm-youtube',
    kind: 'site',
    name: 'Calm YouTube',
    description: `A quieter YouTube. Shorts are gone from Home, Subscriptions and the sidebar, and the watch page drops the endless **Up next** column until you ask for it.

## What it changes
- Hides the Shorts shelf and the Shorts tab
- Hides the cards that cover the last seconds of a video
- Folds *Up next* behind a small button under the video

## What it doesn't do
It doesn't block ads, and it doesn't touch your account or watch history.

Works on the desktop site. Made with Claude Code, then tidied by hand.`,
    matches: ['https://www.youtube.com/*'],
    screenshot: SHOTS.youtube,
    stars: 412,
    installs: 3184,
    starred: true,
    installed: true,
    versions: [
      { m: 'First version: no Shorts', at: 63, files: { 'style.css': CY_SHORTS } },
      { m: 'Hide end-screen cards', at: 51, files: { 'style.css': CY_SHORTS + CY_END } },
      { m: 'Also hide Shorts in the narrow sidebar', at: 31, by: 'lin', accepted: 'maya', suggestion: 1, files: { 'style.css': CY_SHORTS + CY_END + CY_MINI } },
      { m: 'Fold Up next behind a button', at: 9, files: { 'style.css': CY_SHORTS + CY_END + CY_MINI + CY_FOLD, 'script.js': CY_JS } },
    ],
    suggestions: [
      {
        n: 1,
        title: 'Also hide Shorts in the narrow sidebar',
        body: 'When the window is narrow YouTube switches to the small sidebar, and Shorts is still there. One more selector covers it.',
        by: 'lin',
        status: 'accepted',
        base: 2,
        accepted_version: 3,
        at: 33,
        comments: [['maya', 'Good catch, thank you!', 31]],
      },
      {
        n: 2,
        title: 'Hide comments too',
        body: 'Comments are the least calm part of YouTube. Could this hide them as well?',
        by: 'tobi',
        status: 'closed',
        base: 3,
        files: { 'style.css': CY_SHORTS + CY_END + CY_MINI + CY_COMMENTS },
        at: 24,
        comments: [
          ['maya', "I'd like to keep this one small, and some people read the comments. A remix would be perfect for it.", 23],
          ['lin', 'I made one: @lin/calm-youtube-no-comments', 20],
        ],
      },
      {
        n: 3,
        title: 'Keep Shorts on channel pages',
        body: "I like seeing a creator's Shorts when I'm on their channel. This limits the shelf rule to Home and Subscriptions; the sidebar entries stay hidden.",
        by: 'juno',
        status: 'open',
        base: 4,
        files: { 'style.css': CY_SHORTS_HOME + CY_END + CY_MINI + CY_FOLD },
        at: 2,
        comments: [
          ['maya', 'Makes sense. Does the Shorts tab in the sidebar stay hidden?', 1.6],
          ['juno', 'Yes, only the shelf rule changed.', 1.5],
        ],
      },
    ],
  },
  {
    id: 'rep_cn4Lm8',
    owner: 'lin',
    slug: 'calm-youtube-no-comments',
    kind: 'site',
    name: 'Calm YouTube, no comments',
    description: `[Calm YouTube](/mods/maya/calm-youtube) by @maya, plus one thing: no comments under videos.

Everything else is the same as Maya's version 3.`,
    matches: ['https://www.youtube.com/*'],
    remixed_from: 'rep_cy7Kq2',
    stars: 58,
    installs: 412,
    versions: [
      { m: 'Remix of @maya/calm-youtube', at: 20, files: { 'style.css': CY_SHORTS + CY_END + CY_MINI } },
      { m: 'Hide comments under videos', at: 19.8, files: { 'style.css': CY_SHORTS + CY_END + CY_MINI + CY_COMMENTS } },
    ],
  },
  {
    id: 'rep_hn2Wd5',
    owner: 'juno',
    slug: 'hn-warm-dark',
    kind: 'site',
    name: 'Hacker News, warm dark',
    description: `Warm dark colors for Hacker News, easy on the eyes at night. A **dark | light** switch sits next to the login link and remembers your choice.

Colors: a brown-black page, cream text, a coffee-colored top bar.`,
    matches: ['https://news.ycombinator.com/*'],
    screenshot: SHOTS.hn,
    stars: 236,
    installs: 1493,
    versions: [
      { m: 'Warm dark colors', at: 58, files: { 'style.css': HN_CSS1 } },
      { m: 'A dark/light switch next to login', at: 40, files: { 'style.css': HN_CSS2, 'script.js': HN_JS } },
      { m: 'Softer color for stories you have read', at: 12, files: { 'style.css': HN_CSS3 } },
    ],
    suggestions: [
      {
        n: 1,
        title: "Follow the computer's dark setting",
        body: "Until you click the switch, use whatever the computer is set to. After a click it remembers, like now.",
        by: 'sam-r',
        status: 'open',
        base: 3,
        files: { 'script.js': HN_JS_SYSTEM },
        at: 4,
        comments: [['juno', "Nice. I'll try it for a few days before accepting.", 3.5]],
      },
    ],
  },
  {
    id: 'rep_gh9Dc3',
    owner: 'sam-r',
    slug: 'github-calm-diffs',
    kind: 'site',
    name: 'Collapse long diffs',
    description: `Big pull requests open with their longest files folded, so you see the shape of the change first.

- Files over **300 changed lines** start collapsed
- Lockfiles (\`package-lock.json\`, \`yarn.lock\`, \`Cargo.lock\`, \`go.sum\`) always start collapsed

Click a file's header to open it, as usual.`,
    matches: ['https://github.com/*/pull/*/files*', 'https://github.com/*/commit/*'],
    stars: 188,
    installs: 962,
    versions: [
      { m: 'Collapse files over 300 lines', at: 46, files: { 'script.js': GH_JS1 } },
      { m: 'Lockfiles always start collapsed', at: 15, files: { 'script.js': GH_JS2, 'style.css': GH_CSS } },
    ],
  },
  {
    id: 'rep_wr6Pt1',
    owner: 'lin',
    slug: 'wikipedia-reader',
    kind: 'site',
    name: 'Wikipedia reading mode',
    description: `One calm column for reading Wikipedia: the side menus are gone, body text is 18px with room between lines, and headings are set in a serif like a printed page.

Infoboxes move under the first paragraph on narrow windows.`,
    matches: ['https://en.wikipedia.org/wiki/*'],
    screenshot: SHOTS.wikipedia,
    stars: 301,
    installs: 2241,
    versions: [
      { m: 'One column', at: 70, files: { 'style.css': WR1 } },
      { m: 'Bigger body text', at: 66, files: { 'style.css': WR2 } },
      { m: 'Serif headings', at: 49, files: { 'style.css': WR3 } },
      { m: 'A little wider', at: 30, files: { 'style.css': WR4 } },
      { m: 'Infoboxes on narrow windows', at: 6, files: { 'style.css': WR5 } },
    ],
  },
  {
    id: 'rep_cr3Hb6',
    owner: 'tobi',
    slug: 'compact-reddit',
    kind: 'site',
    name: 'Compact Reddit',
    description: `More posts on one screen. Less space between posts, long text posts cut to three lines, and images in the feed kept small until you open the post.`,
    matches: ['https://www.reddit.com/*'],
    stars: 97,
    installs: 871,
    versions: [
      { m: 'Tighter feed', at: 55, files: { 'style.css': CR1 } },
      { m: 'Smaller images in the feed', at: 37, files: { 'style.css': CR2 } },
    ],
  },
  {
    id: 'rep_xf8Nn4',
    owner: 'aru',
    slug: 'x-following-first',
    kind: 'site',
    name: 'Following first',
    description: `X opens on **Following** instead of *For you*, and the For you tab is gone. Also hides "Who to follow" in the side column.`,
    matches: ['https://x.com/*'],
    stars: 144,
    installs: 1120,
    versions: [
      { m: 'Open Following, hide For you', at: 50, files: { 'style.css': XF_CSS, 'script.js': XF_JS1 } },
      { m: 'Only switch tabs on Home', at: 29, files: { 'script.js': XF_JS2 } },
      { m: 'Hide Who to follow', at: 8, files: { 'style.css': XF_CSS3 } },
    ],
  },
  {
    id: 'rep_gm5Fx2',
    owner: 'kofi',
    slug: 'gmail-focus',
    kind: 'site',
    name: 'Gmail without the side panels',
    description: `Just your mail. Hides the Chat and Meet rail on the left and the add-ons column on the right, and lets the inbox use the room.`,
    matches: ['https://mail.google.com/*'],
    stars: 77,
    installs: 640,
    versions: [{ m: 'Hide Chat, Meet and add-ons', at: 34, files: { 'style.css': GM_CSS } }],
  },
  {
    id: 'rep_dp1Wm7',
    owner: 'ines',
    slug: 'docs-on-paper',
    kind: 'site',
    name: 'Docs on warm paper',
    description: `Google Docs pages in a warm cream with soft edges, on a light sand background. Easier on the eyes for long writing sessions. Only the editor changes: what you print or share stays white.`,
    matches: ['https://docs.google.com/document/*'],
    stars: 52,
    installs: 301,
    versions: [
      { m: 'Warm paper', at: 40, files: { 'style.css': DP1 } },
      { m: 'Softer page edges', at: 22, files: { 'style.css': DP2 } },
    ],
  },
  {
    id: 'rep_ql4Vy9',
    owner: 'noor',
    slug: 'quiet-linkedin',
    kind: 'site',
    name: 'Quiet LinkedIn',
    description: `LinkedIn without the noise: no promoted posts in the feed, no news module, no "Add to your feed", and no Premium upsell cards.

Promoted posts are found by the word "Promoted" under the author's name, so the mod reads the feed as it loads. Nothing leaves the page.`,
    matches: ['https://www.linkedin.com/*'],
    stars: 129,
    installs: 1012,
    versions: [
      { m: 'Hide the news module', at: 38, files: { 'style.css': QL_CSS1 } },
      { m: 'Hide promoted posts', at: 26, files: { 'script.js': QL_JS } },
      { m: 'Hide Premium upsells', at: 11, files: { 'style.css': QL_CSS3 } },
    ],
  },
  {
    id: 'rep_au7Kd3',
    owner: 'pablo',
    slug: 'amazon-unit-price',
    kind: 'site',
    name: 'Unit price on every result',
    description: `Shows the price per unit (per 100 g, per liter, per item) next to the price on Amazon search results, when Amazon has it. Handy for groceries and big packs.`,
    matches: ['https://www.amazon.com/*', 'https://www.amazon.co.uk/*', 'https://www.amazon.de/*'],
    stars: 64,
    installs: 523,
    versions: [
      { m: 'Unit prices on search results', at: 21, files: { 'script.js': AU_JS1, 'style.css': AU_CSS } },
      { m: 'Say that nothing leaves the page', at: 3, files: { 'script.js': AU_JS2 } },
    ],
  },
  {
    id: 'rep_so2Qa8',
    owner: 'maya',
    slug: 'stack-overflow-answers',
    kind: 'site',
    name: 'Stack Overflow, just the answers',
    description: `The question and its answers across the whole width, in bigger text. No side column and no "Hot Network Questions".`,
    matches: ['https://stackoverflow.com/questions/*'],
    stars: 41,
    installs: 262,
    versions: [{ m: 'Just the answers', at: 17, files: { 'style.css': SO_CSS } }],
  },
  {
    id: 'rep_tc9Rz5',
    owner: 'juno',
    slug: 'twitch-readable-chat',
    kind: 'site',
    name: 'Readable Twitch chat',
    description: `Bigger chat text with more space between lines, and at most one badge in front of each name.`,
    matches: ['https://www.twitch.tv/*'],
    stars: 33,
    installs: 189,
    versions: [
      { m: 'Bigger chat text', at: 26, files: { 'style.css': TC1 } },
      { m: 'One badge per name', at: 14, files: { 'style.css': TC2 } },
    ],
  },
  {
    id: 'rep_cd6Mw4',
    owner: 'sam-r',
    slug: 'calendar-dense-week',
    kind: 'site',
    name: 'Denser calendar week',
    description: `Fits a whole working day of Google Calendar's week view on a laptop screen: shorter hours and smaller event text.`,
    matches: ['https://calendar.google.com/*'],
    stars: 26,
    installs: 148,
    versions: [{ m: 'Shorter hours', at: 10, files: { 'style.css': CD_CSS } }],
  },
  {
    id: 'rep_hb5Dm1',
    owner: 'demo',
    slug: 'hn-big-text',
    kind: 'site',
    name: 'Hacker News, bigger text',
    description: `Bigger story titles on Hacker News, with a little more room between stories. CSS only.`,
    matches: ['https://news.ycombinator.com/*'],
    source_id: 'ext_hnbig',
    stars: 7,
    installs: 21,
    versions: [
      { m: 'Bigger titles', at: 5, files: { 'style.css': HB1 } },
      { m: 'More room between stories', at: 3, files: { 'style.css': HB2 } },
    ],
    suggestions: [
      {
        n: 1,
        title: 'Bigger text in comments too',
        body: 'The titles are easy to read now, but the comments are still tiny. This sets them a little bigger.',
        by: 'juno',
        status: 'open',
        base: 2,
        files: { 'style.css': HB_SUGGEST },
        at: 0.4,
        comments: [],
      },
    ],
  },
  {
    id: 'rep_ww3Ld6',
    owner: 'demo',
    slug: 'wiki-wide',
    kind: 'site',
    name: 'Wider Wikipedia',
    description: `Lets Wikipedia articles use the whole window, drops the tools column and sets body text at 18px.`,
    matches: ['https://en.wikipedia.org/wiki/*'],
    source_id: 'mod_wp3wide',
    stars: 3,
    installs: 9,
    versions: [{ m: 'Wider column, larger text', at: 3.2, files: { 'style.css': WW1 } }],
  },
  {
    id: 'rep_dy8Cq3',
    owner: 'demo',
    slug: 'calm-youtube',
    kind: 'site',
    name: 'Calm YouTube',
    description: `My copy of [Calm YouTube](/mods/maya/calm-youtube) by @maya.`,
    matches: ['https://www.youtube.com/*'],
    visibility: 'private',
    remixed_from: 'rep_cy7Kq2',
    stars: 0,
    installs: 0,
    versions: [{ m: 'Remix of @maya/calm-youtube', at: 2, files: { 'style.css': CY_SHORTS + CY_END + CY_MINI + CY_FOLD, 'script.js': CY_JS } }],
  },
  {
    id: 'rep_pw1Xx0',
    owner: 'fennel',
    slug: 'read-any-article',
    kind: 'site',
    name: 'Read any article',
    description: `Removes subscription walls on news sites.`,
    matches: ['https://news.example.com/*'],
    removed: { at: days(4), reason: "Gets around a site's paywall." },
    stars: 4,
    installs: 31,
    versions: [{ m: 'First version', at: 9, files: { 'script.js': PW_JS } }],
  },

  // Apps
  {
    id: 'rep_dc2Pk6',
    owner: 'aru',
    slug: 'compact-discord',
    kind: 'app',
    name: 'Compact Discord',
    description: `Fits more conversation in the Discord app: tighter messages, smaller avatars, a slimmer member list and less space in the server list.

Works with the light and dark themes.`,
    app: 'discord',
    app_name: 'Discord',
    screenshot: SHOTS.discord,
    stars: 268,
    installs: 1874,
    versions: [
      { m: 'Tighter messages, slimmer member list', at: 60, files: { 'style.css': DC1 } },
      { m: 'Smaller avatars', at: 42, files: { 'style.css': DC2 } },
      { m: 'Less space in the server list', at: 16, files: { 'style.css': DC3 } },
    ],
    suggestions: [
      {
        n: 1,
        title: 'Hide the member list entirely',
        body: 'I never look at it. Could it be gone instead of slimmer?',
        by: 'noor',
        status: 'closed',
        base: 2,
        files: { 'style.css': DC2.replace("min-width: 200px !important;\n  width: 200px !important;", 'display: none !important;') },
        at: 30,
        comments: [['aru', 'Discord already has a button for that, top right in every channel. Keeping the list here.', 29]],
      },
    ],
  },
  {
    id: 'rep_nn7Gf2',
    owner: 'noor',
    slug: 'discord-no-nitro',
    kind: 'app',
    name: 'Discord without Nitro nudges',
    description: `Hides the gift button in the message box, the Shop, and the Nitro upsells in the emoji picker. Your Nitro, if you have it, keeps working.`,
    app: 'discord',
    app_name: 'Discord',
    stars: 154,
    installs: 1331,
    versions: [
      { m: 'Hide gift button and Shop', at: 36, files: { 'style.css': NN1 } },
      { m: 'Hide upsells in the emoji picker', at: 13, files: { 'style.css': NN2 } },
    ],
  },
  {
    id: 'rep_sp4Mo8',
    owner: 'maya',
    slug: 'spotify-music-only',
    kind: 'app',
    name: 'Spotify, music only',
    description: `Home shows music, not podcasts or audiobooks. The **Music** filter is picked for you when Home opens, and podcast rows are hidden everywhere else.`,
    app: 'spotify',
    app_name: 'Spotify',
    screenshot: SHOTS.spotify,
    stars: 203,
    installs: 1652,
    versions: [
      { m: 'Hide podcast and audiobook rows', at: 44, files: { 'style.css': SP_CSS1, 'script.js': SP_JS } },
      { m: 'Hide Episodes for you', at: 7, files: { 'style.css': SP_CSS2 } },
    ],
  },
  {
    id: 'rep_bl3Ty5',
    owner: 'tobi',
    slug: 'spotify-big-lyrics',
    kind: 'app',
    name: 'Big Spotify lyrics',
    description: `Lyrics big enough to read from across the room, for when Spotify is on the TV or a second screen.`,
    app: 'spotify',
    app_name: 'Spotify',
    stars: 61,
    installs: 384,
    versions: [{ m: 'Big lyrics', at: 19, files: { 'style.css': BL_CSS } }],
  },
  {
    id: 'rep_sc6Hn1',
    owner: 'kofi',
    slug: 'slack-calm-sidebar',
    kind: 'app',
    name: 'Calm Slack sidebar',
    description: `Muted channels fade into the background so the ones you care about stand out. Section names in normal case, and no Huddles or Canvases rows.`,
    app: 'slack',
    app_name: 'Slack',
    stars: 88,
    installs: 702,
    versions: [
      { m: 'Fade muted channels', at: 32, files: { 'style.css': SC1 } },
      { m: 'Hide Huddles and Canvases', at: 18, files: { 'style.css': SC2 } },
    ],
  },
  {
    id: 'rep_nf9Ja4',
    owner: 'ines',
    slug: 'notion-full-width',
    kind: 'app',
    name: 'Notion pages full width',
    description: `Every Notion page opens full width, the way you'd set it by hand in the page menu.`,
    app: 'notion',
    app_name: 'Notion',
    stars: 112,
    installs: 913,
    versions: [{ m: 'Full width everywhere', at: 25, files: { 'style.css': NF_CSS, 'script.js': NF_JS } }],
  },
  {
    id: 'rep_vs5Ue7',
    owner: 'sam-r',
    slug: 'quiet-vs-code',
    kind: 'app',
    name: 'Quiet VS Code',
    description: `A calmer Visual Studio Code: no minimap, no breadcrumbs, and the activity bar and status bar dimmed until you hover them.`,
    app: 'visual-studio-code',
    app_name: 'Visual Studio Code',
    stars: 95,
    installs: 541,
    versions: [
      { m: 'No minimap or breadcrumbs', at: 28, files: { 'style.css': VS1 } },
      { m: 'Dim the status bar', at: 5, files: { 'style.css': VS2 } },
    ],
  },
  {
    id: 'rep_op8Bc2',
    owner: 'lin',
    slug: 'obsidian-paper',
    kind: 'app',
    name: 'Paper for Obsidian',
    description: `Warm paper and ink for Obsidian, with notes set in a book serif. Has a dark paper for the dark theme too.

| | Light | Dark |
| --- | --- | --- |
| Page | cream | warm black |
| Text | brown ink | parchment |`,
    app: 'obsidian',
    app_name: 'Obsidian',
    screenshot: SHOTS.obsidian,
    stars: 177,
    installs: 1209,
    starred: true,
    versions: [
      { m: 'Warm paper colors', at: 68, files: { 'style.css': OP1 } },
      { m: 'Book serif for notes', at: 57, files: { 'style.css': OP2 } },
      { m: 'Dark paper', at: 35, by: 'aru', accepted: 'lin', suggestion: 1, files: { 'style.css': OP3 } },
      { m: 'More space between lines', at: 4, files: { 'style.css': OP4 } },
    ],
    suggestions: [
      { n: 1, title: 'Dark paper', body: 'A matching dark theme: warm black page with parchment text.', by: 'aru', status: 'accepted', base: 2, accepted_version: 3, at: 37, comments: [['lin', 'Lovely, merged.', 35]] },
      {
        n: 2,
        title: 'Headings in the same serif',
        body: 'Notes are in the serif but headings are still in the app font. This matches them.',
        by: 'kofi',
        status: 'open',
        base: 4,
        files: { 'style.css': OP_SUGGEST },
        at: 1,
        comments: [],
      },
    ],
  },
]

// Build the in-memory state from DEFS.
const repos: MRepo[] = []
const drafts = new Map<string, Draft & { owner: string | null }>()
let reports: (Omit<Report, 'repo' | 'reporter'> & { repo_id: string; reporter: string })[] = []
let seq = 0
const newId = (prefix: string) => `${prefix}_${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`

function diffPaths(a: Files, b: Files): string[] {
  const all = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...all].filter((p) => a[p] !== b[p]).sort()
}

function withModJson(r: { kind: HubKind; name: string; license: string; app?: string | null; app_name?: string | null }, files: Files, matches: string[]): Files {
  return { ...files, 'mod.json': modJson(r, matches) }
}

for (const d of DEFS) {
  const license = d.license ?? 'MIT'
  const versions: MVersion[] = []
  let files: Files = {}
  let matches = d.matches ?? []
  // mod.json carries the repo's current name; earlier versions keep the same one for simplicity.
  for (const [i, v] of d.versions.entries()) {
    const next: Files = { ...files }
    for (const [p, text] of Object.entries(v.files ?? {})) {
      if (text === null) delete next[p]
      else next[p] = text
    }
    if (v.matches) matches = v.matches
    const full = withModJson({ kind: d.kind, name: d.name, license, app: d.app, app_name: d.app_name }, next, matches)
    versions.push({
      n: i + 1,
      message: v.m,
      sha: '',
      commit: '',
      author: v.by ?? d.owner,
      accepted_by: v.accepted ?? null,
      suggestion: v.suggestion ?? null,
      changed: diffPaths(files, full),
      created_at: days(v.at),
      files: full,
    })
    files = full
  }
  const suggestions: MSuggestion[] = (d.suggestions ?? []).map((s) => {
    const base = versions[s.base - 1].files
    const proposed = s.status === 'accepted' && s.accepted_version ? versions[s.accepted_version - 1].files : { ...base, ...(s.files ?? {}) }
    const comments = (s.comments ?? []).map(([by, body, at]) => ({ id: newId('cmt'), author: by, body, created_at: days(at) }))
    return {
      n: s.n,
      title: s.title,
      body: s.body,
      author: s.by,
      status: s.status,
      base: s.base,
      accepted_version: s.accepted_version ?? null,
      files: proposed,
      created_at: days(s.at),
      updated_at: comments.length ? comments[comments.length - 1].created_at : days(s.at),
      comments,
    }
  })
  repos.push({
    id: d.id,
    owner: d.owner,
    slug: d.slug,
    kind: d.kind,
    name: d.name,
    description: d.description,
    license,
    screenshot: d.screenshot ?? null,
    visibility: d.visibility ?? 'public',
    remixed_from: d.remixed_from ?? null,
    removed: d.removed ?? null,
    source_id: d.source_id ?? null,
    created_at: versions[0].created_at,
    updated_at: versions[versions.length - 1].created_at,
    stars: d.stars,
    starred: d.starred ?? false,
    installs: d.installs,
    installed: d.installed ?? false,
    versions,
    suggestions,
  })
}

async function sha256hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function seal(repo: MRepo, v: MVersion) {
  v.sha = await filesSha(v.files)
  const parent = repo.versions[v.n - 2]?.commit ?? ''
  v.commit = (await sha256hex(`${repo.id}\n${parent}\n${v.n}\n${v.sha}`)).slice(0, 40)
}

const ready = (async () => {
  for (const r of repos) for (const v of r.versions) await seal(r, v)

  const hb = repos.find((r) => r.id === 'rep_hb5Dm1')!
  const expires = Date.now() + 55 * MIN
  drafts.set('dft_demo', {
    id: 'dft_demo',
    kind: 'site',
    name: "Hide Reddit's trending row",
    description: 'Removes the "Trending today" row above the feed, and promoted posts in the feed.',
    matches: ['https://www.reddit.com/*'],
    app: null,
    app_name: null,
    files: {
      'style.css': `/* The "Trending today" row above the feed */
shreddit-gallery-carousel,
[data-testid="trending-carousel"] {
  display: none !important;
}
`,
      'script.js': `// Promoted posts look like any other post; they carry a "promoted" attribute.
function hidePromoted() {
  for (const post of document.querySelectorAll('shreddit-ad-post, shreddit-post[promoted]')) {
    post.remove()
  }
}

new MutationObserver(hidePromoted).observe(document.body, { childList: true, subtree: true })
hidePromoted()
`,
    },
    repo: null,
    source_id: 'ext_r3dd1t',
    expires_at: expires,
    owner: null,
  })
  drafts.set('dft_update', {
    id: 'dft_update',
    kind: 'site',
    name: hb.name,
    description: hb.description,
    matches: hb.versions[hb.versions.length - 1] ? modMatches(hb) : [],
    app: null,
    app_name: null,
    files: { ...hb.versions[hb.versions.length - 1].files, 'style.css': HB3_DRAFT },
    repo: null, // filled in on read, so it is always the current repo
    source_id: 'ext_hnbig',
    expires_at: expires,
    owner: ME,
  })
  drafts.set('dft_app', {
    id: 'dft_app',
    kind: 'app',
    name: 'Spotify: no Now Playing panel',
    description: 'Keeps the right-hand Now Playing panel closed, so the library and playlists get the room.',
    matches: [],
    app: 'spotify',
    app_name: 'Spotify',
    files: {
      'style.css': `/* The Now Playing panel on the right */
aside[data-testid="NowPlayingView"],
[data-testid="now-playing-view-container"] {
  display: none !important;
}
`,
    },
    repo: null,
    source_id: 'app_sp0t1',
    expires_at: expires,
    owner: null,
  })

  reports = [
    {
      id: 'rpt_1a2b',
      repo_id: 'rep_au7Kd3',
      reason: 'It might collect data',
      details: 'The script reads every price on the results page. Does it send them anywhere?',
      reporter: 'tobi',
      created_at: ago(2 * HOUR),
      resolved_at: null,
    },
    {
      id: 'rpt_3c4d',
      repo_id: 'rep_ql4Vy9',
      reason: 'It breaks the site',
      details: 'After installing it, the LinkedIn messaging window stays blank until I turn the mod off.',
      reporter: 'kofi',
      created_at: ago(DAY + 3 * HOUR),
      resolved_at: null,
    },
    {
      id: 'rpt_5e6f',
      repo_id: 'rep_pw1Xx0',
      reason: "It gets around a site's rules",
      details: 'This removes paid subscription walls.',
      reporter: 'ines',
      created_at: days(5),
      resolved_at: days(4),
    },
  ]
})()

// Derived fields
function head(r: MRepo): MVersion {
  return r.versions[r.versions.length - 1]
}

function modOf(files: Files): Record<string, unknown> {
  try {
    const m = JSON.parse(files['mod.json'] ?? '{}') as unknown
    return m && typeof m === 'object' ? (m as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function modMatches(r: MRepo): string[] {
  const m = modOf(head(r).files).matches
  return Array.isArray(m) ? m.map(String) : []
}

function siteOf(pattern: string): string | null {
  const m = pattern.match(/^[a-z*]+:\/\/([^/]+)\//i)
  if (!m) return null
  return m[1].replace(/^\*\./, '').replace(/^www\./, '')
}

function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/^\s*\|?\s*-{3,}.*$/gm, ' ')
    .replace(/[|*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function summaryOf(md: string): string {
  const text = plain(md)
  if (text.length <= 160) return text
  const cut = text.slice(0, 159)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 120)).replace(/[\s,.;:]+$/, '')}…`
}

const runsCode = (files: Files) => Object.entries(files).some(([p, text]) => p.endsWith('.js') && text.trim() !== '')

function card(r: MRepo): Repo {
  const h = head(r)
  const mod = modOf(h.files)
  const matches = r.kind === 'site' ? modMatches(r) : []
  const from = r.remixed_from ? repos.find((x) => x.id === r.remixed_from) : null
  const handle = users[r.owner].handle
  return {
    id: r.id,
    handle,
    slug: r.slug,
    url: `${ORIGIN}/mods/${handle}/${r.slug}`,
    clone_url: `${ORIGIN}/mods/${handle}/${r.slug}.git`,
    kind: r.kind,
    name: r.name,
    summary: summaryOf(r.description),
    sites: [...new Set(matches.map(siteOf).filter((s): s is string => !!s))],
    matches,
    app: r.kind === 'app' ? String(mod.app ?? '') || null : null,
    app_name: r.kind === 'app' ? String(mod.app_name ?? '') || null : null,
    license: r.license,
    runs_code: runsCode(h.files),
    head: h.n,
    sha: h.sha,
    stars: r.stars,
    installs: r.installs,
    remixes: repos.filter((x) => x.remixed_from === r.id).length,
    open_suggestions: r.suggestions.filter((s) => s.status === 'open').length,
    screenshot: r.screenshot,
    visibility: r.visibility,
    remixed_from: from ? { handle: users[from.owner].handle, slug: from.slug, name: from.name } : null,
    removed: r.removed,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }
}

const full = (r: MRepo): Repo => ({ ...card(r), description: r.description })

function versionOut(v: MVersion, withFiles: boolean): Version {
  return {
    n: v.n,
    message: v.message,
    sha: v.sha,
    commit: v.commit,
    author: ref(v.author),
    accepted_by: v.accepted_by ? ref(v.accepted_by) : null,
    suggestion: v.suggestion,
    changed: v.changed,
    created_at: v.created_at,
    ...(withFiles ? { files: { ...v.files } } : {}),
  }
}

function suggestionOut(r: MRepo, s: MSuggestion, withFiles: boolean): Suggestion {
  const base = r.versions[s.base - 1]?.files ?? {}
  return {
    n: s.n,
    title: s.title,
    body: s.body,
    author: ref(s.author),
    status: s.status,
    base: s.base,
    accepted_version: s.accepted_version,
    changed: diffPaths(base, s.files),
    comments: s.comments.length,
    created_at: s.created_at,
    updated_at: s.updated_at,
    ...(withFiles ? { files: { ...s.files }, base_files: { ...base } } : {}),
  }
}

const commentOut = (c: MComment): Comment => ({ id: c.id, author: ref(c.author), body: c.body, created_at: c.created_at })

// Responses
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const ok = (body: unknown = { ok: true }) => json(200, body)
const fail = (status: number, error: string, code: string) => json(status, { error, code })
const signedOut = () => fail(401, 'Sign in to do that.', 'signed_out')
const notFound = () => fail(404, 'There is no mod here. It may have been renamed or deleted.', 'not_found')
const notOwner = () => fail(403, "Only the mod's owner can do that.", 'not_owner')

/** Who may see a repo: public ones everyone, private and taken-down ones only their owner (and the admin, for takedowns). */
function visible(r: MRepo, signed: boolean): boolean {
  const mine = signed && r.owner === ME
  if (r.visibility === 'private') return mine
  // Taken down: its owner and the admin (the signed-in demo user) still see it.
  if (r.removed) return signed
  return true
}
const listed = (r: MRepo) => r.visibility === 'public' && !r.removed

function find(handle: string, slug: string, signed: boolean): MRepo | null {
  const owner = keyOf(handle)
  const r = owner ? repos.find((x) => x.owner === owner && x.slug === slug) : null
  return r && visible(r, signed) ? r : null
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2019]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'mod'
  )
}

function freeSlug(owner: string, want: string): string {
  let slug = want
  for (let i = 2; repos.some((r) => r.owner === owner && r.slug === slug); i++) slug = `${want}-${i}`
  return slug
}

const PATTERN = /^(\*|https?):\/\/(\*|\*\.[^/*]+|[^/*]+)\/.*$/
const APP_KEY = /^[a-z0-9][a-z0-9-]{0,79}$/
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/
const FILE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+){0,2}$/

function checkFiles(files: unknown): string | null {
  if (!files || typeof files !== 'object') return 'There are no files to publish.'
  const entries = Object.entries(files as Record<string, unknown>)
  if (entries.length > 30) return 'A mod can have at most 30 files.'
  let total = 0
  for (const [p, text] of entries) {
    if (!FILE_PATH.test(p) || p.split('/').some((s) => s === '.' || s === '..')) return `“${p}” isn't a file name a mod can have.`
    if (typeof text !== 'string') return `“${p}” must be text.`
    if (text.length > 200_000) return `“${p}” is over 200 KB.`
    total += text.length
  }
  if (total > 1_000_000) return 'All files together are over 1 MB.'
  return null
}

type Body = Record<string, unknown> | undefined
const str = (v: unknown) => (typeof v === 'string' ? v : '')

async function addVersion(r: MRepo, files: Files, message: string, author: string, extra: Partial<MVersion> = {}): Promise<MVersion> {
  const h = head(r)
  const v: MVersion = {
    n: h.n + 1,
    message,
    sha: '',
    commit: '',
    author,
    accepted_by: null,
    suggestion: null,
    changed: diffPaths(h.files, files),
    created_at: Date.now(),
    files,
    ...extra,
  }
  r.versions.push(v)
  await seal(r, v)
  r.updated_at = v.created_at
  return v
}

/** Answers one /api/hub/ call the way the server would. `signed` is the demo's sign-in state. */
export async function hubFetch(method: string, url: URL, body: unknown, signed: boolean): Promise<Response> {
  await ready
  const b = (body ?? undefined) as Body
  const path = url.pathname.replace(/^\/api\/hub/, '')
  const q = url.searchParams
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  const write = method !== 'GET'
  if (write && !signed) return signedOut()

  // GET /mods, POST /mods
  if (parts[0] === 'mods' && parts.length === 1) {
    if (method === 'GET') return list(q)
    if (method === 'POST') return publish(b)
  }

  // /mods/:handle/:slug/...
  if (parts[0] === 'mods' && parts.length >= 3) {
    const [, handle, slug, sub, ...rest] = parts
    const r = find(handle, slug, signed)
    if (!r) return notFound()
    const mine = signed && r.owner === ME
    const h = head(r)

    if (!sub) {
      if (method === 'GET') return ok({ repo: full(r), version: versionOut(h, true), viewer: { signed_in: signed, owner: mine, starred: signed && r.starred, handle: signed ? users[ME].handle : null, admin: signed } })
      if (method === 'PATCH') {
        if (!mine) return notOwner()
        if (b?.name !== undefined) {
          const name = str(b.name).trim()
          if (!name || name.length > 80) return fail(400, 'Give the mod a name, up to 80 characters.', 'invalid_name')
          r.name = name
        }
        if (b?.description !== undefined) {
          if (str(b.description).length > 20_000) return fail(400, 'The description is too long.', 'invalid_description')
          r.description = str(b.description)
        }
        if (b?.license !== undefined) {
          if (!(LICENSES as readonly string[]).includes(str(b.license))) return fail(400, 'Pick one of the licenses in the list.', 'invalid_license')
          r.license = str(b.license)
        }
        if (b?.screenshot !== undefined) {
          const shot = b.screenshot === null ? null : str(b.screenshot)
          const bad = shot === null ? null : checkShot(shot)
          if (bad) return bad
          r.screenshot = shot
        }
        if (b?.visibility !== undefined) {
          if (b.visibility !== 'public' && b.visibility !== 'private') return fail(400, 'Visibility is public or private.', 'invalid_visibility')
          r.visibility = b.visibility
        }
        r.updated_at = Date.now()
        return ok({ repo: full(r) })
      }
      if (method === 'DELETE') {
        if (!mine) return notOwner()
        const typed = str(b?.confirm).trim().toLowerCase()
        const handleNow = users[r.owner].handle
        if (![r.slug, `${handleNow}/${r.slug}`, r.name.toLowerCase()].includes(typed)) return fail(400, `Type ${handleNow}/${r.slug} to confirm.`, 'confirm_name')
        repos.splice(repos.indexOf(r), 1)
        return ok()
      }
    }

    if (sub === 'versions') {
      if (method === 'GET' && rest.length === 0) return ok({ versions: [...r.versions].reverse().map((v) => versionOut(v, false)) })
      if (method === 'GET' && rest.length === 1) {
        const v = r.versions[Number(rest[0]) - 1]
        return v ? ok({ version: versionOut(v, true) }) : fail(404, 'There is no such version.', 'not_found')
      }
      if (method === 'POST' && rest.length === 0) {
        if (!mine) return notOwner()
        if (Number(b?.base) !== h.n) return fail(409, `This mod is at version ${h.n} now. Reload and try again.`, 'stale_base')
        const bad = checkFiles(b?.files)
        if (bad) return fail(400, bad, 'invalid_files')
        const files = { ...(b!.files as Files) }
        if (!files['mod.json']) files['mod.json'] = h.files['mod.json']
        if (diffPaths(h.files, files).length === 0) return fail(400, `Nothing changed since version ${h.n}.`, 'no_changes')
        if (r.kind === 'site') {
          const m = modOf(files).matches
          if (!Array.isArray(m) || !m.length || m.some((p) => !PATTERN.test(String(p)))) return fail(400, 'mod.json needs at least one site it runs on.', 'invalid_matches')
        }
        const message = str(b?.message).trim().slice(0, 200) || `Version ${h.n + 1}`
        const v = await addVersion(r, files, message, ME)
        if (b?.source_id) r.source_id = str(b.source_id)
        return ok({ version: versionOut(v, false), repo: full(r) })
      }
    }

    if (sub === 'raw' && method === 'GET' && rest.length >= 2) {
      const v = r.versions[Number(rest[0]) - 1]
      const file = rest.slice(1).join('/')
      const text = v?.files[file]
      if (text === undefined) return fail(404, 'There is no such file.', 'not_found')
      return new Response(text, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }

    if (sub === 'suggestions') {
      if (method === 'GET' && rest.length === 0) {
        const status = q.get('status') ?? 'open'
        const list = r.suggestions.filter((s) => status === 'all' || s.status === status).sort((a, z) => z.created_at - a.created_at)
        return ok({ suggestions: list.map((s) => suggestionOut(r, s, false)) })
      }
      if (method === 'POST' && rest.length === 0) {
        const title = str(b?.title).trim()
        if (!title || title.length > 120) return fail(400, 'Give the suggestion a title, up to 120 characters.', 'invalid_title')
        const base = r.versions[Number(b?.base) - 1]
        if (!base) return fail(400, 'That version is not part of this mod.', 'invalid_base')
        const bad = checkFiles(b?.files)
        if (bad) return fail(400, bad, 'invalid_files')
        const files = { ...(b!.files as Files) }
        if (!files['mod.json']) files['mod.json'] = base.files['mod.json']
        if (diffPaths(base.files, files).length === 0) return fail(400, 'The suggestion changes nothing yet.', 'no_changes')
        const s: MSuggestion = {
          n: Math.max(0, ...r.suggestions.map((x) => x.n)) + 1,
          title,
          body: str(b?.body).slice(0, 10_000),
          author: ME,
          status: 'open',
          base: base.n,
          accepted_version: null,
          files,
          created_at: Date.now(),
          updated_at: Date.now(),
          comments: [],
        }
        r.suggestions.push(s)
        return ok({ suggestion: suggestionOut(r, s, true) })
      }
      const s = r.suggestions.find((x) => x.n === Number(rest[0]))
      if (!s) return fail(404, 'There is no such suggestion.', 'not_found')
      const action = rest[1]
      if (method === 'GET' && !action) return ok({ suggestion: suggestionOut(r, s, true), comments: s.comments.map(commentOut) })
      if (method === 'POST' && action === 'comments') {
        const text = str(b?.body).trim()
        if (!text) return fail(400, 'Write something first.', 'invalid_body')
        if (text.length > 5000) return fail(400, 'Comments can be up to 5,000 characters.', 'invalid_body')
        const c: MComment = { id: newId('cmt'), author: ME, body: text, created_at: Date.now() }
        s.comments.push(c)
        s.updated_at = c.created_at
        return ok({ comment: commentOut(c) })
      }
      if (method === 'POST' && action === 'accept') {
        if (!mine) return notOwner()
        if (s.status !== 'open') return fail(409, 'This suggestion is already ' + s.status + '.', 'not_open')
        // Made on an older version: apply only the files it changed onto the newest one.
        const base = r.versions[s.base - 1].files
        const files = { ...h.files }
        for (const p of diffPaths(base, s.files)) {
          if (s.files[p] === undefined) delete files[p]
          else files[p] = s.files[p]
        }
        if (diffPaths(h.files, files).length === 0) return fail(409, 'The newest version already has these changes.', 'no_changes')
        const v = await addVersion(r, files, s.title, s.author, { accepted_by: ME, suggestion: s.n })
        s.status = 'accepted'
        s.accepted_version = v.n
        s.updated_at = v.created_at
        return ok({ version: versionOut(v, false), suggestion: suggestionOut(r, s, false) })
      }
      if (method === 'POST' && action === 'close') {
        if (!mine && s.author !== ME) return fail(403, 'Only the mod’s owner or the person who suggested it can close this.', 'not_owner')
        if (s.status !== 'open') return fail(409, 'This suggestion is already ' + s.status + '.', 'not_open')
        s.status = 'closed'
        s.updated_at = Date.now()
        return ok({ suggestion: suggestionOut(r, s, false) })
      }
    }

    if (method === 'POST' && rest.length === 0) {
      if (r.removed) return fail(410, 'BeeDazzle took this mod down.', 'removed')
      if (sub === 'star') {
        const on = b?.on !== false
        if (on !== r.starred) {
          r.starred = on
          r.stars += on ? 1 : -1
        }
        return ok({ stars: r.stars, starred: r.starred })
      }
      if (sub === 'remix') {
        const copy: MRepo = {
          ...r,
          id: newId('rep'),
          owner: ME,
          slug: freeSlug(ME, r.slug),
          visibility: 'private',
          remixed_from: r.id,
          removed: null,
          source_id: null,
          created_at: Date.now(),
          updated_at: Date.now(),
          stars: 0,
          starred: false,
          installs: 0,
          installed: false,
          suggestions: [],
          versions: [],
        }
        const v: MVersion = {
          n: 1,
          message: `Remix of @${users[r.owner].handle}/${r.slug}`,
          sha: '',
          commit: '',
          author: ME,
          accepted_by: null,
          suggestion: null,
          changed: Object.keys(h.files).sort(),
          created_at: Date.now(),
          files: { ...h.files },
        }
        copy.versions.push(v)
        await seal(copy, v)
        repos.push(copy)
        return ok({ repo: full(copy) })
      }
      if (sub === 'installs') {
        if (!r.installed) {
          r.installed = true
          r.installs += 1
        }
        return ok({ installs: r.installs })
      }
      if (sub === 'queue') {
        const n = Number(b?.version ?? h.n)
        if (!r.versions[n - 1]) return fail(400, 'That version is not part of this mod.', 'invalid_version')
        return ok({ ok: true, id: newId('inq') })
      }
      if (sub === 'report') {
        const reason = str(b?.reason).trim()
        if (!reason) return fail(400, 'Pick a reason.', 'invalid_reason')
        reports.unshift({ id: newId('rpt'), repo_id: r.id, reason: reason.slice(0, 120), details: str(b?.details).trim().slice(0, 2000), reporter: ME, created_at: Date.now(), resolved_at: null })
        return ok()
      }
    }
    return fail(404, 'Not found.', 'not_found')
  }

  // GET /users/:handle
  if (parts[0] === 'users' && parts.length === 2 && method === 'GET') {
    const key = keyOf(parts[1])
    const own = !!key && signed && key === ME
    const mods = key ? repos.filter((r) => r.owner === key && (listed(r) || own)) : []
    if (!key || !mods.some(listed)) return fail(404, 'Nobody here has shared a mod yet.', 'not_found')
    mods.sort((a, z) => z.installs - a.installs || z.updated_at - a.updated_at)
    return ok({ user: { handle: users[key].handle, joined_at: users[key].joined_at }, mods: mods.map(card) })
  }

  // GET /check?ids=
  if (parts[0] === 'check' && method === 'GET') {
    const out: Record<string, unknown> = {}
    for (const id of (q.get('ids') ?? '').split(',').filter(Boolean).slice(0, 100)) {
      const r = repos.find((x) => x.id === id)
      if (!r) out[id] = { status: 'unavailable' }
      else if (r.removed) out[id] = { handle: users[r.owner].handle, slug: r.slug, head: head(r).n, sha: head(r).sha, status: 'removed', reason: r.removed.reason }
      else out[id] = { handle: users[r.owner].handle, slug: r.slug, head: head(r).n, sha: head(r).sha, status: r.visibility === 'public' ? 'public' : 'unavailable' }
    }
    return ok({ mods: out })
  }

  // /me
  if (parts[0] === 'me') {
    if (!signed) return signedOut()
    if (parts.length === 1 && method === 'GET') return ok({ handle: users[ME].handle, mods: repos.filter((r) => r.owner === ME).sort((a, z) => z.updated_at - a.updated_at).map(card) })
    if (parts.length === 1 && method === 'PATCH') {
      const want = str(b?.handle).trim().toLowerCase()
      if (!HANDLE.test(want)) return fail(400, 'Use 3 to 32 lowercase letters, numbers or dashes, starting and ending with a letter or number.', 'invalid_handle')
      if (want === users[ME].handle) return ok({ handle: want })
      if (RESERVED.has(want)) return fail(409, 'That name is reserved. Try another one.', 'handle_reserved')
      if (keyOf(want)) return fail(409, 'Someone already uses that name.', 'handle_taken')
      users[ME].handle = want
      return ok({ handle: want })
    }
    if (parts[1] === 'source' && parts.length === 3 && method === 'GET') {
      const r = repos.find((x) => x.owner === ME && x.source_id === parts[2])
      return ok({ repo: r ? full(r) : null })
    }
  }

  // GET /drafts/:id
  if (parts[0] === 'drafts' && parts.length === 2 && method === 'GET') {
    const d = drafts.get(parts[1])
    if (!d || d.expires_at < Date.now()) return fail(404, 'This draft has expired or was already published. Share the mod again from where you made it.', 'not_found')
    if (d.owner && (!signed || d.owner !== ME)) return fail(404, 'This draft has expired or was already published. Share the mod again from where you made it.', 'not_found')
    const repo = d.id === 'dft_update' ? repos.find((r) => r.id === 'rep_hb5Dm1') : null
    const draft: Draft = { id: d.id, kind: d.kind, name: d.name, description: d.description, matches: d.matches, app: d.app, app_name: d.app_name, files: { ...d.files }, repo: repo ? full(repo) : null, source_id: d.source_id, expires_at: d.expires_at }
    return ok({ draft })
  }

  // /admin
  if (parts[0] === 'admin') {
    if (!signed) return signedOut()
    if (parts[1] === 'reports' && method === 'GET') {
      const open = reports.filter((x) => !x.resolved_at && repos.some((r) => r.id === x.repo_id))
      return ok({
        reports: open.map((x) => ({ id: x.id, repo: card(repos.find((r) => r.id === x.repo_id)!), reason: x.reason, details: x.details, reporter: ref(x.reporter), created_at: x.created_at, resolved_at: x.resolved_at })),
        removed: repos.filter((r) => r.removed).sort((a, z) => z.removed!.at - a.removed!.at).map(card),
      })
    }
    if (method === 'POST' && parts[1] === 'takedown') {
      const r = repos.find((x) => x.id === str(b?.repo_id))
      if (!r) return notFound()
      const reason = str(b?.reason).trim()
      if (!reason) return fail(400, 'Say why, in a sentence. Its owner sees it.', 'invalid_reason')
      r.removed = { at: Date.now(), reason: reason.slice(0, 300) }
      for (const x of reports) if (x.repo_id === r.id && !x.resolved_at) x.resolved_at = Date.now()
      return ok()
    }
    if (method === 'POST' && parts[1] === 'restore') {
      const r = repos.find((x) => x.id === str(b?.repo_id))
      if (!r) return notFound()
      r.removed = null
      return ok()
    }
    if (method === 'POST' && parts[1] === 'dismiss') {
      const x = reports.find((y) => y.id === str(b?.report_id))
      if (!x) return fail(404, 'That report is already handled.', 'not_found')
      x.resolved_at = Date.now()
      return ok()
    }
  }

  return fail(404, 'Not found.', 'not_found')
}

function checkShot(shot: string): Response | null {
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(shot)) return fail(400, 'The screenshot must be a PNG, JPEG or WebP image.', 'invalid_screenshot')
  const bytes = Math.floor(((shot.length - shot.indexOf(',') - 1) * 3) / 4)
  if (bytes > 600 * 1024) return fail(400, 'The screenshot is over 600 KB. Use a smaller one.', 'screenshot_too_big')
  return null
}

function list(q: URLSearchParams): Response {
  const kind = q.get('kind')
  const app = q.get('app')
  const site = q.get('site')?.toLowerCase().replace(/^www\./, '')
  const text = (q.get('q') ?? '').trim().toLowerCase()
  const sort = q.get('sort') ?? 'popular'
  let mods = repos.filter(listed).map(card)
  if (kind !== 'all') mods = mods.filter((m) => m.kind === (kind === 'app' ? 'app' : 'site'))
  if (app) mods = mods.filter((m) => m.app === app)
  if (site) mods = mods.filter((m) => m.sites.some((s) => s === site || s.endsWith(`.${site}`)))
  if (text) {
    const words = text.split(/\s+/)
    mods = mods.filter((m) => {
      const hay = [m.name, m.summary, m.handle, m.app_name ?? '', m.app ?? '', ...m.sites].join(' ').toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }
  if (sort === 'new') mods.sort((a, z) => z.created_at - a.created_at)
  else if (sort === 'stars') mods.sort((a, z) => z.stars - a.stars || z.installs - a.installs)
  else mods.sort((a, z) => z.installs + z.stars * 5 - (a.installs + a.stars * 5))
  const from = Math.max(0, Number(q.get('cursor') ?? 0) || 0)
  const page = mods.slice(from, from + PAGE)
  return ok({ mods: page, next: from + PAGE < mods.length ? String(from + PAGE) : null })
}

async function publish(b: Body): Promise<Response> {
  const kind = b?.kind
  if (kind !== 'site' && kind !== 'app') return fail(400, 'Say whether this mod is for a website or an app.', 'invalid_kind')
  const name = str(b?.name).trim()
  if (!name || name.length > 80) return fail(400, 'Give the mod a name, up to 80 characters.', 'invalid_name')
  const license = str(b?.license) || 'MIT'
  if (!(LICENSES as readonly string[]).includes(license)) return fail(400, 'Pick one of the licenses in the list.', 'invalid_license')
  const description = str(b?.description)
  if (description.length > 20_000) return fail(400, 'The description is too long.', 'invalid_description')
  const bad = checkFiles(b?.files)
  if (bad) return fail(400, bad, 'invalid_files')
  const files = { ...(b!.files as Files) }
  let matches: string[] = []
  let app: string | null = null
  let app_name: string | null = null
  if (kind === 'site') {
    matches = (Array.isArray(b?.matches) ? (b!.matches as unknown[]) : []).map((m) => String(m).trim()).filter(Boolean)
    if (!matches.length) return fail(400, 'Add at least one site it runs on.', 'invalid_matches')
    const wrong = matches.find((m) => !PATTERN.test(m))
    if (wrong) return fail(400, `“${wrong}” isn't an address pattern Chrome understands. Try https://www.example.com/*`, 'invalid_matches')
    if (!['style.css', 'script.js'].some((p) => (files[p] ?? '').trim())) return fail(400, "There's no CSS or JavaScript to publish.", 'empty')
    const extra = Object.keys(files).find((p) => !['mod.json', 'style.css', 'script.js', 'README.md'].includes(p))
    if (extra) return fail(400, `A site mod can only have style.css, script.js and README.md, not “${extra}”.`, 'invalid_files')
  } else {
    app = str(b?.app).trim()
    app_name = str(b?.app_name).trim()
    if (!APP_KEY.test(app)) return fail(400, 'The app key is lowercase letters, numbers and dashes, like spotify.', 'invalid_app')
    if (!app_name) return fail(400, "Say which app it's for.", 'invalid_app')
    if (!Object.entries(files).some(([p, t]) => p !== 'mod.json' && t.trim())) return fail(400, 'There are no files to publish.', 'empty')
  }
  const shot = b?.screenshot ? str(b.screenshot) : null
  if (shot) {
    const badShot = checkShot(shot)
    if (badShot) return badShot
  }
  const r: MRepo = {
    id: newId('rep'),
    owner: ME,
    slug: freeSlug(ME, slugify(name)),
    kind,
    name,
    description,
    license,
    screenshot: shot,
    visibility: 'public',
    remixed_from: null,
    removed: null,
    source_id: b?.source_id ? str(b.source_id) : null,
    created_at: Date.now(),
    updated_at: Date.now(),
    stars: 0,
    starred: false,
    installs: 0,
    installed: false,
    versions: [],
    suggestions: [],
  }
  const withMod = withModJson({ kind, name, license, app, app_name }, files, matches)
  const v: MVersion = {
    n: 1,
    message: str(b?.message).trim().slice(0, 200) || 'First version',
    sha: '',
    commit: '',
    author: ME,
    accepted_by: null,
    suggestion: null,
    changed: Object.keys(withMod).sort(),
    created_at: Date.now(),
    files: withMod,
  }
  r.versions.push(v)
  await seal(r, v)
  repos.push(r)
  if (b?.draft) drafts.delete(str(b.draft))
  return ok({ repo: full(r) })
}
