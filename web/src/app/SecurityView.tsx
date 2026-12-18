import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { api, SCOPES, type DictationUsage, type LinkedBrowser, type LinkedDesktop, type Session, type Settings, type Token } from '../api'
import { Ago } from '../components/Ago'
import { Confirm, ConfirmButton } from '../components/Confirm'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { track } from '../lib/analytics'
import { describeUserAgent, SCOPE_TEXT } from '../lib/labels'
import { fullDate, shortDate } from '../lib/time'
import { usePoll, type Poll } from '../lib/usePoll'
import { useShell } from './context'
import { IpsSection } from './IpsView'
import { TLink } from './motion'
import { Section } from './Section'
import { ViewHeader } from './ViewHeader'
import '../styles/app/security.css'

/**
 * Everything that can use the account and where from: sessions, browsers, dictation sign-ins, agents,
 * the IP addresses they came from (`#ips`; /dashboard/ips redirects here) and the email alerts about
 * them (`#alerts`), then Disconnect everything.
 */
export function SecurityView() {
  const sessions = usePoll(() => api.sessions(), [])
  const browsers = usePoll(() => api.browsers(), [])
  const tokens = usePoll(() => api.tokens(), [])
  const desktops = usePoll(() => api.desktops(), [])
  const ips = usePoll(() => api.ips(), [], 30_000)
  const unknown = ips.data?.filter((i) => !i.trusted).length ?? 0
  const loaded = [sessions, browsers, tokens, desktops, ips].every((p) => p.data || p.error)
  useHashScroll(loaded)

  return (
    <div className="view">
      <ViewHeader title="Security" />
      <div className="page page-wide">
        {unknown ? (
          <p className="sec-callout" role="status">
            <Icon name="alert" />
            <span>
              {unknown === 1 ? 'An IP address you haven’t marked as known used your account.' : `${unknown} IP addresses you haven’t marked as known used your account.`}{' '}
              <a href="#ips">Review them</a>
            </span>
          </p>
        ) : null}
        <SessionsSection sessions={sessions} />
        <BrowsersSection browsers={browsers} />
        <DesktopsSection desktops={desktops} />
        <TokensSection tokens={tokens} />
        <IpsSection ips={ips} />
        <AlertsSection />
        <DangerZone
          onDone={async () => {
            await Promise.all([browsers.reload(), tokens.reload(), desktops.reload()])
          }}
        />
      </div>
    </div>
  )
}

/** /dashboard/security#ips: the sections above load at their own pace, so scroll once they all have. */
function useHashScroll(ready: boolean) {
  const { hash } = useLocation()
  const done = useRef('')
  useEffect(() => {
    if (!ready || !hash || done.current === hash) return
    done.current = hash
    let id = ''
    try {
      id = decodeURIComponent(hash.slice(1))
    } catch {
      return
    }
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ block: 'start' })
  }, [ready, hash])
}

const ALERTS: { key: keyof Settings; label: string; help: string }[] = [
  { key: 'alert_new_ip', label: 'Email me when a new IP address uses my account', help: 'The first sign-in, agent request or browser connection from an IP address not marked as known.' },
  { key: 'alert_new_browser', label: 'Email me when a browser is linked', help: 'When a browser or the BeeDazzle app is linked from a different network than the one you approve it on.' },
]

