// "What you've done" on the dashboard's Home: counts over what the server already keeps (changes
// synced from linked browsers, and the activity log's saves and agent tool calls). No table of its own.
import { LIMITS } from './config.js';
import { fail } from './http.js';
import { now } from './util.js';

const WEEK = 7 * 86_400_000;
// modDomain() in relay.js names these when a change has no single site.
const NOT_A_SITE = new Set(['all sites', 'unknown', '']);

export function accountStats(h, user, t = now()) {
  const weekAgo = t - WEEK;

  // Every change this account has saved: the ones kept now, and the ones the activity log saw saved
  // and later deleted. Keyed by the change's id; a later save of the same change is an edit.
  const changes = new Map();
  const saw = (id, domain, name, first, last) => {
    if (!id) return;
    const c = changes.get(id);
    if (!c) return void changes.set(id, { domain, name, first, last });
    if (first < c.first) c.first = first;
    if (last > c.last) c.last = last;
  };
  const kept = h.all('SELECT id, domain, name, enabled, created_at, updated_at FROM mods WHERE user_id = ?', user.id);
  for (const m of kept) saw(m.id, m.domain, m.name, m.created_at, m.updated_at);
  const logged = h.all(
    `SELECT json_extract(detail, '$.id') AS id, MIN(at) AS first, MAX(at) AS last, target AS domain, json_extract(detail, '$.name') AS name
     FROM events WHERE user_id = ? AND action = 'mod_saved' GROUP BY 1`,
    user.id,
  );
  for (const e of logged) saw(e.id, e.domain ?? '', e.name ?? '', e.first, e.last);

  const perSite = new Map();
  let first = null;
  let week = 0;
  for (const c of changes.values()) {
    if (c.last >= weekAgo) week++;
    if (!first || c.first < first.at) first = { at: c.first, name: c.name, domain: c.domain };
    if (NOT_A_SITE.has(c.domain)) continue;
    const s = perSite.get(c.domain) ?? { domain: c.domain, changes: 0, last: 0 };
    s.changes++;
    s.last = Math.max(s.last, c.last);
    perSite.set(c.domain, s);
  }
  const top = [...perSite.values()].sort((a, b) => b.changes - a.changes || b.last - a.last)[0] ?? null;

  const calls = h.get(
    `SELECT COUNT(*) AS total, COALESCE(SUM(at >= ?), 0) AS week, COUNT(DISTINCT actor_id) AS agents
     FROM events WHERE user_id = ? AND action = 'tool_call'`,
    weekAgo, user.id,
  );

  return {
    changes: { made: changes.size, saved: kept.length, on: kept.filter((m) => m.enabled).length, week },
    sites: perSite.size,
    // Changes to apps (Discord, Slack…) live in the BeeDazzle app on each computer; the server doesn't see them.
    apps: null,
    requests: { total: calls.total, week: calls.week, agents: calls.agents },
    first_change: first,
    top_site: top && { domain: top.domain, changes: top.changes },
    // The activity log keeps LIMITS.auditDays: counts from it start here.
    since: Math.max(user.created_at ?? 0, t - LIMITS.auditDays * 86_400_000),
  };
}

export function registerStats(r, { h }) {
  r.route('GET', '/api/stats', (ctx) => accountStats(h, (ctx.me ?? fail(401, 'signed_out', 'Sign in first.')).user));
}
