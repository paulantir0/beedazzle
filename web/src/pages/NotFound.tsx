import { Link } from 'react-router'
import { Solo } from '../components/Solo'

export function NotFound() {
  return (
    <Solo>
      <h1 className="solo-title">Page not found</h1>
      <p className="solo-body">Check that the link is complete.</p>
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
