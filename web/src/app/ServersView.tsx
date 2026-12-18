import { Fragment, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { api, type CreatedServerKey, type Server, type ServerEvent, type ServerKey, type ServerKind, type Servers, type ServerSize, type ServerSsh, type ServerState, type ServerStopReason, type ServersOn, type ServersPlan } from '../api'
import { Ago, Until } from '../components/Ago'
import { ConfirmButton } from '../components/Confirm'
import { CopyButton } from '../components/CopyButton'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { Select } from '../components/Select'
import { actionText, num, str } from '../lib/labels'
import { fullDate, shortDate } from '../lib/time'
import { usePoll, type Poll } from '../lib/usePoll'
import { TLink } from './motion'
import { Section } from './Section'
import { ViewHeader } from './ViewHeader'
import '../styles/app/servers.css'

/**
 * Agent servers: the server hours of the plan, then each server as a row that opens to its details,
 * SSH keys and history. Agents make most servers; New server is the way to make one by hand.
 */

/** Checked every 30 s, and every 5 s while a server is starting, stopping or being deleted. */
const POLL_MS = 30_000
const MOVING_MS = 5_000
const MOVING: ServerState[] = ['starting', 'stopping', 'deleting']

const STATE_LABEL: Record<ServerState, string> = {
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  stopped: 'Stopped',
  failed: 'Failed',
  deleting: 'Deleting',
}

/** What screen readers hear when a server's state changes on its own. */
const STATE_NEWS: Record<ServerState, string> = {
  starting: 'is starting',
  running: 'is running',
  stopping: 'is stopping',
  stopped: 'stopped',
  failed: 'failed',
  deleting: 'is being deleted',
}

const KIND: Record<ServerKind, { label: string; text: string }> = {
  keep: { label: 'Kept', text: 'Sleeps when idle, keeps its files' },
  ephemeral: { label: 'Temporary', text: 'Deleted when your agent is done' },
}

/** "Stopped …" */
const STOPPED: Record<ServerStopReason, string> = {
  idle: 'when idle',
  you: 'by you',
  agent: 'by your agent',
  hours: 'when the server hours ran out',
  plan: 'because your plan changed',
  admin: 'by BeeDazzle',
  lifetime: 'at its time limit',
  error: 'after an error',
  interrupted: 'when it was interrupted',
  paused: 'while your plan is paused',
}

const NAME_RULE = /^[a-z][a-z0-9-]{0,23}$/
const NAME_HELP = 'Lower-case letters, digits and dashes, up to 24, starting with a letter.'
/** History rows shown before "Show all". */
const HISTORY_ROWS = 8

const hoursFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
/** Hours come with up to 4 decimals: one is plenty, and a sliver above nothing isn't "0". */
const hours = (n: number) => (n > 0 && n < 0.05 ? 'under 0.1' : hoursFmt.format(Math.max(0, n)))
const bytesFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const bytes = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${bytesFmt.format(n / 1000)} KB` : `${bytesFmt.format(n / 1e6)} MB`)
const hoursText = (n: number) => `${hours(n)} ${hours(n) === '1' ? 'hour' : 'hours'}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')
/** Who did something: "you" from the dashboard, else the agent's name, else BeeDazzle itself. */
const who = (by: { type: string; name: string }) => (by.type === 'web' ? 'you' : by.type === 'system' || by.type === 'admin' || !by.name ? 'BeeDazzle' : by.name)
const stopped = (reason: string | null | undefined) => (reason && Object.hasOwn(STOPPED, reason) ? `Stopped ${STOPPED[reason as ServerStopReason]}` : 'Stopped')
const shortFingerprint = (fp: string) => (fp.length > 19 ? `${fp.slice(0, 19)}…` : fp)
const sizeText = (z: ServerSize) => `${z.label}: ${z.vcpus} CPU, ${z.memory_gb} GB memory, ${z.disk_gb} GB disk`
const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)
const isRunning = (s: Server) => s.state === 'running'

const utcDay = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' })
const utcDayYear = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })

/** A period that starts at midnight UTC shows that day, not the evening before in western time zones. */
function periodDate(ms: number): string {
  if (ms % 86_400_000 !== 0) return shortDate(ms)
  return (new Date(ms).getUTCFullYear() === new Date().getUTCFullYear() ? utcDay : utcDayYear).format(ms)
}

