// BeeDazzle API server. Caddy terminates TLS in front of it and routes:
//   beedazzle.app/api/*  -> the website API (session cookie)
//   api.beedazzle.app/*  -> MCP, OAuth, extension and desktop-app linking, the browser relay, dictation and BeeDazzle AI
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config, LIMITS } from './config.js';
import { createAnalytics, useAnalytics } from './analytics.js';
import { createAi } from './ai.js';
import { createAuth } from './auth.js';
import { createBilling } from './billing.js';
import { registerDashboard } from './dashboard.js';
import { helpers, openDb } from './db.js';
import { createDevice } from './device.js';
import { createDictation } from './dictation.js';
import { createGoogle } from './google.js';
import { HttpError, limiter, readParams, router, sendJson } from './http.js';
import { createHub } from './hub.js';
import { createMcp } from './mcp.js';
import { authorizationServerMetadata, createOAuth, protectedResourceMetadata } from './oauth.js';
import { createRelay } from './relay.js';
import { createSecurity } from './security.js';
import { createServers, trialPlanLimits } from './servers.js';
import { registerStats } from './stats.js';
import { createSync } from './sync.js';
import { createTokens } from './tokens.js';
import { clientIp, now, userAgent } from './util.js';

// `analytics`: an instance, or (h) => instance, for tests that check events. Every file captures
// through analytics.js's module-level capture(), which goes to the instance registered here.
// `serversProvider`, `planLimits` and `chargeServerHours`: stand-ins for tests (agent servers' provider,
// billing's plans and its charge for server hours past a plan's).
export function createApp({ dbFile, analytics, serversProvider, planLimits, chargeServerHours } = {}) {
  const h = helpers(openDb(dbFile));
  analytics = useAnalytics(typeof analytics === 'function' ? analytics(h) : analytics ?? createAnalytics({ h }));
  const limit = limiter();
  const sec = createSecurity(h);
  const auth = createAuth({ h, sec, limit });
  const google = createGoogle({ h, auth, limit });
  const tokens = createTokens({ h, sec });
  const device = createDevice({ h, sec, tokens, limit });
  const oauth = createOAuth({ h, sec, limit });
  const sync = createSync({ h, sec, tokens, limit });
  const relay = createRelay({ h, sec, tokens, limit, sync });
  const dictation = createDictation({ h, sec, tokens, limit });
  const billing = createBilling({ h, sec, limit });
  const ai = createAi({ h, sec, tokens, limit, billing });
  const hub = createHub({ h, sec, tokens, limit });
  // Agent servers follow the account's plan (billing.js); an account whose plan has none, listed in
  // SERVERS_ALLOW, gets servers.js's trial instead. Hours past a plan's are paid from prepaid credits.
  const trial = trialPlanLimits(h);
  const plans = (userId) => {
    const l = billing.planLimits(userId);
    return l.servers ? l : { ...trial(userId), prepaid_left_usd: l.prepaid_left_usd };
  };
  const servers = createServers({ h, sec, limit, handleOf: hub.handleOf, isAdmin: hub.isAdmin, provider: serversProvider, chargeHours: chargeServerHours ?? billing.chargeServerHours, planLimits: planLimits ?? plans });
  const mcp = createMcp({ h, sec, tokens, relay, limit, servers });

  const site = router();
  registerDashboard(site, { h, sec, auth, google, tokens, relay, dictation, device, oauth, limit, servers, billing });
  registerStats(site, { h });
  ai.register(site);
  billing.register(site);
  hub.register(site);
  servers.register(site);

  const OPEN_CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-expose-headers': 'mcp-session-id, www-authenticate',
    'access-control-max-age': '600',
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const p = url.pathname;
    const ip = clientIp(req);
    const ua = userAgent(req);

    if (p === '/healthz') return sendJson(res, 200, { ok: true });
    // Read-only git for the mod hub: beedazzle.app/mods/<handle>/<slug>.git (Caddy routes it here).
    if (hub.isGit(p)) return hub.git(req, res, p, ip);

    // ---- the website API ----
    if (p.startsWith('/api/')) {
      const m = site.match(req.method, p);
      if (!m) return sendJson(res, 404, { error: 'Not found.', code: 'not_found' });
      if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' });
      if (req.method !== 'GET') {
        auth.checkOrigin(req);
        if (!limit(`site:write:${ip}`, 300, 300_000)) return sendJson(res, 429, { error: 'Slow down.', code: 'rate_limited' });
      }
      const ctx = { req, res, url, ip, ua, params: m.params, body: req.method === 'GET' ? {} : await readParams(req), me: auth.fromRequest(req, ip, ua) };
      const out = await m.handler(ctx);
      return sendJson(res, 200, out ?? { ok: true }, ctx.setCookie ? { 'set-cookie': ctx.setCookie } : {});
    }

    // ---- everything below is api.beedazzle.app: no cookies, open CORS ----
    if (p.startsWith('/v1/ai/')) return ai.handle(req, res, url, ip, ua);
    // The agent-server gateway on AWS (signed with the runner secret, never a person's token).
    if (p.startsWith('/v1/servers/runner/')) return servers.handleRunner(req, res, url);
    if (p === '/v1/stripe/webhook') return billing.webhook(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, OPEN_CORS);
      return res.end();
    }
    for (const [k, v] of Object.entries(OPEN_CORS)) res.setHeader(k, v);

    if (p === '/mcp' || p === '/mcp/') return mcp.handle(req, res, ip, ua);
    if (p.startsWith('/v1/hub/')) return hub.handleApi(req, res, url, ip, ua);
    // Changes follow the account: each signed-in browser trades what changed (docs/API.md).
    if (p === '/v1/mods/sync' && req.method === 'POST') return sync.handle(req, res, ip, ua);
    if (p.startsWith('/.well-known/oauth-protected-resource')) return sendJson(res, 200, protectedResourceMetadata(), { 'cache-control': 'public, max-age=3600' });
    if (p.startsWith('/.well-known/oauth-authorization-server') || p.startsWith('/.well-known/openid-configuration')) {
      return sendJson(res, 200, authorizationServerMetadata(), { 'cache-control': 'public, max-age=3600' });
    }
    if (p === '/oauth/register' && req.method === 'POST') {
      const out = oauth.register(await readParams(req), ip);
      return sendJson(res, out.status, out.body);
    }
    if (p === '/oauth/authorize' && req.method === 'GET') return oauth.authorize(res, url.searchParams, ip);
    if (p === '/oauth/token' && req.method === 'POST') {
      const out = oauth.token(await readParams(req), ip, ua);
      return sendJson(res, out.status, out.body);
    }
    if (p === '/oauth/revoke' && req.method === 'POST') {
      const out = oauth.revoke(await readParams(req));
      return sendJson(res, out.status, out.body);
    }
    if (p === '/v1/device/start' && req.method === 'POST') return sendJson(res, 200, device.start(await readParams(req), ip, ua));
    if (p === '/v1/device/poll' && req.method === 'POST') return sendJson(res, 200, device.poll(await readParams(req), ip, ua));
    if (p === '/v1/dictation/ticket' && req.method === 'POST') {
      const out = dictation.ticket(req, await readParams(req), ip, ua);
      return sendJson(res, out.status, out.body, out.headers);
    }
    // Usage analytics (docs/ANALYTICS.md): the account a linked browser or the app's sign-in belongs to,
    // and whether it shares usage analytics, so the extension's and app's events join the website's.
    if (p === '/v1/me' && req.method === 'GET') {
      if (!limit(`me:${ip}`, 60, 60_000)) return sendJson(res, 429, { error: 'Slow down.', code: 'rate_limited' });
      const header = String(req.headers.authorization ?? '');
      const secret = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
      const who = /^bd_(browser|desktop)_/.test(secret) ? tokens.resolve(secret, ip, ua, 'me') : null;
      if (!who) return sendJson(res, 401, { error: 'Sign in again.', code: 'unauthorized' });
      const u = h.get('SELECT share_analytics FROM users WHERE id = ?', who.userId);
      return sendJson(res, 200, { user_id: who.userId, share_analytics: !!u?.share_analytics });
    }
    if (p === '/v1/dictation') return sendJson(res, 426, { error: 'Open /v1/dictation as a WebSocket.', code: 'upgrade_required' }, { upgrade: 'websocket' });
    if (p === '/' && req.method === 'GET') {
      return sendJson(res, 200, { name: 'BeeDazzle API', mcp: `${config.apiUrl}/mcp`, docs: `${config.webUrl}/dashboard/connect` });
    }
    return sendJson(res, 404, { error: 'Not found.', code: 'not_found' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message, code: e.code }, e.headers);
      console.error('[error]', req.method, req.url?.split('?')[0], e);
      sendJson(res, 500, { error: 'Something went wrong on our side.', code: 'server_error' });
    });
  });
  server.requestTimeout = 330_000; // wait_for_message can hold a request for up to 5 minutes
  server.headersTimeout = 30_000;
  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url, 'http://local').pathname;
    if (p === '/v1/browser') return relay.handleUpgrade(req, socket, head, clientIp(req), userAgent(req));
    if (p === '/v1/dictation') return dictation.handleUpgrade(req, socket, head, clientIp(req), userAgent(req));
    socket.destroy();
  });

  // Daily: snapshot the database and drop old audit rows.
  function maintain() {
    try {
      h.run('DELETE FROM events WHERE at < ?', now() - LIMITS.auditDays * 86_400_000);
      h.run('DELETE FROM oauth_tokens WHERE expires_at < ?', now() - 86_400_000);
      h.run('DELETE FROM oauth_requests WHERE expires_at < ?', now() - 86_400_000);
      h.run('DELETE FROM google_logins WHERE expires_at < ?', now());
      h.run('DELETE FROM dictation_usage WHERE day < ?', new Date(now() - 90 * 86_400_000).toISOString().slice(0, 10));
      ai.maintain();
      sync.maintain();
      servers.maintain();
      billing.maintain();
      if (!dbFile || dbFile === ':memory:') return;
      const dir = path.join(path.dirname(dbFile), '..', 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `beedazzle-${new Date().toISOString().slice(0, 10)}.db`);
      if (!fs.existsSync(file)) h.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      const old = fs.readdirSync(dir).filter((f) => f.startsWith('beedazzle-')).sort().slice(0, -config.backupKeep);
      for (const f of old) fs.rmSync(path.join(dir, f));
    } catch (e) {
      console.warn('[maintain]', e?.message);
    }
  }

  return { server, h, relay, dictation, maintain, analytics, servers };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dbFile = path.join(config.dataDir, 'beedazzle.db');
  const app = createApp({ dbFile });
  app.server.listen(config.port, config.bind, () => {
    console.log(`BeeDazzle API on http://${config.bind}:${config.port} (web ${config.webUrl}, api ${config.apiUrl}${config.resendKey ? '' : ', emails logged not sent'}${app.analytics.enabled ? '' : ', analytics off'})`);
  });
  app.maintain();
  setInterval(app.maintain, 6 * 3600_000).unref();
  app.servers.startTimers();
  // Send the queued analytics first (2 s at most), then close.
  const stop = async () => {
    await Promise.race([Promise.all([app.analytics.stop(), app.servers.close()]), new Promise((r) => setTimeout(r, 2000))]);
    app.server.close(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
