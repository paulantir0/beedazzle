// PostHog on the website and dashboard: pageviews and pageleaves on every route change, clicks
// (autocapture and heatmaps), web vitals, uncaught errors, session replays, and the named events below.
// docs/SECURITY.md ("Usage analytics") is the policy this follows; the privacy page says it in plain words.
//
// - Events go to /ph on this site, which Caddy forwards to PostHog (ops/deploy/Caddyfile), so they are
//   first-party and the CSP stays 'self'.
// - Replays hide every input, scrub emails, IP addresses, tokens, API keys and codes out of all text and
//   attributes (lib/scrub.ts), and leave out anything marked `ph-no-capture` (secrets, mod code, AI chats). Every
//   event is scrubbed the same way before it is sent.
// - Who is tracked: a visitor whose browser sends Do Not Track or Global Privacy Control isn't, while signed
//   out. Signed in, the account's "Share usage analytics" switch (Settings) decides, on this browser too.
// - Off in development and the VITE_MOCK demo unless VITE_POSTHOG=1 (vite.config.ts sets __BD_ANALYTICS__).
// posthog-js loads on its own chunk once the page is idle; calls made before then wait in a short queue.
import type { CaptureResult, PostHog as PostHogClient, PostHogInterface as PostHog, Properties } from 'posthog-js'
import { api, type Me } from '../api'
import { afterLoadIdle } from './idle'
import { browserSaysNo, scrubAttribute, scrubEvent, scrubText } from './scrub'

/** PostHog's public, write-only project token (US Cloud): it can send events and nothing else. */
export const POSTHOG_TOKEN = 'phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3'
const UI_HOST = 'https://us.posthog.com'
/** "on" or "off": the choice of the account last signed in on this browser (Settings, Share usage analytics). */
const CHOICE_KEY = 'bd-analytics'
/** How a sign-in in this tab went in, until the account is known and `sign_in_finished` can be sent. */
const SIGNIN_KEY = 'bd-signin'

/** The website's named events. The server sends its own (server/src/analytics.js); these are what only the page sees. */
export type WebEvent =
  | 'sign_in_started' // { method: 'email' | 'google' }
  | 'sign_in_finished' // { method: 'code' | 'link' | 'google' }
  | 'sign_in_failed' // { method: 'google', reason }
  | 'signed_out'
  | 'extension_install_clicked' // { from }
  | 'app_download_clicked' // { os, from }
  | 'link_approved' // { client: 'browser' | 'app' }
  | 'link_denied' // { client }
  | 'connector_approved' // the OAuth consent page
  | 'connector_denied'
  | 'agent_connected' // the setup checklist saw an agent's first call
  | 'setup_step_done' // { step: 'extension' | 'scripts' | 'first' }, seen while Setup is open
  | 'token_created' // { scope_count, all_scopes, from }
  | 'token_revoked' // { kind: 'agent' | 'oauth' }
  | 'browser_unlinked'
  | 'app_unlinked'
  | 'disconnected_everything'
  | 'mod_toggled' // { on }
  | 'mod_deleted'
  | 'docs_section_read' // { section }
  | 'examples_dragged'
  | 'theme_changed' // { theme }
  | 'usage_viewed' // { granted, left_bucket: 'none' | 'under_1' | '1_to_5' | '5_to_10' | '10_plus' } (dollars of free credits left)
  | 'pricing_viewed' // { available, signed_in } (/pricing, once a visit)
  | 'plan_viewed' // { plan, payment_problem } (the Plan page, once a visit)
  | 'checkout_started' // { kind: 'plan' | 'credits', id, from: 'pricing' | 'plan' }
  | 'portal_opened' // { from: 'pricing' | 'plan' } (Stripe's page to change plan, cancel, fix the card or see invoices)

type Props = Record<string, string | number | boolean | null>

let state: 'idle' | 'loading' | 'ready' | 'off' = 'idle'
let ph: PostHog | null = null
let waiting: ((p: PostHog) => void)[] = []
let initialized = false

const store = {
  get: (s: Storage | undefined, k: string) => {
    try {
      return s?.getItem(k) ?? null
    } catch {
      return null
    }
  },
  set: (s: Storage | undefined, k: string, v: string | null) => {
    try {
      if (v === null) s?.removeItem(k)
      else s?.setItem(k, v)
    } catch {
      /* private mode or storage turned off: nothing to remember */
    }
  },
}
const local = () => (typeof localStorage === 'undefined' ? undefined : localStorage)
const session = () => (typeof sessionStorage === 'undefined' ? undefined : sessionStorage)

