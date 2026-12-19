// /mods: every public mod, as cards. Web and desktop filters, a search box (?q=), a sort
// (?sort=popular|new|stars) and an optional filter to one app (?app=spotify) or site
// (?site=youtube.com). Twelve at a time, with "Load more".

import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { BeeCat } from '../components/BeeCat'
import { Icon } from '../components/Icon'
import { setTitle } from '../lib/title'
import { hub, type HubFilter, type HubSort, type Repo } from './api'
import { HubLayout } from './HubLayout'
import { browseKind, listings } from './platforms'
import { RepoCard, RepoGridSkeleton } from './RepoCard'

const SORTS: { id: HubSort; label: string }[] = [
  { id: 'popular', label: 'Popular' },
  { id: 'new', label: 'New' },
  { id: 'stars', label: 'Most stars' },
]

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; mods: Repo[]; next: string | null }

export function HubPage() {
  const [params, setParams] = useSearchParams()
  const kind = browseKind(params)
  const app = params.get('app') ?? ''
  const site = app ? '' : params.get('site') ?? ''
  const q = params.get('q') ?? ''
  const sortParam = params.get('sort')
  const sort: HubSort = SORTS.some((s) => s.id === sortParam) ? (sortParam as HubSort) : 'popular'

  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [more, setMore] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' })
  const [typed, setTyped] = useState(q)
  const [attempt, setAttempt] = useState(0)
  const ticket = useRef(0)

  useEffect(() => setTitle(kind === 'app' ? 'Mods for apps' : 'Mods'), [kind])

  // Typing updates ?q= after a short pause; the address is the one source of truth.
  useEffect(() => setTyped(q), [q])
  useEffect(() => {
    if (typed.trim() === q) return
    const t = window.setTimeout(() => {
      setParams(
        (p) => {
          const next = new URLSearchParams(p)
          if (typed.trim()) next.set('q', typed.trim())
          else next.delete('q')
          return next
        },
        { replace: true },
      )
    }, 300)
    return () => window.clearTimeout(t)
  }, [typed, q, setParams])

  useEffect(() => {
    const mine = ++ticket.current
    setLoad({ state: 'loading' })
    setMore({ busy: false, error: '' })
    hub
      .list({ kind, app: app || undefined, site: site || undefined, q: q || undefined, sort })
      .then((r) => {
        if (mine === ticket.current) setLoad({ state: 'ready', mods: r.mods, next: r.next })
      })
      .catch((e) => {
        if (mine === ticket.current) setLoad({ state: 'error', message: e instanceof Error ? e.message : 'Could not load mods.' })
      })
  }, [kind, app, site, q, sort, attempt])

  const loadMore = async () => {
    if (load.state !== 'ready' || !load.next) return
    const mine = ticket.current
    setMore({ busy: true, error: '' })
    try {
      const r = await hub.list({ kind, app: app || undefined, site: site || undefined, q: q || undefined, sort, cursor: load.next })
      if (mine !== ticket.current) return
      setLoad({ state: 'ready', mods: [...load.mods, ...r.mods.filter((m) => !load.mods.some((x) => x.id === m.id))], next: r.next })
      setMore({ busy: false, error: '' })
    } catch (e) {
      if (mine === ticket.current) setMore({ busy: false, error: e instanceof Error ? e.message : 'Could not load more.' })
    }
  }

  const tabHref = (k: HubFilter) => {
    const p = new URLSearchParams()
    if (k !== 'all') p.set('kind', k)
    if (q) p.set('q', q)
    if (sort !== 'popular') p.set('sort', sort)
    const s = p.toString()
    return s ? `/mods?${s}` : '/mods'
  }

  const setSort = (s: HubSort) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (s === 'popular') next.delete('sort')
        else next.set('sort', s)
        return next
      },
      { replace: true },
    )

  const clear = (key: 'app' | 'site') =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      next.delete('site')
      next.delete('app')
      next.set('kind', key)
      return next
    })

  const appName = load.state === 'ready' ? (load.mods.find((m) => m.app === app)?.app_name ?? app) : app

  return (
    <HubLayout wide>
      <div className="hub-head">
        <div>
          <h1 className="hub-title">Mods</h1>
          <p className="hub-lede">Discover mods for the web and desktop. Choose where to use one and review the code before you install.</p>
        </div>
        <Link className="hub-cta" to="/mods/new">
          <Icon name="upload" size={16} />
          Share a mod
        </Link>
      </div>

      <div className="hub-bar">
        <nav className="hub-tabs" aria-label="Platform">
          <Link className="hub-tab" to={tabHref('all')} aria-current={kind === 'all' ? 'page' : undefined}>
            All
          </Link>
          <Link className="hub-tab" to={tabHref('site')} aria-current={kind === 'site' ? 'page' : undefined}>
            <Icon name="globe" size={15} />
            Web
          </Link>
          <Link className="hub-tab" to={tabHref('app')} aria-current={kind === 'app' ? 'page' : undefined}>
            <Icon name="appWindow" size={15} />
            Desktop
          </Link>
        </nav>
        <label className="hub-search">
          <Icon name="search" size={15} />
          <span className="visually-hidden">Search mods</span>
          <input
            className="field"
            type="search"
            placeholder={kind === 'app' ? 'Search desktop mods' : kind === 'site' ? 'Search web mods' : 'Search mods, apps, sites or creators'}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="hub-sort">
          Sort
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as HubSort)}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {app || site ? (
        <div className="hub-filters">
          {app ? (
            <span className="hub-chip">
              For {appName}
              <button type="button" aria-label={`Show mods for every app`} onClick={() => clear('app')}>
                <Icon name="x" size={13} />
              </button>
            </span>
          ) : null}
          {site ? (
            <span className="hub-chip">
              On {site}
              <button type="button" aria-label="Show mods for every site" onClick={() => clear('site')}>
                <Icon name="x" size={13} />
              </button>
            </span>
          ) : null}
        </div>
      ) : null}

      {load.state === 'loading' ? (
        <RepoGridSkeleton />
      ) : load.state === 'error' ? (
        <div className="hub-state" role="alert">
          <p className="hub-state-title">Couldn’t load mods</p>
          <p>{load.message}</p>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <Icon name="refresh" size={14} />
            Try again
          </button>
        </div>
      ) : load.mods.length === 0 ? (
        <div className="hub-state">
          <BeeCat mood="look" size={56} />
          <p className="hub-state-title">{q ? `Nothing matches “${q}”` : `No mods ${app ? `for ${appName}` : site ? `for ${site}` : kind === 'app' ? 'for apps' : ''} yet`}</p>
          <p>{q ? 'Try fewer or different words.' : 'Made one you like? Share it and it shows up here.'}</p>
          {q ? (
            <button className="btn" onClick={() => setTyped('')}>
              Clear the search
            </button>
          ) : (
            <Link className="hub-cta" to="/mods/new">
              Share a mod
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="hub-grid">
            {listings(load.mods).map(({ repo, pair }) => (
              <RepoCard key={repo.id} repo={repo} pair={pair} />
            ))}
          </div>
          {load.next || more.error ? (
            <div className="hub-more">
              {more.error ? (
                <p className="hub-error" role="alert">
                  {more.error}
                </p>
              ) : null}
              {load.next ? (
                <button className="btn" onClick={() => void loadMore()} disabled={more.busy}>
                  {more.busy ? 'Loading…' : 'Load more'}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </HubLayout>
  )
}
