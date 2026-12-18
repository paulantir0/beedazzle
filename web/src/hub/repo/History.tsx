// History: every version like a commit (newest first), and one version's changes against the one
// before it (/history/<n>).

import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Ago } from '../../components/Ago'
import { CopyButton } from '../../components/CopyButton'
import { fullDate } from '../../lib/time'
import type { Version } from '../api'
import { Counts, DiffView } from '../CodeView'
import { diffFiles, diffTotals } from '../diff'
import { userPath } from '../RepoCard'
import { useRepo } from './context'
import { HubIcon } from './icons'
import { errorText, plural, shortCommit } from './words'

type Stats = { added: number; removed: number }

/** +/- counts per version, worked out from the files (each version against the one before). */
function useVersionStats(list: Version[] | null): Map<number, Stats> {
  const { getVersion } = useRepo()
  const [stats, setStats] = useState(() => new Map<number, Stats>())
  useEffect(() => {
    if (!list) return
    let live = true
    const todo = list.filter((v) => !stats.has(v.n)).slice(0, 40)
    // Four at a time; cached versions come back at once.
    let next = 0
    const work = async () => {
      while (live && next < todo.length) {
        const v = todo[next++]
        try {
          const [cur, prev] = await Promise.all([getVersion(v.n), v.n > 1 ? getVersion(v.n - 1) : Promise.resolve(null)])
          const t = diffTotals(diffFiles(prev?.files ?? null, cur.files ?? {}))
          if (live) setStats((m) => new Map(m).set(v.n, { added: t.added, removed: t.removed }))
        } catch {
          // Counts are a nicety; the row still shows without them.
        }
      }
    }
    void Promise.all([work(), work(), work(), work()])
    return () => {
      live = false
    }
    // `stats` only skips what is already counted.
  }, [list, getVersion])
  return stats
}

export function HistoryList() {
  const { versions, loadVersions, repo } = useRepo()
  const [error, setError] = useState('')
  useEffect(() => {
    loadVersions().catch((e) => setError(errorText(e, 'The history could not be loaded.')))
  }, [loadVersions])
  const stats = useVersionStats(versions)

  return (
    <section className="rp-history" aria-labelledby="rp-history-h">
      <div className="rp-section-bar">
        <h2 id="rp-history-h" className="rp-h2">
          History
        </h2>
        <p className="rp-section-hint">
          {plural(repo.head, 'version')}. Each one is saved for good, and installs pin to one.
        </p>
      </div>
      {error ? (
        <p className="rp-error" role="alert">
          {error}
        </p>
      ) : !versions ? (
        <div className="rp-sk rp-sk-block" aria-busy="true" aria-label="Loading the history" />
      ) : (
        <ol className="rp-commits">
          {versions.map((v) => (
            <VersionRow key={v.n} v={v} stats={stats.get(v.n)} />
          ))}
        </ol>
      )}
    </section>
  )
}

function VersionRow({ v, stats }: { v: Version; stats?: Stats }) {
  const { base, repo } = useRepo()
  return (
    <li className="rp-commit">
      <span className="rp-commit-n" aria-hidden="true">
        {v.n}
      </span>
      <div className="rp-commit-main">
        <Link to={`${base}/history/${v.n}`} className="rp-commit-msg">
          <span className="visually-hidden">Version {v.n}: </span>
          {v.message}
        </Link>
        <p className="rp-commit-meta">
          <Link to={userPath(v.author.handle)}>@{v.author.handle}</Link>
          {v.suggestion ? (
            <>
              {' '}
              · accepted from <Link to={`${base}/suggestions/${v.suggestion}`}>suggestion #{v.suggestion}</Link>
              {v.accepted_by ? (
                <>
                  , by <Link to={userPath(v.accepted_by.handle)}>@{v.accepted_by.handle}</Link>
                </>
              ) : null}
            </>
          ) : null}{' '}
          · <Ago ts={v.created_at} />
          {v.n === repo.head ? <span className="rp-newest">Newest</span> : null}
        </p>
        {v.changed.length ? (
          <p className="rp-commit-files">
            <HubIcon name="file" size={13} />
            {v.changed.join(', ')}
          </p>
        ) : null}
      </div>
      <div className="rp-commit-side">
        {stats ? <Counts added={stats.added} removed={stats.removed} /> : <span className="df-counts rp-counts-wait" aria-hidden="true" />}
        <Link to={`${base}/history/${v.n}`} className="rp-sha" title={`Commit ${v.commit}`}>
          {shortCommit(v.commit)}
        </Link>
        <Link to={`${base}?v=${v.n}`} className="btn btn-xs" title={`Browse the files of version ${v.n}`}>
          Files
        </Link>
      </div>
    </li>
  )
}

