// SQLite through node:sqlite (built into Node, no native add-ons). WAL mode, foreign keys on.
// Migrations are numbered and run once each, in order.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const MIGRATIONS = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_signin_at INTEGER,
    alert_new_ip INTEGER NOT NULL DEFAULT 1,
    alert_new_browser INTEGER NOT NULL DEFAULT 1
  );

  -- One row per sign-in email: a 6-digit code and a link token, both stored hashed.
  CREATE TABLE login_codes (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    link_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used_at INTEGER,
    ip TEXT
  );
  CREATE INDEX login_codes_email ON login_codes(email, created_at);

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT,
    revoked_at INTEGER
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- Agent tokens (bd_agent_) and browser tokens (bd_browser_).
  CREATE TABLE tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('agent', 'browser')),
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT '[]',
    user_agent TEXT,
    created_at INTEGER NOT NULL,
    created_ip TEXT,
    last_used_at INTEGER,
    last_ip TEXT,
    revoked_at INTEGER
  );
  CREATE INDEX tokens_user ON tokens(user_id, kind);

  -- Browser linking (device flow).
  CREATE TABLE device_codes (
    id TEXT PRIMARY KEY,
    device_hash TEXT NOT NULL UNIQUE,
    user_code TEXT NOT NULL UNIQUE,
    browser_name TEXT NOT NULL,
    ip TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT
  );

  -- OAuth 2.1 for connectors (public clients, PKCE).
  CREATE TABLE oauth_clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    created_ip TEXT
  );
  CREATE TABLE oauth_requests (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    state TEXT,
    code_challenge TEXT NOT NULL,
    scopes TEXT NOT NULL,
    resource TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    done_at INTEGER
  );
  CREATE TABLE oauth_codes (
    code_hash TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  -- One grant per authorized connector; access and refresh tokens hang off it.
  CREATE TABLE oauth_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL,
    client_name TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    created_ip TEXT,
    last_used_at INTEGER,
    last_ip TEXT,
    revoked_at INTEGER
  );
  CREATE TABLE oauth_tokens (
    token_hash TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    revoked_at INTEGER
  );
  CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);

  -- Mods, synced from linked browsers.
  CREATE TABLE mods (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    browser_id TEXT,
    domain TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    matches TEXT NOT NULL,
    css TEXT NOT NULL DEFAULT '',
    js TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  -- Everything that happened, with who and from where.
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    action TEXT NOT NULL,
    ip TEXT,
    actor_type TEXT NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    target TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    ok INTEGER NOT NULL DEFAULT 1,
    user_agent TEXT
  );
  CREATE INDEX events_user_at ON events(user_id, at DESC);

  -- Every address an account has been used from, keyed per IPv4 address or IPv6 /64.
  CREATE TABLE known_ips (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ip_key TEXT NOT NULL,
    ip TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    actors TEXT NOT NULL DEFAULT '[]',
    last_action TEXT,
    trusted INTEGER NOT NULL DEFAULT 0,
    alerted_at INTEGER,
    PRIMARY KEY (user_id, ip_key)
  );
  `,
  `
  -- "Continue with Google": one row per trip to Google's account picker, found by the hashed state and
  -- deleted when Google sends the browser back. The PKCE verifier and nonce stay here, never in the browser.
  CREATE TABLE google_logins (
    state_hash TEXT PRIMARY KEY,
    verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    next TEXT NOT NULL,
    ip TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,
  // 3: desktop tokens (bd_desktop_: the BeeDazzle app on a computer, or the extension's panel; dictation
  // only), which client a link code is for, and dictation time used per UTC day. SQLite can't change a
  // CHECK, so tokens is rebuilt; nothing references it.
  `
  CREATE TABLE tokens_new (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('agent', 'browser', 'desktop')),
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT '[]',
    user_agent TEXT,
    created_at INTEGER NOT NULL,
    created_ip TEXT,
    last_used_at INTEGER,
    last_ip TEXT,
    revoked_at INTEGER
  );
  INSERT INTO tokens_new (id, user_id, kind, name, prefix, token_hash, scopes, user_agent, created_at, created_ip, last_used_at, last_ip, revoked_at)
    SELECT id, user_id, kind, name, prefix, token_hash, scopes, user_agent, created_at, created_ip, last_used_at, last_ip, revoked_at FROM tokens;
  DROP TABLE tokens;
  ALTER TABLE tokens_new RENAME TO tokens;
  CREATE INDEX tokens_user ON tokens(user_id, kind);

  ALTER TABLE device_codes ADD COLUMN client TEXT NOT NULL DEFAULT 'browser';

  CREATE TABLE dictation_usage (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    seconds REAL NOT NULL DEFAULT 0,
    streams INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  );
  `,
  // 4: "Share usage analytics" in Settings. 0 stops the server's PostHog events and the website's
  // tracking for this account.
  `
  ALTER TABLE users ADD COLUMN share_analytics INTEGER NOT NULL DEFAULT 1;
  `,
  // 5: BeeDazzle AI (ai.js). The ledger has one row per request: held (reserved_micros, settled_at
  // NULL) while it runs, then settled with its token counts and cost. Free-credit grants are numbered
  // and outlive their account (user_id goes NULL, the email's hash stays), so the first N grants stay
  // N and deleting an account doesn't hand its email a second grant. Own keys are sealed (ai-keys.js).
  `
  CREATE TABLE ai_usage (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    model TEXT NOT NULL,
    via TEXT NOT NULL CHECK (via IN ('credits', 'own_key')),
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    cost_micros INTEGER NOT NULL DEFAULT 0,
    reserved_micros INTEGER NOT NULL DEFAULT 0,
    settled_at INTEGER,
    ok INTEGER NOT NULL DEFAULT 0,
    ms INTEGER,
    error TEXT
  );
  CREATE INDEX ai_usage_user_at ON ai_usage(user_id, at DESC);
  CREATE INDEX ai_usage_at ON ai_usage(at);

  CREATE TABLE ai_grants (
    id TEXT PRIMARY KEY,
    n INTEGER NOT NULL UNIQUE,
    user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    email_hash TEXT NOT NULL UNIQUE,
    micros INTEGER NOT NULL,
    used_micros INTEGER NOT NULL DEFAULT 0,
    granted_at INTEGER NOT NULL
  );

  CREATE TABLE ai_keys (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai')),
    sealed TEXT NOT NULL,
    last4 TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, provider)
  );
  `,
];

export function openDb(file = path.join(config.dataDir, 'beedazzle.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS migrations (n INTEGER PRIMARY KEY, at INTEGER NOT NULL)');
  const done = new Set(db.prepare('SELECT n FROM migrations').all().map((r) => r.n));
  MIGRATIONS.forEach((sql, i) => {
    if (done.has(i + 1)) return;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO migrations (n, at) VALUES (?, ?)').run(i + 1, Date.now());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  });
  return db;
}

// Small helpers so call sites stay short. Statements are cached per SQL string.
export function helpers(db) {
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    return s;
  };
  return {
    db,
    get: (sql, ...args) => stmt(sql).get(...args),
    all: (sql, ...args) => stmt(sql).all(...args),
    run: (sql, ...args) => stmt(sql).run(...args),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
