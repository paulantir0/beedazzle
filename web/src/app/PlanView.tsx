import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api, ApiError, type Billing, type BillingPlans } from '../api'
import { Empty } from '../components/Empty'
import { Loadable } from '../components/Loader'
import { track } from '../lib/analytics'
import { cents, extraHoursWords, plainUsd, rateWords, serverSizesWords, serversWords, usd, useBillingPlans, usePay } from '../lib/billing'
import { fullDate, shortDate } from '../lib/time'
import { usePoll } from '../lib/usePoll'
import { TLink } from './motion'
import { Section } from './Section'
import { ViewHeader } from './ViewHeader'
import '../styles/app/usage.css'
import '../styles/app/plan.css'

/** After Stripe Checkout: ask again this often, for this long, until the purchase shows up (the webhook brings it). */
const CHECK_EVERY = 2000
const CHECK_FOR = 30_000

type Pay = ReturnType<typeof usePay>

const subscribed = (b: Billing) => b.plan.id === 'plus' || b.plan.id === 'pro'

/** What a purchase changes, to notice when it arrives. */
const mark = (b: Billing) => [b.plan.id, b.plan.status, b.prepaid.bought_usd, b.purchases[0]?.id, b.invoices[0]?.id].join('|')

/** "Renews on Jan 18", "Ends on Jan 18", or why the plan isn't running. Null without a plan. */
function statusWords(b: Billing): string | null {
  const p = b.plan
  if (!subscribed(b)) return null
  if (b.payment_problem) return 'Payment due'
  const end = p.period_end ? shortDate(p.period_end) : null
  if (p.status === 'active' || p.status === 'trialing') return end ? `${p.cancel_at_period_end ? 'Ends' : 'Renews'} on ${end}` : null
  if (p.status === 'incomplete') return 'Waiting for the first payment'
  return 'Not active'
}

export function PlanView() {
  const billing = usePoll(() => api.billing(), [], 60_000)
  const { plans } = useBillingPlans()
  const pay = usePay('plan')
  const b = billing.data
  const [params, setParams] = useSearchParams()

  // Back from Stripe Checkout: a note, and GET /api/billing again until what was bought shows up.
  const [checkout] = useState(() => params.get('checkout'))
  const [wait, setWait] = useState<'waiting' | 'arrived' | 'late' | null>(checkout === 'done' ? 'waiting' : null)
  const landed = useRef(Date.now())
  const before = useRef<string | null>(null)
  useEffect(() => {
    if (wait !== 'waiting' || !b) return
    if (before.current === null) {
      before.current = mark(b)
      // The webhook can beat the page here: something bought in the last few minutes is it.
      if (Math.max(b.purchases[0]?.at ?? 0, b.invoices[0]?.at ?? 0) > landed.current - 5 * 60_000) setWait('arrived')
    } else if (mark(b) !== before.current) setWait('arrived')
  }, [b, wait])
  const reload = billing.reload
  useEffect(() => {
    if (wait !== 'waiting') return
    const every = window.setInterval(() => void reload(), CHECK_EVERY)
    const stop = window.setTimeout(() => setWait('late'), CHECK_FOR)
    return () => {
      window.clearInterval(every)
      window.clearTimeout(stop)
    }
  }, [wait, reload])
  // The note stays; a reload doesn't bring it back.
  useEffect(() => {
    if (wait === 'waiting' || !params.has('checkout')) return
    setParams(
      (q) => {
        q.delete('checkout')
        return q
      },
      { replace: true },
    )
  }, [wait, params, setParams])

  // Once per visit, which plan the account is on.
  const viewed = useRef(false)
  useEffect(() => {
    if (!b || viewed.current) return
    viewed.current = true
    track('plan_viewed', { plan: b.plan.id, payment_problem: b.payment_problem })
  }, [b])

  return (
    <div className="view">
      <ViewHeader title="Plan" />
      <Loadable ready={Boolean(b) || Boolean(billing.error)} label="Loading your plan">
        {!b ? (
          billing.error instanceof ApiError && billing.error.status === 404 ? (
            <Empty
              title="Paid plans are coming soon."
              hint="Until then, BeeDazzle AI runs on your free credits, or on your own Anthropic or OpenAI key."
              action={
                <TLink className="btn btn-sm" to="/dashboard/usage">
                  Open Usage
                </TLink>
              }
            />
          ) : (
            <Empty
              title="Could not load your plan"
              hint={billing.error?.message}
              action={
                <button className="btn btn-sm" onClick={() => void billing.reload()}>
                  Retry
                </button>
              }
            />
          )
        ) : (
          <div className="page page-wide plan">
            {checkout === 'cancelled' ? <Note>Checkout was cancelled. Nothing was charged.</Note> : null}
            {wait ? (
              <Note tone={wait === 'arrived' ? 'ok' : wait === 'waiting' ? 'honey' : undefined}>
                {wait === 'waiting'
                  ? 'Thanks! Your plan or credits will show up in a few seconds.'
                  : wait === 'arrived'
                    ? 'Thanks! Your plan and credits are up to date.'
                    : 'Thanks! Stripe hasn’t confirmed the payment yet. Your plan or credits will show up here as soon as it does.'}
              </Note>
            ) : null}
            {b.payment_problem ? (
              <Note
                tone="warn"
                action={
                  <button className="btn btn-sm" onClick={() => void pay.portal('portal:card')} disabled={Boolean(pay.busy)}>
                    {pay.busy === 'portal:card' ? 'Opening…' : 'Update your card'}
                  </button>
                }
              >
                Your last payment didn’t go through. Update your card.
              </Note>
            ) : null}
            <YourPlan billing={b} plans={plans} pay={pay} />
            {b.plan.servers ? <Servers billing={b} servers={b.plan.servers} /> : null}
            {!subscribed(b) && plans?.available && plans.plans?.length ? <ChoosePlan plans={plans} pay={pay} /> : null}
            <Credits billing={b} plans={plans} pay={pay} />
            {b.purchases.length ? <Purchases purchases={b.purchases} /> : null}
            {b.invoices.length ? <Invoices invoices={b.invoices} /> : null}
          </div>
        )}
      </Loadable>
    </div>
  )
}