function AlertsSection() {
  const { me, setSettings } = useShell()
  const [saving, setSaving] = useState<keyof Settings | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const update = async (key: keyof Settings, value: boolean) => {
    setSaving(key)
    setNote(null)
    try {
      const res = await api.updateSettings({ [key]: value })
      setSettings(res.settings)
      setNote({ ok: true, text: 'Saved.' })
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'Could not save. Try again.' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <Section
      id="alerts-title"
      anchor="alerts"
      title="Email alerts"
      lede={
        <>
          Sent to <span className="solo-email">{me.user.email}</span>.
        </>
      }
    >
      <div className="scopes">
        {ALERTS.map((a) => (
          <label key={a.key} className="check-row">
            <input type="checkbox" checked={me.settings[a.key]} disabled={saving === a.key} onChange={(e) => void update(a.key, e.target.checked)} />
            <span className="check-text">
              <span className="check-label">{a.label}</span>
              <span className="check-help">{a.help}</span>
            </span>
          </label>
        ))}
      </div>
      <p className={`form-note ${note ? (note.ok ? 'ok' : 'bad') : ''}`} role="status" aria-live="polite">
        {note?.text ?? ''}
      </p>
    </Section>
  )
}

function LoadState<T>({ poll, label, empty, children }: { poll: Poll<T[]>; label: string; empty: ReactNode; children: (data: T[]) => ReactNode }) {
  return (
    <Loadable ready={Boolean(poll.data) || Boolean(poll.error)} label={label} className="loadable-inline">
      {poll.error && !poll.data ? (
        <Empty
          compact
          title={`Could not load ${label.replace(/^Loading /, '').replace(/…$/, '')}`}
          hint={poll.error.message}
          action={
            <button className="btn btn-sm" onClick={() => void poll.reload()}>
              Retry
            </button>
          }
        />
      ) : !poll.data?.length ? (
        empty
      ) : (
        children(poll.data)
      )}
    </Loadable>
  )
}

/** One inline confirm at a time per table. Backing out returns focus to the row's button. */
function useRowAction() {
  const [asking, setAskingState] = useState<string | null>(null)
  const [error, setError] = useState('')
  const refocus = useRef<string | null>(null)

  useEffect(() => {
    if (asking || !refocus.current) return
    document.querySelector<HTMLElement>(`[data-row-act="${CSS.escape(refocus.current)}"]`)?.focus()
    refocus.current = null
  }, [asking])

  const setAsking = (id: string | null) => {
    if (!id) refocus.current = asking
    setAskingState(id)
  }
  const run = async (fn: () => Promise<unknown>, fallback: string) => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback)
    }
    setAskingState(null)
  }
  return { asking, setAsking, error, run }
}

