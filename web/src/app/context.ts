import { createContext, useContext } from 'react'
import type { Me, Settings } from '../api'

export interface ShellCtx {
  me: Me
  /** Untrusted IP addresses, for the badge on Security in the sidebar. Refreshed by Security after a change. */
  unknownIps: number
  refreshIps: () => Promise<void>
  setSettings: (s: Settings) => void
  signOut: () => Promise<void>
  openNav: () => void
}

export const ShellContext = createContext<ShellCtx | null>(null)

export function useShell(): ShellCtx {
  const ctx = useContext(ShellContext)
  if (!ctx) throw new Error('useShell outside the dashboard')
  return ctx
}
