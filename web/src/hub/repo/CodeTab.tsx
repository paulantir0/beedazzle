// The Code tab: the description, then the files of the newest version (or of ?v=<n>), one at a
// time (?file=<path>), with a version picker.

import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Ago } from '../../components/Ago'
import { Icon } from '../../components/Icon'
import { hub, type Version } from '../api'
import { CodeView } from '../CodeView'
import { sortPaths } from '../diff'
import { Markdown } from '../Markdown'
import { userPath } from '../RepoCard'
import { useRepo } from './context'
import { HubIcon } from './icons'
import { errorText, shortCommit } from './words'

const kb = (s: string) => {
  const n = new TextEncoder().encode(s).length
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
}

/** The file to open first: the mod's own code, not its manifest. */
function firstFile(paths: string[]): string {
  return paths.find((p) => p.endsWith('.css')) ?? paths.find((p) => p.endsWith('.js')) ?? paths.find((p) => p !== 'mod.json') ?? paths[0] ?? ''
}

export function CodeTab() {
  const { repo, head, base, data, versions, loadVersions, getVersion, handle, slug } = useRepo()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const asked = Number(params.get('v'))
  const n = Number.isInteger(asked) && asked >= 1 && asked <= repo.head ? asked : repo.head
  const [version, setVersion] = useState<Version | null>(n === head.n ? head : null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (n === head.n) {
      setVersion(head)
      return
    }
    let live = true
    setVersion((v) => (v?.n === n ? v : null))
    setError('')
    getVersion(n).then(
      (v) => live && setVersion(v),
      (e) => live && setError(errorText(e, 'This version could not be loaded.')),
    )
    return () => {
      live = false
    }
  }, [n, head, getVersion])

  useEffect(() => {
    loadVersions().catch(() => {})
  }, [loadVersions])

  const files = version?.files ?? {}
  const paths = sortPaths(Object.keys(files))
  const askedFile = params.get('file')
  const file = askedFile && paths.includes(askedFile) ? askedFile : firstFile(paths)
  const fileHref = (p: string) => {
    const q = new URLSearchParams(params)
    q.set('file', p)
    return `?${q}`
  }
  const latest = n === repo.head

  return (
    <div className="rp-code">
      <section className={`rp-about ${repo.screenshot ? 'has-shot' : ''}`} aria-label="About this mod">
        <div className="rp-desc">
          {repo.description?.trim() ? (
            <Markdown source={repo.description} />
          ) : (
            <p className="muted">
              No description yet.
              {data.viewer.owner ? (
                <>
                  {' '}
                  <Link to={`${base}/settings`}>Write one</Link>
                </>
              ) : null}
            </p>
          )}
        </div>
        {repo.screenshot ? (
          <figure className="rp-shot">
            <img src={repo.screenshot} alt={`${repo.name}: how the page looks with it`} loading="lazy" decoding="async" />
          </figure>
        ) : null}
      </section>

      <section className="rp-files" aria-labelledby="rp-files-h">
        <div className="rp-files-bar">
          <h2 id="rp-files-h" className="rp-h2">
            Files
          </h2>
          <label className="rp-version-pick">
            <span className="visually-hidden">Version</span>
            <span className="rp-select">
            <select
              className="select"
              value={n}
              onChange={(e) => {
                const v = Number(e.target.value)
                const q = new URLSearchParams(params)
                if (v === repo.head) q.delete('v')
                else q.set('v', String(v))
                navigate({ search: q.toString() ? `?${q}` : '' }, { replace: true })
              }}
            >
              {Array.from({ length: repo.head }, (_, i) => repo.head - i).map((k) => {
                const msg = versions?.find((v) => v.n === k)?.message
                return (
                  <option key={k} value={k}>
                    Version {k} of {repo.head}
                    {k === repo.head ? ' (newest)' : ''}
                    {msg ? ` · ${msg.length > 48 ? `${msg.slice(0, 47)}…` : msg}` : ''}
                  </option>
                )
              })}
            </select>
            <Icon name="chevronDown" size={14} />
            </span>
          </label>
        </div>

        {!latest ? (
          <p className="rp-note">
            You’re looking at version {n}. <Link to={base}>See the newest, version {repo.head}</Link>
          </p>
        ) : null}

        {version ? (
          <div className="rp-commitbar">
            <Link to={userPath(version.author.handle)} className="rp-who">
              @{version.author.handle}
            </Link>
            <Link to={`${base}/history/${version.n}`} className="rp-commitbar-msg">
              {version.message}
            </Link>
            <span className="rp-commitbar-end">
              <Link to={`${base}/history/${version.n}`} className="rp-sha" title="This version’s commit id">
                {shortCommit(version.commit)}
              </Link>
              <Ago ts={version.created_at} />
              <Link to={`${base}/history`} className="rp-commitbar-hist">
                <HubIcon name="history" size={14} />
                {repo.head} {repo.head === 1 ? 'version' : 'versions'}
              </Link>
            </span>
          </div>
        ) : null}

        {error ? (
          <p className="rp-error" role="alert">
            {error}
          </p>
        ) : !version ? (
          <div className="rp-sk rp-sk-block" aria-busy="true" aria-label="Loading the files" />
        ) : (
          <div className="rp-files-grid">
            <nav className="rp-filelist" aria-label="Files">
              <ul>
                {paths.map((p) => (
                  <li key={p}>
                    <Link to={fileHref(p)} replace className="rp-file" aria-current={p === file ? 'true' : undefined}>
                      <HubIcon name="file" size={14} />
                      <span className="rp-file-name">{p}</span>
                      <span className="rp-file-size">{kb(files[p])}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            {file ? <CodeView key={`${n}:${file}`} path={file} code={files[file]} rawHref={hub.rawUrl(handle, slug, n, file)} /> : null}
          </div>
        )}
      </section>
    </div>
  )
}
