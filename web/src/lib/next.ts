/** Where to go after signing in: a same-site path from `?next=`, else the dashboard. */
export function safeNext(raw: string | null | undefined, fallback = '/dashboard'): string {
  let path = raw
  // The sign-in page is never where you land. Older sign-in links could nest it
  // ("/signin?next=/signin?next=/dashboard/ips"), so follow its own `next` instead.
  for (let i = 0; i < 8 && path && /^\/signin(?:[/?#]|$)/.test(path); i++) {
    const query = path.split('#')[0].split('?')[1] ?? ''
    path = new URLSearchParams(query).get('next')
  }
  if (!path) return fallback
  // Only paths on this site: "/dashboard/ips", never "//evil.example" or "https://…".
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\') || path.startsWith('/signin')) return fallback
  return path
}

/** "?next=…" for a path, or "" when it's the default. */
export function nextQuery(path: string, prefix = '?'): string {
  return path && path !== '/dashboard' ? `${prefix}next=${encodeURIComponent(path)}` : ''
}
