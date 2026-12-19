// "What you've done" on the dashboard's Home: counts over what the server already keeps (changes
// synced from the account's browsers, and the activity log's saves and agent tool calls). No table of its own.
import { LIMITS } from './config.js';
import { fail } from './http.js';
import { now } from './util.js';

const WEEK = 7 * 86_400_000;
// modDomain() in sync.js names these when a change has no single site.
const NOT_A_SITE = new Set(['all sites', 'unknown', '']);

export function accountStats(h, user, t = now()) {
  const weekAgo = t - WEEK;

  // Every change this account has saved: the ones kept now, and the ones the activity log saw saved
  // and later deleted. Keyed by the change's id; a later save of the same change is an edit.
  const changes = new Map();
  const saw = (id, domain, last) => {
    if (!id) return;
    const c = changes.get(id);
    if (!c) return void changes.set(id, { domain, last });
    if (last > c.last) c.last = last;
  };
  const kept = h.all('SELECT id, domain, enabled, updated_at FROM mods WHERE user_id = ?', user.id);
  for (const m of kept) saw(m.id, m.domain, m.updated_at);
  const logged = h.all(
    `SELECT json_extract(detail, '$.id') AS id, MAX(at) AS last, target AS domain
     FROM events WHERE user_id = ? AND action = 'mod_saved' GROUP BY 1`,
    user.id,
  );
  for (const e of logged) saw(e.id, e.domain ?? '', e.last);

  const sites = new Set();
  let week = 0;
  for (const c of changes.values()) {
    if (c.last >= weekAgo) week++;
    if (!NOT_A_SITE.has(c.domain)) sites.add(c.domain);
  }

  const calls = h.get(
    `SELECT COUNT(*) AS total, COALESCE(SUM(at >= ?), 0) AS week, COUNT(DISTINCT actor_id) AS agents
     FROM events WHERE user_id = ? AND action = 'tool_call'`,
    weekAgo, user.id,
  );

  return {
    changes: { made: changes.size, saved: kept.length, on: kept.filter((m) => m.enabled).length, week },
    sites: sites.size,
    // Changes to apps (Discord, Slack…) live in the BeeDazzle app on each computer; the server doesn't see them.
    apps: null,
    requests: { total: calls.total, week: calls.week, agents: calls.agents },
    // The activity log keeps LIMITS.auditDays: counts from it start here.
    since: Math.max(user.created_at ?? 0, t - LIMITS.auditDays * 86_400_000),
  };
}

export function registerStats(r, { h }) {
  r.route('GET', '/api/stats', (ctx) => accountStats(h, (ctx.me ?? fail(401, 'signed_out', 'Sign in first.')).user));
}