function Note({ tone, action, children }: { tone?: 'ok' | 'warn' | 'honey'; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={`plan-note ${tone ? `plan-note-${tone}` : ''}`} role={tone === 'warn' ? 'alert' : 'status'}>
      <p>{children}</p>
      {action}
    </div>
  )
}

/** The plan, what it costs and includes, and where to change it. */
function YourPlan({ billing: b, plans, pay }: { billing: Billing; plans: BillingPlans | null; pay: Pay }) {
  const p = b.plan
  // While a payment is due the monthly credits are off; the price list still says how much the plan gives.
  const monthlyUsd = b.monthly?.usd ?? plans?.plans?.find((x) => x.id === p.id)?.ai_usd
  const status = statusWords(b)
  const portal = (key: string, label: string) => (
    <button className="btn" onClick={() => void pay.portal(key)} disabled={Boolean(pay.busy)}>
      {pay.busy === key ? 'Opening…' : label}
    </button>
  )
  const rate = `BeeDazzle AI costs ${rateWords(p.markup)}`
  const includes: ReactNode[] = subscribed(b)
    ? [monthlyUsd != null ? `${usd(monthlyUsd)} of AI every month, every model` : 'AI every month, every model', rate]
    : p.id === 'payg'
      ? ['Credits you buy, when you need them. They never expire.', rate]
      : ['Free credits to try BeeDazzle AI', 'Your own API key: free and unlimited, always']

  return (
    <Section id="plan-title" title="Your plan">
      <div className="plan-now">
        <p className="plan-name">{p.name}</p>
        <p className="plan-price">{p.monthly_usd != null ? `${usd(p.monthly_usd)} a month` : 'No monthly fee'}</p>
      </div>
      {status ? (
        <p className={`plan-status ${b.payment_problem ? 'bad' : ''}`}>
          {p.period_end && !b.payment_problem ? <span title={fullDate(p.period_end)}>{status}</span> : status}
          {p.cancel_at_period_end && !b.payment_problem ? '. It won’t renew: its monthly credits stop then, and your prepaid credits stay.' : null}
        </p>
      ) : null}
      <ul className="usage-how plan-includes">
        {includes.filter(Boolean).map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
      <div className="form-actions plan-actions">
        {subscribed(b) ? portal('portal:change', 'Change plan or cancel') : null}
        {b.can_manage ? portal('portal:invoices', 'Invoices and receipts') : null}
        <TLink className="btn btn-ghost" to="/pricing">
          Compare plans
        </TLink>
      </div>
      {pay.error?.key.startsWith('portal:') ? (
        <p className="form-note bad" role="alert">
          {pay.error.message}
        </p>
      ) : null}
    </Section>
  )
}

/** What the plan includes of agent servers (the servers themselves are on their own page), and the hours past those this month. */
function Servers({ billing: b, servers: s }: { billing: Billing; servers: NonNullable<Billing['plan']['servers']> }) {
  const extra = b.extra_server_hours
  return (
    <Section id="servers-title" title="Agent servers" lede={`Your plan includes ${serversWords(s).replace(/^Up to/, 'up to')}.`}>
      <ul className="usage-how plan-includes">
        {s.sizes.length ? <li>{serverSizesWords(s)}</li> : null}
        <li>{extraHoursWords(s)}</li>
        {extra && extra.hours > 0 ? (
          <li>
            Extra server hours this month: {extra.hours.toLocaleString('en-US')} ({plainUsd(extra.usd)}), paid from your prepaid credits
          </li>
        ) : null}
        <li>
          Your servers and the hours they’ve used are on the <TLink to="/dashboard/servers">Servers</TLink> page.
        </li>
      </ul>
    </Section>
  )
}

/** Free and Pay as you go: each plan, to buy in Stripe Checkout. */
function ChoosePlan({ plans: p, pay }: { plans: BillingPlans; pay: Pay }) {
  return (
    <Section id="choose-title" title="Choose a plan" lede="A plan adds monthly credits for BeeDazzle AI. Cancel any time.">
      <ul className="plan-options">
        {(p.plans ?? []).map((plan, i) => {
          const key = `plan:${plan.id}`
          return (
            <li key={plan.id} className="plan-option">
              <div className="plan-option-text">
                <p className="plan-option-name">
                  {plan.name} <span className="plan-option-price">{usd(plan.monthly_usd)} a month</span>
                </p>
                <p className="plan-option-meta">
                  {[`${usd(plan.ai_usd)} of AI every month, every model`, plan.servers ? serversWords(plan.servers) : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              <button className={`btn ${i === 0 ? 'btn-primary' : ''}`} onClick={() => void pay.checkout({ plan: plan.id })} disabled={Boolean(pay.busy)}>
                {pay.busy === key ? 'Opening checkout…' : `Choose ${plan.name}`}
              </button>
              {pay.error?.key === key ? (
                <p className="form-note bad plan-option-error" role="alert">
                  {pay.error.message}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/** Free, monthly and prepaid credits, in the order BeeDazzle AI spends them, and packs to buy more. */
function Credits({ billing: b, plans, pay }: { billing: Billing; plans: BillingPlans | null; pay: Pay }) {
  const packs = plans?.available ? (plans.packs ?? []) : []
  return (
    <Section id="credits-title" title="Credits" lede={`${cents(b.left_usd)} left for BeeDazzle AI. Spent in this order: free credits, then monthly credits, then prepaid credits.`}>
      <div className="plan-credits">
        {b.free.granted ? (
          <Tile label="Free credits" left={b.free.left_usd} total={b.free.usd} sub={b.free.left_usd > 0 ? `${cents(b.free.used_usd)} used` : 'Used up'} />
        ) : null}
        {b.monthly ? (
          <Tile
            label="Monthly credits"
            left={b.monthly.left_usd}
            total={b.monthly.usd}
            held={b.monthly.reserved_usd}
            sub={
              <>
                {b.plan.cancel_at_period_end ? 'Stops on ' : 'Starts again on '}
                <span title={fullDate(b.monthly.resets_at)}>{shortDate(b.monthly.resets_at)}</span>
                {b.monthly.reserved_usd > 0 ? `. ${cents(b.monthly.reserved_usd)} held for requests running now` : null}
              </>
            }
          />
        ) : subscribed(b) ? (
          <div className="plan-tile">
            <p className="plan-tile-label">Monthly credits</p>
            <p className="plan-tile-sub">Paused until your payment goes through.</p>
          </div>
        ) : null}
        <div className="plan-tile">
          <p className="plan-tile-label">Prepaid credits</p>
          <p className="plan-tile-figure">
            <span className="plan-tile-left">{cents(b.prepaid.left_usd)}</span>
            <span>left</span>
          </p>
          <p className="plan-tile-sub">{b.prepaid.bought_usd > 0 ? `${usd(b.prepaid.bought_usd)} bought in all. They never expire.` : 'Credits you buy. They never expire.'}</p>
          {packs.length ? (
            <div className="plan-buy" role="group" aria-labelledby="buy-label">
              <span id="buy-label" className="plan-buy-label">
                Buy credits
              </span>
              {packs.map((x) => {
                const key = `pack:${x.id}`
                return (
                  <button key={x.id} className="btn btn-sm" onClick={() => void pay.checkout({ pack: x.id })} disabled={Boolean(pay.busy)} aria-label={`Buy ${usd(x.usd)} of credits`}>
                    {pay.busy === key ? 'Opening…' : usd(x.usd)}
                  </button>
                )
              })}
            </div>
          ) : null}
          {pay.error?.key.startsWith('pack:') ? (
            <p className="form-note bad" role="alert">
              {pay.error.message}
            </p>
          ) : null}
        </div>
      </div>
    </Section>
  )
}

/** One kind of credits: what's left, a meter of it, and a line under. */
function Tile({ label, left, total, held = 0, sub }: { label: string; left: number; total: number; held?: number; sub: ReactNode }) {
  const share = (n: number) => `${total > 0 ? Math.min(100, Math.max(0, (n / total) * 100)) : 0}%`
  return (
    <div className="plan-tile">
      <p className="plan-tile-label">{label}</p>
      <p className="plan-tile-figure">
        <span className="plan-tile-left">{cents(left)}</span>
        <span>left of {usd(total)}</span>
      </p>
      <div
        className="meter"
        role="meter"
        aria-label={`${label} left`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.max(0, left)}
        aria-valuetext={`${cents(left)} left of ${usd(total)}`}
      >
        {left > 0 ? <span className="meter-fill" style={{ width: share(left) }} /> : null}
        {held > 0 ? <span className="meter-held" style={{ width: share(held) }} /> : null}
      </div>
      <p className="plan-tile-sub">{sub}</p>
    </div>
  )
}

function Purchases({ purchases }: { purchases: Billing['purchases'] }) {
  return (
    <Section id="purchases-title" title="Recent purchases">
      <table className="settings-table usage-table plan-table">
        <thead>
          <tr>
            <th scope="col" className="c-date">
              Date
            </th>
            <th scope="col">What</th>
            <th scope="col" className="c-num">
              Paid
            </th>
          </tr>
        </thead>
        <tbody>
          {purchases.map((x) => (
            <tr key={x.id}>
              <td className="c-date">
                <span title={fullDate(x.at)}>{shortDate(x.at)}</span>
              </td>
              <td>
                <span className="cell-line">
                  <span className="cell-text">{usd(x.credit_usd)} of credits</span>
                  {x.refunded_usd > 0 ? <span className="tag">Refunded {usd(x.refunded_usd)}</span> : null}
                </span>
              </td>
              <td className="c-num">{usd(x.usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

const INVOICE_STATUS: Record<string, string> = { paid: 'Paid', open: 'Due', void: 'Cancelled', uncollectible: 'Not paid', draft: 'Draft' }

function Invoices({ invoices }: { invoices: Billing['invoices'] }) {
  return (
    <Section id="invoices-title" title="Invoices">
      <table className="settings-table usage-table plan-table">
        <thead>
          <tr>
            <th scope="col" className="c-date">
              Date
            </th>
            <th scope="col">What</th>
            <th scope="col" className="c-number hide-sm">
              Number
            </th>
            <th scope="col" className="c-num">
              Amount
            </th>
            <th scope="col" className="c-state">
              <span className="visually-hidden">Status</span>
            </th>
            <th scope="col" className="c-link">
              <span className="visually-hidden">Invoice</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((x) => (
            <tr key={x.id}>
              <td className="c-date">
                <span title={fullDate(x.at)}>{shortDate(x.at)}</span>
              </td>
              <td>{x.kind === 'plan' ? 'Plan' : 'Credits'}</td>
              <td className="c-number hide-sm mono">{x.number ?? ''}</td>
              <td className="c-num">{usd(x.usd)}</td>
              <td className="c-state">
                {x.status === 'paid' ? <span className="muted">Paid</span> : <span className={`tag ${x.status === 'open' ? 'tag-warn' : ''}`}>{INVOICE_STATUS[x.status] ?? x.status}</span>}
              </td>
              <td className="c-link">
                {x.url ? (
                  <a href={x.url} target="_blank" rel="noreferrer">
                    View<span className="visually-hidden"> the invoice from {shortDate(x.at)}</span>
                  </a>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}
