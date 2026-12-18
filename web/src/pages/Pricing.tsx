// The public price list (/pricing): the free credits and your own key, Pay as you go, each monthly
// plan, what a typical change costs in plain words (the per-million-token table behind a disclosure),
// and the questions people ask before paying. Every number comes from GET /api/billing/plans
// (lib/billing.ts). Until Stripe is set up on the server the page shows the free credits and your
// own key only: nothing to buy.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, type Billing, type BillingPlans, type CreditPack, type Plan } from '../api'
import { track } from '../lib/analytics'
import { extraHoursWords, markupShort, plainUsd, rateWords, serverSizesWords, serversWords, tokenPrice, usd, useBillingPlans, usePay } from '../lib/billing'
import { nextQuery } from '../lib/next'
import { useSignedIn } from '../lib/session'
import { setTitle } from '../lib/title'
import { DocsFoot, DocsNav } from './Docs'
import '../styles/docs.css'
import '../styles/pricing.css'

const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const countFmt = new Intl.NumberFormat('en-US')
const percentFmt = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })

/** "a, b or c" / "a, b and c". */
const list = (items: string[], last = 'and') => (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}` : (items[0] ?? ''))

/** "$10, $25 or $50". */
const amounts = (packs: CreditPack[]) => list(packs.map((p) => usd(p.usd)), 'or')

/** Each way of paying with credits and its markup: Pay as you go, then the plans. */
function ways(p: BillingPlans) {
  return [...(p.payg ? [{ id: p.payg.id, name: p.payg.name, markup: p.payg.markup }] : []), ...(p.plans ?? []).map((x) => ({ id: x.id, name: x.name, markup: x.markup }))]
}

/** The one markup every way of paying shares, or null when they differ. */
function sharedMarkup(p: BillingPlans): number | null {
  const all = ways(p).map((w) => w.markup)
  return all.length && all.every((m) => m === all[0]) ? all[0] : null
}

const SIGN_IN_TO_BUY = `/signin${nextQuery('/pricing')}`

type Pay = ReturnType<typeof usePay>

export function Pricing() {
  const { plans: p, loading, reload } = useBillingPlans()
  const signedIn = useSignedIn()
  const pay = usePay('pricing')
  const [mine, setMine] = useState<Billing | null>(null)
  const available = Boolean(p?.available)

  useEffect(() => setTitle('Pricing'), [])

  // Signed in, while paid plans are on sale: which plan is theirs, so its card says so.
  useEffect(() => {
    if (!signedIn || !available) return
    let live = true
    api.billing().then(
      (b) => live && setMine(b),
      () => {
        /* no plan to point at */
      },
    )
    return () => {
      live = false
    }
  }, [signedIn, available])

  const viewed = useRef(false)
  useEffect(() => {
    if (loading || viewed.current) return
    viewed.current = true
    track('pricing_viewed', { available, signed_in: Boolean(signedIn) })
  }, [loading, available, signedIn])

  const withServers = available ? (p?.plans ?? []).filter((x) => x.servers) : []

  return (
    <main className="docs pricing">
      <DocsNav here="pricing" />

      <div className="docs-head">
        <h1 className="docs-title">Pricing</h1>
        <p className="docs-sub">
          BeeDazzle is free with the agent you already use.{' '}
          {available
            ? `Plans and credits pay for BeeDazzle AI, the Claude and GPT models we run for you${withServers.length ? ', and for agent servers' : ''}.`
            : 'BeeDazzle AI, the Claude and GPT models we run for you, starts with free credits.'}
        </p>
      </div>

      {!p ? (
        <div className="pr-plans pr-wait" aria-busy={loading}>
          {loading ? null : (
            <div className="docs-tile pr-failed" role="alert">
              <p className="docs-tile-title">Could not load the prices</p>
              <p className="docs-tile-text">Check your connection and try again.</p>
              <button className="docs-pill docs-pill-sm" onClick={reload}>
                Try again
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <section className="pr-plans" aria-label="Plans">
            <FreeCard plans={p} mine={mine} signedIn={signedIn} />
            {available && p.payg && p.packs?.length ? <PaygCard plans={p} payg={p.payg} packs={p.packs} mine={mine} signedIn={signedIn} pay={pay} /> : null}
            {available ? (p.plans ?? []).map((plan, i) => <PlanCard key={plan.id} plans={p} plan={plan} first={i === 0} mine={mine} signedIn={signedIn} pay={pay} />) : <OwnKeyCard signedIn={signedIn} />}
          </section>
          {available ? (
            <ul className="pr-notes">
              {p.plans?.length ? <li>Monthly credits don’t carry over. Buy more credits when they run out.</li> : null}
              {withServers.length ? <li>Agent servers need {list(withServers.map((x) => x.name), 'or')}.</li> : null}
            </ul>
          ) : (
            <p className="pr-soon">Paid plans are coming soon.</p>
          )}
          {available && p.models?.length ? <Costs plans={p} /> : null}
          <Questions plans={p} />
        </>
      )}

      <DocsFoot />
    </main>
  )
}

function Card({ id, name, blurb, price, per, items, mine, band, children }: { id: string; name: string; blurb: string; price: ReactNode; per: string; items: ReactNode[]; mine?: boolean; band?: boolean; children: ReactNode }) {
  return (
    <article className={`pr-card ${band ? 'pr-card-band' : ''}`} aria-labelledby={`pr-${id}`}>
      <div className="pr-card-head">
        <h2 id={`pr-${id}`} className="pr-name">
          {name}
        </h2>
        {mine ? <span className="pr-badge">Your plan</span> : null}
      </div>
      <p className="pr-blurb">{blurb}</p>
      <p className="pr-price">
        <span className="pr-amount">{price}</span>
        <span className="pr-per">{per}</span>
      </p>
      <ul className="pr-list">
        {items.filter(Boolean).map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
      <div className="pr-action">{children}</div>
    </article>
  )
}

function FreeCard({ plans: p, mine, signedIn }: { plans: BillingPlans; mine: Billing | null; signedIn: boolean | null }) {
  const f = p.free
  return (
    <Card
      id="free"
      name="Free"
      blurb="BeeDazzle with your own agent, and BeeDazzle AI to try."
      price={usd(0)}
      per="no card needed"
      mine={mine?.plan.id === 'free'}
      items={[
        'The extension and the BeeDazzle app, with Claude Code, Codex or any agent you connect',
        f.spots_left > 0 ? (
          <>
            {usd(f.usd)} of free credits for the first {countFmt.format(f.accounts)} accounts, while they last <span className="pr-note">({countFmt.format(f.spots_left)} left)</span>
          </>
        ) : (
          'The free credits have all been given out'
        ),
        p.available ? 'Your own API key: free and unlimited, always' : null,
      ]}
    >
      {signedIn ? (
        <Link className="pr-btn" to="/dashboard/usage">
          Open Usage
        </Link>
      ) : (
        <Link className="pr-btn" to="/docs">
          Get started
        </Link>
      )}
    </Card>
  )
}

/** Only while paid plans aren't on sale: the other way to use BeeDazzle AI as much as you like. */
function OwnKeyCard({ signedIn }: { signedIn: boolean | null }) {
  return (
    <Card
      id="own-key"
      name="Your own key"
      blurb="BeeDazzle AI on your own Anthropic or OpenAI account."
      price={usd(0)}
      per="from us"
      items={['Add an API key on the Usage page', 'That provider’s models then run on your key, at its prices', 'Free and unlimited, always']}
    >
      <Link className="pr-btn" to={signedIn ? '/dashboard/usage#keys' : `/signin${nextQuery('/dashboard/usage#keys')}`}>
        {signedIn ? 'Add your key' : 'Sign in to add a key'}
      </Link>
    </Card>
  )
}

function PaygCard({ plans, payg, packs, mine, signedIn, pay }: { plans: BillingPlans; payg: NonNullable<BillingPlans['payg']>; packs: CreditPack[]; mine: Billing | null; signedIn: boolean | null; pay: Pay }) {
  const [pick, setPick] = useState(packs[0].id)
  const pack = packs.find((x) => x.id === pick) ?? packs[0]
  const key = `pack:${pack.id}`
  return (
    <Card
      id="payg"
      name={payg.name}
      blurb="Buy credits when you need them. No monthly fee."
      price={
        <>
          <span className="pr-from">From </span>
          {usd(Math.min(...packs.map((x) => x.usd)))}
        </>
      }
      per="in credits"
      mine={mine?.plan.id === 'payg'}
      items={[
        `Credits in packs of ${amounts(packs)}, every model`,
        // One rate for everyone is said once, under the prices; different ones on each card.
        sharedMarkup(plans) === null ? `AI at Bedrock’s price ${markupShort(payg.markup)}` : null,
        'Credits never expire',
      ]}
    >
      {signedIn ? (
        <>
          <div className="pr-packs" role="group" aria-label="Credits to buy">
            {packs.map((x) => (
              <button key={x.id} type="button" aria-pressed={x.id === pack.id} className="pr-pack" onClick={() => setPick(x.id)}>
                {usd(x.usd)}
              </button>
            ))}
          </div>
          <button className="pr-btn" onClick={() => void pay.checkout({ pack: pack.id })} disabled={Boolean(pay.busy)}>
            {pay.busy === key ? 'Opening checkout…' : `Buy ${usd(pack.usd)} of credits`}
          </button>
          {pay.error?.key.startsWith('pack:') ? (
            <p className="pr-error" role="alert">
              {pay.error.message}
            </p>
          ) : null}
        </>
      ) : (
        <Link className="pr-btn" to={SIGN_IN_TO_BUY}>
          Sign in to buy
        </Link>
      )}
    </Card>
  )
}

function PlanCard({ plans, plan, first, mine, signedIn, pay }: { plans: BillingPlans; plan: Plan; first: boolean; mine: Billing | null; signedIn: boolean | null; pay: Pay }) {
  const subscribed = mine?.plan.id === 'plus' || mine?.plan.id === 'pro'
  const isMine = mine?.plan.id === plan.id
  const key = subscribed ? `portal:${plan.id}` : `plan:${plan.id}`
  return (
    <Card
      id={plan.id}
      name={plan.name}
      blurb={plan.blurb}
      price={usd(plan.monthly_usd)}
      per="a month"
      mine={isMine}
      band={subscribed ? isMine : first}
      items={[
        `${usd(plan.ai_usd)} of AI every month, every model`,
        sharedMarkup(plans) === null ? `AI at Bedrock’s price ${markupShort(plan.markup)}` : null,
        plan.servers ? (
          <>
            {serversWords(plan.servers)}
            {plan.servers.sizes.length ? <span className="pr-note"> ({serverSizesWords(plan.servers)})</span> : null}
          </>
        ) : null,
        plan.servers ? extraHoursWords(plan.servers) : null,
        'Cancel any time',
      ]}
    >
      {!signedIn ? (
        <Link className={`pr-btn ${first ? 'pr-btn-primary' : ''}`} to={SIGN_IN_TO_BUY}>
          Sign in to buy
        </Link>
      ) : (
        <>
          <button
            className={`pr-btn ${(subscribed ? isMine : first) ? 'pr-btn-primary' : ''}`}
            onClick={() => void (subscribed ? pay.portal(key) : pay.checkout({ plan: plan.id }))}
            disabled={Boolean(pay.busy)}
          >
            {pay.busy === key ? (subscribed ? 'Opening…' : 'Opening checkout…') : subscribed ? 'Change plan' : `Choose ${plan.name}`}
          </button>
          {pay.error?.key === key ? (
            <p className="pr-error" role="alert">
              {pay.error.message}
            </p>
          ) : null}
        </>
      )}
    </Card>
  )
}

/** "plus 30%", or "plus 30% with Pay as you go and 20% with Pro" when the ways of paying differ. */
function rateSentence(p: BillingPlans): string {
  const shared = sharedMarkup(p)
  if (shared !== null) return `BeeDazzle AI costs ${rateWords(shared)}.`
  return `BeeDazzle AI costs what Amazon Bedrock charges, plus ${list(ways(p).map((w) => `${percentFmt.format(w.markup)} with ${w.name}`))}.`
}

/** What a change costs, in words first: an example per model, what a typical change is, the rate. The full table is one click away. */
function Costs({ plans: p }: { plans: BillingPlans }) {
  const models = p.models ?? []
  const t = p.typical_change
  const shared = sharedMarkup(p)
  const columns = shared !== null ? [{ id: ways(p)[0].id, name: 'Paid credits', markup: shared }] : ways(p)
  return (
    <section className="pr-sec" aria-labelledby="costs-title">
      <h2 id="costs-title" className="docs-h2">
        What a change costs
      </h2>
      <p className="pr-lead">A typical change costs {list(models.map((m) => `about ${plainUsd(m.typical_change_usd)} with ${m.label}`))}.</p>
      {t ? (
        <p className="docs-lede">
          A typical change is a few back-and-forths with the AI, which reads the page each time: about {countFmt.format(t.input_tokens)} tokens in and{' '}
          {countFmt.format(t.output_tokens)} out, roughly {countFmt.format(Math.round(((t.input_tokens + t.output_tokens) * 0.75) / 1000) * 1000)} words’ worth.
          Small changes cost less, long ones more.
        </p>
      ) : null}
      <p className="docs-lede">
        {rateSentence(p)} Free credits pay just what Bedrock charges. Your own API key is free and unlimited, always: its provider bills you directly.
      </p>

      <details className="pr-more">
        <summary>Prices per million tokens</summary>
        <div className={`pr-table-wrap ${columns.length === 1 ? 'pr-table-narrow' : ''}`} role="region" aria-label="Prices per million tokens" tabIndex={0}>
          <table className="pr-table">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">
                  Free credits
                  <span className="pr-th-sub">Bedrock’s price</span>
                </th>
                {columns.map((w) => (
                  <th scope="col" key={w.id}>
                    {w.name}
                    <span className="pr-th-sub">{markupShort(w.markup)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id}>
                  <th scope="row">{m.label}</th>
                  <td>
                    <Price input={m.price.input} output={m.price.output} />
                  </td>
                  {columns.map((w) => (
                    <td key={w.id}>{m.paid[w.id] ? <Price input={m.paid[w.id].input} output={m.paid[w.id].output} /> : '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="docs-note">
          In US dollars per million tokens, read / written{p.prices_as_of ? `. Bedrock’s prices as of ${dateFmt.format(Date.parse(`${p.prices_as_of}T00:00:00Z`))}` : ''}. A token is about three
          quarters of a word.
        </p>
      </details>
    </section>
  )
}

function Price({ input, output }: { input: number; output: number }) {
  return (
    <span className="pr-cell">
      <span className="visually-hidden">Read: </span>
      {tokenPrice(input)}
      <span className="pr-slash" aria-hidden="true">
        /
      </span>
      <span className="visually-hidden">, written: </span>
      {tokenPrice(output)}
    </span>
  )
}

function Questions({ plans: p }: { plans: BillingPlans }) {
  const available = p.available
  const servers = available ? (p.plans ?? []).filter((x) => x.servers) : []
  const items: { q: string; a: ReactNode; paid?: boolean }[] = [
    {
      q: 'What happens when my credits run out?',
      a: available
        ? 'BeeDazzle AI stops answering until there are credits again: buy credits, wait for your monthly credits to start again, or use your own API key. Nothing is charged that you didn’t buy.'
        : 'BeeDazzle AI stops answering. Add your own Anthropic or OpenAI key on the Usage page to keep using it. Nothing is ever charged to you.',
    },
    { q: 'Which credits are spent first?', a: 'Free credits first, then your plan’s monthly credits, then prepaid credits.', paid: true },
    { q: 'Do monthly credits carry over?', a: 'No. They start again each month of your plan, and what’s left of the month before doesn’t carry over. Buy credits if they run out.', paid: true },
    { q: 'Do prepaid credits expire?', a: 'No. Credits you buy never expire while your account exists. Deleting your account loses them.', paid: true },
    ...servers.map((s) => ({
      q: `What do agent servers on ${s.name} include?`,
      a: `${serversWords(s.servers!)}. Hours past those cost ${plainUsd(s.servers!.extra_hour_usd)} an hour, from your prepaid credits. Agent servers need ${list(servers.map((x) => x.name), 'or')}.`,
      paid: true,
    })),
    {
      q: 'How do I cancel?',
      a: (
        <>
          Any time, from the <Link to="/dashboard/plan">Plan page</Link>. Your plan stays until the end of the month you paid for.
        </>
      ),
      paid: true,
    },
    { q: 'Is my own key ever charged?', a: 'Not by BeeDazzle: it’s free and unlimited, always. Requests with your own Anthropic or OpenAI key are billed by them, at their prices.' },
    {
      q: 'What does Amazon Bedrock charge?',
      a: `BeeDazzle AI’s Claude and GPT models run on Amazon Bedrock, which charges by the token. Free credits pay exactly that. ${available ? rateSentence(p) : ''}`,
      paid: true,
    },
    { q: 'Who handles payments?', a: 'Stripe. Your card details go to Stripe and never reach BeeDazzle. Prices are in US dollars.', paid: true },
  ]
  return (
    <section className="pr-sec" aria-labelledby="faq-title">
      <h2 id="faq-title" className="docs-h2">
        Questions
      </h2>
      <dl className="docs-tile docs-trouble pr-faq">
        {items
          .filter((x) => available || !x.paid)
          .map((x) => (
            <div key={x.q}>
              <dt>{x.q}</dt>
              <dd>{x.a}</dd>
            </div>
          ))}
      </dl>
      <p className="docs-note pr-legal">
        The <Link to="/terms">terms</Link> and the <Link to="/privacy">privacy policy</Link> say the rest.
      </p>
    </section>
  )
}
