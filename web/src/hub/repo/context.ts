// What every tab of a repo page shares: the repo, its newest version (with files), who is looking,
// and cached versions so moving between tabs doesn't fetch the same version twice.

import { createContext, useContext } from 'react'
import type { Repo, RepoPage as RepoPageData, Version } from '../api'

export interface RepoCtx {
  handle: string
  slug: string
  /** /mods/<handle>/<slug> */
  base: string
  data: RepoPageData
  repo: Repo
  head: Version
  /** Loads the repo again (after a new version, accepting a suggestion …). */
  reload: () => Promise<void>
  /** Replaces the repo after an edit that returned it. */
  setRepo: (repo: Repo) => void
  /** Every version, newest first (no files); null until loaded. */
  versions: Version[] | null
  loadVersions: (force?: boolean) => Promise<Version[]>
  /** One version with its files, cached. */
  getVersion: (n: number) => Promise<Version>
}

export const RepoContext = createContext<RepoCtx | null>(null)

export function useRepo(): RepoCtx {
  const ctx = useContext(RepoContext)
  if (!ctx) throw new Error('useRepo outside a repo page')
  return ctx
}
