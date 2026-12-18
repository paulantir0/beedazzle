import { Link } from 'react-router'
import { nextQuery } from '../lib/next'
import { useSignedIn } from '../lib/session'
import { Icon } from './Icon'
import '../styles/dashboard-button.css'

/**
 * The website's way into the dashboard, the same on every page (landing, /docs, /privacy, 404):
 * "Go to dashboard" when this browser is signed in, "Sign in" when it isn't or we don't know yet.
 * `next` is where either one leads (the dashboard's Home by default). Where space is short (the
 * landing's bar on a phone) the page may show `.dash-short` ("Dashboard") instead of `.dash-full`.
 */
export function DashboardButton({ next = '/dashboard', className = '' }: { next?: string; className?: string }) {
  const signedIn = useSignedIn()
  return signedIn ? (
    <Link className={`dash-button dash-button-in ${className}`} to={next}>
      <span className="dash-full">Go to dashboard</span>
      <span className="dash-short">Dashboard</span>
      <Icon name="arrowRight" size={14} />
    </Link>
  ) : (
    <Link className={`dash-button ${className}`} to={`/signin${nextQuery(next)}`}>
      Sign in
    </Link>
  )
}
