import { useState } from 'react'
import { api, type IpEntry } from '../api'
import { Ago } from '../components/Ago'
import { Empty } from '../components/Empty'
import { Loadable } from '../components/Loader'
import { actionText } from '../lib/labels'
import { fullDate, shortDate } from '../lib/time'
import { usePoll } from '../lib/usePoll'
import { useShell } from './context'
import { ViewHeader } from './ViewHeader'

export function IpsView() {
  const { refreshIps } = useShell()
  const ips = usePoll(() => api.ips(), [], 30_000)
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
    <div className="view">
      <ViewHeader
        title={
          <>
            IPs
            {list?.length ? (
              <span className="view-count">
                {list.length}
                {unknown ? ` · ${unknown} unknown` : ''}
              </span>
            ) : null}
          </>
        }
      />
      <Loadable ready={Boolean(list) || Boolean(ips.error)} label="Loading IPs">
        {ips.error && !list ? (
          <Empty
            title="Could not load IPs"
            hint={ips.error.message}
            action={
              <button className="btn btn-sm" onClick={() => void ips.reload()}>
                Retry
              </button>
            }
          />
        ) : !list?.length ? (
          <Empty title="No IPs yet." hint="Every address that signs in, links a browser or runs an agent shows up here." />
        ) : (
          <>
            <p className="list-note">
              {unknown
                ? 'Unknown IPs send you an email alert the first time they act. Mark the ones you recognize as known.'
                : 'Every IP here is marked as known. A new one sends you an email alert the first time it acts.'}
            </p>
            <table className="data-table ip-table">
              <thead>
                <tr>
                  <th scope="col" className="c-ip">
                    IP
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
                    Events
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
          </>
        )}
      </Loadable>
    </div>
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
          <button className="btn btn-xs" onClick={onTrust} disabled={busy} aria-label={`Trust ${entry.ip}`}>
            {busy ? 'Saving…' : 'Trust'}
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
