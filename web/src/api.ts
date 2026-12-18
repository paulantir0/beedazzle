// REST client for the BeeDazzle website API (docs/API.md, "Website API (cookie)").
// Every call goes through request(): relative /api/... URLs with credentials, so the __Host-bd_session
// cookie rides along. With VITE_MOCK=1 the same wrapper hands calls to src/mock.ts instead.

export type Scope = 'read' | 'act' | 'mods' | 'code' | 'network' | 'sensitive'
export const SCOPES: Scope[] = ['read', 'act', 'mods', 'code', 'network', 'sensitive']

export interface User {
  id: string
  email: string
  created_at: number
}

export interface Settings {
  alert_new_ip: boolean
  alert_new_browser: boolean
  /** "Share usage analytics": false stops PostHog on the website and on the server for this account. */
  share_analytics: boolean
}

export interface TrafficCounts {
  visits: number
  visitors: number
  downloads: number
  downloaders: number
}

export interface TrafficPeriod extends TrafficCounts {
  from: number
  converted: number
  series: (TrafficCounts & { at: number })[]
  platforms: { name: 'macos' | 'windows' | 'linux' | 'extension'; downloads: number; downloaders: number }[]
  sources: { name: string; visitors: number; converted: number }[]
}

export interface TrafficReport {
  generatedAt: number
  windows: Record<1 | 7 | 30, TrafficPeriod>
}

export interface Me {
  can_read_traffic?: boolean
  /** Agent servers are on for this account: the dashboard shows Servers. */
  servers?: boolean
  user: User
  settings: Settings
}

export interface BrowserRef {
  id: string
  name: string
}

export interface Mod {
  id: string
  name: string
  description: string
  matches: string[]
  enabled: boolean
  kinds: ('css' | 'js')[]
  browser: BrowserRef | null
  created_at: number
  updated_at: number
  /** Set when it was installed from the mod hub (someone's public mod). */
  source?: { repo_id: string; handle: string | null; slug: string | null; version: number | null } | null
}

export interface ModDetail extends Mod {
  css: string
  js: string
}

export interface Site {
  domain: string
  mods: Mod[]
  updated_at: number
}

export type EventKind = 'auth' | 'agent' | 'browser' | 'security' | 'mods' | 'servers'
export type ActorType = 'web' | 'agent' | 'oauth' | 'browser' | 'system'

export interface Actor {
  type: ActorType
  id: string
  name: string
}

export interface ActivityEvent {
  id: string
  at: number
  kind: EventKind
  action: string
  ip: string
  location: string | null
  actor: Actor
  target: string | null
  detail: Record<string, unknown>
  ok: boolean
}

export interface ActivityPage {
  events: ActivityEvent[]
  next_before: number | null
}

export interface IpEntry {
  ip: string
  first_seen: number
  last_seen: number
  count: number
  actors: Actor[]
  last_action: string | null
  trusted: boolean
  /** Not in the contract yet; shown when the server sends it. */
  location?: string | null
}

export interface Session {
  id: string
  current: boolean
  ip: string
  user_agent: string
  created_at: number
  last_seen_at: number
}

export interface LinkedBrowser {
  id: string
  name: string
  user_agent: string
  connected: boolean
  /** Whether Chrome's "Allow User Scripts" is on for the extension; null while it isn't connected. */
  user_scripts?: boolean | null
  last_ip: string | null
  last_seen_at: number | null
  created_at: number
}

/** Something signed in for dictation only (a desktop token): the BeeDazzle app on a computer, or the extension's side panel. */
export interface LinkedDesktop {
  id: string
  name: string
  user_agent: string | null
  /** A dictation stream is open right now. */
  dictating: boolean
  last_ip: string | null
  last_used_at: number | null
  created_at: number
}

/** Dictation time used today (UTC) by the whole account. */
export interface DictationUsage {
  day: string
  seconds: number
  streams: number
  limit_seconds: number
}

export interface Token {
  id: string
  name: string
  prefix: string
  kind: 'agent' | 'oauth'
  client: string | null
  scopes: Scope[]
  created_at: number
  last_used_at: number | null
  last_ip: string | null
  expires_at: number | null
}

/** Ready-to-paste setup for each agent. Strings, with the secret already filled in. */
export interface Setup {
  claude_code: string
  codex: string
  gemini: string
  cursor: string
  generic_url: string
  /** One prompt to paste into any agent: it configures itself and checks the connection. */
  agent_prompt: string
}