export function VersionPage() {
  const { n: raw } = useParams()
  const { repo, base, getVersion } = useRepo()
  const n = Number(raw)
  const valid = Number.isInteger(n) && n >= 1 && n <= repo.head
  const [pair, setPair] = useState<{ cur: Version; prev: Version | null } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!valid) return
    let live = true
    setPair(null)
    setError('')
    Promise.all([getVersion(n), n > 1 ? getVersion(n - 1) : Promise.resolve(null)]).then(
      ([cur, prev]) => live && setPair({ cur, prev }),
      (e) => live && setError(errorText(e, 'This version could not be loaded.')),
    )
    return () => {
      live = false
    }
  }, [n, valid, getVersion])

  const diffs = useMemo(() => (pair ? diffFiles(pair.prev?.files ?? null, pair.cur.files ?? {}) : []), [pair])
  const totals = diffTotals(diffs)

  if (!valid) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">There is no version {raw}.</p>
        <p className="rp-empty-hint">
          This mod has {plural(repo.head, 'version')}. <Link to={`${base}/history`}>See them all</Link>
        </p>
      </div>
    )
  }

  const v = pair?.cur
  return (
    <section className="rp-version" aria-labelledby="rp-version-h">
      <nav className="rp-back" aria-label="Versions">
        <Link to={`${base}/history`}>← History</Link>
        <span className="rp-pager">
          {n > 1 ? <Link to={`${base}/history/${n - 1}`}>‹ Version {n - 1}</Link> : null}
          {n < repo.head ? <Link to={`${base}/history/${n + 1}`}>Version {n + 1} ›</Link> : null}
        </span>
      </nav>

      <header className="rp-version-head">
        <p className="rp-eyebrow">
          Version {n} of {repo.head}
        </p>
        <h2 id="rp-version-h" className="rp-title2">
          {v ? v.message : <span className="rp-sk rp-sk-line" />}
        </h2>
        {v ? (
          <>
            <p className="rp-commit-meta">
              <Link to={userPath(v.author.handle)}>@{v.author.handle}</Link>
              {v.suggestion ? (
                <>
                  {' '}
                  · accepted from <Link to={`${base}/suggestions/${v.suggestion}`}>suggestion #{v.suggestion}</Link>
                  {v.accepted_by ? (
                    <>
                      , by <Link to={userPath(v.accepted_by.handle)}>@{v.accepted_by.handle}</Link>
                    </>
                  ) : null}
                </>
              ) : null}{' '}
              · <time title={fullDate(v.created_at)}>{fullDate(v.created_at)}</time>
            </p>
            <div className="rp-version-ids">
              <span className="rp-id">
                <span className="rp-id-label">Commit</span>
                <code>{v.commit}</code>
                <CopyButton text={v.commit} name="Copy the commit id" />
              </span>
              <Link className="btn btn-sm" to={`${base}?v=${n}`}>
                Browse files at this version
              </Link>
            </div>
          </>
        ) : null}
      </header>

      {error ? (
        <p className="rp-error" role="alert">
          {error}
        </p>
      ) : !pair ? (
        <div className="rp-sk rp-sk-block" aria-busy="true" aria-label="Loading the changes" />
      ) : (
        <>
          <p className="rp-diff-summary">
            {n === 1 ? 'The first version: every file is new.' : `Changes since version ${n - 1}:`} {plural(totals.files, 'file')}
            <Counts added={totals.added} removed={totals.removed} />
          </p>
          <DiffView diffs={diffs} before={pair.prev?.files ?? null} after={pair.cur.files ?? {}} empty={`Version ${n} has the same files as version ${n - 1}.`} />
        </>
      )}
    </section>
  )
}
