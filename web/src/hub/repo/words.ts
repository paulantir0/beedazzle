// Plain words for the repo page: where a mod runs, counts, and the errors people see.

import { ApiError } from '../../api'
import type { Repo } from '../api'

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** "a, b and c" */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** One Chrome match pattern in words: "www.youtube.com", "every page on example.com and its subdomains", "every website". */
export function describeMatch(pattern: string): string {
  if (pattern === '<all_urls>') return 'every website'
  const m = /^(\*|https?|file|ftp):\/\/([^/]*)(\/.*)?$/.exec(pattern)
  if (!m) return pattern
  const [, , host, path = '/*'] = m
  if (host === '*' || host === '') return 'every website'
  const sub = host.startsWith('*.')
  const name = sub ? host.slice(2) : host
  const where = path === '/*' || path === '/' || path === '*' ? name : `${name}${path.replace(/\*$/, '…')}`
  return sub ? `${where} and its subdomains` : where
}

/** Where a mod runs, as short phrases. */
export function runsOnPhrases(repo: Pick<Repo, 'kind' | 'matches' | 'sites' | 'app_name' | 'app'>): string[] {
  if (repo.kind === 'app') return [`the ${repo.app_name || repo.app || 'desktop'} app`]
  const phrases = repo.matches.length ? repo.matches.map(describeMatch) : repo.sites
  return [...new Set(phrases)]
}

/** "Runs on www.youtube.com", "Changes the Discord app". */
export function runsOnText(repo: Pick<Repo, 'kind' | 'matches' | 'sites' | 'app_name' | 'app'>): string {
  if (repo.kind === 'app') return `Changes ${runsOnPhrases(repo)[0]}`
  const phrases = runsOnPhrases(repo)
  if (!phrases.length) return 'Runs on no sites yet'
  return `Runs on ${listWords(phrases)}`
}

/** Runs on every website: worth saying louder. */
export function runsEverywhere(repo: Pick<Repo, 'kind' | 'matches'>): boolean {
  return repo.kind === 'site' && repo.matches.some((p) => describeMatch(p) === 'every website')
}

/** An error's sentence for people. */
export function errorText(e: unknown, fallback = 'That did not work. Try again.'): string {
  if (e instanceof ApiError) return e.message || fallback
  return fallback
}

export const shortCommit = (commit: string) => commit.slice(0, 7)

/** "/signin?next=<this page>" */
export function signInHref(): string {
  return `/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`
}
