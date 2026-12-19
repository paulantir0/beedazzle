// The mod hub's REST client (docs/API.md, "Mod hub"): public mods with GitHub-style repos.
// Same request() wrapper as the dashboard, so VITE_MOCK=1 answers from src/mock-hub.ts.

import { request } from '../api'

export type HubKind = 'site' | 'app'
export type HubFilter = HubKind | 'all'
export type HubSort = 'popular' | 'new' | 'stars'

export interface HubRef {
  handle: string
}

export interface Repo {
  id: string
  handle: string
  slug: string
  url: string
  clone_url: string
  kind: HubKind
  name: string
  /** Plain text, up to 160 characters, for cards. */
  summary: string
  /** Markdown source; only on a full repo (GET mods/:handle/:slug). Render with hub/Markdown, never as HTML. */
  description?: string
  /** Site mods: the domains it runs on, for display and filtering. */
  sites: string[]
  /** Site mods: Chrome match patterns from the head version's mod.json. */
  matches: string[]
  /** App mods: the app's key (`discord`, `spotify`) and display name. */
  app: string | null
  app_name: string | null
  license: string
  /** It has JavaScript: it runs code on the site or in the app. */
  runs_code: boolean
  head: number
  sha: string
  stars: number
  installs: number
  remixes: number
  open_suggestions: number
  screenshot: string | null
  visibility: 'public' | 'private'
  remixed_from: { handle: string; slug: string; name: string } | null
  /** Taken down by BeeDazzle (only its owner still sees it). */
  removed?: { at: number; reason: string } | null
  created_at: number
  updated_at: number
}

export type Files = Record<string, string>

export interface Version {
  n: number
  message: string
  /** sha256 hex of the version's files (what an install pins to). */
  sha: string
  /** The git commit id of this version (`git clone` shows the same). */
  commit: string
  author: HubRef
  accepted_by: HubRef | null
  suggestion: number | null
  changed: string[]
  created_at: number
  files?: Files
}

export interface Viewer {
  signed_in: boolean
  owner: boolean
  starred: boolean
  handle: string | null
  /** The site's admin (the same account as the private traffic view). */
  admin?: boolean
}

export interface RepoPage {
  repo: Repo
  version: Version
  viewer: Viewer
}

export type SuggestionStatus = 'open' | 'accepted' | 'closed'

export interface Suggestion {
  n: number
  title: string
  body: string
  author: HubRef
  status: SuggestionStatus
  /** The version it was made from. */
  base: number
  /** The version accepting it made. */
  accepted_version: number | null
  changed: string[]
  comments: number
  created_at: number
  updated_at: number
  files?: Files
  base_files?: Files
}

export interface Comment {
  id: string
  author: HubRef
  body: string
  created_at: number
}

export interface HubUser {
  handle: string
  joined_at: number
}

export interface Draft {
  id: string
  kind: HubKind
  name: string
  description: string
  matches: string[]
  app: string | null
  app_name: string | null
  files: Files
  /** A new version of one of your repos, when the draft was made from it. */
  repo: Repo | null
  source_id: string | null
  expires_at: number
}

export interface Report {
  id: string
  repo: Repo
  reason: string
  details: string
  reporter: HubRef
  created_at: number
  resolved_at: number | null
}

export interface PublishInput {
  kind: HubKind
  name: string
  description: string
  license: string
  matches?: string[]
  app?: string
  app_name?: string
  files: Files
  message?: string
  /** A data: URL (PNG, JPEG or WebP), up to 600 KB. */
  screenshot?: string | null
  /** The dashboard or extension mod it came from (lets "Share publicly" find it again). */
  source_id?: string | null
  draft?: string | null
}

export const LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0', 'CC0-1.0', 'All rights reserved'] as const

const enc = encodeURIComponent
const base = (handle: string, slug: string) => `/api/hub/mods/${enc(handle)}/${enc(slug)}`

