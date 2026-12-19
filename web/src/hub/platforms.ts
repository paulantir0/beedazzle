import type { HubFilter, Repo } from './api'

// The site and desktop packages have independent versions, reviews and installs.
// Match only one exact site and its corresponding desktop key. Broader browser
// permissions, name collisions and private copies must stay separate.
const targets = new Map([
  ['https://open.spotify.com/*', 'spotify'],
  ['https://discord.com/*', 'discord'],
  ['https://linear.app/*', 'linear'],
])
const apps = new Set(targets.values())

export function isPublic(repo: Repo) {
  return repo.visibility === 'public' && !repo.removed && repo.head > 0
}

function targetKey(repo: Repo) {
  if (!isPublic(repo)) return
  if (repo.kind === 'site' && repo.matches.length !== 1) return
  const target = repo.kind === 'site' ? targets.get(repo.matches[0]) : repo.app
  if (target && apps.has(target)) return JSON.stringify([repo.handle, repo.name, target])
}

export type PlatformPair = { site: Repo; app: Repo }
export type Listing = { repo: Repo; pair?: PlatformPair }

export function listings(mods: Repo[]): Listing[] {
  const groups = new Map<string, Repo[]>()
  for (const m of mods) {
    const key = targetKey(m)
    if (!key) continue
    const entries = groups.get(key)
    if (entries) entries.push(m)
    else groups.set(key, [m])
  }
  const paired = new Map<string, PlatformPair>()
  for (const entries of groups.values()) {
    if (entries.length !== 2 || entries[0].kind === entries[1].kind) continue
    const [site, app] = entries[0].kind === 'site' ? entries : [entries[1], entries[0]]
    const pair = { site, app }
    paired.set(site.id, pair)
    paired.set(app.id, pair)
  }
  const result: Listing[] = []
  const seen = new Set<PlatformPair>()
  for (const m of mods) {
    const pair = paired.get(m.id)
    if (!pair) result.push({ repo: m })
    else if (!seen.has(pair)) {
      seen.add(pair)
      result.push({ repo: pair.site, pair })
    }
  }
  return result
}

export function canPair(repo: Repo) {
  return !!targetKey(repo)
}

export function browseKind(params: URLSearchParams): HubFilter {
  if (params.get('app')) return 'app'
  if (params.get('site')) return 'site'
  const kind = params.get('kind')
  return kind === 'site' || kind === 'app' ? kind : 'all'
}
