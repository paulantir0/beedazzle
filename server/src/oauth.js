// OAuth 2.1 authorization server for MCP connectors (Claude.ai, ChatGPT and others): metadata,
// dynamic client registration, authorization code + PKCE (S256 only), refresh token rotation with
// reuse detection. Consent happens on the website (beedazzle.app/oauth/consent).
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { fail, sendJson, sendRedirect } from './http.js';
import { ALL_SCOPES, SCOPES, cleanScopes } from './tokens.js';
import { clip, newId, newSecret, now, pkceMatches, sha256 } from './util.js';

const ISSUER = () => config.apiUrl;
const RESOURCE = () => `${config.apiUrl}/mcp`;

export function protectedResourceMetadata() {
  return {
    resource: RESOURCE(),
    authorization_servers: [ISSUER()],
    scopes_supported: ALL_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'BeeDazzle',
    resource_documentation: `${config.webUrl}/dashboard/connect`,
  };
}

export function authorizationServerMetadata() {
  const base = ISSUER();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ALL_SCOPES,
    service_documentation: `${config.webUrl}/dashboard/connect`,
  };
}

const oauthError = (res, status, error, description) => sendJson(res, status, { error, error_description: description });

function validRedirect(uri) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === 'https:') return true;
    // Local clients (CLIs, desktop apps) may use loopback over http.
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

