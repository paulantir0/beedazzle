import { useState } from 'react'
import { Navigate } from 'react-router'
import { api, type IpEntry } from '../api'
import { Ago } from '../components/Ago'
import { Empty } from '../components/Empty'
import { Loadable } from '../components/Loader'
import { actionText } from '../lib/labels'
import { fullDate, shortDate } from '../lib/time'
import type { Poll } from '../lib/usePoll'
import { useShell } from './context'
import { Section } from './Section'

/** The old /dashboard/ips: IP addresses are a section of Security now. */
export function IpsView() {
  return <Navigate to="/dashboard/security#ips" replace />
}

/** Every IP address the account was used from, on the Security page (`#ips`). */
export function IpsSection({ ips }: { ips: Poll<IpEntry[]> }) {
  const { refreshIps } = useShell()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ ip: string; message: string } | null>(null)
  const list = ips.data
  const unknown = list?.filter((i) => !i.trusted).length ?? 0

  const trust = async (ip: string) => {
    setBusy(ip)
    setError(null)
    try {
      await api.trustIp(ip)
      ips.setData((prev) => (prev ?? []).map((i) => (i.ip === ip ? { ...i, trusted: true } : i)))
      void refreshIps()
    } catch (e) {
      setError({ ip, message: e instanceof Error ? e.message : 'Could not mark it as known.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Section
      id="ips-title"
      anchor="ips"
      title="IP addresses"
      count={list?.length}
      lede={
        !list?.length
          ? 'Every IP address your account is used from shows up here.'
          : unknown
            ? 'A new IP address sends you an email the first time it’s used. Mark the ones you recognize as known.'
            : 'All of these are known. A new IP address sends you an email the first time it’s used.'
      }
    >
      <Loadable ready={Boolean(list) || Boolean(ips.error)} label="Loading IP addresses" className="loadable-inline">
        {ips.error && !list ? (
          <Empty
            compact
            title="Could not load IP addresses"
            hint={ips.error.message}
            action={
              <button className="btn btn-sm" onClick={() => void ips.reload()}>
                Retry
              </button>
            }
          />
        ) : !list?.length ? (
          <Empty compact title="No IP addresses yet." />
        ) : (
          <table className="data-table ip-table">
            <thead>
              <tr>
                <th scope="col" className="c-ip">
                  IP address
                </th>
                <th scope="col" className="c-loc hide-md">
                  Location
                </th>
                <th scope="col" className="c-actors">
                  Used by
                </th>
                <th scope="col" className="c-last hide-md">
                  Last action
                </th>
                <th scope="col" className="c-num">
                  Times
                </th>
                <th scope="col" className="c-date hide-sm">
                  First seen
                </th>
                <th scope="col" className="c-date">
                  Last seen
                </th>
                <th scope="col" className="c-act">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((entry) => (
                <IpRow key={entry.ip} entry={entry} busy={busy === entry.ip} error={error?.ip === entry.ip ? error.message : ''} onTrust={() => void trust(entry.ip)} />
              ))}
            </tbody>
          </table>
        )}
      </Loadable>
    </Section>
  )
}

function IpRow({ entry, busy, error, onTrust }: { entry: IpEntry; busy: boolean; error: string; onTrust: () => void }) {
  const actors = entry.actors.map((a) => a.name).join(', ')
  return (
    <tr className={entry.trusted ? '' : 'unknown'}>
      <td className="c-ip">
        <span className="ip-cell">
          <span className="mono ip-addr" title={entry.ip}>
            {entry.ip}
          </span>
          {entry.trusted ? null : <span className="tag tag-warn">Unknown</span>}
        </span>
        {entry.location ? <span className="ip-sub show-md">{entry.location}</span> : null}
      </td>
      <td className="c-loc hide-md">{entry.location ?? <span className="muted">—</span>}</td>
      <td className="c-actors" title={actors}>
        {actors || <span className="muted">—</span>}
      </td>
      <td className="c-last hide-md">{actionText(entry.last_action)}</td>
      <td className="c-num tnum">{entry.count.toLocaleString()}</td>
      <td className="c-date hide-sm" title={fullDate(entry.first_seen)}>
        {shortDate(entry.first_seen)}
      </td>
      <td className="c-date">
        <Ago ts={entry.last_seen} />
      </td>
      <td className="c-act">
        {entry.trusted ? (
          <span className="muted known">Known</span>
        ) : (
          <button className="btn btn-xs" onClick={onTrust} disabled={busy} aria-label={`Mark ${entry.ip} as known`}>
            {busy ? 'Saving…' : 'Mark as known'}
          </button>
        )}
        {error ? (
          <span className="error-text row-error" role="alert">
            {error}
          </span>
        ) : null}
      </td>
    </tr>
  )
}