/** GET /api/setup: what's done of install extension, link it, connect an agent, first mod. */
export interface SetupState {
  extension: {
    linked: boolean
    connected: boolean
    user_scripts: boolean | null
    browser: { id: string; name: string } | null
  }
  agent: {
    tokens: number
    used: boolean
    name: string | null
    last_used_at: number | null
  }
  /** Signed in to the BeeDazzle app on a computer (dictation). Missing from servers before it. */
  app?: { linked: boolean; name: string | null }
  mods: number
  done: boolean
}

/** GET /api/stats: "What you've done" on the dashboard's Home (server/src/stats.js). */
export interface Stats {
  /** made: every change saved so far (deleted ones too); saved/on: kept now, switched on now; week: new or edited in 7 days */
  changes: { made: number; saved: number; on: number; week: number }
  sites: number
  /** Apps (Discord, Slack…) changed; null while the server can't see them (they stay in the BeeDazzle app). */
  apps: number | null
  /** Agent tool calls; agents = how many different agents made them. */
  requests: { total: number; week: number; agents: number }
  /** The activity log keeps 180 days: counts taken from it start here. */
  since: number
}

export interface CreatedToken {
  token: Token
  secret: string
  setup: Setup
}

export interface DeviceRequest {
  user_code: string
  /** What asked: the extension linking a browser ('browser'), or a sign-in for dictation only ('desktop': the BeeDazzle app or the extension's side panel). */
  client?: 'browser' | 'desktop'
  name?: string
  browser_name: string
  created_at: number
  expires_at: number
  ip: string
}

export interface OAuthRequest {
  id: string
  client: { id: string; name: string; redirect_host: string }
  scopes: Scope[]
}

/** BeeDazzle AI: Claude and GPT models paid by BeeDazzle's free credits, or by the user's own key. */
export type AiProvider = 'anthropic' | 'openai'
export type AiVia = 'credits' | 'own_key'

/** The user's own key as the server shows it: never the key itself. */
export interface AiKey {
  last4: string
  added_at: number
}

export type AiKeys = Record<AiProvider, AiKey | null>

export interface AiModel {
  id: string
  label: string
  provider: AiProvider
  /** Where its requests go now: the credits, or the provider with the user's key. */
  via: AiVia
  /** USD per million tokens. */
  price: { input: number; output: number; cache_read: number; cache_write: number }
}

/** GET /api/ai/balance. Dollars are USD. */
export interface AiBalance {
  /** The server has BeeDazzle AI set up. */
  available: boolean
  /** All-time cost of this account's requests, credits and own keys (own keys at list price). */
  used_usd: number
  requests: number
  credits: {
    granted: boolean
    grant_usd: number
    used_usd: number
    /** Held for requests running now. */
    reserved_usd: number
    left_usd: number
    granted_at: number | null
    /** Free grants still to give out. */
    spots_left: number
  }
  keys: AiKeys
  models: AiModel[]
  /** YYYY-MM-DD */
  prices_as_of: string
  /** The plan's monthly credits and prepaid credits; null while paid plans are off. Missing from servers before them. */
  paid?: { plan: PlanId; plan_name: string; monthly_left_usd: number | null; prepaid_left_usd: number; left_usd: number } | null
}

export interface AiUsageDay {
  /** YYYY-MM-DD, UTC */
  day: string
  usd: number
  requests: number
  /** USD by model id. */
  models: Record<string, number>
}

export interface AiUsageModel {
  id: string
  label: string
  requests: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  usd: number
}

export interface AiRequest {
  id: string
  at: number
  /** A model id, and its label. */
  model: string
  label: string
  via: AiVia
  input_tokens: number
  output_tokens: number
  usd: number
  ok: boolean
  ms: number | null
  error: string | null
  /** The chat it belongs to, and the site that chat started on. Missing from servers before chats were kept. */
  chat_id?: string | null
  site?: string | null
  /** Which credits paid for it, in the order they were spent; empty with your own key. Missing from servers before plans. */
  paid_by?: CreditKind[]
}

/** GET /api/ai/usage. `days` holds every day of the window, zeros included, oldest first. */
export interface AiUsage {
  days: AiUsageDay[]
  models: AiUsageModel[]
  recent: AiRequest[]
}

/** Agent servers: small Linux servers BeeDazzle runs for the account's agents (GET /api/servers). */
export type ServerKind = 'keep' | 'ephemeral'
export type ServerState = 'starting' | 'running' | 'stopping' | 'stopped' | 'failed' | 'deleting'
export type ServerStopReason = 'idle' | 'you' | 'agent' | 'hours' | 'plan' | 'admin' | 'lifetime' | 'error' | 'interrupted' | 'paused'