export function ServersView() {
  const poll = usePoll(() => api.servers(), [], POLL_MS)
  const data = poll.data
  const moving = Boolean(data?.servers.some((s) => MOVING.includes(s.state)))
  const { reload } = poll

  // usePoll restarts (and blanks) when its interval changes, so the quick checks run beside it.
  useEffect(() => {
    if (!moving) return
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, MOVING_MS)
    return () => window.clearInterval(id)
  }, [moving, reload])

  const news = useStateNews(data?.servers)
  const list = data?.enabled ? data.servers : []
  const running = list.filter(isRunning).length

  return (
    <div className="view">
      <ViewHeader
        title={
          <>
            Servers
            {list.length ? (
              <span className="view-count">
                {plural(list.length, 'server')}
                {running ? ` · ${running} running` : ''}
              </span>
            ) : null}
          </>
        }
      />
      <Loadable ready={Boolean(data) || Boolean(poll.error)} label="Loading servers">
        {!data ? (
          <Empty
            title="Could not load your servers"
            hint={poll.error?.message}
            action={
              <button className="btn btn-sm" onClick={() => void reload()}>
                Retry
              </button>
            }
          />
        ) : !data.enabled ? (
          <Empty title="Servers aren’t on for your account yet." />
        ) : (
          <div className="page page-wide servers">
            <p className="srv-intro">Linux servers your agents can set up, run and put on the web. You pay only while one runs.</p>
            {data.plan.allowed ? <HoursSection data={data} /> : <NoPlan />}
            {data.plan.allowed || data.servers.length ? <ServerList data={data} poll={poll} /> : null}
          </div>
        )}
      </Loadable>
      <p className="visually-hidden" role="status" aria-live="polite">
        {news}
      </p>
    </div>
  )
}

/** A sentence for each server whose state changed since the last check, for the live region. */
function useStateNews(servers: Server[] | undefined): string {
  const seen = useRef<Map<string, { name: string; state: ServerState }> | null>(null)
  const [news, setNews] = useState('')
  useEffect(() => {
    if (!servers) return
    const before = seen.current
    const now = new Map(servers.map((s) => [s.id, { name: s.name, state: s.state }]))
    seen.current = now
    if (!before) return
    const lines: string[] = []
    for (const [id, s] of now) {
      const was = before.get(id)
      if (was && was.state !== s.state) lines.push(`“${s.name}” ${STATE_NEWS[s.state]}.`)
    }
    for (const [id, s] of before) if (!now.has(id)) lines.push(`“${s.name}” is deleted.`)
    if (lines.length) setNews(lines.join(' '))
  }, [servers])
  return news
}

/** Server hours left this period, the same honey meter as Usage's credits. */
function HoursSection({ data }: { data: ServersOn }) {
  const { plan, usage } = data
  // hours_left is null on plans with overage; the meter still shows the included hours.
  const included = plan.hours_per_month > 0
  const left = included ? (usage.hours_left ?? Math.max(0, plan.hours_per_month - usage.hours)) : null
  const out = left !== null && left <= 0
  const count = data.servers.filter((s) => s.state !== 'deleting').length
  const running = data.servers.filter(isRunning).length
  const resets = <span title={fullDate(usage.period_end)}>{periodDate(usage.period_end)}</span>

  return (
    <Section
      id="hours-title"
      title="Server hours"
      lede={`Your ${plan.name ? `${plan.name} ` : ''}plan includes ${hoursText(plan.hours_per_month)} a month. They’re counted only while a server runs.`}
    >
      {left === null ? (
        <p className="srv-figure">
          <span className="srv-figure-num">{hours(usage.hours)}</span>
          <span>{hours(usage.hours) === '1' ? 'hour' : 'hours'} used this month</span>
        </p>
      ) : out ? (
        <p className="srv-out-head">{plan.overage ? `You’ve used the ${hoursText(plan.hours_per_month)} in your plan` : 'Your server hours are used up'}</p>
      ) : (
        <p className="srv-figure">
          <span className="srv-figure-num">{hours(left)}</span>
          <span>
            {hours(left) === '1' ? 'hour' : 'hours'} left of {hours(plan.hours_per_month)} this month
          </span>
        </p>
      )}
      {left !== null ? (
        <div
          className="srv-meter"
          role="meter"
          aria-label="Server hours left"
          aria-valuemin={0}
          aria-valuemax={plan.hours_per_month}
          aria-valuenow={Math.max(0, left)}
          aria-valuetext={`${hoursText(left)} left of ${hours(plan.hours_per_month)}`}
        >
          {left > 0 ? <span className="srv-meter-fill" style={{ width: `${plan.hours_per_month > 0 ? Math.min(100, (left / plan.hours_per_month) * 100) : 0}%` }} /> : null}
        </div>
      ) : null}
      <p className="srv-figure-meta">
        <span>
          {hours(usage.hours)} used since <span title={fullDate(usage.period_start)}>{periodDate(usage.period_start)}</span>
        </span>
        <span>Resets {resets}</span>
        <span>
          {count} of {plural(plan.max, 'server')}
          {running ? `, ${running} running` : ''}
        </span>
        {plan.running < plan.max ? <span>Up to {plan.running} running at once</span> : null}
      </p>
      {out ? (
        <p className="srv-out-text">
          {plan.overage ? (
            plan.extra_hour_usd ? (
              `Your servers keep running while your prepaid credits pay for each extra hour, at $${plan.extra_hour_usd} an hour.`
            ) : (
              'Your servers keep running; the extra hours are billed with your plan.'
            )
          ) : (
            <>
              Servers can’t start again until {resets}. <TLink to="/dashboard/plan">See plans</TLink>
            </>
          )}
        </p>
      ) : null}
    </Section>
  )
}

