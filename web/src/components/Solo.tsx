import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Wordmark } from './Brand'
import '../styles/app.css'

/** A 400px column in the top third: sign-in, linking a browser, OAuth consent, 404. */
export function Solo({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
  return (
    <main className="solo">
      <div className="solo-card">
        <Link to="/" className="solo-brand" aria-label="TamperAgent home">
          <Wordmark />
        </Link>
        {children}
        {foot ? <p className="solo-foot">{foot}</p> : null}
      </div>
    </main>
  )
}
