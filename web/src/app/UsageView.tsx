import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, ApiError, type AiBalance, type AiChat, type AiKey, type AiKeys, type AiProvider, type AiRequest, type AiUsage, type AiUsageDay, type AiUsageModel } from '../api'
import { track } from '../lib/analytics'
import { Ago } from '../components/Ago'
import { ConfirmButton } from '../components/Confirm'
import { Empty } from '../components/Empty'
import { Loadable } from '../components/Loader'
import { fullDate, shortDate } from '../lib/time'
import { usePoll, type Poll } from '../lib/usePoll'
import { reducedMotion, TLink } from './motion'
import { cost, countFmt, plural, RequestsTable, Section, tokenFmt, usdFmt, VIA } from './UsageParts'
import { ViewHeader } from './ViewHeader'
import '../styles/app/usage.css'

const DAYS = 30
/** The first this many accounts that use BeeDazzle AI get the free credits. */
const FREE_SPOTS = 100
/** Chats are checked for new ones this often while the page is open. */
const CHATS_POLL_MS = 60_000

const wholeUsdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
// Usage days and the price date are UTC dates.
const dayFmt = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' })
const dateFmt = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** "$7.42"; "less than 1¢" for a sliver above nothing. */
function dollars(n: number): string {
  return n > 0 && n < 0.01 ? 'less than 1¢' : usdFmt.format(Math.max(0, n))
}

/** "$10" for whole dollars, "$7.50" otherwise. */
function grant(n: number): string {
  return Number.isInteger(n) ? wholeUsdFmt.format(n) : usdFmt.format(n)
}

/** Price per million tokens. */
const price = (n: number) => usdFmt.format(n)

/** Axis amounts: "$0.025", "$0.50", "$2". */
function tick(n: number): string {
  if (Number.isInteger(n)) return `$${n}`
  const two = n.toFixed(2)
  return `$${Number(two) === n ? two : String(Number(n.toFixed(3)))}`
}

/** The smallest 1, 2 or 5 × 10ⁿ at or above the peak, so the axis reads in round amounts. */
function niceMax(peak: number): number {
  const pow = 10 ** Math.floor(Math.log10(peak))
  return [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= peak) ?? 10 * pow
}

/** Scrolls to "Use your own key" and puts the cursor in its first empty key field. */
function toKeys() {
  document.getElementById('keys')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
  document.querySelector<HTMLInputElement>('#keys input')?.focus({ preventScroll: true })
}

const leftBucket = (usd: number) => (usd <= 0 ? 'none' : usd < 1 ? 'under_1' : usd < 5 ? '1_to_5' : usd < 10 ? '5_to_10' : '10_plus')