/** What servers are for, in one example. */
function WhatFor() {
  return (
    <p className="srv-card-text">
      A server runs the part of a change that can’t live in a page. For example, a relay for an end-to-end-encrypted Discord change: your agent sets it up,
      and the server only ever sees encrypted messages.
    </p>
  )
}

function NoPlan() {
  return (
    <section className="srv-card" aria-labelledby="srv-plan-title">
      <div className="srv-card-body">
        <h2 id="srv-plan-title" className="section-title">
          Servers come with a plan that includes them
        </h2>
        <WhatFor />
        <p className="srv-card-text">Your plan doesn’t include servers. Plans that do come with server hours each month, counted only while a server runs.</p>
      </div>
      <TLink className="btn btn-sm" to="/dashboard/plan">
        See plans
      </TLink>
    </section>
  )
}

function ServerList({ data, poll }: { data: ServersOn; poll: Poll<Servers> }) {
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const newRef = useRef<HTMLButtonElement>(null)
  const list = data.servers

  // A server that's gone (deleted here, by an agent or elsewhere) closes with it.
  useEffect(() => {
    if (open && !list.some((s) => s.id === open)) setOpen(null)
  }, [open, list])

  const put = (server: Server) =>
    poll.setData((prev) => {
      const base = prev?.enabled ? prev : data
      const known = base.servers.some((s) => s.id === server.id)
      return { ...base, servers: known ? base.servers.map((s) => (s.id === server.id ? server : s)) : [...base.servers, server] }
    })

  const closeForm = () => {
    setCreating(false)
    newRef.current?.focus()
  }

  return (
    <Section
      id="servers-title"
      title="Your servers"
      count={list.length}
      action={
        data.plan.allowed ? (
          <button ref={newRef} className="btn btn-sm" aria-expanded={creating} aria-controls="srv-new" onClick={() => (creating ? closeForm() : setCreating(true))}>
            <Icon name="plus" size={14} />
            New server
          </button>
        ) : null
      }
    >
      {creating ? (
        <NewServer
          plan={data.plan}
          count={list.length}
          onCancel={closeForm}
          onCreated={(server) => {
            put(server)
            setCreating(false)
            setOpen(server.id)
            void poll.reload()
          }}
        />
      ) : null}
      {list.length ? (
        <ul className="srv-list">
          {list.map((s) => (
            <ServerRow
              key={s.id}
              server={s}
              plan={data.plan}
              ssh={data.ssh}
              open={open === s.id}
              onToggle={() => setOpen((o) => (o === s.id ? null : s.id))}
              onChange={put}
              onReload={poll.reload}
            />
          ))}
        </ul>
      ) : creating ? null : (
        <div className="srv-card srv-empty">
          <div className="srv-card-body">
            <p className="srv-empty-title">No servers yet</p>
            <WhatFor />
            <p className="srv-ask">
              <span className="srv-ask-lead">Ask your agent:</span> “Make me a server for …”
            </p>
          </div>
        </div>
      )}
    </Section>
  )
}