/** Called once from main.tsx. Starts PostHog unless this browser shouldn't be tracked. */
export function startAnalytics() {
  if (!__BD_ANALYTICS__ || state !== 'idle') return
  const choice = store.get(local(), CHOICE_KEY)
  if (choice === 'off' || (choice !== 'on' && browserSaysNo(navigator, window as { doNotTrack?: string }))) state = 'off'
  else load()
  void finishGoogleSignIn()
}

function load() {
  if (state === 'loading' || state === 'ready') return
  state = 'loading'
  afterLoadIdle(() => {
    void import('posthog-js').then(
      ({ default: posthog }) => {
        // Turned off meanwhile, or a second load() (off and on again) got here first.
        if (state !== 'loading' || initialized) return
        initialized = true
        init(posthog)
      },
      () => {
        state = 'off'
        waiting = []
      },
    )
  })
}

function init(posthog: PostHogClient) {
  posthog.init(POSTHOG_TOKEN, {
    api_host: `${window.location.origin}/ph`,
    ui_host: UI_HOST,
    defaults: '2026-08-30',
    person_profiles: 'identified_only',
    // No PostHog cookie: the site's only cookie stays the sign-in one.
    persistence: 'localStorage',
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: true,
    enable_heatmaps: true,
    capture_dead_clicks: true,
    capture_performance: { web_vitals: true, network_timing: true },
    capture_exceptions: true,
    // Secret and personal URL parameters are masked inside posthog-js too, so they stay out of what it
    // sends besides events (the person properties on its feature flag requests).
    mask_personal_data_properties: true,
    custom_personal_data_properties: ['email', 'token', 'code', 'user_code', 'device_code', 'state', 'request', 'secret', 'key', 'api_key'],
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    session_recording: {
      maskAllInputs: true,
      maskInputOptions: { password: true, email: true, text: true, textarea: true, search: true, tel: true, url: true, number: true },
      // Every text node and attribute goes through the scrubber; only what looks private changes.
      maskTextSelector: '*',
      maskTextFn: (text) => scrubText(text),
      maskAttributeFn: (name, value) => scrubAttribute(name, value),
      blockClass: 'ph-no-capture',
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: (req) => ({
        ...req,
        name: scrubText(req.name),
        requestHeaders: undefined,
        responseHeaders: undefined,
        requestBody: undefined,
        responseBody: undefined,
      }),
    },
    before_send: (e: CaptureResult | null) => (e ? scrubEvent(e) : e),
    loaded: (p) => {
      ph = p
      state = 'ready'
      watchNavigation(p)
      const queued = waiting
      waiting = []
      for (const fn of queued) fn(p)
    },
  })
}

function withPostHog(fn: (p: PostHog) => void) {
  if (!__BD_ANALYTICS__) return
  if (state === 'ready' && ph) fn(ph)
  else if (state === 'loading' && waiting.length < 100) waiting.push(fn)
}

/** One named event. Properties are small facts (a method, an OS, a count), never what people type. */
export function track(event: WebEvent, props: Props = {}) {
  withPostHog((p) => p.capture(event, props as Properties))
}

/**
 * The dashboard knows who is signed in (Shell, after /api/me and after Settings change): remember the
 * account's choice for this browser, then identify the account or stop everything.
 */
export function analyticsAccount(me: Me) {
  if (!__BD_ANALYTICS__) return
  if (me.settings.share_analytics === false) {
    store.set(local(), CHOICE_KEY, 'off')
    store.set(session(), SIGNIN_KEY, null)
    if (ph) {
      ph.stopSessionRecording()
      ph.opt_out_capturing()
    }
    state = state === 'ready' ? 'ready' : 'off'
    waiting = []
    return
  }
  store.set(local(), CHOICE_KEY, 'on')
  if (state === 'off' && !ph) state = 'idle'
  if (state === 'idle') load()
  withPostHog((p) => {
    if (p.has_opted_out_capturing()) {
      p.opt_in_capturing()
      p.startSessionRecording()
    }
    const method = store.get(session(), SIGNIN_KEY)
    p.identify(
      me.user.id,
      { email: me.user.email, ...(method && method !== 'pending-google' ? { last_sign_in_method: method } : {}) },
      { signed_up_at: new Date(me.user.created_at).toISOString() },
    )
    if (method && method !== 'pending-google') {
      store.set(session(), SIGNIN_KEY, null)
      p.capture('sign_in_finished', { method })
    }
  })
}

