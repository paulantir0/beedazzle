// A mod's page on the hub (/mods/<handle>/<slug>/*), laid out like a code repository: who made it,
// where it runs, Install, then tabs for its code, its history, suggestions from others and, for its
// owner, a new version and settings. Everything comes from GET /api/hub/mods/<handle>/<slug>; the
// tabs fetch what else they need and share cached versions through RepoContext.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useParams } from 'react-router'
import { ApiError } from '../../api'
import { Ago } from '../../components/Ago'
import { CopyButton } from '../../components/CopyButton'
import { Icon } from '../../components/Icon'
import { shortDate } from '../../lib/time'
import { setTitle } from '../../lib/title'
import { hub, type Repo, type RepoPage as RepoPageData, type Version } from '../api'
import { HubLayout } from '../HubLayout'
import { canPair, isPublic, listings, type PlatformPair } from '../platforms'
import { Num, PlatformLinks, repoPath, userPath } from '../RepoCard'
import { RemixButton, ReportButton, StarButton } from './Actions'
import { CodeTab } from './CodeTab'
import { RepoContext, useRepo, type RepoCtx } from './context'
import { HistoryList, VersionPage } from './History'
import { HubIcon } from './icons'
import { InstallButton } from './Install'
import { NewVersion } from './NewVersion'
import { RepoSettings } from './Settings'
import { NewSuggestion, SuggestionList, SuggestionPage } from './Suggestions'
import { errorText, runsEverywhere, runsOnText } from './words'
import '../../styles/hub-repo.css'

type Load = { state: 'loading' } | { state: 'missing'; message: string } | { state: 'error'; message: string } | { state: 'ready'; data: RepoPageData }

export function RepoPage() {
  const { handle = '', slug = '' } = useParams()
  // Switching platforms must discard the previous package’s install sheet,
  // pending callbacks and version cache. Tabs within a package still share them.
  return <RepoView key={repoPath({ handle, slug })} handle={handle} slug={slug} />
}

function RepoView({ handle, slug }: { handle: string; slug: string }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [versions, setVersions] = useState<Version[] | null>(null)
  const cache = useRef(new Map<number, Promise<Version>>())
  const listing = useRef<Promise<Version[]> | null>(null)
  const key = `${handle}/${slug}`
  const keyRef = useRef(key)
  keyRef.current = key

  const headRef = useRef<number | null>(null)

  const fetchRepo = useCallback(async () => {
    const asked = `${handle}/${slug}`
    try {
      const data = await hub.repo(handle, slug)
      if (keyRef.current !== asked) return
      // A new head invalidates the version list; old versions never change.
      if (headRef.current !== null && headRef.current !== data.repo.head) {
        listing.current = null
        setVersions(null)
      }
      headRef.current = data.repo.head
      cache.current.set(data.version.n, Promise.resolve(data.version))
      setLoad({ state: 'ready', data })
    } catch (e) {
      if (keyRef.current !== asked) return
      if (e instanceof ApiError && e.status === 404) setLoad({ state: 'missing', message: e.message })
      else setLoad({ state: 'error', message: errorText(e, 'This mod could not be loaded. Try again in a moment.') })
    }
  }, [handle, slug])

  useEffect(() => {
    setLoad({ state: 'loading' })
    setVersions(null)
    cache.current = new Map()
    listing.current = null
    headRef.current = null
    void fetchRepo()
  }, [fetchRepo])

  // Stable for the life of one repo, so tabs can depend on them without fetching again.
  const loadVersions = useCallback(
    (force?: boolean) => {
      if (!listing.current || force) {
        const asked = `${handle}/${slug}`
        listing.current = hub.versions(handle, slug).then(
          (list) => {
            if (keyRef.current === asked) setVersions(list)
            return list
          },
          (e) => {
            listing.current = null
            throw e
          },
        )
      }
      return listing.current
    },
    [handle, slug],
  )

  const getVersion = useCallback(
    (n: number) => {
      let p = cache.current.get(n)
      if (!p) {
        p = hub.version(handle, slug, n)
        p.catch(() => cache.current.delete(n))
        cache.current.set(n, p)
      }
      return p
    },
    [handle, slug],
  )

  const setRepo = useCallback((repo: Repo) => setLoad((prev) => (prev.state === 'ready' ? { state: 'ready', data: { ...prev.data, repo } } : prev)), [])

  const ready = load.state === 'ready' ? load.data : null
  useEffect(() => {
    if (ready) setTitle(ready.repo.name, `@${ready.repo.handle}`)
    else if (load.state === 'missing') setTitle('Not found')
  }, [ready, load.state])

  const ctx = useMemo<RepoCtx | null>(
    () =>
      ready
        ? {
            handle,
            slug,
            base: repoPath({ handle, slug }),
            data: ready,
            repo: ready.repo,
            head: ready.version,
            reload: fetchRepo,
            setRepo,
            versions,
            loadVersions,
            getVersion,
          }
        : null,
    [ready, versions, handle, slug, fetchRepo, setRepo, loadVersions, getVersion],
  )

  return (
    <HubLayout wide>
      {load.state === 'loading' ? (
        <RepoSkeleton />
      ) : load.state === 'missing' ? (
        <div className="rp-missing">
          <h1 className="hub-title">No mod here</h1>
          <p className="hub-lede">
            There is no mod at <span className="mono">/mods/{key}</span>. It may have been renamed, made private or deleted.
          </p>
          <p className="rp-missing-links">
            <Link className="hub-cta" to="/mods">
              Browse mods
            </Link>
            <Link className="btn" to={userPath(handle)}>
              More from @{handle}
            </Link>
          </p>
        </div>
      ) : load.state === 'error' ? (
        <div className="rp-missing">
          <h1 className="hub-title">Something went wrong</h1>
          <p className="hub-lede">{load.message}</p>
          <p className="rp-missing-links">
            <button type="button" className="hub-cta" onClick={() => void fetchRepo()}>
              Try again
            </button>
          </p>
        </div>
      ) : ctx ? (
        <RepoContext.Provider value={ctx}>
          <RepoHeader />
          <div className="rp-tab-body">
            <Routes>
              <Route index element={<CodeTab />} />
              <Route path="history" element={<HistoryList />} />
              <Route path="history/:n" element={<VersionPage />} />
              <Route path="suggestions" element={<SuggestionList />} />
              <Route path="suggestions/new" element={<NewSuggestion />} />
              <Route path="suggestions/:n" element={<SuggestionPage />} />
              <Route path="edit" element={<NewVersion />} />
              <Route path="settings" element={<RepoSettings />} />
              <Route path="*" element={<TabMissing />} />
            </Routes>
          </div>
        </RepoContext.Provider>
      ) : null}
    </HubLayout>
  )
}

