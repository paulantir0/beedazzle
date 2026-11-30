// Agent tokens (ta_agent_), browser tokens (ta_browser_) and OAuth access tokens (ta_oauth_):
// creating, resolving a bearer token to its owner, and revoking.
import { config, LIMITS } from './config.js';
import { fail } from './http.js';
import { clip, newId, newSecret, now, sha256 } from './util.js';

export const SCOPES = {
  read: 'Read pages and tabs, take screenshots, chat',
  act: 'Click, type, navigate, open and close tabs',
  mods: 'Save, change and delete mods',
  code: 'Run JavaScript and raw DevTools commands',
  network: 'Read network and console logs',
  sensitive: 'Read cookies',
};
export const ALL_SCOPES = Object.keys(SCOPES);

export function cleanScopes(scopes) {
  if (scopes == null) return ALL_SCOPES;
  const list = (Array.isArray(scopes) ? scopes : String(scopes).split(/[\s,]+/)).filter((s) => ALL_SCOPES.includes(s));
  return [...new Set(list)];
}

export function setupSnippets(secret) {
  const url = `${config.apiUrl}/mcp`;
  return {
    generic_url: url,
    claude_code: `claude mcp add --scope user --transport http tamperagent ${url} --header "Authorization: Bearer ${secret}"`,
    codex: `# ~/.codex/config.toml\n[mcp_servers.tamperagent]\nurl = "${url}"\nbearer_token_env_var = "TAMPERAGENT_TOKEN"\n\n# then, in your shell profile:\nexport TAMPERAGENT_TOKEN="${secret}"`,
    gemini: `// ~/.gemini/settings.json\n{\n  "mcpServers": {\n    "tamperagent": {\n      "httpUrl": "${url}",\n      "headers": { "Authorization": "Bearer ${secret}" }\n    }\n  }\n}`,
    cursor: `// ~/.cursor/mcp.json\n{\n  "mcpServers": {\n    "tamperagent": {\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${secret}" }\n    }\n  }\n}`,
    agent_prompt: agentPrompt(url, secret),
  };
}

// One prompt the user pastes into any agent: it configures itself, then checks the connection.
function agentPrompt(url, secret) {
  const header = `"Authorization": "Bearer ${secret}"`;
  return [
    'Set up TamperAgent on this machine. It lets you read, operate and change the websites I have open in Chrome, through my TamperAgent extension.',
    '',
    '1. Add the "tamperagent" MCP server so it loads in every session. Keep every existing setting.',
    `   - Claude Code: run\n     claude mcp add --scope user --transport http tamperagent ${url} --header "Authorization: Bearer ${secret}"`,
    `   - Codex: add to ~/.codex/config.toml\n     [mcp_servers.tamperagent]\n     url = "${url}"\n     bearer_token_env_var = "TAMPERAGENT_TOKEN"\n     and add this line to my shell profile (~/.zshrc or ~/.bashrc): export TAMPERAGENT_TOKEN="${secret}"`,
    `   - Gemini CLI: in ~/.gemini/settings.json, under "mcpServers", add "tamperagent": { "httpUrl": "${url}", "headers": { ${header} }, "trust": true }`,
    `   - Cursor: in ~/.cursor/mcp.json, under "mcpServers", add "tamperagent": { "url": "${url}", "headers": { ${header} } }`,
    `   - Any other agent: it is a Streamable HTTP MCP server at ${url} with the header Authorization: Bearer ${secret}`,
    '   The token is a secret. Don\'t repeat it back to me or commit it anywhere.',
    '',
    '2. Install the TamperAgent launcher, so what I type in the TamperAgent menu or side panel gets answered even when no agent session is open. It is one file that starts an agent on this machine in the background for each message, with only TamperAgent\'s tools.',
    `   - Download it: mkdir -p ~/.tamperagent && curl -fsSLo ~/.tamperagent/tamperagent-launcher.mjs ${config.webUrl}/download/tamperagent-launcher.mjs`,
    '   - Put the token in ~/.tamperagent/token, alone on one line, and make the file private: chmod 600 ~/.tamperagent/token',
    '   - Make it start at login and restart if it stops. Run it with the absolute path to node (version 18 or later) and a PATH that includes the folders of node and of your own command-line tool:\n     macOS: a LaunchAgent at ~/Library/LaunchAgents/com.tamperagent.launcher.plist with RunAtLoad and KeepAlive, loaded with launchctl\n     Linux: a systemd user service at ~/.config/systemd/user/tamperagent-launcher.service with Restart=always, then systemctl --user enable --now tamperagent-launcher',
    '   - The command: node ~/.tamperagent/tamperagent-launcher.mjs --agent X, where X is claude, codex, cursor or gemini: you, if your command-line tool is installed here, otherwise one that is.',
    '   - Check that its log says it answers my messages. On Windows, or without Node 18 or later, skip this step and tell me why.',
    '',
    '3. Tell me to restart this session so the tamperagent tools load.',
    '',
    `4. After the restart, call the tamperagent status tool and tell me what it says. If no browser is ready, walk me through ${config.webUrl}/dashboard/setup.`,
  ].join('\n');
}