export interface ServerSize {
  id: string
  label: string
  vcpus: number
  memory_gb: number
  disk_gb: number
}

/** An SSH key that can connect to one server. The private half is only ever in CreatedServerKey. */
export interface ServerKey {
  id: string
  name: string
  /** "SHA256:…" */
  fingerprint: string
  created_at: number
  last_used_at: number | null
}

export interface Server {
  id: string
  name: string
  kind: ServerKind
  /** A ServerSize id. */
  size: string
  state: ServerState
  url: string | null
  port: number | null
  service: { command: string } | null
  created_at: number
  started_at: number | null
  stopped_at: number | null
  last_active_at: number | null
  /** Running: when it stops (keep) or is deleted (ephemeral) if nothing uses it. */
  idle_stop_at: number | null
  /** Ephemeral: deleted by then at the latest. */
  expires_at: number | null
  stop_reason: ServerStopReason | null
  error: string | null
  /** Hours it ran this period (up to 4 decimals). */
  hours: number
  /** type 'web' is the dashboard ("you"); 'system' or an empty name is BeeDazzle. */
  created_by: { type: 'agent' | 'oauth' | 'web' | 'system'; name: string }
  /** BeeDazzle took it down (off the web, stopped): it can't start. */
  taken_down?: { at: number; reason: string } | null
  keys: ServerKey[]
}

export interface ServerSsh {
  host: string
  port: number
  user: string
  /** Keys a server holds at once; a new one past this replaces the oldest. */
  max_keys?: number
}

export interface ServersPlan {
  /** The account's plan includes servers. */
  allowed: boolean
  name: string | null
  /** Servers the plan allows. */
  max: number
  /** How many of them can run at once. */
  running: number
  hours_per_month: number
  /** Servers keep running past the included hours (paid from prepaid credits when extra_hour_usd is set). */
  overage: boolean
  /** What each hour past the included ones costs, from prepaid credits; null when there are none. */
  extra_hour_usd?: number | null
  sizes: ServerSize[]
  kinds: ServerKind[]
  idle_minutes: number
  ephemeral_hours: number
}

export interface ServersUsage {
  hours: number
  /** null on plans with overage: hours past the included ones are paid for instead of refused. */
  hours_left: number | null
  period_start: number
  period_end: number
  by_server: { id: string; name: string; hours: number }[]
}

export interface ServersOn {
  enabled: true
  plan: ServersPlan
  usage: ServersUsage
  ssh: ServerSsh
  servers: Server[]
}

/** GET /api/servers. With enabled false the feature isn't on for this account, and that's all it says. */
export type Servers = ServersOn | { enabled: false; servers: [] }

/** POST /api/servers/:id/keys: the private key, shown once. */
export interface CreatedServerKey {
  key: { id: string; fingerprint: string; private_key: string; public_key: string }
  ssh: ServerSsh & { command: string }
}

/** One line of a server's history (GET /api/servers/:id/events). */
export interface ServerEvent {
  at: number
  action: string
  by: { type: string; name: string }
  detail: Record<string, unknown>
}

/** A BeeDazzle AI chat the server kept (the extension's chats on credits or a key saved on the dashboard). */
export interface AiChat {
  id: string
  /** From what was first asked, at most 120 characters. */
  title: string
  /** The hostname the chat started on. */
  site: string | null
  /** Every model it used, first used first. */
  models: { id: string; label: string }[]
  via: AiVia | 'both'
  created_at: number
  updated_at: number
  requests: number
  /** Cached tokens included. */
  input_tokens: number
  output_tokens: number
  /** Own-key requests at the provider's list price, an estimate. */
  usd: number
  /** False when its last request failed; `error` says why. */
  ok: boolean
  error: string | null
}

/**
 * One piece of a chat message. `trimmed` marks a piece shortened or emptied to keep a very long chat
 * within its size.
 */
export type AiChatPart =
  /** user: what was asked; assistant: its reply (plain text, never HTML) */
  | { type: 'text'; text: string; trimmed?: boolean }
  /** user: the page the message was sent from */
  | { type: 'page'; url: string; title: string }
  /** user: what BeeDazzle sent along with the message (page outline, the site's saved changes, errors) */
  | { type: 'context'; text: string; trimmed?: boolean }
  /** a picture, not kept */
  | { type: 'picture' }
  /** assistant: a tool call */
  | { type: 'tool'; id: string; name: string; input: Record<string, unknown>; trimmed?: boolean }
  /** user: what that tool answered, matched to its call by id */
  | { type: 'tool_result'; id: string; name: string | null; text: string; error: boolean; trimmed?: boolean }

