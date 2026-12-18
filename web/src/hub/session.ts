// Who is looking at a public hub page: signed out, or signed in with a public handle. Asked once
// per page load (GET /api/hub/me) and shared by every component that wants it; setHubHandle()
// updates it after the handle changes in Settings.

import { useEffect, useState } from 'react'
import { ApiError } from '../api'
import { hub } from './api'

export type HubSession = { state: 'loading' } | { state: 'out' } | { state: 'in'; handle: string }

let current: HubSession = { state: 'loading' }
let pending: Promise<void> | null = null
const subs = new Set<(s: HubSession) => void>()

function set(next: HubSession) {
  current = next
  for (const fn of subs) fn(next)
}

/** Asks the server again (after signing in or out). */
export function refreshHubSession(): Promise<void> {
  pending = hub
    .me()
    .then((r) => set({ state: 'in', handle: r.handle }))
    .catch((e) => {
      // A network error or an outage reads as signed out: the page still works, and "Sign in" is harmless.
      if (!(e instanceof ApiError) || e.status !== 401) console.warn('hub session:', e)
      set({ state: 'out' })
    })
  return pending
}

export function setHubHandle(handle: string) {
  set({ state: 'in', handle })
}

export function useHubSession(): HubSession {
  const [s, setS] = useState(current)
  useEffect(() => {
    subs.add(setS)
    if (!pending) void refreshHubSession()
    setS(current)
    return () => {
      subs.delete(setS)
    }
  }, [])
  return s
}