function NewServer({ plan, count, onCreated, onCancel }: { plan: ServersPlan; count: number; onCreated: (s: Server) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ServerKind>(plan.kinds[0] ?? 'keep')
  const [size, setSize] = useState(plan.sizes[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const full = count >= plan.max
  const wrong = name !== '' && !NAME_RULE.test(name)

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!NAME_RULE.test(name)) {
      setError(name ? NAME_HELP : 'Give the server a name.')
      return
    }
    setBusy(true)
    setError('')
    try {
      onCreated(await api.createServer(name, kind, size))
    } catch (err) {
      setError(message(err, 'Could not make the server. Try again.'))
      setBusy(false)
    }
  }

  const kindHelp: Record<ServerKind, string> = {
    keep: `${KIND.keep.text}. It stops after ${plural(plan.idle_minutes, 'idle minute')} and starts again in seconds when it’s used.`,
    ephemeral: `${KIND.ephemeral.text}, or after ${plural(plan.ephemeral_hours, 'hour')} at most.`,
  }

  return (
    <form
      id="srv-new"
      className="srv-new"
      aria-labelledby="srv-new-title"
      onSubmit={(e) => void create(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
    >
      <h3 id="srv-new-title" className="srv-sub-title">
        New server
      </h3>
      {full ? (
        <>
          <p className="srv-card-text">
            Your plan has room for {plural(plan.max, 'server')}, and you have {count}. Delete one to make another.
          </p>
          <div className="form-actions">
            <button type="button" className="btn btn-sm" onClick={onCancel} autoFocus>
              Close
            </button>
          </div>
        </>
      ) : (
        <div className="field-stack">
          <div className="field-group settings-field">
            <label className="label" htmlFor="srv-name">
              Name
            </label>
            <input
              id="srv-name"
              className="field mono"
              value={name}
              maxLength={24}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="relay"
              autoFocus
              aria-invalid={wrong || Boolean(error) || undefined}
              aria-describedby="srv-name-help"
              onChange={(e) => {
                setName(e.target.value.toLowerCase())
                setError('')
              }}
            />
            <p id="srv-name-help" className={`help-text ${wrong ? 'srv-wrong' : ''}`}>
              {NAME_HELP}
            </p>
          </div>
          <fieldset className="scopes srv-kinds">
            <legend className="label">Kind</legend>
            {plan.kinds.map((k) => (
              <label key={k} className="check-row">
                <input type="radio" name="srv-kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span className="check-text">
                  <span className="check-label">{KIND[k].label}</span>
                  <span className="check-help">{kindHelp[k]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {plan.sizes.length > 1 ? (
            <div className="field-group">
              <label className="label" htmlFor="srv-size">
                Size
              </label>
              <Select id="srv-size" value={size} onChange={(e) => setSize(e.target.value)}>
                {plan.sizes.map((z) => (
                  <option key={z.id} value={z.id}>
                    {sizeText(z)}
                  </option>
                ))}
              </Select>
            </div>
          ) : plan.sizes[0] ? (
            <div className="field-group">
              <span className="label">Size</span>
              <p className="srv-static">{sizeText(plan.sizes[0])}</p>
            </div>
          ) : null}
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? 'Making it…' : 'Create server'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          </div>
          {error ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </form>
  )
}

function ServerRow({
  server: s,
  plan,
  ssh,
  open,
  onToggle,
  onChange,
  onReload,
}: {
  server: Server
  plan: ServersPlan
  ssh: ServerSsh
  open: boolean
  onToggle: () => void
  onChange: (s: Server) => void
  onReload: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const panelId = `srv-${s.id}`

  const act = async (fn: () => Promise<Server>, fallback: string) => {
    setBusy(true)
    setError('')
    try {
      onChange(await fn())
    } catch (e) {
      setError(message(e, fallback))
    } finally {
      setBusy(false)
    }
  }

  // The whole row opens it for a pointer; keyboards and screen readers use the name's button.
  const rowClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('a, button, input, label, select, textarea')) return
    if (window.getSelection()?.toString()) return
    onToggle()
  }

  return (
    <li className={`srv ${open ? 'open' : ''}`}>
      <div className="srv-row" onClick={rowClick}>
        <button type="button" className="srv-toggle" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
          <Icon name="chevronRight" size={14} className="srv-chev" />
          <span className="srv-name">{s.name}</span>
          <span className="kind-tag" title={KIND[s.kind].text}>
            {KIND[s.kind].label}
          </span>
        </button>
        <span className="srv-state">
          <StateBadge state={s.state} />
        </span>
        <span className="srv-url">
          {s.url ? (
            <a href={s.url} target="_blank" rel="noreferrer" title={s.url}>
              <span className="mono">{host(s.url)}</span>
              <Icon name="externalLink" size={12} />
            </a>
          ) : (
            <span className="srv-none">Not on the web</span>
          )}
        </span>
        <span className="srv-act">
          {s.taken_down ? null : s.state === 'stopped' || s.state === 'failed' ? (
            <button className="btn btn-sm" disabled={busy} aria-label={`Start “${s.name}”`} onClick={() => void act(() => api.startServer(s.id), 'Could not start it. Try again.')}>
              Start
            </button>
          ) : s.state === 'running' ? (
            <button className="btn btn-sm" disabled={busy} aria-label={`Stop “${s.name}”`} onClick={() => void act(() => api.stopServer(s.id), 'Could not stop it. Try again.')}>
              Stop
            </button>
          ) : null}
        </span>
        <p className="srv-meta">
          <Meta server={s} plan={plan} />
        </p>
      </div>
      {error ? (
        <p className="error-text srv-row-error" role="alert">
          {error}
        </p>
      ) : null}
      {open ? <ServerDetails server={s} plan={plan} ssh={ssh} panelId={panelId} onChange={onChange} onReload={onReload} /> : null}
    </li>
  )
}

function StateBadge({ state }: { state: ServerState }) {
  return (
    <span className={`srv-badge ${state}`}>
      <span className="srv-badge-dot" aria-hidden="true" />
      {STATE_LABEL[state]}
    </span>
  )
}

/** One line under the name: size, what happens next, last use, hours this month, who made it. */
function Meta({ server: s, plan }: { server: Server; plan: ServersPlan }) {
  const parts: ReactNode[] = [plan.sizes.find((z) => z.id === s.size)?.label ?? s.size]
  if (s.taken_down) {
    parts.push(<span className="srv-bad">Taken down by BeeDazzle{s.taken_down.reason ? `: ${s.taken_down.reason}` : ''}</span>)
  } else if (s.state === 'failed') {
    parts.push(<span className="srv-bad">{s.error || 'It stopped with an error.'}</span>)
  } else if (s.state === 'deleting') {
    parts.push('Deleting its files and web address')
  } else if (s.state === 'starting') {
    parts.push('Ready in a few seconds')
  } else if (s.state === 'stopped') {
    parts.push(
      <>
        {stopped(s.stop_reason)}
        {s.stopped_at ? (
          <>
            , <Ago ts={s.stopped_at} />
          </>
        ) : null}
      </>,
    )
    if (s.kind === 'keep' && s.stop_reason === 'idle') parts.push('Wakes when it’s used')
  } else if (s.state === 'running') {
    const deleted = s.kind === 'ephemeral'
    const atLatest = deleted && s.expires_at !== null && (s.idle_stop_at === null || s.expires_at <= s.idle_stop_at)
    if (atLatest) parts.push(<Until ts={s.expires_at!} prefix="Deleted" expired="Being deleted" />)
    else if (s.idle_stop_at) parts.push(<Until ts={s.idle_stop_at} prefix={deleted ? 'Deleted when idle' : 'Stops when idle'} expired={deleted ? 'Being deleted' : 'Stopping'} />)
  }
  if (s.state !== 'deleting') parts.push(s.last_active_at ? <Ago ts={s.last_active_at} prefix="Used" /> : 'Not used yet')
  parts.push(`${hoursText(s.hours)} this month`)
  parts.push(`Created by ${who(s.created_by)}`)
  return (
    <>
      {/* Each part stays on one line; lines break at the dots between them. */}
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i ? <span aria-hidden="true"> · </span> : null}
          <span className={`srv-meta-part ${i === 1 && s.state === 'failed' ? 'wrap' : ''}`}>{p}</span>
        </Fragment>
      ))}
    </>
  )
}

function ServerDetails({
  server: s,
  plan,
  ssh,
  panelId,
  onChange,
  onReload,
}: {
  server: Server
  plan: ServersPlan
  ssh: ServerSsh
  panelId: string
  onChange: (s: Server) => void
  onReload: () => Promise<void>
}) {
  const [error, setError] = useState('')
  const size = plan.sizes.find((z) => z.id === s.size)
  const gone = s.state === 'deleting'

  const takeOffline = async () => {
    setError('')
    try {
      onChange(await api.takeServerOffline(s.id))
    } catch (e) {
      setError(message(e, 'Could not take it off the web. Try again.'))
    }
  }

  const remove = async () => {
    setError('')
    try {
      await api.deleteServer(s.id)
      onChange({ ...s, state: 'deleting', idle_stop_at: null })
      await onReload()
    } catch (e) {
      setError(message(e, 'Could not delete it. Try again.'))
    }
  }

  return (
    <div className="srv-panel" id={panelId} role="region" aria-label={`“${s.name}” details`}>
      {s.state === 'failed' ? (
        <p className="srv-failed" role="status">
          <Icon name="alert" size={14} />
          <span>{s.error || 'It stopped with an error.'} Start it again, or ask your agent to look at it.</span>
        </p>
      ) : null}
      <dl className="mod-facts srv-facts">
        <div>
          <dt>Kind</dt>
          <dd>
            {KIND[s.kind].label}
            <span className="muted">{KIND[s.kind].text}</span>
          </dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{size ? sizeText(size) : s.size}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>
            <span>
              <span title={fullDate(s.created_at)}>{shortDate(s.created_at)}</span> by {who(s.created_by)}
            </span>
          </dd>
        </div>
        {s.kind === 'ephemeral' && s.expires_at ? (
          <div>
            <dt>Deleted by</dt>
            <dd>{fullDate(s.expires_at)} at the latest</dd>
          </div>
        ) : null}
        <div className="srv-fact-wide">
          <dt>Web address</dt>
          <dd>
            {s.url ? (
              <>
                <a className="mono srv-link" href={s.url} target="_blank" rel="noreferrer">
                  {s.url}
                </a>
                {s.port ? <span className="muted">from port {s.port}</span> : null}
                {gone ? null : (
                  <ConfirmButton className="btn btn-xs" question="Take it off the web? Only an agent can put it back." confirmLabel="Take offline" onConfirm={takeOffline}>
                    Take offline
                  </ConfirmButton>
                )}
              </>
            ) : (
              <span className="muted">Not on the web. Your agent can put it there.</span>
            )}
          </dd>
        </div>
        <div className="srv-fact-wide">
          <dt>Service</dt>
          <dd>{s.service ? <code className="mono srv-code">{s.service.command}</code> : <span className="muted">None. A service keeps running and starts again with the server.</span>}</dd>
        </div>
      </dl>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      <SshKeys server={s} ssh={ssh} disabled={gone} onChange={onChange} onReload={onReload} />
      <History server={s} />

      {gone ? null : (
        <div className="srv-delete">
          <ConfirmButton className="btn btn-xs btn-quiet-danger" question={`Delete “${s.name}”? Its files and address go with it.`} confirmLabel="Delete" danger onConfirm={remove}>
            <Icon name="trash" size={12} />
            Delete
          </ConfirmButton>
        </div>
      )}
    </div>
  )
}

function SshKeys({ server: s, ssh, disabled, onChange, onReload }: { server: Server; ssh: ServerSsh; disabled: boolean; onChange: (s: Server) => void; onReload: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<{ name: string; key: CreatedServerKey } | null>(null)
  const field = `${s.id}-key-name`
  const title = `${s.id}-ssh-title`

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const keyName = name.trim()
      const key = await api.createServerKey(s.id, keyName || undefined)
      setCreated({ name: keyName, key })
      setName('')
      await onReload()
    } catch (err) {
      setError(message(err, 'Could not make the key. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (k: ServerKey) => {
    setError('')
    try {
      onChange(await api.revokeServerKey(s.id, k.id))
    } catch (e) {
      setError(message(e, 'Could not revoke the key. Try again.'))
    }
  }

  return (
    <section className="srv-block" aria-labelledby={title}>
      <h3 id={title} className="srv-sub-title">
        SSH
      </h3>
      <dl className="srv-ssh">
        <div>
          <dt>Host</dt>
          <dd className="mono">{ssh.host}</dd>
        </div>
        <div>
          <dt>Port</dt>
          <dd className="mono">{ssh.port}</dd>
        </div>
        <div>
          <dt>User</dt>
          <dd className="mono">{ssh.user}</dd>
        </div>
      </dl>
      {s.keys.length ? (
        <ul className="srv-keys" aria-label="SSH keys">
          {s.keys.map((k) => (
            <li key={k.id} className="srv-key">
              <Icon name="key" size={14} />
              <span className="srv-key-main">
                <span className="srv-key-line">
                  <span className="srv-key-name">{k.name}</span>
                  <code className="mono srv-key-fp" title={k.fingerprint}>
                    {k.fingerprint}
                  </code>
                </span>
                <span className="cell-sub">
                  Added <span title={fullDate(k.created_at)}>{shortDate(k.created_at)}</span> · {k.last_used_at ? <Ago ts={k.last_used_at} prefix="last used" /> : 'never used'}
                </span>
              </span>
              <ConfirmButton className="btn btn-xs btn-quiet-danger" question={`Revoke “${k.name}”? It can’t connect anymore.`} confirmLabel="Revoke" danger onConfirm={() => revoke(k)}>
                Revoke
              </ConfirmButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="srv-quiet">No SSH keys yet. Make one to connect from your computer.</p>
      )}
      {created ? <NewKey server={s} created={created} onDone={() => setCreated(null)} /> : null}
      {disabled ? null : (
        <form className="inline-form srv-key-form" onSubmit={(e) => void create(e)}>
          <label className="visually-hidden" htmlFor={field}>
            Key name (optional)
          </label>
          <input id={field} className="field field-sm" placeholder="Key name, like laptop" maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-sm" type="submit" disabled={busy}>
            <Icon name="key" size={14} />
            {busy ? 'Making it…' : 'New SSH key'}
          </button>
        </form>
      )}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}

/** The private key, once: copy or download it, then the two commands to use it. */
function NewKey({ server, created, onDone }: { server: Server; created: { name: string; key: CreatedServerKey }; onDone: () => void }) {
  const { key, ssh } = created.key
  const file = `${server.name}-key`
  const path = `~/.ssh/${file}`
  const headRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    headRef.current?.focus({ preventScroll: true })
    headRef.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  const download = () => {
    const url = URL.createObjectURL(new Blob([key.private_key], { type: 'application/octet-stream' }))
    const a = document.createElement('a')
    a.href = url
    a.download = file
    document.body.append(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="secret-box srv-newkey" role="region" aria-labelledby={`${key.id}-title`}>
      <div className="secret-head">
        <Icon name="key" size={14} />
        <p id={`${key.id}-title`} ref={headRef} tabIndex={-1} className="secret-title">
          {created.name ? `New SSH key “${created.name}”` : 'New SSH key'}
        </p>
        <span className="muted secret-hint">Copy or download it now. It won’t be shown again.</span>
      </div>
      <div className="snippet">
        <div className="snippet-head">
          <span className="snippet-title">Private key</span>
          <span className="snippet-hint mono muted">{key.fingerprint}</span>
          <span className="spacer" />
          <CopyButton text={key.private_key} name="Copy private key" />
          <button type="button" className="btn btn-xs" onClick={download}>
            <Icon name="download" size={12} />
            Download key
          </button>
        </div>
        <pre className="snippet-body srv-key-body ph-no-capture" tabIndex={0} aria-label="Private key">
          <code>{key.private_key}</code>
        </pre>
      </div>
      <div className="token-line srv-cmd">
        <span className="token-line-label">Save it as</span>
        <code className="token-value mono">{path}</code>
        <CopyButton text={path} name="Copy where to save it" size="sm" />
      </div>
      <div className="token-line srv-cmd">
        <span className="token-line-label">Then run</span>
        <code className="token-value mono">chmod 600 {path}</code>
        <CopyButton text={`chmod 600 ${path}`} name="Copy the chmod command" size="sm" />
      </div>
      <div className="token-line srv-cmd">
        <span className="token-line-label">Connect</span>
        <code className="token-value mono">{ssh.command}</code>
        <CopyButton text={ssh.command} name="Copy the SSH command" size="sm" />
      </div>
      <p className="help-text srv-newkey-note">SSH only uses a key file nobody else can read: chmod 600 makes it yours alone.</p>
      <div className="form-actions">
        <button type="button" className="btn btn-sm" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  )
}

function History({ server }: { server: Server }) {
  const [events, setEvents] = useState<ServerEvent[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [all, setAll] = useState(false)
  const title = `${server.id}-history-title`
  // Fetched again when something about the server changed, so new lines show up while it's open.
  const version = [server.state, server.keys.length, server.url, server.service?.command, server.last_active_at].join('|')

  useEffect(() => {
    let alive = true
    api
      .serverEvents(server.id)
      .then((list) => {
        if (!alive) return
        setEvents(list)
        setError('')
      })
      .catch((e) => alive && setError(message(e, 'Could not load its history.')))
    return () => {
      alive = false
    }
  }, [server.id, version, attempt])

  const shown = events && !all ? events.slice(0, HISTORY_ROWS) : events

  return (
    <section className="srv-block" aria-labelledby={title}>
      <h3 id={title} className="srv-sub-title">
        History
      </h3>
      <Loadable ready={Boolean(events) || Boolean(error)} label="Loading history" className="loadable-inline">
        {error && !events ? (
          <p className="error-text" role="alert">
            {error}{' '}
            <button className="btn btn-xs" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          </p>
        ) : shown?.length ? (
          <>
            <ol className="srv-history">
              {shown.map((e, i) => (
                <li key={`${e.at}-${e.action}-${i}`} className="srv-ev">
                  <span className="srv-ev-time">
                    <Ago ts={e.at} />
                  </span>
                  <span className="srv-ev-what">{describe(e, server)}</span>
                  <span className="srv-ev-by">{who(e.by) === 'you' ? 'You' : who(e.by)}</span>
                </li>
              ))}
            </ol>
            {events && events.length > HISTORY_ROWS && !all ? (
              <button type="button" className="btn btn-xs btn-ghost srv-more" onClick={() => setAll(true)}>
                Show all {events.length}
              </button>
            ) : null}
          </>
        ) : (
          <p className="srv-quiet">Nothing yet.</p>
        )}
      </Loadable>
    </section>
  )
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="mono srv-code" title={typeof children === 'string' ? children : undefined}>
    {children}
  </code>
)

/** One line of a server's history in plain words; who did it is in its own column. */
function describe(e: ServerEvent, server: Server): ReactNode {
  const d = e.detail ?? {}
  switch (e.action) {
    case 'server_created': {
      const kind = str(d.kind)
      return kind === 'keep' || kind === 'ephemeral' ? `Created as a ${KIND[kind].label.toLowerCase()} server` : 'Created'
    }
    case 'server_started': {
      const via = str(d.via)
      return via === 'https' ? 'Started for a visit to its web address' : via === 'ssh' ? 'Started for an SSH connection' : 'Started'
    }
    case 'server_stopped': {
      // Who stopped it is in its own column.
      const reason = str(d.reason)
      return reason === 'you' || reason === 'agent' ? 'Stopped' : stopped(reason)
    }
    case 'server_exposed': {
      const port = num(d.port)
      return port ? (
        <>
          Put on the web from port <Code>{port}</Code>
        </>
      ) : (
        'Taken off the web'
      )
    }
    case 'server_key_created':
    case 'server_key_revoked': {
      // The event names the key; older events only by the list, or the start of the fingerprint.
      const name = str(d.name) ?? server.keys.find((k) => k.id === str(d.key))?.name
      const fp = str(d.fingerprint)
      return (
        <>
          {e.action === 'server_key_created' ? 'Added SSH key' : 'Revoked SSH key'}
          {name ? ` “${name}”` : fp ? <> <Code>{shortFingerprint(fp)}</Code></> : null}
          {num(d.replaced) ? <span className="srv-ev-note">the oldest key was revoked to make room</span> : null}
        </>
      )
    }
    case 'server_exec': {
      const command = str(d.command)
      const exit = num(d.exit_code)
      return (
        <>
          {command ? (
            <>
              Ran <Code>{command}</Code>
            </>
          ) : (
            'Ran a command'
          )}
          {d.timed_out ? <span className="srv-ev-note srv-bad">timed out</span> : exit ? <span className="srv-ev-note srv-bad">failed, exit code {exit}</span> : null}
        </>
      )
    }
    case 'server_service': {
      const command = str(d.command)
      return command ? (
        <>
          Set its service to <Code>{command}</Code>
        </>
      ) : (
        'Removed its service'
      )
    }
    case 'server_file': {
      const path = str(d.path)
      const size = num(d.bytes)
      return (
        <>
          {path ? (
            <>
              Wrote <Code>{path}</Code>
            </>
          ) : (
            'Wrote a file'
          )}
          {size !== undefined ? <span className="srv-ev-note">{bytes(size)}</span> : null}
        </>
      )
    }
    case 'server_deleted':
      return 'Deleted'
    case 'server_taken_down': {
      const reason = str(d.reason)
      return <span className="srv-bad">Taken down by BeeDazzle{reason ? `: ${reason}` : ''}</span>
    }
    case 'server_failed': {
      const err = str(d.error)
      return <span className="srv-bad">Failed{err ? `: ${err}` : ''}</span>
    }
    default:
      return actionText(e.action)
  }
}