export interface AiChatMessage {
  role: 'user' | 'assistant'
  parts: AiChatPart[]
}

/** GET /api/ai/chats/:id. `requests` are the chat's requests, oldest first. */
export interface AiChatDetail {
  chat: AiChat & { messages: AiChatMessage[]; trimmed: boolean }
  requests: AiRequest[]
}

/** GET /api/ai/chats: newest first (by updated_at); `next` is the cursor for the page after. */
export interface AiChatPage {
  chats: AiChat[]
  next: string | null
  total: number
}

/** Paid plans (docs/API.md, "Plans, pricing and paying"). Every number comes from server/src/plans.js. */
export type PlanId = 'free' | 'payg' | 'plus' | 'pro'
/** The credits BeeDazzle AI spends, in this order. */
export type CreditKind = 'free' | 'monthly' | 'prepaid'

/** USD per million tokens. */
export interface TokenPrice {
  input: number
  output: number
}

/**
 * What a plan includes of agent servers: how many at once, running hours a billing period between them,
 * storage for their files, the sizes allowed, and what each hour past the included ones costs (from prepaid credits).
 */
export interface PlanServers {
  max: number
  hours_per_month: number
  storage_gb: number
  extra_hour_usd: number
  sizes: { id: string; label: string; vcpus: number; memory_gb: number }[]
}

/** A monthly subscription. `ai_usd` is its monthly credits; they pay Bedrock's price × (1 + markup). */
export interface Plan {
  id: Exclude<PlanId, 'free' | 'payg'>
  name: string
  blurb: string
  monthly_usd: number
  ai_usd: number
  markup: number
  servers: PlanServers | null
}

/** A prepaid credits pack: its price is the credits it adds. */
export interface CreditPack {
  id: string
  usd: number
}

/** GET /api/billing/plans (no sign-in needed). Without Stripe on the server only `available`, `currency` and `free`. */
export interface BillingPlans {
  /** Paid plans can be bought. */
  available: boolean
  currency: string
  /** The free credits: `usd` once, for the first `accounts` accounts. */
  free: { usd: number; accounts: number; spots_left: number }
  payg?: { id: 'payg'; name: string; markup: number }
  packs?: CreditPack[]
  plans?: Plan[]
  /** About what one change takes: an agent's few turns, each reading the page again. */
  typical_change?: { input_tokens: number; output_tokens: number }
  /**
   * `price` is Bedrock's (what free credits pay); `paid` what monthly and prepaid credits pay, by way of paying.
   * `typical_change_usd` / `typical_change_free_usd`: what a typical change costs on paid / free credits.
   */
  models?: { id: string; label: string; provider: AiProvider; price: TokenPrice; paid: Record<string, TokenPrice>; typical_change_usd: number; typical_change_free_usd: number }[]
  /** YYYY-MM-DD */
  prices_as_of?: string
}

/** GET /api/billing: this account's plan, credits, purchases and invoices. */
export interface Billing {
  plan: {
    id: PlanId
    name: string
    /** Stripe's subscription status ("active", "trialing", "past_due", "unpaid", "canceled", "incomplete", …); null without one. */
    status: string | null
    monthly_usd: number | null
    markup: number
    cancel_at_period_end: boolean
    period_start: number | null
    period_end: number | null
    servers: PlanServers | null
  }
  /** The plan's monthly credits, while it is active. */
  monthly: { usd: number; used_usd: number; reserved_usd: number; left_usd: number; period_start: number; resets_at: number } | null
  prepaid: { left_usd: number; bought_usd: number }
  free: { granted: boolean; usd: number; used_usd: number; left_usd: number }
  /** Everything BeeDazzle AI can still spend: free + monthly + prepaid. */
  left_usd: number
  /** The last payment failed: the card needs fixing in Stripe's portal. */
  payment_problem: boolean
  /** Stripe's portal opens (there was a purchase before). */
  can_manage: boolean
  /** Agent server hours past the plan's, paid from prepaid credits this billing period; null when the plan has no servers. */
  extra_server_hours: { hours: number; usd: number } | null
  purchases: { id: string; at: number; pack: string; usd: number; credit_usd: number; refunded_usd: number }[]
  /** `url` is Stripe's page for the invoice. */
  invoices: { id: string; at: number; number: string | null; usd: number; status: string; kind: 'plan' | 'credits'; url: string | null }[]
}

