// /u/<handle>: one person's shared mods. Only their handle and when they joined are public; their
// email never is. Their own private mods show here for them alone (marked Private).

import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '../api'
import { BeeCat } from '../components/BeeCat'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { setTitle } from '../lib/title'
import { hub, type HubUser, type Repo } from './api'
import { HubLayout } from './HubLayout'
import { Num, RepoCard, RepoGridSkeleton, userPath } from './RepoCard'
import { isPublic, listings } from './platforms'
import { useHubSession } from './session'

const monthYear = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'error'; message: string } | { state: 'ready'; user: HubUser; mods: Repo[] }

export function ProfilePage() {
  const { handle = '' } = useParams()
  const session = useHubSession()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setTitle(`@${handle}`, 'Mods')
    let live = true
    setLoad({ state: 'loading' })
    hub
      .user(handle)
      .then((r) => live && setLoad({ state: 'ready', user: r.user, mods: r.mods }))
      .catch((e) => {
        if (!live) return
        if (e instanceof ApiError && e.status === 404) setLoad({ state: 'missing' })
        else setLoad({ state: 'error', message: e instanceof Error ? e.message : 'Could not load this profile.' })
      })
    return () => {
      live = false
    }
  }, [handle, attempt])

  if (load.state === 'missing')
    return (
      <HubLayout>
        <div className="hub-state">
          <BeeCat mood="look" size={56} />
          <p className="hub-state-title">No one here yet</p>
          <p>
            There’s no one called @{handle} who has shared a mod. The name may have changed, or their mods may be private.
          </p>
          <Link className="btn" to="/mods">
            Browse mods
          </Link>
        </div>
      </HubLayout>
    )

  if (load.state === 'error')
    return (
      <HubLayout>
        <div className="hub-state" role="alert">
          <p className="hub-state-title">Couldn’t load this profile</p>
          <p>{load.message}</p>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <Icon name="refresh" size={14} />
            Try again
          </button>
        </div>
      </HubLayout>
    )

  const mine = session.state === 'in' && load.state === 'ready' && session.handle === load.user.handle
  const shown = load.state === 'ready' ? load.mods : []
  const shared = shown.filter(isPublic)
  const stars = shared.reduce((n, m) => n + m.stars, 0)
  const installs = shared.reduce((n, m) => n + m.installs, 0)
  const cards = listings(shown)
  const publicCount = cards.filter(({ repo }) => isPublic(repo)).length

  return (
    <HubLayout wide>
      <header className="profile-head">
        <span className="profile-avatar" aria-hidden="true">
          {handle.charAt(0).toUpperCase()}
        </span>
        <div>
          <h1 className="profile-handle">@{load.state === 'ready' ? load.user.handle : handle}</h1>
          <p className="profile-facts">
            {load.state === 'ready' ? (
              <>
                <span>Joined {monthYear.format(load.user.joined_at)}</span>
                <span>
                  {publicCount} {publicCount === 1 ? 'mod' : 'mods'}
                </span>
                <span>
                  <Num n={stars} unit={['star', 'stars']} />
                </span>
                <span>
                  <Num n={installs} unit={['install', 'installs']} />
                </span>
              </>
            ) : (
              <span>&nbsp;</span>
            )}
          </p>
        </div>
      </header>

      <div className="profile-section-head">
        <h2 className="hub-h2">{mine ? 'Your mods' : 'Mods'}</h2>
        {load.state === 'ready' && publicCount > 0 ? (
          <CopyButton
            text={new URL(userPath(load.user.handle), window.location.origin).href}
            label="Copy collection link"
            name={`Copy link to public mods by @${load.user.handle}`}
            size="sm"
          />
        ) : null}
        {mine ? (
          <Link className="btn btn-sm" to="/dashboard/settings">
            Change your name
          </Link>
        ) : null}
      </div>

      {load.state === 'loading' ? (
        <RepoGridSkeleton count={3} />
      ) : (
        <div className="hub-grid">
          {cards.map(({ repo, pair }) => (
            <RepoCard key={repo.id} repo={repo} pair={pair} showOwner={false} />
          ))}
        </div>
      )}
    </HubLayout>
  )
}