export function createOAuth({ h, sec, limit }) {
  function register(params, ip) {
    if (!limit(`oauth:register:${ip}`, 20, 3600_000)) fail(429, 'rate_limited', 'Too many client registrations.');
    const uris = Array.isArray(params.redirect_uris) ? params.redirect_uris.map(String).slice(0, 10) : [];
    if (!uris.length || !uris.every(validRedirect)) {
      return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris must be https (or http on localhost).' } };
    }
    // Every client is registered as a public client with PKCE, whatever it asks for (RFC 7591 lets
    // the server decide); clients that send a secret anyway have it ignored.
    const id = newId('cli');
    const name = clip(String(params.client_name ?? '').trim(), 80) || new URL(uris[0]).hostname;
    h.run('INSERT INTO oauth_clients (id, name, redirect_uris, created_at, created_ip) VALUES (?, ?, ?, ?, ?)', id, name, JSON.stringify(uris), now(), ip);
    return {
      status: 201,
      body: {
        client_id: id, client_name: name, client_id_issued_at: Math.floor(now() / 1000), redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
      },
    };
  }

  // GET /oauth/authorize: validate, remember the request, and send the user to the consent page.
  function authorize(res, q, ip) {
    if (!limit(`oauth:authorize:${ip}`, 60, 600_000)) return oauthError(res, 429, 'slow_down', 'Too many requests.');
    const client = q.get('client_id') && h.get('SELECT * FROM oauth_clients WHERE id = ?', q.get('client_id'));
    const redirect = q.get('redirect_uri');
    if (!client) return oauthError(res, 400, 'invalid_client', 'Unknown client_id.');
    const uris = JSON.parse(client.redirect_uris);
    const redirectUri = redirect ?? (uris.length === 1 ? uris[0] : null);
    if (!redirectUri || !uris.includes(redirectUri)) return oauthError(res, 400, 'invalid_request', 'redirect_uri is not registered for this client.');
    const back = (error, description) => {
      const u = new URL(redirectUri);
      u.searchParams.set('error', error);
      if (description) u.searchParams.set('error_description', description);
      if (q.get('state')) u.searchParams.set('state', q.get('state'));
      u.searchParams.set('iss', ISSUER());
      sendRedirect(res, u.toString());
    };
    if (q.get('response_type') !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported.');
    if (!q.get('code_challenge') || q.get('code_challenge_method') !== 'S256') return back('invalid_request', 'PKCE with S256 is required.');
    const resource = q.get('resource');
    if (resource && resource.replace(/\/$/, '') !== RESOURCE() && resource.replace(/\/$/, '') !== config.apiUrl) {
      return back('invalid_target', 'Unknown resource.');
    }
    const scopes = q.get('scope') ? cleanScopes(q.get('scope')) : ALL_SCOPES;
    const id = newId('oar');
    const t = now();
    h.run(`INSERT INTO oauth_requests (id, client_id, redirect_uri, state, code_challenge, scopes, resource, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, client.id, redirectUri, clip(q.get('state'), 500), clip(q.get('code_challenge'), 128),
      JSON.stringify(scopes.length ? scopes : ALL_SCOPES), resource, t, t + LIMITS.oauthRequestMinutes * 60_000);
    sendRedirect(res, `${config.webUrl}/oauth/consent?request=${id}`);
  }

  const pendingRequest = (id) => {
    const r = h.get(`SELECT r.*, c.name AS client_name FROM oauth_requests r JOIN oauth_clients c ON c.id = r.client_id WHERE r.id = ?`, id);
    if (!r || r.done_at || r.expires_at < now()) fail(404, 'expired', 'This authorization request has expired. Start again from your app.');
    return r;
  };

  function describeRequest(id) {
    const r = pendingRequest(id);
    return {
      id: r.id,
      client: { id: r.client_id, name: r.client_name, redirect_host: new URL(r.redirect_uri).host },
      scopes: JSON.parse(r.scopes).map((s) => ({ id: s, label: SCOPES[s] })),
    };
  }

  function decide(user, id, approve, ip, ua) {
    const r = pendingRequest(id);
    h.run('UPDATE oauth_requests SET done_at = ? WHERE id = ?', now(), id);
    const u = new URL(r.redirect_uri);
    if (r.state) u.searchParams.set('state', r.state);
    u.searchParams.set('iss', ISSUER());
    const actor = { type: 'web', name: 'dashboard' };
    if (!approve) {
      sec.record(user.id, { action: 'oauth_denied', ip, actor, target: r.client_name, ua });
      u.searchParams.set('error', 'access_denied');
      return { redirect: u.toString() };
    }
    const code = newSecret('bd_code');
    h.run(`INSERT INTO oauth_codes (code_hash, request_id, client_id, user_id, redirect_uri, code_challenge, scopes, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, sha256(code), r.id, r.client_id, user.id, r.redirect_uri, r.code_challenge, r.scopes, now() + 120_000);
    sec.record(user.id, { action: 'oauth_authorized', ip, actor, target: r.client_name, detail: { scopes: JSON.parse(r.scopes) }, ua });
    capture(user.id, 'connector_authorized', { client: clip(r.client_name, 60) });
    u.searchParams.set('code', code);
    return { redirect: u.toString() };
  }

  function issue(grantId) {
    const t = now();
    const access = newSecret('bd_oauth');
    const refresh = newSecret('bd_refresh');
    h.run('INSERT INTO oauth_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', sha256(access), grantId, 'access', t, t + LIMITS.oauthAccessSeconds * 1000);
    h.run('INSERT INTO oauth_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', sha256(refresh), grantId, 'refresh', t, t + LIMITS.oauthRefreshDays * 86_400_000);
    const g = h.get('SELECT scopes FROM oauth_grants WHERE id = ?', grantId);
    return { access_token: access, token_type: 'Bearer', expires_in: LIMITS.oauthAccessSeconds, refresh_token: refresh, scope: JSON.parse(g.scopes).join(' ') };
  }

  // POST /oauth/token
  function token(params, ip, ua) {
    if (!limit(`oauth:token:${ip}`, 120, 600_000)) return { status: 429, body: { error: 'slow_down' } };
    const t = now();
    if (params.grant_type === 'authorization_code') {
      const row = h.get('SELECT * FROM oauth_codes WHERE code_hash = ?', sha256(String(params.code ?? '')));
      if (!row || row.used_at || row.expires_at < t) return { status: 400, body: { error: 'invalid_grant', error_description: 'Code is invalid or expired.' } };
      h.run('UPDATE oauth_codes SET used_at = ? WHERE code_hash = ?', t, row.code_hash);
      if (params.client_id && params.client_id !== row.client_id) return { status: 400, body: { error: 'invalid_grant', error_description: 'Code was issued to another client.' } };
      if (params.redirect_uri && params.redirect_uri !== row.redirect_uri) return { status: 400, body: { error: 'invalid_grant', error_description: 'redirect_uri mismatch.' } };
      if (!pkceMatches(params.code_verifier, row.code_challenge)) return { status: 400, body: { error: 'invalid_grant', error_description: 'PKCE verification failed.' } };
      const client = h.get('SELECT name FROM oauth_clients WHERE id = ?', row.client_id);
      const grantId = newId('grt');
      h.run('INSERT INTO oauth_grants (id, user_id, client_id, client_name, scopes, created_at, created_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
        grantId, row.user_id, row.client_id, client?.name ?? 'Connector', row.scopes, t, ip);
      sec.seen(row.user_id, ip, { type: 'oauth', id: grantId, name: client?.name }, 'oauth_token', ua);
      return { status: 200, body: issue(grantId) };
    }
    if (params.grant_type === 'refresh_token') {
      const row = h.get(`SELECT t.*, g.user_id, g.client_id, g.client_name, g.revoked_at AS grant_revoked FROM oauth_tokens t
                         JOIN oauth_grants g ON g.id = t.grant_id WHERE t.token_hash = ? AND t.kind = 'refresh'`, sha256(String(params.refresh_token ?? '')));
      if (!row || row.grant_revoked || row.expires_at < t) return { status: 400, body: { error: 'invalid_grant', error_description: 'Refresh token is invalid.' } };
      if (params.client_id && params.client_id !== row.client_id) return { status: 400, body: { error: 'invalid_grant' } };
      if (row.used_at || row.revoked_at) {
        // A refresh token used twice means it leaked: shut the whole grant down and tell the owner.
        h.run('UPDATE oauth_grants SET revoked_at = ? WHERE id = ?', t, row.grant_id);
        h.run('UPDATE oauth_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL', t, row.grant_id);
        const actor = { type: 'oauth', id: row.grant_id, name: row.client_name };
        sec.record(row.user_id, { action: 'refresh_reuse', ip, actor, ok: false, ua });
        const user = h.get('SELECT * FROM users WHERE id = ?', row.user_id);
        sec.alert(user, `BeeDazzle revoked "${row.client_name}": its token was reused`, [
          { text: `A refresh token for the connector "${row.client_name}" was used a second time, from ${ip}. That usually means it was copied, so the connector's access has been revoked.` },
          { text: 'Reconnect the connector from its app if this was you.' },
          { link: `${config.webUrl}/dashboard/security`, label: 'Review security' },
        ], 'token_reused').catch(() => {});
        return { status: 400, body: { error: 'invalid_grant', error_description: 'Refresh token reuse detected; access revoked.' } };
      }
      h.run('UPDATE oauth_tokens SET used_at = ?, revoked_at = ? WHERE token_hash = ?', t, t, row.token_hash);
      sec.seen(row.user_id, ip, { type: 'oauth', id: row.grant_id, name: row.client_name }, 'oauth_refresh', ua);
      return { status: 200, body: issue(row.grant_id) };
    }
    return { status: 400, body: { error: 'unsupported_grant_type' } };
  }

  // POST /oauth/revoke (RFC 7009): revoking any token of a grant ends the grant.
  function revoke(params) {
    const row = h.get('SELECT grant_id FROM oauth_tokens WHERE token_hash = ?', sha256(String(params.token ?? '')));
    if (row) {
      const t = now();
      h.run('UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', t, row.grant_id);
      h.run('UPDATE oauth_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL', t, row.grant_id);
    }
    return { status: 200, body: {} };
  }

  return { register, authorize, describeRequest, decide, token, revoke };
}
