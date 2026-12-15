import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api'

/** /dashboard: Setup until the account is set up (or uses the BeeDazzle app, set up there), then Sites. */
export function DashboardHome() {
  const navigate = useNavigate()
  useEffect(() => {
    let alive = true
    api
      .setup()
      .then((s) => alive && navigate(s.done || s.app?.linked ? 'sites' : 'setup', { replace: true }))
      .catch(() => alive && navigate('sites', { replace: true }))
    return () => {
      alive = false
    }
  }, [navigate])
  return null
}
