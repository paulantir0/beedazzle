// The frame of every public mod hub page (/mods, /mods/<handle>/<slug>, /u/<handle>, /mods/new):
// the same bar as /docs (brand, Mods, Get started, theme, Sign in or Dashboard), one column, and a
// small footer. `wide` widens the column for grids and code.

import type { ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { Wordmark } from '../components/Brand'
import { ThemeToggle } from '../components/ThemeToggle'
import { nextQuery } from '../lib/next'
import { useHubSession } from './session'
import '../styles/hub.css'

export function HubLayout({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const session = useHubSession()
  const location = useLocation()
  const here = location.pathname + location.search

  return (
    <div className="hub">
      <header className="hub-nav">
        <div className="hub-nav-in">
          <Link to="/" className="hub-brand" aria-label="BeeDazzle home">
            <Wordmark />
          </Link>
          <nav className="hub-nav-links" aria-label="Site">
            <NavLink className="hub-nav-link" to="/mods">
              Mods
            </NavLink>
            <Link className="hub-nav-link hub-nav-docs" to="/docs">
              Get started
            </Link>
            <ThemeToggle />
            {session.state === 'in' ? (
              <Link className="hub-pill" to="/dashboard">
                Dashboard
              </Link>
            ) : session.state === 'out' ? (
              <Link className="hub-pill" to={`/signin${nextQuery(here)}`}>
                Sign in
              </Link>
            ) : (
              <span className="hub-pill hub-pill-wait" aria-hidden="true" />
            )}
          </nav>
        </div>
      </header>

      <main className={`hub-main ${wide ? 'hub-main-wide' : ''}`}>{children}</main>

      <footer className="hub-foot">
        <div className={`hub-foot-in ${wide ? 'wide' : ''}`}>
          <p>Mods are made and shared by the people who use BeeDazzle. Read a mod’s code before you install it, and report one if something looks wrong.</p>
          <nav aria-label="Footer">
            <Link to="/mods">Mods</Link>
            <Link to="/docs">Get started</Link>
            <Link to="/privacy">Privacy</Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
