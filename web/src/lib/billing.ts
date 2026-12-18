// Paid plans on the website (docs/API.md, "Plans, pricing and paying"). GET /api/billing/plans is
// asked once per page load and its answer kept in sessionStorage `bd-billing-plans`, so the next page
// shows its prices and its Pricing and Plan links at once. Every price, allowance and limit on screen
// comes from that answer (server/src/plans.js): pages never write a number of their own.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, ApiError, type BillingPlans, type Plan, type PlanServers } from '../api'
import { track } from './analytics'
import { afterLoadIdle } from './idle'

const KEY = 'bd-billing-plans'

function stored(): BillingPlans | null {
  try {
    const v = sessionStorage.getItem(KEY)
    return v ? (JSON.parse(v) as BillingPlans) : null
  } catch {
    return null
  }
}

/** `plans`: the last answer (this page load's, or the one kept from an earlier page); null once the call failed. `loading`: this page load hasn't heard back yet. */
interface Snapshot {
  plans: BillingPlans | null
  loading: boolean
}

let snap: Snapshot = { plans: stored(), loading: true }
let asked = false
const listeners = new Set<() => void>()

function set(next: Snapshot) {
  snap = next
  for (const fn of listeners) fn()
}

function ask() {
  if (asked) return
  asked = true
  api.billingPlans().then(
    (plans) => {
      try {
        sessionStorage.setItem(KEY, JSON.stringify(plans))
      } catch {
        /* storage off: this page load still knows */
      }
      set({ plans, loading: false })
    },
    // Any failure (a server before plans, the network) counts as "no paid plans": nothing to buy is shown.
    () => set({ plans: null, loading: false }),
  )
}

function reload() {
  asked = false
  set({ ...snap, loading: true })
  ask()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/**
 * The plans, prices and free credits. Pages that show them ask at once; `idle` (the nav links) waits
 * until the page has loaded and the main thread is free, so the landing never waits on it.
 */
export function useBillingPlans({ idle = false }: { idle?: boolean } = {}): Snapshot & { reload: () => void } {
  const s = useSyncExternalStore(subscribe, () => snap, () => snap)
  useEffect(() => {
    if (asked) return
    if (!idle) return ask()
    return afterLoadIdle(ask)
  }, [idle])
  return { ...s, reload }
}

/** Paid plans can be bought: true, false, or null before the first answer in this tab. */
export function useBillingAvailable(): boolean | null {
  const { plans, loading } = useBillingPlans({ idle: true })
  return plans ? plans.available : loading ? null : false
}

// Words and amounts for plans, the same on /pricing and the Plan page.

const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const wholeUsdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const priceFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 })
const percentFmt = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })

/** "$20" for whole dollars, "$7.62" otherwise. */
export function usd(n: number): string {
  return Number.isInteger(n) ? wholeUsdFmt.format(n) : usdFmt.format(n)
}

/** Always cents: "$12.38", "$0.00". */
export const cents = (n: number) => usdFmt.format(Math.max(0, n))

/** A price per million tokens, to a hundredth of a cent: "$4.40", "$0.1375". */
export const tokenPrice = (n: number) => priceFmt.format(n)

/** An amount the way people say it, to the cent: "25¢", "less than 1¢", "$1", "$1.20". */
export function plainUsd(n: number): string {
  const r = Math.round(n * 100) / 100
  if (r <= 0) return n > 0 ? 'less than 1¢' : '0¢'
  return r < 1 ? `${Math.round(r * 100)}¢` : usd(r)
}

/** "+ 30%": what paid credits add to Bedrock's price. */
export const markupShort = (markup: number) => (markup > 0 ? `+ ${percentFmt.format(markup)}` : 'Bedrock’s price')

/** "what Amazon Bedrock charges, plus 30%". */
export const rateWords = (markup: number) => (markup > 0 ? `what Amazon Bedrock charges, plus ${percentFmt.format(markup)}` : 'what Amazon Bedrock charges')

/** "Up to 2 agent servers, 100 hours a month, 10 GB of files". */
export function serversWords(s: PlanServers): string {
  const n = s.max === 1 ? '1 agent server' : `Up to ${s.max} agent servers`
  return `${n}, ${s.hours_per_month.toLocaleString('en-US')} hours a month, ${s.storage_gb} GB of files`
}

/** "Extra hours 3¢ an hour from your prepaid credits". */
export const extraHoursWords = (s: PlanServers) => `Extra hours ${plainUsd(s.extra_hour_usd)} an hour from your prepaid credits`

/** "half a CPU", "1 CPU", "2 CPUs". */
const cpus = (n: number) => (n === 0.5 ? 'half a CPU' : n === 1 ? '1 CPU' : `${n} CPUs`)

/** "Small: half a CPU, 1 GB of memory". */
export function serverSizesWords(s: PlanServers): string {
  return s.sizes.map((z) => `${z.label}: ${cpus(z.vcpus)}, ${z.memory_gb} GB of memory`).join('; ')
}

/**
 * Buying (Stripe Checkout) and changing a plan, cancelling, fixing the card or seeing invoices
 * (Stripe's portal): each sends the browser to Stripe, which sends it back to the Plan page.
 * `busy` and `error` name the button that asked: "plan:plus", "pack:credits_10", "portal".
 */
export function usePay(from: 'pricing' | 'plan') {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(null)

  // Back from Stripe with the browser's back button, the page can come back as it was left: busy.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  const go = async (key: string, open: () => Promise<{ url: string }>) => {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      window.location.assign((await open()).url)
    } catch (e) {
      setBusy(null)
      setError({ key, message: e instanceof Error ? e.message : 'Could not reach Stripe. Try again.' })
    }
  }

  const portal = (key = 'portal') => {
    track('portal_opened', { from })
    return go(key, () => api.billingPortal())
  }

  const checkout = (item: { plan: Plan['id'] } | { pack: string }) => {
    const plan = 'plan' in item
    track('checkout_started', { kind: plan ? 'plan' : 'credits', id: plan ? item.plan : item.pack, from })
    return go(plan ? `plan:${item.plan}` : `pack:${item.pack}`, () =>
      api.checkout(item).catch((e) => {
        // Someone who has a plan already changes it in the portal.
        if (e instanceof ApiError && e.code === 'already_subscribed') return api.billingPortal()
        throw e
      }),
    )
  }

  return { busy, error, checkout, portal }
}
