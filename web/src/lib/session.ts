// Whether this browser is signed in, for the website's "Go to dashboard" / "Sign in" button
// (components/DashboardButton.tsx). The session cookie is HttpOnly, so a page can't read it: the
// last answer is kept in localStorage `bd-signed-in`, shown at once, and checked with /api/me once
// per page load, after the page has painted. The dashboard updates it when it signs in or out.
import { useEffect, useSyncExternalStore } from 'react'
import { api, ApiError } from '../api'
import { analyticsAccount } from './analytics'

const KEY = 'bd-signed-in'

function stored(): boolean | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === '1' ? true : v === '0' ? false : null
  } catch {
    return null
  }
}

let current = stored()
let checked = false
const listeners = new Set<() => void>()

/** Called by the dashboard on /api/me, sign-out and account deletion. */
export function rememberSignedIn(on: boolean) {
  checked = true
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* storage off: this page load still knows */
  }
  if (current === on) return
  current = on
  for (const fn of listeners) fn()
}

function check() {
  if (checked) return
  checked = true
  api.me().then(
    (me) => {
      rememberSignedIn(true)
      // Signed in on a website page too: analytics follow the account (identify, or its opt-out).
      analyticsAccount(me)
    },
    (e) => {
      // A network failure says nothing either way: keep what we had.
      if (e instanceof ApiError && e.status === 401) rememberSignedIn(false)
    },
  )
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  // Another tab signed in or out.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return
    current = stored()
    fn()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}

/** true, false, or null before the first answer in this browser. */
export function useSignedIn(): boolean | null {
  const signedIn = useSyncExternalStore(subscribe, () => current, () => null)
  useEffect(() => {
    if (checked) return
    // After the first paint and once the page is idle, so the landing never waits on it.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(check, { timeout: 1500 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(check, 200)
    return () => window.clearTimeout(id)
  }, [])
  return signedIn
}
