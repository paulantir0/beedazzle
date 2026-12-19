// The audit log, per-account IP tracking and security alert emails.
import { capture } from './analytics.js';
import { config } from './config.js';
import { layout, sendEmail } from './email.js';
import { clip, ipKey, newId, now } from './util.js';

const KINDS = {
  signin: 'auth', signin_failed: 'auth', signout: 'auth', code_sent: 'auth',
  session_revoked: 'security', sessions_revoked: 'security', token_created: 'security', token_revoked: 'security',
  panic: 'security', new_ip_alert: 'security', ip_trusted: 'security', refresh_reuse: 'security', settings_changed: 'security',
  browser_linked: 'browsers', browser_link_denied: 'browsers', browser_unlinked: 'browsers', browser_connected: 'browsers', browser_disconnected: 'browsers',
  oauth_authorized: 'agents', oauth_denied: 'agents', tool_call: 'agents', agent_rejected: 'agents',
  mod_saved: 'mods', mod_deleted: 'mods', mods_synced: 'mods',
  hub_published: 'mods', hub_version: 'mods', hub_suggested: 'mods', hub_accepted: 'mods', hub_deleted: 'mods', hub_visibility: 'mods',
  hub_handle: 'mods', hub_removed: 'mods', hub_restored: 'mods', hub_takedown: 'mods',
  desktop_linked: 'desktop', desktop_link_denied: 'desktop', desktop_unlinked: 'desktop', 'dictation.start': 'desktop', 'dictation.end': 'desktop',
  ai_key_added: 'security', ai_key_removed: 'security', ai_credits_granted: 'security', ai_chat_deleted: 'security', ai_chats_deleted: 'security',
  server_created: 'servers', server_deleted: 'servers', server_exposed: 'servers', server_key_created: 'servers', server_key_revoked: 'servers', server_taken_down: 'servers',
};

export function createSecurity(h) {
  const alertBudget = new Map(); // user -> recent alert times

  function record(userId, { action, ip = null, actor = { type: 'system' }, target = null, detail = {}, ok = true, ua = null }) {
    h.run(
      `INSERT INTO events (id, user_id, at, kind, action, ip, actor_type, actor_id, actor_name, target, detail, ok, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId('evt'), userId, now(), KINDS[action] ?? 'other', action, ip, actor.type, actor.id ?? null, clip(actor.name ?? null, 120),
      clip(target, 300), JSON.stringify(detail).slice(0, 4000), ok ? 1 : 0, clip(ua, 300),
    );
  }

  function canAlert(userId) {
    const t = now();
    const recent = (alertBudget.get(userId) ?? []).filter((x) => x > t - 3600_000);
    if (recent.length >= 10) return false;
    recent.push(t);
    alertBudget.set(userId, recent);
    return true;
  }

  // `kind` names the alert for analytics: new_ip, browser_linked, app_linked, token_reused.
  async function alert(user, subject, lines, kind = 'other') {
    if (!canAlert(user.id)) return;
    const text = lines.map((l) => l.text ?? (l.link ? `${l.label}: ${l.link}` : l.muted ?? '')).join('\n\n');
    const sent = await sendEmail({ to: user.email, subject, text, html: layout(lines), from: config.alertFrom });
    if (sent.ok) capture(user.id, 'security_alert_sent', { kind });
  }

  const describe = (actor) =>
    actor.type === 'agent' ? `the agent token "${actor.name}"`
    : actor.type === 'oauth' ? `the connector "${actor.name}"`
    : actor.type === 'browser' ? `the browser "${actor.name}"`
    : actor.type === 'desktop' ? `the sign-in "${actor.name}"`
    : actor.type === 'web' ? 'a signed-in session on beedazzle.app'
    : 'your account';

  // The new-IP email's words for what was being done (the dashboard's in web/src/lib/labels.ts), and
  // the Security button that ends each kind of sign-in.
  const DOING = {
    mcp: 'using a tool', tool_call: 'using a tool', me: 'checking its sign-in', dashboard: 'opening the dashboard',
    browser_connected: 'connecting to BeeDazzle', browser_linked: 'linking to your account', desktop_linked: 'signing in',
    dictation: 'starting dictation', mods_sync: 'syncing changes', ai: 'using BeeDazzle AI', oauth_token: 'connecting', oauth_refresh: 'renewing its access',
  };
  const doing = (action) => DOING[action] ?? `doing "${action.replace(/_/g, ' ')}"`;
  const END = { agent: 'revoke it', oauth: 'disconnect it', browser: 'unlink it', desktop: 'sign it out', web: 'sign it out' };

  // Call on every authenticated action. Tracks the address and emails the owner the first time
  // an address they haven't used before shows up, unless it's the account's first ever address
  // or the action is signing in by email (which already proves they hold the inbox).
  function seen(userId, ip, actor, action, ua) {
    if (!ip || !userId) return;
    const key = ipKey(ip);
    const t = now();
    const row = h.get('SELECT * FROM known_ips WHERE user_id = ? AND ip_key = ?', userId, key);
    const actorRef = { type: actor.type, id: actor.id ?? null, name: actor.name ?? null };
    if (row) {
      const actors = JSON.parse(row.actors);
      if (!actors.some((a) => a.type === actorRef.type && a.id === actorRef.id)) actors.unshift(actorRef);
      h.run('UPDATE known_ips SET last_seen = ?, count = count + 1, ip = ?, actors = ?, last_action = ? WHERE user_id = ? AND ip_key = ?',
        t, ip, JSON.stringify(actors.slice(0, 20)), action, userId, key);
      return;
    }
    const first = !h.get('SELECT 1 FROM known_ips WHERE user_id = ? LIMIT 1', userId);
    h.run(`INSERT INTO known_ips (user_id, ip_key, ip, first_seen, last_seen, count, actors, last_action, trusted)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`, userId, key, ip, t, t, JSON.stringify([actorRef]), action, first ? 1 : 0);
    if (first || action === 'signin') return;
    const user = h.get('SELECT * FROM users WHERE id = ?', userId);
    if (!user?.alert_new_ip) return;
    h.run('UPDATE known_ips SET alerted_at = ? WHERE user_id = ? AND ip_key = ?', t, userId, key);
    record(userId, { action: 'new_ip_alert', ip, actor, detail: { by: action }, ua });
    alert(user, `New IP address used your BeeDazzle account: ${ip}`, [
      { text: `Your BeeDazzle account was just used from an IP address it hasn't seen before.` },
      { text: `IP address: ${ip}` },
      { text: `By: ${describe(actor)}, ${doing(action)}` },
      { text: `When: ${new Date(t).toUTCString()}` },
      ...(ua ? [{ text: `Client: ${clip(ua, 160)}` }] : []),
      { text: `If this was you, mark the IP address as known. If it wasn't, ${END[actor.type] ?? 'review it'} in Security right away, or disconnect everything.` },
      { link: `${config.webUrl}/dashboard/security#ips`, label: 'Review IP addresses' },
      { muted: 'You can turn these emails off in Settings.' },
    ], 'new_ip').catch(() => {});
  }

  return { record, seen, alert, describe };
}
