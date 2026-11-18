import { Empty } from '../components/Empty'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

export function DashboardNotFound() {
  return (
    <div className="view">
      <ViewHeader title="Page not found" />
      <Empty
        title="There's nothing at this address."
        action={
          <TLink className="btn btn-sm" to="/dashboard/sites">
            Go to Sites
          </TLink>
        }
      />
    </div>
  )
}