export function createTokens({ h, sec }) {
  function create(userId, { kind, name, scopes, ip, ua }) {
    const count = h.get('SELECT COUNT(*) AS n FROM tokens WHERE user_id = ? AND revoked_at IS NULL', userId).n;
    if (count >= LIMITS.maxTokensPerUser) fail(400, 'too_many_tokens', 'You have too many active tokens. Revoke some first.');
    const secret = newSecret(kind === 'browser' ? 'ta_browser' : 'ta_agent');
    const id = newId(kind === 'browser' ? 'brw' : 'tok');
    const clean = kind === 'browser' ? [] : cleanScopes(scopes);
    if (kind === 'agent' && !clean.length) fail(400, 'no_scopes', 'Pick at least one permission.');
    name = clip(String(name ?? '').trim(), 60) || (kind === 'browser' ? 'Chrome' : 'Agent');
    h.run(`INSERT INTO tokens (id, user_id, kind, name, prefix, token_hash, scopes, user_agent, created_at, created_ip)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, userId, kind, name, secret.slice(0, kind === 'browser' ? 15 : 13),
      sha256(secret), JSON.stringify(clean), clip(ua, 300), now(), ip);
    return { id, secret, name, scopes: clean };
  }

  // Resolve a bearer token to { userId, actor, scopes } or null. Updates last-used (at most once a
  // minute, or whenever the address changes) and runs new-address tracking.
  function resolve(secret, ip, ua, action) {
    if (typeof secret !== 'string' || secret.length > 200) return null;
    const t = now();
    if (secret.startsWith('ta_agent_') || secret.startsWith('ta_browser_')) {
      const row = h.get('SELECT * FROM tokens WHERE token_hash = ?', sha256(secret));
      if (!row || row.revoked_at) return null;
      if (!row.last_used_at || t - row.last_used_at > 60_000 || row.last_ip !== ip) {
        h.run('UPDATE tokens SET last_used_at = ?, last_ip = ? WHERE id = ?', t, ip, row.id);
      }
      const actor = { type: row.kind, id: row.id, name: row.name };
      sec.seen(row.user_id, ip, actor, action, ua);
      return { userId: row.user_id, actor, scopes: JSON.parse(row.scopes), tokenId: row.id, kind: row.kind };
    }
    if (secret.startsWith('ta_oauth_')) {
      const tok = h.get(`SELECT t.*, g.user_id, g.scopes, g.client_name, g.revoked_at AS grant_revoked, g.last_ip AS grant_ip, g.last_used_at AS grant_used
                         FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.token_hash = ? AND t.kind = 'access'`, sha256(secret));
      if (!tok || tok.revoked_at || tok.grant_revoked || tok.expires_at < t) return null;
      if (!tok.grant_used || t - tok.grant_used > 60_000 || tok.grant_ip !== ip) {
        h.run('UPDATE oauth_grants SET last_used_at = ?, last_ip = ? WHERE id = ?', t, ip, tok.grant_id);
      }
      const actor = { type: 'oauth', id: tok.grant_id, name: tok.client_name };
      sec.seen(tok.user_id, ip, actor, action, ua);
      return { userId: tok.user_id, actor, scopes: JSON.parse(tok.scopes), grantId: tok.grant_id, kind: 'oauth' };
    }
    return null;
  }

  function list(userId) {
    const agents = h.all(`SELECT id, name, prefix, scopes, created_at, last_used_at, last_ip FROM tokens
                          WHERE user_id = ? AND kind = 'agent' AND revoked_at IS NULL ORDER BY created_at DESC`, userId)
      .map((r) => ({ ...r, kind: 'agent', client: null, scopes: JSON.parse(r.scopes), expires_at: null }));
    const grants = h.all(`SELECT id, client_name, scopes, created_at, last_used_at, last_ip FROM oauth_grants
                          WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`, userId)
      .map((g) => ({ id: g.id, name: g.client_name, prefix: 'oauth', kind: 'oauth', client: g.client_name, scopes: JSON.parse(g.scopes),
        created_at: g.created_at, last_used_at: g.last_used_at, last_ip: g.last_ip, expires_at: null }));
    return [...agents, ...grants];
  }

  function revoke(userId, id) {
    const t = now();
    if (id.startsWith('grt_')) {
      const g = h.get('SELECT * FROM oauth_grants WHERE id = ? AND user_id = ? AND revoked_at IS NULL', id, userId);
      if (!g) fail(404, 'not_found', 'No such token.');
      h.run('UPDATE oauth_grants SET revoked_at = ? WHERE id = ?', t, id);
      h.run('UPDATE oauth_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL', t, id);
      return { id, name: g.client_name, kind: 'oauth' };
    }
    const row = h.get('SELECT * FROM tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL', id, userId);
    if (!row) fail(404, 'not_found', 'No such token.');
    h.run('UPDATE tokens SET revoked_at = ? WHERE id = ?', t, id);
    return { id, name: row.name, kind: row.kind };
  }

  function revokeAll(userId) {
    const t = now();
    const a = h.run("UPDATE tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", t, userId).changes;
    const g = h.run('UPDATE oauth_grants SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', t, userId).changes;
    h.run(`UPDATE oauth_tokens SET revoked_at = ? WHERE revoked_at IS NULL AND grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?)`, t, userId);
    return a + g;
  }

  return { create, resolve, list, revoke, revokeAll };
}
