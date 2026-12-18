// The frame of every public mod hub page (/mods, /mods/<handle>/<slug>, /u/<handle>, /mods/new):
// the same bar as /docs (brand, Mods, Get started, theme, Sign in or Go to dashboard), one column, and a
// small footer. `wide` widens the column for grids and code.

import type { ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { Wordmark } from '../components/Brand'
import { DashboardButton } from '../components/DashboardButton'
import { ThemeToggle } from '../components/ThemeToggle'
import '../styles/hub.css'

export function HubLayout({ children, wide }: { children: ReactNode; wide?: boolean }) {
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
            <DashboardButton />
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
