import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type ActivityEvent, type ActorType, type EventKind } from '../api'
import { Empty } from '../components/Empty'
import { Icon, type IconName } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { Select } from '../components/Select'
import { actionText, KIND_OPTIONS, num, str, TOOL_TEXT } from '../lib/labels'
import { fullDate } from '../lib/time'
import { useShell } from './context'
import { useArrivals } from './motion'
import { ViewHeader } from './ViewHeader'

const PAGE = 30
const POLL_MS = 20_000

/** Newest page now, older pages on request, and anything newer every 20s while visible. */
function useActivity(kind: EventKind | '') {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null)
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [olderError, setOlderError] = useState('')
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const gen = useRef(0)

  useEffect(() => {
    const mine = ++gen.current
    setEvents(null)
    setError('')
    setOlderError('')
    setNextBefore(null)
    api
      .activity({ kind: kind || null, limit: PAGE })
      .then((page) => {
        if (gen.current !== mine) return
        setEvents(page.events)
        setNextBefore(page.next_before)
      })
      .catch((e) => {
        if (gen.current !== mine) return
        setError(e instanceof Error ? e.message : 'Could not load activity.')
      })

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      api
        .activity({ kind: kind || null, limit: PAGE })
        .then((page) => {
          if (gen.current !== mine) return
          setEvents((prev) => {
            if (!prev) return prev
            const seen = new Set(prev.map((e) => e.id))
            const fresh = page.events.filter((e) => !seen.has(e.id))
            return fresh.length ? [...fresh, ...prev] : prev
          })
        })
        .catch(() => {
          /* keep what we have; the next tick tries again */
        })
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [kind, attempt])

  const loadOlder = useCallback(async () => {
    if (!nextBefore || loadingOlder) return
    const mine = gen.current
    setLoadingOlder(true)
    setOlderError('')
    try {
      const page = await api.activity({ kind: kind || null, before: nextBefore, limit: PAGE })
      if (gen.current !== mine) return
      setEvents((prev) => {
        const seen = new Set((prev ?? []).map((e) => e.id))
        return [...(prev ?? []), ...page.events.filter((e) => !seen.has(e.id))]
      })
      setNextBefore(page.next_before)
    } catch (e) {
      if (gen.current === mine) setOlderError(e instanceof Error ? e.message : 'Could not load older activity.')
    } finally {
      if (gen.current === mine) setLoadingOlder(false)
    }
  }, [kind, nextBefore, loadingOlder])

  return { events, error, nextBefore, loadOlder, loadingOlder, olderError, retry: () => setAttempt((n) => n + 1) }
}