/** The server's error sentence and machine code (`{ error, code }`), plus the HTTP status. */
export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Fired on any 401 from a signed-in view, so the shell can send you to sign in. */
export const SIGNED_OUT_EVENT = 'ta:signed-out'

// In-flight request count, for the top progress bar.
let inflight = 0
const listeners = new Set<() => void>()
function bump(by: number) {
  inflight += by
  for (const fn of listeners) fn()
}
export const network = {
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  inflight: () => inflight,
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

const FALLBACK: Record<number, string> = {
  400: 'That did not work. Check the details and try again.',
  401: 'You are signed out.',
  403: 'That is not allowed.',
  404: 'Not found.',
  429: 'Too many tries. Wait a few minutes and try again.',
}

/** The one fetch wrapper. Throws ApiError for non-2xx answers and for network failures (status 0). */
export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  bump(1)
  try {
    if (__TA_MOCK__) {
      const { mockFetch } = await import('./mock')
      const res = await mockFetch(method, path, body)
      return await read<T>(res)
    }
    let res: Response
    try {
      res = await fetch(path, {
        method,
        credentials: 'include',
        headers:
          body === undefined
            ? { Accept: 'application/json' }
            : {
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new ApiError(0, 'Could not reach BeeDazzle. Check your connection and try again.', 'network')
    }
    return await read<T>(res)
  } finally {
    bump(-1)
  }
}

async function read<T>(res: Response): Promise<T> {
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: unknown; code?: unknown }
    const message = typeof err.error === 'string' && err.error ? err.error : (FALLBACK[res.status] ?? `Something went wrong (${res.status}). Try again.`)
    const e = new ApiError(res.status, message, typeof err.code === 'string' ? err.code : '')
    if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    throw e
  }
  return data as T
}

const enc = encodeURIComponent

export const api = {
  // Sign in
  providers: () => request<{ google: boolean }>('GET', '/api/auth/providers'),
  start: (email: string) => request<{ ok: true }>('POST', '/api/auth/start', { email }),
  verifyCode: (email: string, code: string) => request<{ user: User }>('POST', '/api/auth/verify', { email, code }),
  verifyToken: (token: string) => request<{ user: User }>('POST', '/api/auth/verify', { token }),
  signout: () => request<{ ok: true }>('POST', '/api/auth/signout'),
  me: () => request<Me>('GET', '/api/me'),
  traffic: () => request<TrafficReport>('GET', '/api/traffic'),
  updateSettings: (patch: Partial<Settings>) => request<{ settings: Settings }>('PATCH', '/api/settings', patch),

  // Sites
  sites: () => request<{ sites: Site[] }>('GET', '/api/sites').then((r) => r.sites),
  mod: (id: string) => request<{ mod: ModDetail }>('GET', `/api/mods/${enc(id)}`).then((r) => r.mod),

  // Activity and IPs
  activity: (
    opts: {
      before?: number | null
      kind?: EventKind | null
      limit?: number
    } = {},
  ) => {
    const q = new URLSearchParams()
    if (opts.before) q.set('before', String(opts.before))
    q.set('limit', String(opts.limit ?? 50))
    if (opts.kind) q.set('kind', opts.kind)
    return request<ActivityPage>('GET', `/api/activity?${q}`)
  },
  ips: () => request<{ ips: IpEntry[] }>('GET', '/api/ips').then((r) => r.ips),
  trustIp: (ip: string) => request<{ ok: true }>('POST', '/api/ips/trust', { ip }),

  // Security
  sessions: () => request<{ sessions: Session[] }>('GET', '/api/sessions').then((r) => r.sessions),
  revokeSession: (id: string) => request<{ ok: true }>('DELETE', `/api/sessions/${enc(id)}`),
  revokeOtherSessions: () => request<{ ok: true }>('POST', '/api/sessions/revoke-others'),
  setup: () => request<SetupState>('GET', '/api/setup'),
  stats: () => request<Stats>('GET', '/api/stats'),
  browsers: () => request<{ browsers: LinkedBrowser[] }>('GET', '/api/browsers').then((r) => r.browsers),
  unlinkBrowser: (id: string) => request<{ ok: true }>('DELETE', `/api/browsers/${enc(id)}`),
  desktops: () => request<{ desktops: LinkedDesktop[]; dictation: DictationUsage }>('GET', '/api/desktops'),
  unlinkDesktop: (id: string) => request<{ ok: true }>('DELETE', `/api/desktops/${enc(id)}`),
  tokens: () => request<{ tokens: Token[] }>('GET', '/api/tokens').then((r) => r.tokens),
  createToken: (name: string, scopes: Scope[]) => request<CreatedToken>('POST', '/api/tokens', { name, scopes }),
  revokeToken: (id: string) => request<{ ok: true }>('DELETE', `/api/tokens/${enc(id)}`),
  panic: () => request<{ ok: true }>('POST', '/api/panic'),
  deleteAccount: (confirm: string) => request<{ ok: true }>('DELETE', '/api/account', { confirm }),

  // BeeDazzle AI
  aiBalance: () => request<AiBalance>('GET', '/api/ai/balance'),
  aiUsage: (days = 30) => request<AiUsage>('GET', `/api/ai/usage?days=${days}`),
  addAiKey: (provider: AiProvider, key: string) => request<{ keys: AiKeys }>('POST', '/api/ai/keys', { provider, key }),
  removeAiKey: (provider: AiProvider) => request<{ keys: AiKeys }>('DELETE', `/api/ai/keys/${enc(provider)}`),
  aiChats: (cursor?: string | null, limit = 20) => {
    const q = new URLSearchParams({ limit: String(limit) })
    if (cursor) q.set('cursor', cursor)
    return request<AiChatPage>('GET', `/api/ai/chats?${q}`)
  },
  aiChat: (id: string) => request<AiChatDetail>('GET', `/api/ai/chats/${enc(id)}`),
  deleteAiChat: (id: string) => request<{ ok: true }>('DELETE', `/api/ai/chats/${enc(id)}`),
  deleteAiChats: () => request<{ ok: true; deleted: number }>('DELETE', '/api/ai/chats'),

  // Agent servers
  servers: () => request<Servers>('GET', '/api/servers'),
  createServer: (name: string, kind: ServerKind, size: string) => request<{ server: Server }>('POST', '/api/servers', { name, kind, size }).then((r) => r.server),
  startServer: (id: string) => request<{ server: Server }>('POST', `/api/servers/${enc(id)}/start`).then((r) => r.server),
  stopServer: (id: string) => request<{ server: Server }>('POST', `/api/servers/${enc(id)}/stop`).then((r) => r.server),
  deleteServer: (id: string) => request<{ ok: true }>('DELETE', `/api/servers/${enc(id)}`),
  createServerKey: (id: string, name?: string) => request<CreatedServerKey>('POST', `/api/servers/${enc(id)}/keys`, name ? { name } : {}),
  revokeServerKey: (id: string, key: string) => request<{ server: Server }>('DELETE', `/api/servers/${enc(id)}/keys/${enc(key)}`).then((r) => r.server),
  takeServerOffline: (id: string) => request<{ server: Server }>('POST', `/api/servers/${enc(id)}/expose`, { port: null }).then((r) => r.server),
  serverEvents: (id: string) => request<{ events: ServerEvent[] }>('GET', `/api/servers/${enc(id)}/events`).then((r) => r.events),
  // Plans and paying (Stripe Checkout and its customer portal: send the browser to `url`)
  billingPlans: () => request<BillingPlans>('GET', '/api/billing/plans'),
  billing: () => request<Billing>('GET', '/api/billing'),
  checkout: (item: { plan: Plan['id'] } | { pack: string }) => request<{ url: string }>('POST', '/api/billing/checkout', item),
  billingPortal: () => request<{ url: string }>('POST', '/api/billing/portal'),

  // Linking a browser
  device: (userCode: string) => request<DeviceRequest>('GET', `/api/device/${enc(userCode)}`),
  approveDevice: (userCode: string) =>
    request<{ ok: true }>('POST', '/api/device/approve', {
      user_code: userCode,
    }),
  denyDevice: (userCode: string) => request<{ ok: true }>('POST', '/api/device/deny', { user_code: userCode }),

  // OAuth consent
  oauthRequest: (id: string) => request<OAuthRequest>('GET', `/api/oauth/request/${enc(id)}`),
  approveOAuth: (id: string) => request<{ redirect: string }>('POST', '/api/oauth/approve', { id }),
  denyOAuth: (id: string) => request<{ redirect: string }>('POST', '/api/oauth/deny', { id }),
}

/** The public MCP endpoint agents connect to. */
export const MCP_URL = 'https://api.beedazzle.app/mcp'
