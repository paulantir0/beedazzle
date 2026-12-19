// One mod in a grid (/mods, /u/<handle>): its screenshot, or a quiet tile with the site's or app's
// first letter; name, who shared it, the summary, where it runs, stars and installs. The whole card
// opens the mod; the @handle and remix links inside stay their own.

import { Link } from 'react-router'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import type { Repo } from './api'
import { isPublic, type PlatformPair } from './platforms'

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const whole = new Intl.NumberFormat('en')

export const repoPath = (r: { handle: string; slug: string }) => `/mods/${encodeURIComponent(r.handle)}/${encodeURIComponent(r.slug)}`
export const userPath = (handle: string) => `/u/${encodeURIComponent(handle)}`

/** "3.2K" with the exact number in a tooltip. */
export function Num({ n, unit }: { n: number; unit?: [string, string] }) {
  return (
    <span title={whole.format(n)}>
      {compact.format(n)}
      {unit ? ` ${n === 1 ? unit[0] : unit[1]}` : ''}
    </span>
  )
}

/** What a mod runs on, in a word: its first site or its app. */
export function runsOnLabel(r: Pick<Repo, 'kind' | 'sites' | 'app' | 'app_name'>): string {
  return r.kind === 'app' ? (r.app_name ?? r.app ?? 'App') : (r.sites[0] ?? 'Websites')
}

export function RunsOn({ repo, max = 3 }: { repo: Pick<Repo, 'kind' | 'sites' | 'app' | 'app_name'>; max?: number }) {
  if (repo.kind === 'app')
    return (
      <span className="runs-chip app">
        <Icon name="appWindow" size={12} />
        {repo.app_name ?? repo.app}
      </span>
    )
  const shown = repo.sites.slice(0, max)
  const more = repo.sites.length - shown.length
  return (
    <>
      {shown.map((s) => (
        <span key={s} className="runs-chip" title={s}>
          {s}
        </span>
      ))}
      {more > 0 ? (
        <span className="runs-chip" title={repo.sites.slice(max).join(', ')}>
          +{more}
        </span>
      ) : null}
    </>
  )
}

export function PlatformLinks({ pair, current }: { pair: PlatformPair; current?: string }) {
  return (
    <nav className="repo-platforms" aria-label={`Choose where to use ${pair.site.name}`}>
      {([pair.site, pair.app] as const).map((mod) => {
        const label = mod.kind === 'site' ? 'Web' : 'Desktop'
        const target = runsOnLabel(mod)
        return (
          <Link
            key={mod.id}
            to={repoPath(mod)}
            aria-current={current === mod.id ? 'page' : undefined}
            aria-label={`${mod.name} for ${target} · ${label}`}
            title={`${label} · ${target}`}
          >
            <Icon name={mod.kind === 'site' ? 'globe' : 'appWindow'} size={13} />
            {label}
          </Link>
        )
      })}
    </nav>
  )
}

export function RepoCard({ repo, showOwner = true, pair }: { repo: Repo; showOwner?: boolean; pair?: PlatformPair }) {
  const where = runsOnLabel(repo)
  const stars = repo.stars + (pair?.app.stars ?? 0)
  const installs = repo.installs + (pair?.app.installs ?? 0)
  const image = repo.screenshot || pair?.app.screenshot
  return (
    <article className="repo-card">
      {image ? (
        <div className="repo-thumb">
          <img src={image} alt="" loading="lazy" decoding="async" />
          <Flags repo={repo} />
        </div>
      ) : (
        <div className="repo-thumb repo-thumb-none" aria-hidden="true">
          <span className="repo-initial">{where.charAt(0).toUpperCase()}</span>
          <span className={`repo-thumb-label ${repo.kind}`}>{where}</span>
          <Flags repo={repo} />
        </div>
      )}
      <div className="repo-body">
        <h3 className="repo-name">
          <Link to={repoPath(repo)}>{repo.name}</Link>
        </h3>
        {showOwner ? (
          <p className="repo-by">
            by <Link to={userPath(repo.handle)}>@{repo.handle}</Link>
          </p>
        ) : null}
        {repo.summary ? <p className="repo-summary">{repo.summary}</p> : null}
        {repo.remixed_from ? (
          <p className="repo-remix">
            <Icon name="remix" size={12} />
            <span>
              Remix of <Link to={repoPath(repo.remixed_from)}>{repo.remixed_from.name}</Link> by @{repo.remixed_from.handle}
            </span>
          </p>
        ) : null}
        <div className="repo-runs" aria-label={repo.kind === 'app' ? 'App' : 'Runs on'}>
          {pair ? (
            <span className="repo-target">{runsOnLabel(pair.app)}</span>
          ) : <RunsOn repo={repo} />}
          {repo.runs_code || pair?.app.runs_code ? (
            <span className="hub-badge code" title="This mod runs JavaScript. Read it before you install.">
              <Icon name="code" size={11} />
              Runs code
            </span>
          ) : null}
        </div>
        {pair ? <PlatformLinks pair={pair} /> : null}
      </div>
      <div className="repo-meta">
        <span aria-label={`${stars} stars`}>
          <Icon name="star" size={13} />
          <Num n={stars} />
        </span>
        <span aria-label={`${installs} installs`}>
          <Icon name="download" size={13} />
          <Num n={installs} unit={['install', 'installs']} />
        </span>
        {isPublic(repo) ? (
          <CopyButton
            text={new URL(repoPath(repo), window.location.origin).href}
            label="Copy link"
            name={`Copy link to ${repo.name}`}
            className="repo-meta-end"
          />
        ) : null}
      </div>
    </article>
  )
}

function Flags({ repo }: { repo: Repo }) {
  if (!repo.removed && repo.visibility === 'public') return null
  return (
    <span className="repo-flags">
      {repo.removed ? <span className="hub-badge removed">Taken down</span> : null}
      {repo.visibility === 'private' ? (
        <span className="hub-badge">
          <Icon name="lock" size={11} />
          Private
        </span>
      ) : null}
    </span>
  )
}

/** Six quiet cards while the first page loads. */
export function RepoGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="hub-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="repo-card skeleton">
          <div className="repo-thumb" />
          <div className="repo-body">
            <div className="skeleton-line title" />
            <div className="skeleton-line" style={{ width: '40%' }} />
            <div className="skeleton-line" />
            <div className="skeleton-line" style={{ width: '75%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}
