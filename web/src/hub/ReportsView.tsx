// /dashboard/hub-reports, for BeeDazzle's admin only: mods people reported, and mods taken down.
// Taking one down hides it from everyone but its owner, who sees the reason; Restore puts it back.
// Anyone else gets the dashboard's "not found" (the server answers 403 or 404).

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../api'
import { Ago } from '../components/Ago'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { usePoll } from '../lib/usePoll'
import { DashboardNotFound } from '../app/DashboardNotFound'
import { ViewHeader } from '../app/ViewHeader'
import { hub, type Report, type Repo } from './api'
import { repoPath, RunsOn } from './RepoCard'
import '../styles/hub.css'

export function ReportsView() {
  const { data, error, reload } = usePoll(() => hub.reports(), [], 60_000)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return <DashboardNotFound />

  const done = (text: string) => {
    setNote({ ok: true, text })
    void reload()
  }
  const failed = (e: unknown) => setNote({ ok: false, text: e instanceof Error ? e.message : 'That did not work. Try again.' })

  return (
    <div className="view">
      <ViewHeader
        title={
          <>
            Mod reports
            {data?.reports.length ? <span className="view-count">{data.reports.length} open</span> : null}
          </>
        }
      />
      <Loadable ready={Boolean(data || error)} label="Loading reports">
        {!data ? (
          <Empty
            title="Could not load reports"
            hint={error?.message}
            action={
              <button className="btn btn-sm" onClick={() => void reload()}>
                Try again
              </button>
            }
          />
        ) : (
          <div className="page">
            {note ? (
              <p className={`form-note ${note.ok ? 'ok' : 'bad'}`} role="status">
                {note.text}
              </p>
            ) : null}
            <section aria-labelledby="reports-open" className="connect-step">
              <div className="section-head">
                <h2 id="reports-open" className="section-title">
                  Reported
                </h2>
                <p className="section-lede">Taking a mod down hides it from everyone but its owner, who sees your reason. Installed copies turn off at their next update check.</p>
              </div>
              {data.reports.length === 0 ? (
                <Empty compact title="No open reports." />
              ) : (
                <ul className="reports">
                  {data.reports.map((r) => (
                    <ReportRow key={r.id} report={r} onDone={done} onError={failed} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="reports-removed" className="connect-step">
              <div className="section-head">
                <h2 id="reports-removed" className="section-title">
                  Taken down
                </h2>
              </div>
              {data.removed.length === 0 ? (
                <Empty compact title="Nothing is taken down." />
              ) : (
                <ul className="reports">
                  {data.removed.map((repo) => (
                    <RemovedRow key={repo.id} repo={repo} onDone={done} onError={failed} />
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </Loadable>
    </div>
  )
}

function RepoLine({ repo }: { repo: Repo }) {
  return (
    <div className="report-repo">
      <Link className="report-name" to={repoPath(repo)} target="_blank" rel="noreferrer">
        {repo.name}
        <Icon name="externalLink" size={12} />
      </Link>
      <span className="muted mono">
        @{repo.handle}/{repo.slug}
      </span>
      <span className="report-runs">
        <RunsOn repo={repo} max={2} />
        {repo.runs_code ? (
          <span className="hub-badge code">
            <Icon name="code" size={11} />
            Runs code
          </span>
        ) : null}
      </span>
    </div>
  )
}

function ReportRow({ report, onDone, onError }: { report: Report; onDone: (text: string) => void; onError: (e: unknown) => void }) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const takeDown = async (e: FormEvent) => {
    e.preventDefault()
    if (!reason.trim()) return
    setBusy(true)
    try {
      await hub.takedown(report.repo.id, reason.trim())
      onDone(`Took down “${report.repo.name}”.`)
    } catch (err) {
      onError(err)
      setBusy(false)
    }
  }

  const dismiss = async () => {
    setBusy(true)
    try {
      await hub.dismiss(report.id)
      onDone('Report dismissed.')
    } catch (err) {
      onError(err)
      setBusy(false)
    }
  }

  return (
    <li className="report">
      <RepoLine repo={report.repo} />
      <div className="report-what">
        <p className="report-reason">{report.reason}</p>
        {report.details ? <p className="report-details">{report.details}</p> : null}
        <p className="report-by muted">
          Reported by @{report.reporter.handle} · <Ago ts={report.created_at} />
        </p>
      </div>
      {asking ? (
        <form className="report-ask" onSubmit={(e) => void takeDown(e)}>
          <label className="label" htmlFor={`why-${report.id}`}>
            Why? Its owner sees this.
          </label>
          <div className="inline-form">
            <input id={`why-${report.id}`} className="field" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Collects what you type and sends it elsewhere." maxLength={300} autoFocus />
            <button className="btn btn-danger-solid" type="submit" disabled={busy || !reason.trim()}>
              {busy ? 'Taking down…' : 'Take down'}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="report-actions">
          <button className="btn btn-sm btn-danger" onClick={() => setAsking(true)} disabled={busy}>
            Take down…
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void dismiss()} disabled={busy}>
            Dismiss
          </button>
        </div>
      )}
    </li>
  )
}

function RemovedRow({ repo, onDone, onError }: { repo: Repo; onDone: (text: string) => void; onError: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false)
  const restore = async () => {
    setBusy(true)
    try {
      await hub.restore(repo.id)
      onDone(`Restored “${repo.name}”.`)
    } catch (err) {
      onError(err)
      setBusy(false)
    }
  }
  return (
    <li className="report">
      <RepoLine repo={repo} />
      <div className="report-what">
        <p className="report-reason">{repo.removed?.reason}</p>
        {repo.removed ? (
          <p className="report-by muted">
            Taken down <Ago ts={repo.removed.at} />
          </p>
        ) : null}
      </div>
      <div className="report-actions">
        <button className="btn btn-sm" onClick={() => void restore()} disabled={busy}>
          {busy ? 'Restoring…' : 'Restore'}
        </button>
      </div>
    </li>
  )
}
