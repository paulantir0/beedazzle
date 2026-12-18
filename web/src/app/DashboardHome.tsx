import type { ReactNode } from 'react'
import { api, ApiError, request, type SetupState, type Stats } from '../api'
import { Empty } from '../components/Empty'
import { Loadable } from '../components/Loader'
import { fullDate, shortDate } from '../lib/time'
import { usePoll } from '../lib/usePoll'
import { useShell } from './context'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'
import '../styles/app/home.css'

/** The part of GET /api/ai/balance (server/src/ai.js) the "AI used" tile reads. */
interface AiBalance {
  used_usd: number
  requests: number
  credits?: { granted: boolean; left_usd: number }
}

// Servers without BeeDazzle's AI answer 404: no tile.
const aiBalance = () =>
  request<AiBalance>('GET', '/api/ai/balance').catch((e) => {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  })

const count = (n: number) => (n >= 100_000 ? new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString())
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`
const dollars = (usd: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(usd)

/** /dashboard: what you've done so far, and the way to Setup until it's done. */
export function DashboardHome() {
  const { me } = useShell()
  const stats = usePoll(() => api.stats(), [], 60_000)
  const setup = usePoll(() => api.setup(), [], 60_000)
  const ai = usePoll(aiBalance, [], 60_000)
  const s = stats.data
  const usesApp = Boolean(setup.data?.app?.linked)
  const nothing = s && s.changes.made === 0 && s.requests.total === 0
  const needsSetup = Boolean(setup.data && !setup.data.done && !usesApp)

  return (
    <div className="view">
      <ViewHeader title="Home" />
      <div className="page page-wide home">
        {needsSetup ? <SetupCard setup={setup.data!} /> : null}

        <section aria-labelledby="done-title" className="sec">
          <div className="sec-head">
            <div className="section-head">
              <h2 id="done-title" className="section-title">
                What you’ve done
              </h2>
              {s ? (
                <p className="section-lede">
                  {s.since > me.user.created_at + 86_400_000 ? 'In the last 180 days, through beedazzle.app.' : `Since you joined on ${shortDate(me.user.created_at)}, through beedazzle.app.`}
                </p>
              ) : null}
            </div>
          </div>
          <Loadable ready={Boolean(s) || Boolean(stats.error)} label="Loading what you’ve done" className="loadable-inline">
            {stats.error && !s ? (
              <Empty
                compact
                title="Could not load what you’ve done"
                hint={stats.error.message}
                action={
                  <button className="btn btn-sm" onClick={() => void stats.reload()}>
                    Retry
                  </button>
                }
              />
            ) : nothing ? (
              <Empty
                compact
                title="Nothing yet."
                hint="Ask your agent to change a website. The changes you make and the requests your agents run add up here."
                action={
                  needsSetup || usesApp ? null : (
                    <TLink className="btn btn-sm" to="/dashboard/setup">
                      Open Setup
                    </TLink>
                  )
                }
              />
            ) : s ? (
              <StatGrid s={s} ai={ai.data ?? null} />
            ) : null}
          </Loadable>
          {usesApp ? <p className="home-note">Changes you make with the BeeDazzle app stay on your computer, so they aren’t counted here.</p> : null}
          {s && !nothing ? (
            <div className="home-links">
              <TLink className="btn btn-sm" to="/dashboard/sites">
                Open Sites
              </TLink>
              <TLink className="btn btn-sm" to="/dashboard/activity">
                Open Activity
              </TLink>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  )
}

function StatGrid({ s, ai }: { s: Stats; ai: AiBalance | null }) {
  return (
    <dl className="stat-grid">
      <Stat label="Changes made" value={count(s.changes.made)} sub={s.changes.saved ? `${count(s.changes.on)} on now` : 'None kept now'} />
      <Stat label="Sites changed" value={count(s.sites)} sub={s.apps === null ? null : plural(s.apps, 'app')} />
      <Stat label="Changes this week" value={count(s.changes.week)} sub="New or edited" />
      <Stat
        label="Requests your agents ran"
        value={count(s.requests.total)}
        sub={s.requests.agents ? `By ${plural(s.requests.agents, 'agent')}, ${count(s.requests.week)} this week` : null}
      />
      {s.first_change ? (
        <Stat
          label="Your first change"
          text
          value={<span title={fullDate(s.first_change.at)}>{shortDate(s.first_change.at)}</span>}
          sub={
            <>
              {s.first_change.name ? <>“{s.first_change.name}” on </> : 'On '}
              <span className="mono">{s.first_change.domain}</span>
            </>
          }
        />
      ) : null}
      {s.top_site ? <Stat label="Most-changed site" text value={<span className="mono stat-domain">{s.top_site.domain}</span>} sub={plural(s.top_site.changes, 'change')} /> : null}
      {ai && ai.requests > 0 ? (
        <Stat
          label="AI used"
          value={dollars(ai.used_usd)}
          sub={
            <>
              {ai.credits?.granted ? `${dollars(ai.credits.left_usd)} of free credit left. ` : null}
              <TLink to="/dashboard/usage">Open Usage</TLink>
            </>
          }
        />
      ) : null}
    </dl>
  )
}

function Stat({ label, value, sub, text }: { label: string; value: ReactNode; sub?: ReactNode; text?: boolean }) {
  return (
    <div className={`stat ${text ? 'stat-text' : ''}`}>
      <dt className="stat-label">{label}</dt>
      <dd className="stat-value">{value}</dd>
      {sub ? <dd className="stat-sub">{sub}</dd> : null}
    </div>
  )
}

/** Shown until Setup is done (and never to someone who uses the BeeDazzle app, which needs none of it). */
function SetupCard({ setup }: { setup: SetupState }) {
  const steps = [setup.extension.linked, setup.agent.used, setup.mods > 0]
  const done = steps.filter(Boolean).length
  return (
    <section className="home-setup" aria-labelledby="setup-card-title">
      <div className="home-setup-text">
        <h2 id="setup-card-title" className="section-title">
          Finish setting up
        </h2>
        <p className="section-lede">
          {done} of {steps.length} steps done: link this browser, connect an agent, make a first change.
        </p>
        <div className="home-meter" role="img" aria-label={`${done} of ${steps.length} steps done`}>
          {steps.map((on, i) => (
            <span key={i} className={on ? 'on' : ''} />
          ))}
        </div>
      </div>
      <TLink className="btn btn-primary btn-sm" to="/dashboard/setup">
        Open Setup
      </TLink>
    </section>
  )
}
