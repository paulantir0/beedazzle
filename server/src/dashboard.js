// The website's API (beedazzle.app/api/*), authenticated by the session cookie.
import { readFile } from 'node:fs/promises';
import { capture, flush } from './analytics.js';
import { config } from './config.js';
import { fail } from './http.js';
import { shownSource } from './sync.js';
import { setupSnippets, SCOPES } from './tokens.js';
import { publicUser } from './auth.js';
import { googleEnabled } from './google.js';
import { now, sha256 } from './util.js';

// The deploy selects one verified account by its random user ID, never by a request parameter.
const canReadTraffic = user => Boolean(user.id && config.trafficReader && sha256(user.id) === config.trafficReader);

const settingsOf = (u) => ({ alert_new_ip: !!u.alert_new_ip, alert_new_browser: !!u.alert_new_browser, share_analytics: !!u.share_analytics });

export function registerDashboard(r, { h, sec, auth, google, tokens, relay, dictation, device, oauth, limit, servers, billing }) {
  // Every handler here gets ctx = { req, res, ip, ua, params, body, me } with me = { user, session } or null.
  const need = (ctx) => ctx.me ?? fail(401, 'signed_out', 'Sign in first.');
  const actor = (ctx) => ({ type: 'web', id: ctx.me?.session.id, name: 'dashboard' });

  r.route('POST', '/api/auth/start', (ctx) => auth.start({ email: ctx.body.email, ip: ctx.ip, ua: ctx.ua }));
  r.route('POST', '/api/auth/verify', (ctx) => {
    const out = auth.verify({ email: ctx.body.email, code: ctx.body.code, token: ctx.body.token, ip: ctx.ip, ua: ctx.ua });
    ctx.setCookie = out.setCookie;
    return { user: out.user };
  });
  // "Continue with Google": the sign-in page shows the button only while this says it's on.
  // The other two are full-page navigations that answer with redirects (google.js).
  r.route('GET', '/api/auth/providers', () => ({ google: googleEnabled() }));
  r.route('GET', '/api/auth/google', (ctx) => google.start(ctx));
  r.route('GET', '/api/auth/google/callback', (ctx) => google.callback(ctx));
  r.route('POST', '/api/auth/signout', (ctx) => {
    if (ctx.me) {
      h.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', now(), ctx.me.session.id);
      sec.record(ctx.me.user.id, { action: 'signout', ip: ctx.ip, actor: actor(ctx), ua: ctx.ua });
    }
    ctx.setCookie = auth.clearCookie;
    return { ok: true };
  });
  r.route('GET', '/api/me', (ctx) => {
    const { user } = need(ctx);
    return { user: publicUser(user), can_read_traffic: canReadTraffic(user), settings: settingsOf(user), scopes: Object.entries(SCOPES).map(([id, label]) => ({ id, label })),
      servers: !!servers?.visibleFor(user.id) };
  });
  r.route('GET', '/api/traffic', async (ctx) => {
    const { user } = need(ctx);
    if (!canReadTraffic(user)) fail(404, 'not_found', 'Not found.');
    try {
      const report = JSON.parse(await readFile(config.trafficFile, 'utf8'));
      if (report?.generatedAt && [1, 7, 30].every(d => report.windows?.[d]?.series?.length)) return report;
    } catch { /* A failed or missing scan is different from zero visits. */ }
    fail(503, 'traffic_unavailable', 'The traffic report is unavailable. Try again in a few minutes.');
  });
  r.route('PATCH', '/api/settings', (ctx) => {
    const { user } = need(ctx);
    // Turning analytics off: the last thing sent removes the email from this person in PostHog.
    if (ctx.body.share_analytics === false && user.share_analytics) capture(user.id, '$set', {}, { set: { email: null } });
    for (const k of ['alert_new_ip', 'alert_new_browser', 'share_analytics']) {
      if (typeof ctx.body[k] === 'boolean') h.run(`UPDATE users SET ${k} = ? WHERE id = ?`, ctx.body[k] ? 1 : 0, user.id);
    }
    sec.record(user.id, { action: 'settings_changed', ip: ctx.ip, actor: actor(ctx), detail: ctx.body, ua: ctx.ua });
    return { settings: settingsOf(h.get('SELECT * FROM users WHERE id = ?', user.id)) };
  });

  // ---- sites ----
  // ---- setup checklist: extension linked and connected, an agent that has called in, a first mod, the app ----
  r.route('GET', '/api/setup', (ctx) => {
    const { user } = need(ctx);
    const browsers = relay.browsers(user.id);
    const live = browsers.find((b) => b.connected) ?? null;
    const agents = tokens.list(user.id);
    const used = agents.filter((a) => a.last_used_at).sort((a, b) => b.last_used_at - a.last_used_at)[0] ?? null;
    const mods = h.get('SELECT COUNT(*) AS n FROM mods WHERE user_id = ?', user.id).n;
    const extension = {
      linked: browsers.length > 0, connected: !!live,
      user_scripts: live ? live.user_scripts : browsers.some((b) => b.user_scripts === true) ? true : browsers[0]?.user_scripts ?? null,
      browser: live || browsers[0] ? { id: (live ?? browsers[0]).id, name: (live ?? browsers[0]).name } : null,
    };
    const agent = { tokens: agents.length, used: !!used, name: used?.name ?? null, last_used_at: used?.last_used_at ?? null };
    // Signed in to the BeeDazzle app: that path is set up in the app and the extension, so this checklist
    // (agents that connect through beedazzle.app) is optional and /dashboard doesn't open it.
    const computers = dictation.desktops(user.id);
    const app = { linked: computers.length > 0, name: computers[0]?.name ?? null };
    return { extension, agent, app, mods, done: extension.linked && agent.used && mods > 0 };
  });

  r.route('GET', '/api/sites', (ctx) => {
    const { user } = need(ctx);
    const names = new Map(h.all("SELECT id, name FROM tokens WHERE user_id = ? AND kind IN ('browser', 'desktop')", user.id).map((b) => [b.id, b.name]));
    const sites = new Map();
    for (const m of h.all('SELECT * FROM mods WHERE user_id = ? ORDER BY updated_at DESC', user.id)) {
      const site = sites.get(m.domain) ?? { domain: m.domain, mods: [], updated_at: m.updated_at };
      site.mods.push({
        id: m.id, name: m.name, description: m.description, matches: JSON.parse(m.matches), enabled: !!m.enabled,
        kinds: [m.css.trim() && 'css', m.js.trim() && 'js'].filter(Boolean),
        browser: m.browser_id ? { id: m.browser_id, name: names.get(m.browser_id) ?? 'Unlinked browser' } : null,
        source: shownSource(m.source),
        created_at: m.created_at, updated_at: m.updated_at,
      });
      sites.set(m.domain, site);
    }
    return { sites: [...sites.values()] };
  });
  r.route('GET', '/api/mods/:id', (ctx) => {
    const { user } = need(ctx);
    const m = h.get('SELECT * FROM mods WHERE user_id = ? AND id = ?', user.id, ctx.params.id) ?? fail(404, 'not_found', 'No such change.');
    return { mod: { id: m.id, domain: m.domain, name: m.name, description: m.description, matches: JSON.parse(m.matches), enabled: !!m.enabled, css: m.css, js: m.js, source: shownSource(m.source), created_at: m.created_at, updated_at: m.updated_at } };
  });

  // ---- activity and addresses ----
  const KIND_FILTER = { auth: 'auth', agents: 'agents', agent: 'agents', browsers: 'browsers', browser: 'browsers', security: 'security', mods: 'mods', desktop: 'desktop' };
  r.route('GET', '/api/activity', (ctx) => {
    const { user } = need(ctx);
    const q = ctx.url.searchParams;
    const before = Number(q.get('before')) || Number.MAX_SAFE_INTEGER;
    const lim = Math.min(Math.max(Number(q.get('limit')) || 50, 1), 200);
    const kind = KIND_FILTER[q.get('kind')];
    const rows = kind
      ? h.all('SELECT * FROM events WHERE user_id = ? AND at < ? AND kind = ? ORDER BY at DESC LIMIT ?', user.id, before, kind, lim + 1)
      : h.all('SELECT * FROM events WHERE user_id = ? AND at < ? ORDER BY at DESC LIMIT ?', user.id, before, lim + 1);
    const page = rows.slice(0, lim);
    return {
      events: page.map((e) => ({
        id: e.id, at: e.at, kind: e.kind, action: e.action, ip: e.ip, location: null,
        actor: { type: e.actor_type, id: e.actor_id, name: e.actor_name }, target: e.target, detail: JSON.parse(e.detail), ok: !!e.ok,
      })),
      next_before: rows.length > lim ? page[page.length - 1].at : null,
    };
  });
  r.route('GET', '/api/ips', (ctx) => {
    const { user } = need(ctx);
    return {
      ips: h.all('SELECT * FROM known_ips WHERE user_id = ? ORDER BY last_seen DESC', user.id).map((r) => ({
        ip: r.ip, ip_key: r.ip_key, first_seen: r.first_seen, last_seen: r.last_seen, count: r.count,
        actors: JSON.parse(r.actors), last_action: r.last_action, trusted: !!r.trusted, alerted: !!r.alerted_at,
      })),
    };
  });
  r.route('POST', '/api/ips/trust', (ctx) => {
    const { user } = need(ctx);
    const row = h.get('SELECT ip_key FROM known_ips WHERE user_id = ? AND (ip = ? OR ip_key = ?)', user.id, String(ctx.body.ip ?? ''), String(ctx.body.ip ?? ''));
    if (!row) fail(404, 'not_found', 'That IP address hasn\'t been used with your account.');
    h.run('UPDATE known_ips SET trusted = 1 WHERE user_id = ? AND ip_key = ?', user.id, row.ip_key);
    sec.record(user.id, { action: 'ip_trusted', ip: ctx.ip, actor: actor(ctx), target: String(ctx.body.ip), ua: ctx.ua });
    return { ok: true };
  });

  // ---- sessions ----
  r.route('GET', '/api/sessions', (ctx) => {
    const { user, session } = need(ctx);
    return {
      sessions: h.all('SELECT id, ip, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC', user.id, now())
        .map((s) => ({ ...s, current: s.id === session.id })),
    };
  });
  r.route('DELETE', '/api/sessions/:id', (ctx) => {
    const { user } = need(ctx);
    const done = h.run('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', now(), ctx.params.id, user.id);
    if (!done.changes) fail(404, 'not_found', 'No such session.');
    sec.record(user.id, { action: 'session_revoked', ip: ctx.ip, actor: actor(ctx), target: ctx.params.id, ua: ctx.ua });
    return { ok: true };
  });
  r.route('POST', '/api/sessions/revoke-others', (ctx) => {
    const { user, session } = need(ctx);
    const done = h.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL', now(), user.id, session.id);
    sec.record(user.id, { action: 'sessions_revoked', ip: ctx.ip, actor: actor(ctx), detail: { count: done.changes }, ua: ctx.ua });
    return { ok: true, revoked: done.changes };
  });

  // ---- browsers ----
  r.route('GET', '/api/browsers', (ctx) => ({ browsers: relay.browsers(need(ctx).user.id) }));
  r.route('DELETE', '/api/browsers/:id', (ctx) => {
    const { user } = need(ctx);
    if (!ctx.params.id.startsWith('brw_')) fail(404, 'not_found', 'No such browser.');
    const t = tokens.revoke(user.id, ctx.params.id);
    relay.disconnect(ctx.params.id, 'unlinked');
    sec.record(user.id, { action: 'browser_unlinked', ip: ctx.ip, actor: actor(ctx), target: t.name, ua: ctx.ua });
    return { ok: true };
  });

  // ---- computers running the BeeDazzle app, and the extension's panel (desktop tokens, dictation only) ----
  r.route('GET', '/api/desktops', (ctx) => {
    const { user } = need(ctx);
    return { desktops: dictation.desktops(user.id), dictation: dictation.usage(user.id) };
  });
  r.route('DELETE', '/api/desktops/:id', (ctx) => {
    const { user } = need(ctx);
    if (!ctx.params.id.startsWith('dsk_')) fail(404, 'not_found', 'No such sign-in.');
    const t = tokens.revoke(user.id, ctx.params.id);
    dictation.stopToken(ctx.params.id);
    sec.record(user.id, { action: 'desktop_unlinked', ip: ctx.ip, actor: actor(ctx), target: t.name, ua: ctx.ua });
    return { ok: true };
  });

  // ---- agent tokens ----
  r.route('GET', '/api/tokens', (ctx) => ({ tokens: tokens.list(need(ctx).user.id) }));
  r.route('POST', '/api/tokens', (ctx) => {
    const { user } = need(ctx);
    if (!limit(`tokens:create:${user.id}`, 20, 3600_000)) fail(429, 'rate_limited', 'Too many new tokens. Try again later.');
    const t = tokens.create(user.id, { kind: 'agent', name: ctx.body.name, scopes: ctx.body.scopes, ip: ctx.ip, ua: ctx.ua });
    sec.record(user.id, { action: 'token_created', ip: ctx.ip, actor: actor(ctx), target: t.name, detail: { scopes: t.scopes }, ua: ctx.ua });
    capture(user.id, 'agent_token_created', { scopes: t.scopes, scope_count: t.scopes.length });
    const row = tokens.list(user.id).find((x) => x.id === t.id);
    return { token: row, secret: t.secret, setup: setupSnippets(t.secret) };
  });
  r.route('DELETE', '/api/tokens/:id', (ctx) => {
    const { user } = need(ctx);
    if (ctx.params.id.startsWith('brw_')) fail(400, 'use_browsers', 'Unlink browsers in Security, under Browsers.');
    if (ctx.params.id.startsWith('dsk_')) fail(400, 'use_desktops', 'Sign the app and the extension out in Security, under Signed in on your computers.');
    const t = tokens.revoke(user.id, ctx.params.id);
    sec.record(user.id, { action: 'token_revoked', ip: ctx.ip, actor: actor(ctx), target: t.name, detail: { kind: t.kind }, ua: ctx.ua });
    return { ok: true };
  });
  // Deletes the account and everything stored for it (every table cascades from users). The body
  // must repeat the account's email so a stray request can't do it. A paid plan is cancelled at Stripe first.
  r.route('DELETE', '/api/account', async (ctx) => {
    const { user } = need(ctx);
    if (String(ctx.body.confirm ?? '').trim().toLowerCase() !== user.email.toLowerCase()) fail(400, 'confirm_email', 'Type your account email to confirm.');
    await billing?.closeAccount(user.id);
    // account_deleted clears the email PostHog keeps for this person. It is captured while the row still
    // says whether the account shares analytics, and sent now rather than with the next batch.
    capture(user.id, 'account_deleted', {}, { set: { email: null } });
    relay.disconnectUser(user.id, 'account_deleted');
    dictation.stopUser(user.id);
    h.tx(() => {
      h.run('DELETE FROM login_codes WHERE email = ?', user.email);
      h.run('DELETE FROM users WHERE id = ?', user.id);
    });
    flush();
    ctx.setCookie = auth.clearCookie;
    return { ok: true };
  });

  r.route('POST', '/api/panic', (ctx) => {
    const { user } = need(ctx);
    const count = tokens.revokeAll(user.id);
    relay.disconnectUser(user.id, 'panic');
    dictation.stopUser(user.id);
    sec.record(user.id, { action: 'panic', ip: ctx.ip, actor: actor(ctx), detail: { revoked: count }, ua: ctx.ua });
    return { ok: true, revoked: count };
  });

  // ---- linking a browser ----
  r.route('GET', '/api/device/:code', (ctx) => (need(ctx), device.describe(ctx.params.code)));
  r.route('POST', '/api/device/approve', (ctx) => device.decide(need(ctx).user, ctx.body.user_code, true, ctx.ip, ctx.ua));
  r.route('POST', '/api/device/deny', (ctx) => device.decide(need(ctx).user, ctx.body.user_code, false, ctx.ip, ctx.ua));

  // ---- OAuth consent ----
  r.route('GET', '/api/oauth/request/:id', (ctx) => (need(ctx), oauth.describeRequest(ctx.params.id)));
  r.route('POST', '/api/oauth/approve', (ctx) => oauth.decide(need(ctx).user, String(ctx.body.id ?? ''), true, ctx.ip, ctx.ua));
  r.route('POST', '/api/oauth/deny', (ctx) => oauth.decide(need(ctx).user, String(ctx.body.id ?? ''), false, ctx.ip, ctx.ua));

  r.route('GET', '/api/health', () => ({ ok: true, api: config.apiUrl }));
}