export const hub = {
  list: (q: { kind?: HubFilter; app?: string; site?: string; q?: string; sort?: HubSort; cursor?: string | null } = {}) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v))
    return request<{ mods: Repo[]; next: string | null }>('GET', `/api/hub/mods?${p}`)
  },
  repo: (handle: string, slug: string) => request<RepoPage>('GET', base(handle, slug)),
  versions: (handle: string, slug: string) => request<{ versions: Version[] }>('GET', `${base(handle, slug)}/versions`).then((r) => r.versions),
  version: (handle: string, slug: string, n: number) => request<{ version: Version }>('GET', `${base(handle, slug)}/versions/${n}`).then((r) => r.version),
  rawUrl: (handle: string, slug: string, n: number, path: string) => `${base(handle, slug)}/raw/${n}/${enc(path)}`,
  user: (handle: string) => request<{ user: HubUser; mods: Repo[] }>('GET', `/api/hub/users/${enc(handle)}`),

  publish: (input: PublishInput) => request<{ repo: Repo }>('POST', '/api/hub/mods', input),
  edit: (handle: string, slug: string, patch: { name?: string; description?: string; license?: string; screenshot?: string | null; visibility?: 'public' | 'private' }) =>
    request<{ repo: Repo }>('PATCH', base(handle, slug), patch),
  remove: (handle: string, slug: string, confirm: string) => request<{ ok: true }>('DELETE', base(handle, slug), { confirm }),
  newVersion: (handle: string, slug: string, input: { files: Files; message: string; base: number; source_id?: string | null }) =>
    request<{ version: Version; repo: Repo }>('POST', `${base(handle, slug)}/versions`, input),

  suggestions: (handle: string, slug: string, status: SuggestionStatus | 'all' = 'open') =>
    request<{ suggestions: Suggestion[] }>('GET', `${base(handle, slug)}/suggestions?status=${status}`).then((r) => r.suggestions),
  suggestion: (handle: string, slug: string, n: number) => request<{ suggestion: Suggestion; comments: Comment[] }>('GET', `${base(handle, slug)}/suggestions/${n}`),
  suggest: (handle: string, slug: string, input: { title: string; body?: string; files: Files; base: number }) =>
    request<{ suggestion: Suggestion }>('POST', `${base(handle, slug)}/suggestions`, input),
  comment: (handle: string, slug: string, n: number, body: string) => request<{ comment: Comment }>('POST', `${base(handle, slug)}/suggestions/${n}/comments`, { body }),
  accept: (handle: string, slug: string, n: number) => request<{ version: Version; suggestion: Suggestion }>('POST', `${base(handle, slug)}/suggestions/${n}/accept`),
  close: (handle: string, slug: string, n: number) => request<{ suggestion: Suggestion }>('POST', `${base(handle, slug)}/suggestions/${n}/close`),

  star: (handle: string, slug: string, on: boolean) => request<{ stars: number; starred: boolean }>('POST', `${base(handle, slug)}/star`, { on }),
  remix: (handle: string, slug: string) => request<{ repo: Repo }>('POST', `${base(handle, slug)}/remix`),
  installed: (handle: string, slug: string, version: number) => request<{ installs: number }>('POST', `${base(handle, slug)}/installs`, { version }),
  sendToApp: (handle: string, slug: string, version: number) => request<{ ok: true; id: string }>('POST', `${base(handle, slug)}/queue`, { version }),
  report: (handle: string, slug: string, reason: string, details: string) => request<{ ok: true }>('POST', `${base(handle, slug)}/report`, { reason, details }),

  me: () => request<{ handle: string; mods: Repo[] }>('GET', '/api/hub/me'),
  setHandle: (handle: string) => request<{ handle: string }>('PATCH', '/api/hub/me', { handle }),
  /** Your repo published from this mod (dashboard or extension id), if any. */
  bySource: (sourceId: string) => request<{ repo: Repo | null }>('GET', `/api/hub/me/source/${enc(sourceId)}`).then((r) => r.repo),
  draft: (id: string) => request<{ draft: Draft }>('GET', `/api/hub/drafts/${enc(id)}`).then((r) => r.draft),

  reports: () => request<{ reports: Report[]; removed: Repo[] }>('GET', '/api/hub/admin/reports'),
  takedown: (repoId: string, reason: string) => request<{ ok: true }>('POST', '/api/hub/admin/takedown', { repo_id: repoId, reason }),
  restore: (repoId: string) => request<{ ok: true }>('POST', '/api/hub/admin/restore', { repo_id: repoId }),
  dismiss: (reportId: string) => request<{ ok: true }>('POST', '/api/hub/admin/dismiss', { report_id: reportId }),
}

/** sha256 hex of a version's files, the way the server computes it (docs/API.md). */
export async function filesSha(files: Files): Promise<string> {
  const canon = JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]]))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