export function UsageView() {
  const balance = usePoll(() => api.aiBalance(), [])
  const usage = usePoll(() => api.aiUsage(DAYS), [], 60_000)
  const b = balance.data
  const ready = Boolean(b)
  // A server without BeeDazzle AI has no chats to list.
  const chats = useChats(Boolean(b && (b.available || b.requests > 0)))

  // Once per visit, how far along the free credits are (a bucket, not the amount).
  const viewed = useRef(false)
  useEffect(() => {
    if (!b || viewed.current) return
    viewed.current = true
    track('usage_viewed', { granted: b.credits.granted, left_bucket: leftBucket(b.credits.granted ? b.credits.left_usd : 0) })
  }, [b])

  // The extension's side panel links here with #keys once the credits run out; an opened chat goes back to #chats.
  useEffect(() => {
    const hash = window.location.hash
    if (!ready || (hash !== '#keys' && hash !== '#chats')) return
    const frame = requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [ready])

  const setKeys = (keys: AiKeys) => {
    if (b) balance.setData({ ...b, keys })
    // The models' "via" follows the keys.
    void balance.reload()
  }

  return (
    <div className="view">
      <ViewHeader title="Usage" />
      <Loadable ready={ready || Boolean(balance.error)} label="Loading usage">
        {!b ? (
          balance.error instanceof ApiError && balance.error.status === 404 ? (
            <Empty title="BeeDazzle AI isn't turned on on this server yet." />
          ) : (
            <Empty
              title="Could not load your usage"
              hint={balance.error?.message}
              action={
                <button className="btn btn-sm" onClick={() => void balance.reload()}>
                  Retry
                </button>
              }
            />
          )
        ) : (
          <div className="page page-wide usage">
            <Credits balance={b} />
            {b.requests > 0 ? (
              <Spend usage={usage} chats={chats}>
                <Chats chats={chats} />
              </Spend>
            ) : b.available ? (
              <Chats chats={chats} />
            ) : null}
            {b.available ? <HowItWorks balance={b} /> : null}
            <OwnKeys keys={b.keys} onKeys={setKeys} />
          </div>
        )}
      </Loadable>
    </div>
  )
}

/** What's left of the free credits, or why there are none: not yet given, used up, all given out, or switched off. */
function Credits({ balance }: { balance: AiBalance }) {
  const c = balance.credits
  const free = grant(c.grant_usd)
  let body: ReactNode

  if (!balance.available) {
    body = <p className="usage-quiet">BeeDazzle AI isn't turned on on this server yet.</p>
  } else if (!c.granted && c.spots_left > 0) {
    body = (
      <>
        <p className="credits-head">You'll get {free} of free credits the first time you use BeeDazzle AI.</p>
        <p className="credits-meta">
          {countFmt.format(c.spots_left)} of {FREE_SPOTS} left.
        </p>
      </>
    )
  } else if (!c.granted) {
    body = <OutOfCredits title="The free credits have all been given out" keys={balance.keys} never />
  } else {
    const out = c.left_usd <= 0
    body = (
      <>
        {out ? (
          <p className="credits-head">Your free credits are used up</p>
        ) : (
          <p className="credits-figure">
            <span className="credits-left">{dollars(c.left_usd)}</span>
            <span>left of your free {free}</span>
          </p>
        )}
        <Meter credits={c} />
        <p className="credits-meta">
          <span>
            {out ? `You've used all ${free}` : `${dollars(c.used_usd)} used`}
            {c.granted_at ? (
              <>
                {' '}
                since <span title={fullDate(c.granted_at)}>{shortDate(c.granted_at)}</span>
              </>
            ) : null}
          </span>
          {c.reserved_usd > 0 ? (
            <span className="credits-held">
              <i className="meter-key" aria-hidden="true" />
              {dollars(c.reserved_usd)} held for requests running now
            </span>
          ) : null}
        </p>
        {out ? <OutOfCredits keys={balance.keys} /> : null}
      </>
    )
  }

  return (
    <Section id="credits-title" title="Free credits">
      {body}
    </Section>
  )
}

/** Honey for what's left of the grant, stripes for what running requests hold, the empty track for what's used. */
function Meter({ credits: c }: { credits: AiBalance['credits'] }) {
  const share = (n: number) => `${c.grant_usd > 0 ? Math.min(100, Math.max(0, (n / c.grant_usd) * 100)) : 0}%`
  return (
    <div
      className="meter"
      role="meter"
      aria-label="Free credits left"
      aria-valuemin={0}
      aria-valuemax={c.grant_usd}
      aria-valuenow={Math.max(0, c.left_usd)}
      aria-valuetext={`${dollars(c.left_usd)} left of ${grant(c.grant_usd)}`}
    >
      {c.left_usd > 0 ? <span className="meter-fill" style={{ width: share(c.left_usd) }} /> : null}
      {c.reserved_usd > 0 ? <span className="meter-held" style={{ width: share(c.reserved_usd) }} /> : null}
    </div>
  )
}

/** No credits to spend (used up, or `never` given): the way on is a key of their own, unless both are added already. */
function OutOfCredits({ title, keys, never }: { title?: string; keys: AiKeys; never?: boolean }) {
  const text =
    keys.anthropic && keys.openai
      ? 'Claude and GPT models use your own keys.'
      : keys.anthropic
        ? 'Claude models use your Anthropic key. Add an OpenAI key to use GPT models too.'
        : keys.openai
          ? 'GPT models use your OpenAI key. Add an Anthropic key to use Claude models too.'
          : `Add your own Anthropic or OpenAI key to ${never ? 'use' : 'keep using'} BeeDazzle AI. You pay them directly for what you use.`
  return (
    <div className="credits-out">
      {title ? <p className="credits-head">{title}</p> : null}
      <p className="credits-text">{text}</p>
      {keys.anthropic && keys.openai ? null : (
        <button className="btn btn-primary" onClick={toKeys}>
          Use your own key
        </button>
      )}
    </div>
  )
}

/**
 * Spend by day, then `children` (the chats), by model and request by request. Shown once the account
 * has used BeeDazzle AI.
 */
function Spend({ usage, chats, children }: { usage: Poll<AiUsage>; chats: ChatList; children: ReactNode }) {
  const u = usage.data
  if (!u) {
    return (
      <>
        <Section id="spend-title" title="Spend by day">
          <Loadable ready={Boolean(usage.error)} label="Loading usage…" className="loadable-inline">
            <Empty
              compact
              title="Could not load your usage"
              hint={usage.error?.message}
              action={
                <button className="btn btn-sm" onClick={() => void usage.reload()}>
                  Retry
                </button>
              }
            />
          </Loadable>
        </Section>
        {children}
      </>
    )
  }
  return (
    <>
      <SpendByDay days={u.days} />
      {children}
      {u.models.length ? <ByModel models={u.models} /> : null}
      <Recent recent={u.recent} chats={chats.list} />
    </>
  )
}

interface ChatList {
  /** Newest first; undefined until the first page answers. */
  list: AiChat[] | undefined
  total: number
  /** Where the next page starts; null when every chat is loaded. */
  next: string | null
  error: Error | undefined
  reload: () => Promise<void>
  loadMore: () => Promise<void>
  more: { busy: boolean; error: string }
  deleteAll: () => Promise<void>
}

/**
 * The kept chats, a page at a time. The first page is fetched again every minute while the page is
 * open: new and newly used chats go to the top, and pages loaded with "Load more" stay below them.
 */
function useChats(enabled: boolean): ChatList {
  const [state, setState] = useState<{ chats: AiChat[]; next: string | null; total: number; paged: boolean } | null>(null)
  const [error, setError] = useState<Error | undefined>(undefined)
  const [more, setMore] = useState({ busy: false, error: '' })
  const seq = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++seq.current
    try {
      const fresh = await api.aiChats()
      if (mine !== seq.current) return
      setError(undefined)
      setState((prev) => {
        if (!prev?.paged) return { ...fresh, paged: false }
        const seen = new Set(fresh.chats.map((c) => c.id))
        return { chats: [...fresh.chats, ...prev.chats.filter((c) => !seen.has(c.id))], next: prev.next, total: fresh.total, paged: true }
      })
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e : new Error(String(e)))
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    void reload()
    const again = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    const timer = window.setInterval(again, CHATS_POLL_MS)
    document.addEventListener('visibilitychange', again)
    return () => {
      seq.current++
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
    }
  }, [enabled, reload])

  const next = state?.next ?? null
  const loadMore = async () => {
    if (!next || more.busy) return
    setMore({ busy: true, error: '' })
    try {
      const page = await api.aiChats(next)
      setState((prev) => {
        if (!prev) return prev
        const seen = new Set(prev.chats.map((c) => c.id))
        return { chats: [...prev.chats, ...page.chats.filter((c) => !seen.has(c.id))], next: page.next, total: page.total, paged: true }
      })
      setMore({ busy: false, error: '' })
    } catch (e) {
      setMore({ busy: false, error: e instanceof Error ? e.message : 'Could not load more chats.' })
    }
  }

  const deleteAll = async () => {
    await api.deleteAiChats()
    seq.current++
    setState({ chats: [], next: null, total: 0, paged: false })
  }

  return { list: state?.chats, total: state?.total ?? 0, next, error: state ? undefined : error, reload, loadMore, more, deleteAll }
}

