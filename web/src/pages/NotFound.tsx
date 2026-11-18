import { Link } from 'react-router'
import { Solo } from '../components/Solo'

export function NotFound() {
  return (
    <Solo>
      <h1 className="solo-title">Page not found</h1>
      <p className="solo-body">There's nothing at this address. It may have moved, or the link may be cut short.</p>
      <div className="solo-actions">
        <Link className="btn btn-primary" to="/dashboard">
          Open dashboard
        </Link>
        <Link className="btn" to="/">
          Home
        </Link>
      </div>
    </Solo>
  )
}