/** Sign-in by email code or link worked: identify the account (and obey its choice) right away. */
export function signedIn(method: 'code' | 'link') {
  if (!__BD_ANALYTICS__) return
  store.set(session(), SIGNIN_KEY, method)
  api.me().then(analyticsAccount, () => store.set(session(), SIGNIN_KEY, null))
}

/** "Continue with Google" was clicked: the page comes back from Google signed in, or with ?google=reason. */
export function googleSignInStarted() {
  track('sign_in_started', { method: 'google' })
  if (__BD_ANALYTICS__) store.set(session(), SIGNIN_KEY, 'pending-google')
}

async function finishGoogleSignIn() {
  if (store.get(session(), SIGNIN_KEY) !== 'pending-google') return
  const reason = new URLSearchParams(window.location.search).get('google')
  if (reason) {
    store.set(session(), SIGNIN_KEY, null)
    track('sign_in_failed', { method: 'google', reason: reason.slice(0, 40) })
    return
  }
  store.set(session(), SIGNIN_KEY, 'google')
  try {
    analyticsAccount(await api.me())
  } catch {
    store.set(session(), SIGNIN_KEY, null)
  }
}

/** Signing out (or deleting the account): forget the person on this browser. An "off" choice stays. */
export function analyticsSignedOut() {
  if (!__BD_ANALYTICS__) return
  track('signed_out')
  withPostHog((p) => {
    // reset() also forgets an opt-out, so an account that turned analytics off is opted out again.
    p.reset()
    if (store.get(local(), CHOICE_KEY) === 'off' || browserSaysNo(navigator, window as { doNotTrack?: string })) {
      p.stopSessionRecording()
      p.opt_out_capturing()
    }
  })
  if (store.get(local(), CHOICE_KEY) === 'on') store.set(local(), CHOICE_KEY, null)
}

/**
 * PostHog sends a pageview on each route change but a pageleave only when the tab closes. This sends
 * the pageleave for the page being left first, so time on page and scroll depth work in the app too.
 * Installed after PostHog's own history hooks, so it wraps them and runs before them.
 */
function watchNavigation(p: PostHog) {
  let last = window.location.href
  const leave = (next: string) => {
    let from: URL
    let to: URL
    try {
      from = new URL(last)
      to = new URL(next, last)
    } catch {
      return
    }
    if (from.pathname !== to.pathname) p.capture('$pageleave', { $current_url: last, $pathname: from.pathname })
    last = to.href
  }
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = history[name]
    history[name] = function (this: History, data: unknown, unused: string, url?: string | URL | null) {
      if (url != null) leave(String(url))
      return original.call(this, data, unused, url)
    }
  }
  // Capture phase: runs before PostHog's own popstate listener sends the next pageview.
  window.addEventListener('popstate', () => leave(window.location.href), true)
}

/**
 * docs_section_read, once a page load per section: a section counts as read after at least a third of
 * it (or of the screen, for a tall one) has stayed in view for two seconds. Returns the cleanup.
 */
export function watchSectionsRead(root: Element, selector: string): () => void {
  if (!__BD_ANALYTICS__ || typeof IntersectionObserver === 'undefined') return () => {}
  const timers = new Map<Element, number>()
  const done = new Set<string>()
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).id
        const enough = e.intersectionRatio >= 0.33 || e.intersectionRect.height >= window.innerHeight * 0.33
        if (enough && !done.has(id) && !timers.has(e.target)) {
          timers.set(
            e.target,
            window.setTimeout(() => {
              timers.delete(e.target)
              done.add(id)
              track('docs_section_read', { section: id, page: window.location.pathname })
            }, 2000),
          )
        } else if (!enough && timers.has(e.target)) {
          window.clearTimeout(timers.get(e.target))
          timers.delete(e.target)
        }
      }
    },
    { threshold: [0, 0.15, 0.33, 0.5, 1] },
  )
  for (const el of root.querySelectorAll(selector)) seen.observe(el)
  return () => {
    seen.disconnect()
    for (const t of timers.values()) window.clearTimeout(t)
  }
}
