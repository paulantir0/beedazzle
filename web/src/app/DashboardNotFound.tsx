import { Empty } from '../components/Empty'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

export function DashboardNotFound() {
  return (
    <div className="view">
      <ViewHeader title="Page not found" />
      <Empty
        title="Nothing at this address."
        action={
          <TLink className="btn btn-sm" to="/dashboard">
            Open Home
          </TLink>
        }
      />
    </div>
  )
}