function SessionsSection({ sessions }: { sessions: Poll<Session[]> }) {
  const row = useRowAction()
  const others = sessions.data?.filter((s) => !s.current).length ?? 0
  return (
    <Section
      id="sessions-title"
      title="Sessions"
      count={sessions.data?.length}
      action={
        others ? (
          <ConfirmButton
            className="btn btn-sm"
            question={others === 1 ? 'Sign out the other session?' : `Sign out ${others} other sessions?`}
            confirmLabel="Sign out"
            danger
            onConfirm={() =>
              row.run(async () => {
                await api.revokeOtherSessions()
                await sessions.reload()
              }, 'Could not sign out the other sessions.')
            }
          >
            Sign out other sessions
          </ConfirmButton>
        ) : null
      }
    >
      <LoadState poll={sessions} label="Loading sessions…" empty={<Empty compact title="No sessions." />}>
        {(list) => (
          <table className="settings-table sec-table">
            <thead>
              <tr>
                <th scope="col">Device</th>
                <th scope="col" className="c-ip-col hide-sm">
                  IP
                </th>
                <th scope="col" className="c-meta hide-sm">
                  Signed in
                </th>
                <th scope="col" className="c-meta">
                  Last active
                </th>
                <th scope="col" className="cell-act">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.current ? 'current' : undefined}>
                  <td title={s.user_agent}>
                    <span className="cell-line">
                      <span className="cell-text">{describeUserAgent(s.user_agent)}</span>
                      {s.current ? <span className="tag tag-accent">This session</span> : null}
                    </span>
                    <span className="cell-sub mono show-sm">{s.ip}</span>
                  </td>
                  {row.asking === s.id ? (
                    <td className="cell-act cell-confirm" colSpan={4}>
                      <Confirm
                        question="Sign out this session?"
                        confirmLabel="Sign out"
                        danger
                        onCancel={() => row.setAsking(null)}
                        onConfirm={() =>
                          void row.run(async () => {
                            await api.revokeSession(s.id)
                            await sessions.reload()
                          }, 'Could not sign out that session.')
                        }
                      />
                    </td>
                  ) : (
                    <>
                      <td className="c-ip-col hide-sm">
                        <span className="mono">{s.ip}</span>
                      </td>
                      <td className="c-meta hide-sm" title={fullDate(s.created_at)}>
                        {shortDate(s.created_at)}
                      </td>
                      <td className="c-meta">{s.current ? 'Now' : <Ago ts={s.last_seen_at} />}</td>
                      <td className="cell-act">
                        {s.current ? null : (
                          <button className="btn btn-xs btn-quiet-danger" data-row-act={s.id} onClick={() => row.setAsking(s.id)}>
                            Sign out
                          </button>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </LoadState>
      {row.error ? (
        <p className="error-text sec-error" role="alert">
          {row.error}
        </p>
      ) : null}
    </Section>
  )
}

function BrowsersSection({ browsers }: { browsers: Poll<LinkedBrowser[]> }) {
  const row = useRowAction()
  return (
    <Section id="browsers-title" title="Browsers" count={browsers.data?.length} lede="Chrome profiles with the extension linked. Agents act through these.">
      <LoadState
        poll={browsers}
        label="Loading browsers…"
        empty={
          <Empty
            compact
            title="No browsers linked."
            action={
              <TLink className="btn btn-sm" to="/dashboard/connect#extension">
                Link a browser
              </TLink>
            }
          />
        }
      >
        {(list) => (
          <table className="settings-table sec-table">
            <thead>
              <tr>
                <th scope="col">Browser</th>
                <th scope="col" className="c-ip-col hide-sm">
                  Last IP
                </th>
                <th scope="col" className="c-meta">
                  Last seen
                </th>
                <th scope="col" className="c-meta hide-sm">
                  Linked
                </th>
                <th scope="col" className="cell-act">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td title={b.user_agent}>
                    <span className="cell-line">
                      <span className={`conn-dot ${b.connected ? 'on' : ''}`} aria-hidden="true" />
                      <span className="cell-text">{b.name}</span>
                      <span className="visually-hidden">{b.connected ? ', connected' : ', not connected'}</span>
                    </span>
                    {b.last_ip ? <span className="cell-sub mono show-sm">{b.last_ip}</span> : null}
                  </td>
                  {row.asking === b.id ? (
                    <td className="cell-act cell-confirm" colSpan={4}>
                      <Confirm
                        question="Unlink? Its changes stop syncing and agents can't use it."
                        confirmLabel="Unlink"
                        danger
                        onCancel={() => row.setAsking(null)}
                        onConfirm={() =>
                          void row.run(async () => {
                            await api.unlinkBrowser(b.id)
                            track('browser_unlinked')
                            await browsers.reload()
                          }, 'Could not unlink that browser.')
                        }
                      />
                    </td>
                  ) : (
                    <>
                      <td className="c-ip-col hide-sm">{b.last_ip ? <span className="mono">{b.last_ip}</span> : <span className="muted">—</span>}</td>
                      <td className="c-meta">{b.connected ? <span className="ok-text">Connected</span> : b.last_seen_at ? <Ago ts={b.last_seen_at} /> : <span className="muted">Never</span>}</td>
                      <td className="c-meta hide-sm" title={fullDate(b.created_at)}>
                        {shortDate(b.created_at)}
                      </td>
                      <td className="cell-act">
                        <button className="btn btn-xs btn-quiet-danger" data-row-act={b.id} onClick={() => row.setAsking(b.id)}>
                          Unlink
                        </button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </LoadState>
      {row.error ? (
        <p className="error-text sec-error" role="alert">
          {row.error}
        </p>
      ) : null}
    </Section>
  )
}

const minutes = (seconds: number) => Math.round(seconds / 60)

/** Sign-ins for dictation only: the BeeDazzle app on a computer, or the extension's panel. Shown once there is one. */
function DesktopsSection({ desktops }: { desktops: Poll<{ desktops: LinkedDesktop[]; dictation: DictationUsage }> }) {
  const row = useRowAction()
  const list = desktops.data?.desktops ?? []
  if (!list.length) return null
  const usage = desktops.data?.dictation
  return (
    <Section
      id="desktops-title"
      title="Dictation"
      count={list.length}
      lede={
        <>
          The BeeDazzle app and the extension’s panels signed in to dictate. They can only use dictation
          {usage ? (
            <>
              : {minutes(usage.seconds)} of {minutes(usage.limit_seconds)} minutes used today
            </>
          ) : null}
          .
        </>
      }
    >
      <table className="settings-table sec-table">
        <thead>
          <tr>
            <th scope="col">Signed in</th>
            <th scope="col" className="c-ip-col hide-sm">
              Last IP
            </th>
            <th scope="col" className="c-meta">
              Last used
            </th>
            <th scope="col" className="c-meta hide-sm">
              Linked
            </th>
            <th scope="col" className="cell-act">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((d) => (
            <tr key={d.id}>
              <td title={d.user_agent ?? undefined}>
                <span className="cell-line">
                  <span className={`conn-dot ${d.dictating ? 'on' : ''}`} aria-hidden="true" />
                  <span className="cell-text">{d.name}</span>
                  <span className="visually-hidden">{d.dictating ? ', dictating now' : ''}</span>
                </span>
                {d.last_ip ? <span className="cell-sub mono show-sm">{d.last_ip}</span> : null}
              </td>
              {row.asking === d.id ? (
                <td className="cell-act cell-confirm" colSpan={4}>
                  <Confirm
                    question="Sign out? Dictation stops working there until it signs in again."
                    confirmLabel="Sign out"
                    danger
                    onCancel={() => row.setAsking(null)}
                    onConfirm={() =>
                      void row.run(async () => {
                        await api.unlinkDesktop(d.id)
                        track('app_unlinked')
                        await desktops.reload()
                      }, 'Could not sign that out.')
                    }
                  />
                </td>
              ) : (
                <>
                  <td className="c-ip-col hide-sm">{d.last_ip ? <span className="mono">{d.last_ip}</span> : <span className="muted">—</span>}</td>
                  <td className="c-meta">{d.dictating ? <span className="ok-text">Dictating</span> : d.last_used_at ? <Ago ts={d.last_used_at} /> : <span className="muted">Never</span>}</td>
                  <td className="c-meta hide-sm" title={fullDate(d.created_at)}>
                    {shortDate(d.created_at)}
                  </td>
                  <td className="cell-act">
                    <button className="btn btn-xs btn-quiet-danger" data-row-act={d.id} onClick={() => row.setAsking(d.id)}>
                      Sign out
                    </button>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {row.error ? (
        <p className="error-text sec-error" role="alert">
          {row.error}
        </p>
      ) : null}
    </Section>
  )
}

function ScopeTags({ scopes }: { scopes: Token['scopes'] }) {
  if (SCOPES.every((s) => scopes.includes(s))) {
    return (
      <span className="tag" title={SCOPES.map((s) => SCOPE_TEXT[s].text).join('\n')}>
        All scopes
      </span>
    )
  }
  return (
    <span className="scope-tags">
      {scopes.map((s) => (
        <span key={s} className="tag" title={SCOPE_TEXT[s]?.text}>
          {SCOPE_TEXT[s]?.label ?? s}
        </span>
      ))}
    </span>
  )
}

function TokensSection({ tokens }: { tokens: Poll<Token[]> }) {
  const row = useRowAction()
  return (
    <Section
      id="tokens-title"
      title="Agents"
      count={tokens.data?.length}
      lede="Agents you connected with a token, and connectors you allowed in Claude.ai or ChatGPT."
    >
      <LoadState
        poll={tokens}
        label="Loading tokens…"
        empty={
          <Empty
            compact
            title="No agents connected."
            action={
              <TLink className="btn btn-sm" to="/dashboard/connect">
                Connect an agent
              </TLink>
            }
          />
        }
      >
        {(list) => (
          <table className="settings-table sec-table token-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="c-prefix hide-sm">
                  Token
                </th>
                <th scope="col" className="c-scopes hide-md">
                  Scopes
                </th>
                <th scope="col" className="c-meta">
                  Last used
                </th>
                <th scope="col" className="c-ip-col hide-sm">
                  Last IP
                </th>
                <th scope="col" className="cell-act">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td title={t.name}>
                    <span className="cell-line">
                      <span className="cell-text">{t.name}</span>
                      <span className="kind-tag">{t.kind === 'oauth' ? 'OAuth' : 'Token'}</span>
                    </span>
                  </td>
                  {row.asking === t.id ? (
                    <td className="cell-act cell-confirm" colSpan={5}>
                      <Confirm
                        question={t.kind === 'oauth' ? `Disconnect ${t.client ?? t.name}?` : 'Revoke? Agents using it lose access.'}
                        confirmLabel={t.kind === 'oauth' ? 'Disconnect' : 'Revoke'}
                        danger
                        onCancel={() => row.setAsking(null)}
                        onConfirm={() =>
                          void row.run(async () => {
                            await api.revokeToken(t.id)
                            track('token_revoked', { kind: t.kind })
                            await tokens.reload()
                          }, 'Could not revoke that token.')
                        }
                      />
                    </td>
                  ) : (
                    <>
                      <td className="c-prefix hide-sm">
                        <code className="mono">{t.prefix}…</code>
                      </td>
                      <td className="c-scopes hide-md">
                        <ScopeTags scopes={t.scopes} />
                      </td>
                      <td className="c-meta">{t.last_used_at ? <Ago ts={t.last_used_at} /> : <span className="muted">Never</span>}</td>
                      <td className="c-ip-col hide-sm">{t.last_ip ? <span className="mono">{t.last_ip}</span> : <span className="muted">—</span>}</td>
                      <td className="cell-act">
                        <button className="btn btn-xs btn-quiet-danger" data-row-act={t.id} onClick={() => row.setAsking(t.id)}>
                          Revoke
                        </button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </LoadState>
      {row.error ? (
        <p className="error-text sec-error" role="alert">
          {row.error}
        </p>
      ) : null}
    </Section>
  )
}

function DangerZone({ onDone }: { onDone: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const panic = async () => {
    setBusy(true)
    setNote(null)
    try {
      await api.panic()
      track('disconnected_everything')
      await onDone()
      setNote({ ok: true, text: 'Done. Every agent token and connector is revoked and every browser is disconnected.' })
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'Could not disconnect everything. Try again.' })
    } finally {
      setBusy(false)
      setAsking(false)
    }
  }

  return (
    <section aria-labelledby="danger-title" className="sec" id="disconnect">
      <h2 id="danger-title" className="section-title">
        Danger zone
      </h2>
      <div className="danger-row">
        <div className="danger-text">
          <p className="danger-title">Disconnect everything</p>
          <p className="section-lede">Revokes every agent token and connector, unlinks every browser and signs out dictation everywhere; link or sign in again from the extension or the BeeDazzle app. You stay signed in here.</p>
        </div>
        <div className="danger-action">
          {asking ? (
            <Confirm question="Disconnect everything?" confirmLabel="Disconnect" danger busy={busy} onCancel={() => setAsking(false)} onConfirm={() => void panic()} />
          ) : (
            <button className="btn btn-sm btn-danger" onClick={() => setAsking(true)}>
              Disconnect everything
            </button>
          )}
        </div>
      </div>
      {note ? (
        <p className={`form-note ${note.ok ? 'ok' : 'bad'}`} role={note.ok ? 'status' : 'alert'}>
          {note.text}
        </p>
      ) : null}
    </section>
  )
}