const chatPath = (id: string) => `/dashboard/usage/chats/${encodeURIComponent(id)}`

/** Every model a chat used, by name. */
const modelNames = (c: AiChat) => c.models.map((m) => m.label || m.id).join(', ')

/**
 * The kept chats, newest first; each opens on its own page. Titles and sites are the person's own
 * words, so session replays and click capture leave them out (ph-no-capture).
 */
function Chats({ chats }: { chats: ChatList }) {
  const list = chats.list
  const [error, setError] = useState('')

  const deleteAll = async () => {
    setError('')
    try {
      await chats.deleteAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete your chats. Try again.')
    }
  }

  return (
    <Section
      id="chats-title"
      anchor="chats"
      className="chats-sec"
      title={
        <>
          Chats
          {list?.length ? <span className="section-count">{plural(chats.total, 'chat')}</span> : null}
        </>
      }
      lede={
        <>
          BeeDazzle keeps the text of your BeeDazzle AI chats so you can read them here, until you delete them. Chats that use a key kept only in the extension, and chats in the
          BeeDazzle app, never reach BeeDazzle. See the <Link to="/privacy">privacy policy</Link>.
        </>
      }
      action={
        list?.length ? (
          <ConfirmButton
            className="btn btn-sm"
            question="Delete the text of every chat? Your credits and request totals stay."
            confirmLabel="Delete all"
            danger
            onConfirm={deleteAll}
          >
            Delete all chats
          </ConfirmButton>
        ) : null
      }
    >
      {error ? (
        <p className="form-note bad chats-note" role="alert">
          {error}
        </p>
      ) : null}
      <Loadable ready={Boolean(list) || Boolean(chats.error)} label="Loading chats…" className="loadable-inline">
        {!list ? (
          <Empty
            compact
            title="Could not load your chats"
            hint={chats.error?.message}
            action={
              <button className="btn btn-sm" onClick={() => void chats.reload()}>
                Retry
              </button>
            }
          />
        ) : !list.length ? (
          <Empty compact title="No chats yet." hint="Your chats with BeeDazzle AI in the BeeDazzle panel show up here." />
        ) : (
          <>
            <table className="settings-table usage-table chats-table">
              <thead>
                <tr>
                  <th scope="col">Chat</th>
                  <th scope="col" className="c-num hide-sm">
                    Requests
                  </th>
                  <th scope="col" className="c-num c-tokens hide-sm">
                    Tokens in / out
                  </th>
                  <th scope="col" className="c-num">
                    Cost
                  </th>
                  <th scope="col" className="c-when">
                    When
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className={c.ok ? undefined : 'failed'}>
                    <td className="c-chat ph-no-capture">
                      <TLink className="chat-link" to={chatPath(c.id)}>
                        {c.title}
                      </TLink>
                      <span className="cell-sub chat-meta">
                        {c.site ? <span className="mono">{c.site}</span> : null}
                        <span>{modelNames(c)}</span>
                        <span>{VIA[c.via]}</span>
                      </span>
                      {c.ok ? null : <span className="cell-sub usage-error">{c.error ?? 'Its last request failed.'}</span>}
                    </td>
                    <td className="c-num hide-sm">{countFmt.format(c.requests)}</td>
                    <td className="c-num c-tokens hide-sm" title={`${countFmt.format(c.input_tokens)} in / ${countFmt.format(c.output_tokens)} out`}>
                      {tokenFmt.format(c.input_tokens)} / {tokenFmt.format(c.output_tokens)}
                    </td>
                    <td className="c-num">{cost(c.usd)}</td>
                    <td className="c-when">
                      <Ago ts={c.updated_at} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {chats.next || chats.more.error ? (
              <div className="chats-more">
                {chats.next ? (
                  <button className="btn btn-sm" onClick={() => void chats.loadMore()} disabled={chats.more.busy}>
                    {chats.more.busy ? 'Loading…' : 'Load more'}
                  </button>
                ) : null}
                <span className="muted">
                  {countFmt.format(list.length)} of {plural(chats.total, 'chat')}
                </span>
                {chats.more.error ? (
                  <span className="error-text" role="alert">
                    {chats.more.error}
                  </span>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </Loadable>
    </Section>
  )
}

function SpendByDay({ days }: { days: AiUsageDay[] }) {
  const [picked, setPicked] = useState<number | null>(null)
  const total = days.reduce((n, d) => n + d.usd, 0)
  const requests = days.reduce((n, d) => n + d.requests, 0)
  const peak = Math.max(0, ...days.map((d) => d.usd))
  const max = peak > 0 ? niceMax(peak) : 1
  // Date labels count back from today, so the newest day always has one.
  const every = Math.ceil(days.length / 6)
  const day = picked === null ? null : days[picked]

  return (
    <Section
      id="spend-title"
      title="Spend by day"
      lede="What your requests cost each day (UTC), on your credits or your own keys."
      action={
        <p className="spend-readout" aria-live="polite">
          <span>{day ? dayFmt.format(utc(day.day)) : `Last ${days.length} days`}</span>
          <b>{cost(day ? day.usd : total)}</b>
          <span>{plural(day ? day.requests : requests, 'request')}</span>
        </p>
      }
    >
      {peak > 0 ? (
        <div className="spend-plot" onMouseLeave={() => setPicked(null)}>
          <div className="spend-y" aria-hidden="true">
            <span>{tick(max)}</span>
            <span>{tick(max / 2)}</span>
            <span>$0</span>
          </div>
          <div className="spend-bars">
            {days.map((d, i) => (
              <button
                key={d.day}
                type="button"
                className={`spend-bar ${picked === i ? 'picked' : ''}`}
                aria-label={`${dayFmt.format(utc(d.day))}: ${cost(d.usd)}, ${plural(d.requests, 'request')}`}
                onMouseEnter={() => setPicked(i)}
                onFocus={() => setPicked(i)}
                onBlur={() => setPicked(null)}
                onClick={() => setPicked(i)}
              >
                <span style={{ height: `${(d.usd / max) * 100}%`, minHeight: d.usd > 0 ? 2 : 0 }} />
                {(days.length - 1 - i) % every === 0 ? <small>{dayFmt.format(utc(d.day))}</small> : null}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Empty compact title={`No requests in the last ${days.length} days.`} />
      )}
    </Section>
  )
}

/** Everything the model read, cached or not. */
const tokensIn = (m: AiUsageModel) => m.input_tokens + m.cache_read_tokens + m.cache_write_tokens

function ByModel({ models }: { models: AiUsageModel[] }) {
  return (
    <Section id="models-title" title="By model" lede={`The last ${DAYS} days.`}>
      <table className="settings-table usage-table">
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col" className="c-num">
              Requests
            </th>
            <th scope="col" className="c-num hide-sm">
              Tokens in
            </th>
            <th scope="col" className="c-num hide-sm">
              Tokens out
            </th>
            <th scope="col" className="c-num">
              Cost
            </th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.id}>
              <td>{m.label}</td>
              <td className="c-num">{countFmt.format(m.requests)}</td>
              <td className="c-num hide-sm" title={countFmt.format(tokensIn(m))}>
                {tokenFmt.format(tokensIn(m))}
              </td>
              <td className="c-num hide-sm" title={countFmt.format(m.output_tokens)}>
                {tokenFmt.format(m.output_tokens)}
              </td>
              <td className="c-num">{cost(m.usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

/** The newest requests; one from a kept chat links to it, by the chat's title once the list has it. */
function Recent({ recent, chats }: { recent: AiRequest[]; chats: AiChat[] | undefined }) {
  const byId = new Map(chats?.map((c) => [c.id, c]))
  const chatLink = (r: AiRequest) => {
    if (!r.chat_id) return null
    const c = byId.get(r.chat_id)
    const site = c?.site ?? r.site
    return (
      <span className="cell-sub recent-chat ph-no-capture">
        <TLink to={chatPath(r.chat_id)} title="Open this chat">
          {c ? c.title : site ? <span className="mono">{site}</span> : 'Open the chat'}
        </TLink>
      </span>
    )
  }
  return (
    <Section id="recent-title" title="Recent requests">
      {recent.length ? <RequestsTable requests={recent} sub={chatLink} /> : <Empty compact title="No requests yet." />}
    </Section>
  )
}

function HowItWorks({ balance }: { balance: AiBalance }) {
  const free = grant(balance.credits.grant_usd)
  // With a key, the server lists that provider's models at what the provider charges.
  const own = PROVIDERS.filter((p) => balance.keys[p.id]).map((p) => p.name)
  return (
    <Section id="how-title" title={`How the free ${free} works`}>
      <ul className="usage-how">
        <li>
          The first {FREE_SPOTS} accounts that use BeeDazzle AI get {free} of free credits, once.
        </li>
        <li>The credits are shared between Claude and GPT models.</li>
        <li>Each request costs what Amazon Bedrock charges for it, by the token: what the model reads and what it writes. A token is about three quarters of a word.</li>
        <li>When your credits can't cover a request, it's refused. Nothing is ever charged to you.</li>
      </ul>
      {balance.models.length ? (
        <>
          <table className="settings-table usage-table price-table">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col" className="c-num">
                  Tokens in
                </th>
                <th scope="col" className="c-num">
                  Tokens out
                </th>
              </tr>
            </thead>
            <tbody>
              {balance.models.map((m) => (
                <tr key={m.id}>
                  <td>
                    <span className="cell-line">
                      <span className="cell-text">{m.label}</span>
                      {m.via === 'own_key' ? <span className="tag">Your key</span> : null}
                    </span>
                  </td>
                  <td className="c-num">{price(m.price.input)}</td>
                  <td className="c-num">{price(m.price.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="usage-foot">
            Per million tokens, in US dollars{own.length ? `; with your key, what ${own.join(' or ')} charges you` : ''}. Prices as of {dateFmt.format(utc(balance.prices_as_of))}.
          </p>
        </>
      ) : null}
    </Section>
  )
}

const PROVIDERS: { id: AiProvider; name: string; models: string; placeholder: string; url: string }[] = [
  { id: 'anthropic', name: 'Anthropic', models: 'Claude', placeholder: 'sk-ant-…', url: 'https://console.anthropic.com/settings/keys' },
  { id: 'openai', name: 'OpenAI', models: 'GPT', placeholder: 'sk-…', url: 'https://platform.openai.com/api-keys' },
]

function OwnKeys({ keys, onKeys }: { keys: AiKeys; onKeys: (keys: AiKeys) => void }) {
  return (
    <Section
      id="keys-title"
      anchor="keys"
      title="Use your own key"
      lede="With a key added, that provider's models use your key and your own account with them; your credits stay untouched. Keys are stored encrypted and never shown again."
    >
      <ul className="aikeys">
        {PROVIDERS.map((p) => (
          <KeyRow key={p.id} provider={p} saved={keys[p.id]} onKeys={onKeys} />
        ))}
      </ul>
    </Section>
  )
}

/** One provider: a password field to add a key, or the added key's last characters and Remove. */
function KeyRow({ provider: p, saved, onKeys }: { provider: (typeof PROVIDERS)[number]; saved: AiKey | null; onKeys: (keys: AiKeys) => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = `key-${p.id}`

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const key = value.trim()
    if (!key || busy) return
    setBusy(true)
    setError('')
    try {
      const r = await api.addAiKey(p.id, key)
      setValue('')
      onKeys(r.keys)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the key. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setError('')
    try {
      onKeys((await api.removeAiKey(p.id)).keys)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the key. Try again.')
    }
  }

  return (
    <li className={`aikey ${saved ? 'added' : ''}`}>
      <div className="aikey-text">
        <label className="aikey-name" htmlFor={saved ? undefined : field}>
          {p.name} <span className="aikey-models">({p.models})</span>
        </label>
        <p className="aikey-state">
          {saved ? (
            <>
              Added <span title={fullDate(saved.added_at)}>{shortDate(saved.added_at)}</span> · ends in <span className="mono">…{saved.last4}</span>
            </>
          ) : (
            <>
              Not added ·{' '}
              <a href={p.url} target="_blank" rel="noreferrer">
                Get a key
              </a>
            </>
          )}
        </p>
      </div>
      <div className="aikey-action">
        {saved ? (
          <ConfirmButton className="btn btn-xs btn-quiet-danger" question="Remove this key?" confirmLabel="Remove" danger onConfirm={remove}>
            Remove
          </ConfirmButton>
        ) : (
          <form className="inline-form aikey-form" onSubmit={(e) => void save(e)}>
            <input
              id={field}
              className="field mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={p.placeholder}
              value={value}
              onChange={(e) => {
                setValue(e.target.value)
                setError('')
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${field}-error` : undefined}
            />
            <button className="btn" type="submit" disabled={!value.trim() || busy}>
              {busy ? 'Checking…' : 'Save'}
            </button>
          </form>
        )}
      </div>
      {error ? (
        <p id={`${field}-error`} className="form-note bad aikey-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}
