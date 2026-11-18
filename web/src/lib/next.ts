/** Where to go after signing in: a same-site path from `?next=`, else the dashboard. */
export function safeNext(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw) return fallback
  // Only paths on this site: "/dashboard/ips", never "//evil.example" or "https://…".
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback
  return raw
}

/** "?next=…" for a path, or "" when it's the default. */
export function nextQuery(path: string, prefix = '?'): string {
  return path && path !== '/dashboard' ? `${prefix}next=${encodeURIComponent(path)}` : ''
}
