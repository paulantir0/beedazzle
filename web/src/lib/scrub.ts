// What never leaves the page in analytics (lib/analytics.ts): email addresses, IP addresses, BeeDazzle
// tokens and other API keys, sign-in codes and browser link codes, and secret values in URLs. Session
// replays pass every text and attribute through these, and every event goes through scrubEvent before
// it is sent. Pure functions with no browser globals, so test/analytics.test.cjs runs them in Node.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(?:\/\d{1,2})?\b/g
// Candidates only: a real IPv6 address has "::" or all eight groups, which rules out times like 12:30:45.
const IPV6 = /(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?:\/\d{1,3})?/g
// BeeDazzle's own (bd_agent_…, bd_browser_…, even the short prefix the dashboard shows), then other
// providers' keys people paste: Anthropic, OpenAI, OpenRouter, Google, GitHub, Slack, PostHog personal.
const SECRET =
  /\bbd_[a-z]+_[A-Za-z0-9]*|\b(?:sk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|phx_[A-Za-z0-9]{20,}|(?:ses|lnk|dtk|cli)_[A-Za-z0-9]{20,})/g
// The 6-digit sign-in code, and the ABCD-EFGH code that links a browser or the app.
const CODE = /\b\d{6}\b|\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/g
// Query parameters whose values are secrets or personal: the magic link's token, the email on the code
// page, link and OAuth codes and state.
const PARAM = /([?&#](?:token|email|code|user_code|device_code|state|request|secret|key|api_key)=)[^&#"'\s]*/gi

const stars = (s: string) => '*'.repeat(s.length)

function isIpv6(s: string): boolean {
  const colons = s.split('/')[0].split(':').length - 1
  return s.includes('::') ? colons >= 2 && /[0-9A-Fa-f]/.test(s) : colons === 7
}

/** Text with every secret-looking or personal part replaced by asterisks of the same length. */
export function scrubText(text: string): string {
  if (!text) return text
  return text
    .replace(PARAM, (_, name: string) => `${name}redacted`)
    .replace(EMAIL, stars)
    .replace(SECRET, stars)
    .replace(IPV6, (m) => (isIpv6(m) ? stars(m) : m))
    .replace(IPV4, stars)
    .replace(CODE, stars)
}

// Attributes that hold drawing data or styling, never anything personal. Their numbers ("M12.5.3.4")
// could look like an address, so they are left alone.
const PLAIN_ATTRIBUTES = new Set(['class', 'style', 'id', 'd', 'points', 'viewBox', 'transform', 'width', 'height', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'fill', 'stroke', 'role', 'type', 'rel', 'target', 'lang', 'dir', 'tabindex'])

/** For session replay's maskAttributeFn: titles, labels, links and the like, scrubbed. */
export function scrubAttribute(name: string, value: string): string {
  return PLAIN_ATTRIBUTES.has(name) ? value : scrubText(value)
}

/** Any value, deeply: strings scrubbed, objects and arrays walked (to `depth` levels), the rest kept. */
export function scrubValue<T>(value: T, depth = 6): T {
  if (typeof value === 'string') return scrubText(value) as T
  if (!value || typeof value !== 'object' || depth <= 0) return value
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth - 1)) as T
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = scrubValue(v, depth - 1)
  return out as T
}

interface ReplayEvent {
  type?: number
  data?: { href?: string; plugin?: string; payload?: { href?: string; payload?: unknown; trace?: unknown; requests?: unknown } }
}

// Person properties: the account's own email is the one personal value sent on purpose (identify, after
// sign-in, unless the account turned analytics off). Everything else in them is scrubbed.
function scrubPerson(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return scrubValue(value)
  const { email, ...rest } = value as Record<string, unknown>
  return email === undefined ? scrubValue(rest) : { ...scrubValue(rest), email }
}

/** One event as PostHog is about to send it ($snapshot replays included), with nothing private left in it. */
export function scrubEvent<E extends { event?: string; properties?: Record<string, unknown>; $set?: unknown; $set_once?: unknown }>(e: E): E {
  const { $snapshot_data: snapshot, $set: propSet, $set_once: propSetOnce, ...props } = e.properties ?? {}
  const out = { ...e, properties: scrubValue(props) } as E
  if (propSet !== undefined) out.properties!.$set = scrubPerson(propSet)
  if (propSetOnce !== undefined) out.properties!.$set_once = scrubPerson(propSetOnce)
  if ('$set' in e) out.$set = scrubPerson(e.$set)
  if ('$set_once' in e) out.$set_once = scrubPerson(e.$set_once)
  if (snapshot !== undefined) {
    // Replays are large: their text and attributes were scrubbed while recording, so what is left to do
    // here is what rrweb records itself: page addresses (meta events, PostHog's URL-change events), and
    // the console and network plugins' messages and request addresses.
    if (Array.isArray(snapshot)) {
      for (const r of snapshot as ReplayEvent[]) {
        const d = r?.data
        if (!d) continue
        if (r.type === 4 && typeof d.href === 'string') d.href = scrubText(d.href)
        if (r.type === 5 && typeof d.payload?.href === 'string') d.payload.href = scrubText(d.payload.href)
        if (r.type === 6 && d.payload) {
          if (d.plugin?.includes('console')) {
            d.payload.payload = scrubValue(d.payload.payload, 3)
            d.payload.trace = scrubValue(d.payload.trace, 2)
          } else if (d.plugin?.includes('network')) d.payload.requests = scrubValue(d.payload.requests, 3)
        }
      }
    }
    out.properties = { ...out.properties, $snapshot_data: snapshot }
  }
  return out
}

/** Do Not Track or Global Privacy Control, from navigator (and the old window.doNotTrack). */
export function browserSaysNo(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } | undefined, win?: { doNotTrack?: string | null }): boolean {
  const yes = (v: unknown) => v === true || v === 1 || v === '1' || v === 'yes'
  return yes(nav?.doNotTrack) || yes(nav?.globalPrivacyControl) || yes(win?.doNotTrack)
}
