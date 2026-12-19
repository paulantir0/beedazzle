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
  // 6: the mod hub (hub.js). Public handles; repos whose versions are full snapshots of their files
  // (JSON path -> text), like commits; suggestions (pull requests) with comments; stars, installs,
  // reports, screenshots, drafts handed over from the extension or the app, and installs the website
  // queued for the BeeDazzle app. Credit is kept as handle snapshots so history reads the same later.
  `
  ALTER TABLE users ADD COLUMN handle TEXT;
  ALTER TABLE users ADD COLUMN handle_changed_at INTEGER;
  CREATE UNIQUE INDEX users_handle ON users(handle);

  CREATE TABLE hub_repos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('site', 'app')),
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    license TEXT NOT NULL DEFAULT 'MIT',
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
    matches TEXT NOT NULL DEFAULT '[]',
    sites TEXT NOT NULL DEFAULT '[]',
    app TEXT,
    app_name TEXT,
    runs_code INTEGER NOT NULL DEFAULT 0,
    head INTEGER NOT NULL DEFAULT 0,
    head_sha TEXT NOT NULL DEFAULT '',
    stars INTEGER NOT NULL DEFAULT 0,
    installs INTEGER NOT NULL DEFAULT 0,
    remixes INTEGER NOT NULL DEFAULT 0,
    open_suggestions INTEGER NOT NULL DEFAULT 0,
    remixed_from TEXT,
    remixed_label TEXT,
    source_id TEXT,
    screenshot TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    removed_at INTEGER,
    removed_reason TEXT,
    UNIQUE (user_id, slug)
  );
  CREATE INDEX hub_repos_list ON hub_repos(visibility, kind, updated_at);

  CREATE TABLE hub_versions (
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    n INTEGER NOT NULL,
    message TEXT NOT NULL,
    files TEXT NOT NULL,
    sha TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    author_id TEXT,
    author_handle TEXT NOT NULL,
    committer_handle TEXT NOT NULL,
    suggestion INTEGER,
    changed TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (repo_id, n)
  );

  CREATE TABLE hub_suggestions (
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    n INTEGER NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    author_handle TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    base INTEGER NOT NULL,
    files TEXT NOT NULL,
    changed TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'closed')),
    accepted_version INTEGER,
    comments INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (repo_id, n)
  );

  CREATE TABLE hub_comments (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    suggestion INTEGER NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    author_handle TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX hub_comments_suggestion ON hub_comments(repo_id, suggestion, created_at);

  CREATE TABLE hub_stars (
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (repo_id, user_id)
  );

  CREATE TABLE hub_installs (
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (repo_id, user_id)
  );

  CREATE TABLE hub_media (
    sha TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE hub_reports (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reporter_handle TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolution TEXT
  );

  CREATE TABLE hub_drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    ip TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    repo_id TEXT,
    version INTEGER,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE hub_queue (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    repo_id TEXT NOT NULL REFERENCES hub_repos(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    sha TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    done_at INTEGER,
    installed INTEGER
  );
  CREATE INDEX hub_queue_user ON hub_queue(user_id, created_at);

  -- Where a synced mod came from, when it was installed from the hub: { repo_id, handle, slug, version }.
  ALTER TABLE mods ADD COLUMN source TEXT;
  `,
  // 7: BeeDazzle AI chat history (ai-chats.js): the text of each chat that went through BeeDazzle AI
  // (credits or a key saved on the dashboard), kept until its owner deletes it or the account. `head`
  // hashes the system prompt and the first message, `chain` each message of the last request over the
  // ones before it: that is how requests are grouped into chats. Messages are JSON in the kept form
  // (text, tool calls and answers; no pictures), at most LIMITS.aiChatBytes. Ledger rows point at
  // their chat, and keep their counts when it is deleted.
  `
  CREATE TABLE ai_chats (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT,
    head TEXT NOT NULL,
    chain TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    title TEXT NOT NULL,
    site TEXT,
    models TEXT NOT NULL,
    via TEXT NOT NULL CHECK (via IN ('credits', 'own_key', 'both')),
    messages TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    trimmed INTEGER NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_micros INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL DEFAULT 1,
    error TEXT
  );
  CREATE INDEX ai_chats_user ON ai_chats(user_id, updated_at DESC, id DESC);
  CREATE INDEX ai_chats_head ON ai_chats(user_id, head, updated_at DESC);
  CREATE UNIQUE INDEX ai_chats_client ON ai_chats(user_id, client_id) WHERE client_id IS NOT NULL;

  ALTER TABLE ai_usage ADD COLUMN chat_id TEXT REFERENCES ai_chats(id) ON DELETE SET NULL;
  CREATE INDEX ai_usage_chat ON ai_usage(chat_id);
  `,
  // 8: agent servers (servers.js). A server's row stays after it's deleted (state 'deleted') so its
  // running time still counts; its SSH keys (public halves only); each stretch of running time, for
  // the server hours a plan includes; each server's history; reports of abuse; and accounts barred
  // from servers by the admin.
  `
  CREATE TABLE servers (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('keep', 'ephemeral')),
    size TEXT NOT NULL,
    state TEXT NOT NULL,
    host TEXT,
    port INTEGER,
    service TEXT,
    created_by TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    stopped_at INTEGER,
    last_active_at INTEGER,
    expires_at INTEGER,
    stop_reason TEXT,
    error TEXT,
    taken_down_at INTEGER,
    taken_down_reason TEXT,
    deleted_at INTEGER
  );
  CREATE INDEX servers_user ON servers(user_id, deleted_at);
  CREATE INDEX servers_state ON servers(state);
  CREATE UNIQUE INDEX servers_name ON servers(user_id, name) WHERE deleted_at IS NULL;
  CREATE UNIQUE INDEX servers_host ON servers(host) WHERE host IS NOT NULL;

  CREATE TABLE server_keys (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    public_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
  );
  CREATE INDEX server_keys_server ON server_keys(server_id, revoked_at);

  CREATE TABLE server_runs (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    size TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    stopped_at INTEGER,
    woke_by TEXT,
    stop_reason TEXT
  );
  CREATE INDEX server_runs_user ON server_runs(user_id, started_at);
  CREATE INDEX server_runs_open ON server_runs(server_id, stopped_at);

  CREATE TABLE server_events (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT '{}',
    detail TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX server_events_server ON server_events(server_id, at);

  CREATE TABLE server_reports (
    id TEXT PRIMARY KEY,
    server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
    url TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolution TEXT
  );

  ALTER TABLE users ADD COLUMN servers_blocked_at INTEGER;
  `,
  // 9: paid plans (billing.js, wallet.js). One Stripe customer per account; subscriptions as Stripe last
  // described them; prepaid credits as a running balance (ledger rows expire) with each pack bought;
  // invoices; agent-server hours paid from prepaid credits; and the webhook events already handled.
  // Each AI request now records which credits paid it: the part held for the free credits while it
  // runs, what the free, monthly and prepaid credits paid, and what it cost the person (Bedrock's
  // price, marked up on monthly and prepaid credits). Requests from before were all free credits or
  // own keys.
  `
  CREATE TABLE billing_customers (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE billing_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    price_id TEXT NOT NULL,
    status TEXT NOT NULL,
    period_start INTEGER,
    period_end INTEGER,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX billing_subscriptions_user ON billing_subscriptions(user_id, status);

  CREATE TABLE billing_wallets (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    prepaid_micros INTEGER NOT NULL DEFAULT 0,
    bought_micros INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE billing_credits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    pack TEXT,
    paid_cents INTEGER NOT NULL,
    credit_micros INTEGER NOT NULL,
    refunded_micros INTEGER NOT NULL DEFAULT 0,
    disputed_micros INTEGER NOT NULL DEFAULT 0,
    session_id TEXT NOT NULL UNIQUE,
    payment_intent TEXT
  );
  CREATE INDEX billing_credits_user ON billing_credits(user_id, at DESC);
  CREATE INDEX billing_credits_payment ON billing_credits(payment_intent);

  CREATE TABLE billing_invoices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    number TEXT,
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    url TEXT,
    subscription_id TEXT
  );
  CREATE INDEX billing_invoices_user ON billing_invoices(user_id, at DESC);

  -- Other things paid from prepaid credits: agent-server hours past a plan's included ones. The ref
  -- (set by the caller) makes a retried charge a no-op.
  CREATE TABLE billing_charges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    quantity REAL NOT NULL,
    micros INTEGER NOT NULL,
    ref TEXT UNIQUE
  );
  CREATE INDEX billing_charges_user ON billing_charges(user_id, at);

  CREATE TABLE stripe_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    at INTEGER NOT NULL,
    outcome TEXT NOT NULL
  );
  CREATE INDEX stripe_events_at ON stripe_events(at);

  ALTER TABLE ai_usage ADD COLUMN hold_free_micros INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE ai_usage ADD COLUMN paid_free_micros INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE ai_usage ADD COLUMN paid_monthly_micros INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE ai_usage ADD COLUMN paid_prepaid_micros INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE ai_usage ADD COLUMN charged_micros INTEGER NOT NULL DEFAULT 0;
  UPDATE ai_usage SET charged_micros = cost_micros, paid_free_micros = CASE WHEN via = 'credits' THEN cost_micros ELSE 0 END;
  UPDATE ai_usage SET hold_free_micros = reserved_micros WHERE settled_at IS NULL AND via = 'credits';
  `,
  // 10: changes sync between an account's browsers (sync.js). `mods_rev` counts every save and delete on
  // the account, and each change carries the count it was saved at; a deleted change leaves a marker, so
  // a browser that was off deletes its copy instead of bringing it back. `featured` is the key of a
  // change that comes with the extension.
  `
  ALTER TABLE users ADD COLUMN mods_rev INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE mods ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE mods ADD COLUMN featured TEXT;
  CREATE TABLE mods_deleted (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    browser_id TEXT,
    deleted_at INTEGER NOT NULL,
    rev INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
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