function RepoHeader() {
  const { repo, data, base } = useRepo()
  const viewer = data.viewer
  const location = useLocation()
  const remixed = (location.state as { remixed?: boolean } | null)?.remixed && viewer.owner
  const [pair, setPair] = useState<PlatformPair>()
  const { handle, kind, id, sha } = repo
  const pairedTarget = canPair(repo)

  // A direct link can be opened without browsing the catalog first. Look up
  // the creator’s public variants independently of list filters and pagination.
  useEffect(() => {
    setPair(undefined)
    if (!pairedTarget) return
    let live = true
    hub
      .user(handle)
      .then(({ mods }) => {
        if (!live) return
        const match = listings(mods).find(({ pair }) => pair?.[kind].id === id)?.pair
        if (match && match[kind].sha === sha) setPair(match)
      })
      .catch(() => {
        // A failed optional lookup must never prevent review of this mod.
      })
    return () => {
      live = false
    }
  }, [pairedTarget, handle, kind, id, sha, repo.name])

  return (
    <header className="rp-head">
      {repo.removed && (viewer.owner || viewer.admin) ? (
        <div className="rp-banner rp-banner-danger" role="status">
          <Icon name="alert" />
          <div>
            <p className="rp-banner-title">BeeDazzle took this mod down {repo.removed.at ? `on ${shortDate(repo.removed.at)}` : ''}.</p>
            <p>
              {repo.removed.reason ? <>Reason: {repo.removed.reason} </> : null}
              {viewer.owner ? 'Only you can see this page. It is not listed, and nobody can install it.' : 'Only its owner and BeeDazzle can see this page.'}
            </p>
          </div>
        </div>
      ) : null}
      {remixed ? (
        <div className="rp-banner rp-banner-honey" role="status">
          <HubIcon name="fork" />
          <div>
            <p className="rp-banner-title">Your private copy.</p>
            <p>
              Change it, then make it public if you like. <Link to={`${base}/edit`}>Change the code</Link> · <Link to={`${base}/settings`}>Settings</Link>
            </p>
          </div>
        </div>
      ) : null}

      <div className="rp-crumbs">
        <Link to={userPath(repo.handle)} className="rp-handle">
          @{repo.handle}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="rp-slug">{repo.slug}</span>
        {isPublic(repo) ? (
          <CopyButton className="rp-copy-link" text={new URL(repoPath(repo), window.location.origin).href} label="Copy link" name={`Copy link to ${repo.name}`} size="sm" />
        ) : null}
        {repo.visibility === 'private' ? (
          <span className="hub-badge rp-private">
            <Icon name="lock" size={12} />
            Private: only you can see it
          </span>
        ) : null}
      </div>

      <div className="rp-top">
        <div className="rp-titles">
          <h1 className="rp-name">{repo.name}</h1>
          {pair?.[repo.kind].id === repo.id && isPublic(repo) ? <PlatformLinks pair={pair} current={repo.id} /> : null}
          {repo.remixed_from ? (
            <p className="rp-remixed">
              <HubIcon name="fork" size={14} />
              Remixed from{' '}
              <Link to={repoPath(repo.remixed_from)}>
                @{repo.remixed_from.handle}/{repo.remixed_from.slug}
              </Link>
            </p>
          ) : null}
          {/* The summary is the description's start, which the Code tab shows in full. */}
          {repo.summary && !repo.description?.trim() ? <p className="rp-summary">{repo.summary}</p> : null}
          <ul className="rp-facts">
            <li className={runsEverywhere(repo) ? 'rp-fact-strong' : ''}>
              {repo.kind === 'app' ? <HubIcon name="app" size={14} /> : <Icon name="globe" size={14} />}
              {runsOnText(repo)}
            </li>
            {repo.runs_code ? (
              <li>
                <span className="hub-badge code">Runs code</span>
              </li>
            ) : null}
            <li>{repo.license === 'All rights reserved' ? 'All rights reserved' : `${repo.license} license`}</li>
            <li>
              <Num n={repo.installs} unit={['install', 'installs']} />
            </li>
            <li>
              Updated <Ago ts={repo.updated_at} />
            </li>
          </ul>
        </div>
        <div className="rp-actions">
          <InstallButton />
          <div className="rp-actions-row">
            <StarButton />
            <RemixButton />
          </div>
          <ReportButton />
        </div>
      {repo.visibility === 'public' && !repo.removed ? (
        <div className="rp-clone">
          <span className="rp-clone-label">Clone with git</span>
          <code className="rp-clone-cmd">git clone {repo.clone_url}</code>
          <CopyButton text={`git clone ${repo.clone_url}`} name="Copy the git clone command" />
        </div>
      ) : null}
      </div>


      <nav className="rp-tabs" aria-label="This mod">
        <NavLink to={base} end className="rp-tab">
          <Icon name="code" size={15} />
          Code
        </NavLink>
        <NavLink to={`${base}/history`} className="rp-tab">
          <HubIcon name="history" size={15} />
          History
          <span className="rp-tab-count">{repo.head}</span>
        </NavLink>
        <NavLink to={`${base}/suggestions`} className="rp-tab">
          <HubIcon name="suggestion" size={15} />
          Suggestions
          {repo.open_suggestions ? <span className="rp-tab-count">{repo.open_suggestions}</span> : null}
        </NavLink>
        {viewer.owner ? (
          <>
            <NavLink to={`${base}/edit`} className="rp-tab">
              <HubIcon name="pencil" size={15} />
              New version
            </NavLink>
            <NavLink to={`${base}/settings`} className="rp-tab">
              <Icon name="settings" size={15} />
              Settings
            </NavLink>
          </>
        ) : null}
      </nav>
    </header>
  )
}

function TabMissing() {
  const { base } = useRepo()
  return (
    <div className="rp-empty">
      <p className="rp-empty-title">Nothing here.</p>
      <p className="rp-empty-hint">
        This part of the mod doesn’t exist. <Link to={base}>Back to its code</Link>
      </p>
    </div>
  )
}

function RepoSkeleton() {
  return (
    <div className="rp-skeleton" aria-busy="true" aria-label="Loading the mod">
      <span className="rp-sk rp-sk-crumb" />
      <span className="rp-sk rp-sk-title" />
      <span className="rp-sk rp-sk-line" />
      <span className="rp-sk rp-sk-line rp-sk-short" />
      <span className="rp-sk rp-sk-block" />
    </div>
  )
}