export function ActivityView() {
  const { me } = useShell()
  const [kind, setKind] = useState<EventKind | ''>('')
  const { events, error, nextBefore, loadOlder, loadingOlder, olderError, retry } = useActivity(kind)
  const label = KIND_OPTIONS.find((o) => o.value === kind)?.label ?? 'All activity'
  // Servers is a filter only for accounts that have them.
  const kinds = KIND_OPTIONS.filter((o) => o.value !== 'servers' || me.servers)

  return (
    <div className="view">
      <ViewHeader title="Activity" />
      <div className="toolbar filters">
        <Select
          value={kind}
          on={Boolean(kind)}
          icon={<Icon name="filter" size={13} />}
          aria-label="Show"
          onChange={(e) => setKind(e.target.value as EventKind | '')}
        >
          {kinds.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        {kind ? (
          <button className="btn btn-ghost btn-sm filters-clear" onClick={() => setKind('')}>
            Clear
          </button>
        ) : null}
      </div>
      <Loadable ready={Boolean(events) || Boolean(error)} label="Loading activity">
        {error && !events ? (
          <Empty
            title="Could not load activity"
            hint={error}
            action={
              <button className="btn btn-sm" onClick={retry}>
                Retry
              </button>
            }
          />
        ) : !events?.length ? (
          <Empty title={kind ? `No ${label.toLowerCase()} activity yet.` : 'No activity yet.'} />
        ) : (
          <>
            <ActivityList events={events} />
            <div className="list-foot">
              {nextBefore ? (
                <button className="btn btn-sm" onClick={() => void loadOlder()} disabled={loadingOlder}>
                  {loadingOlder ? 'Loading…' : 'Load older'}
                </button>
              ) : (
                <span className="muted">No older activity.</span>
              )}
              {olderError ? (
                <span className="error-text" role="alert">
                  {olderError}
                </span>
              ) : null}
            </div>
          </>
        )}
      </Loadable>
    </div>
  )
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
const dayYearFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

function dayKey(t: number): string {
  const d = new Date(t)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function dayLabel(t: number): string {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(t)
  start.setHours(0, 0, 0, 0)
  const diff = Math.round((today.getTime() - start.getTime()) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return start.getFullYear() === today.getFullYear() ? dayFmt.format(start) : dayYearFmt.format(start)
}

function ActivityList({ events }: { events: ActivityEvent[] }) {
  const isNew = useArrivals(events.map((e) => e.id))
  const groups: { key: string; label: string; events: ActivityEvent[] }[] = []
  for (const ev of events) {
    const key = dayKey(ev.at)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.events.push(ev)
    else groups.push({ key, label: dayLabel(ev.at), events: [ev] })
  }
  return (
    <div className="list">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label}>
          <h2 className="day-head">
            {g.label}
            <span className="group-count">{g.events.length}</span>
          </h2>
          <ul className="acts">
            {g.events.map((ev) => (
              <li key={ev.id} className={`act-row ${ev.ok ? '' : 'failed'} ${isNew(ev.id) ? 'arrive' : ''}`}>
                <time className="act-time" dateTime={new Date(ev.at).toISOString()} title={fullDate(ev.at)}>
                  {timeFmt.format(ev.at)}
                </time>
                <span className="act-what">{describe(ev)}</span>
                <span className="act-actor" title={ev.actor.name}>
                  <Icon name={ACTOR_ICON[ev.actor.type] ?? 'activity'} size={14} />
                  <span className="act-actor-name">{ev.actor.name}</span>
                </span>
                <span className="act-ip">
                  <span className="mono">{ev.ip}</span>
                  {ev.location ? <span className="act-loc">{ev.location}</span> : null}
                </span>
                <span className="act-status">
                  {ev.ok ? (
                    <>
                      <Icon name="check" size={14} />
                      <span className="visually-hidden">Succeeded</span>
                    </>
                  ) : (
                    <span className="tag tag-danger">Failed</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

const ACTOR_ICON: Record<ActorType, IconName> = {
  web: 'monitor',
  browser: 'puzzle',
  agent: 'terminal',
  oauth: 'plug',
  system: 'shield',
}

const M = ({ children }: { children: ReactNode }) => <span className="mono act-id">{children}</span>
const Q = ({ children }: { children: ReactNode }) => <span className="act-name">{children}</span>

/** One event in plain words. Identifiers (domains, IPs) in mono, names in Inter. */
function describe(ev: ActivityEvent): ReactNode {
  const d = ev.detail ?? {}
  const t = ev.target
  switch (ev.action) {
    case 'signin':
      return 'Signed in'
    case 'signin_failed': {
      const reason = str(d.reason)
      return `Sign-in failed${reason === 'invalid_code' ? ': wrong code' : reason === 'expired' ? ': expired code' : ''}`
    }
    case 'signout':
      return 'Signed out'
    case 'token_created':
      return <>Created agent token {t ? <Q>{t}</Q> : null}</>
    case 'token_revoked':
      return <>Revoked token {t ? <Q>{t}</Q> : null}</>
    case 'session_revoked':
      return <>Signed out a session{t ? <> on <Q>{t}</Q></> : null}</>
    case 'sessions_revoked':
      return 'Signed out every other session'
    case 'browser_linked':
      return <>Linked {t ? <Q>{t}</Q> : 'a browser'}</>
    case 'browser_unlinked':
      return <>Unlinked {t ? <Q>{t}</Q> : 'a browser'}</>
    case 'link_denied':
      return <>Denied linking {t ? <Q>{t}</Q> : 'a browser'}</>
    case 'browser_connected':
      return 'Connected'
    case 'browser_disconnected':
      return 'Disconnected'
    case 'oauth_authorized':
      return <>Allowed {t ? <Q>{t}</Q> : 'a connector'} to connect</>
    case 'oauth_denied':
      return <>Denied {t ? <Q>{t}</Q> : 'a connector'}</>
    case 'tool_call': {
      const tool = str(d.tool) ?? 'a tool'
      const domain = str(d.tab_domain)
      const ms = num(d.ms)
      const err = str(d.error)
      return (
        <>
          {TOOL_TEXT[tool] ?? <>Used <M>{tool}</M></>}
          {domain ? (
            <>
              {' '}
              on <M>{domain}</M>
            </>
          ) : null}
          {err ? <span className="act-note">{err}</span> : ms ? <span className="act-note">{ms} ms</span> : null}
        </>
      )
    }
    case 'mod_saved':
    case 'mod_deleted': {
      const name = str(d.name)
      return (
        <>
          {ev.action === 'mod_saved' ? 'Saved' : 'Deleted'} {name ? <Q>{name}</Q> : 'a change'}
          {t ? (
            <>
              {' '}
              {ev.action === 'mod_saved' ? 'on' : 'from'} <M>{t}</M>
            </>
          ) : null}
        </>
      )
    }
    case 'server_created':
      return <>Created server {t ? <Q>{t}</Q> : null}</>
    case 'server_deleted':
      return <>Deleted server {t ? <Q>{t}</Q> : null}</>
    case 'server_exposed': {
      const url = str(d.url)
      return url ? (
        <>
          Put {t ? <Q>{t}</Q> : 'a server'} on the web at <M>{url.replace(/^https?:\/\//, '')}</M>
        </>
      ) : (
        <>Took {t ? <Q>{t}</Q> : 'a server'} off the web</>
      )
    }
    case 'server_key_created':
      return <>Made an SSH key for {t ? <Q>{t}</Q> : 'a server'}</>
    case 'server_key_revoked':
      return <>Revoked an SSH key for {t ? <Q>{t}</Q> : 'a server'}</>
    case 'server_taken_down': {
      const reason = str(d.reason)
      return (
        <>
          BeeDazzle took {t ? <Q>{t}</Q> : 'a server'} down
          {reason ? <span className="act-note">{reason}</span> : null}
        </>
      )
    }
    case 'new_ip_alert':
      return <>Emailed you about a new IP address{t ? <> <M>{t}</M></> : null}</>
    case 'ip_trusted':
      return <>Marked {t ? <M>{t}</M> : 'an IP address'} as known</>
    case 'settings_updated':
      return 'Changed email alerts'
    case 'panic': {
      const n = num(d.tokens)
      const b = num(d.browsers)
      return (
        <>
          Disconnected everything
          {n !== undefined && b !== undefined ? (
            <span className="act-note">
              {n} {n === 1 ? 'token' : 'tokens'}, {b} {b === 1 ? 'browser' : 'browsers'}
            </span>
          ) : null}
        </>
      )
    }
    default:
      return (
        <>
          {actionText(ev.action)}
          {t ? <> · {t}</> : null}
        </>
      )
  }
}
