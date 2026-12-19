// Server configuration, from the environment. In production these live in /etc/beedazzle/env.
const env = process.env;
const dev = env.BD_DEV === '1';

export const config = {
  dev,
  port: Number(env.PORT || 8787),
  bind: env.BIND || '127.0.0.1',
  dataDir: env.DATA_DIR || (dev ? new URL('../data/', import.meta.url).pathname : '/opt/beedazzle/data'),
  trafficReader: env.BD_TRAFFIC_READER_SHA256 || '',
  trafficFile: dev ? (env.BD_TRAFFIC_FILE || new URL('../data/traffic.json', import.meta.url)) : '/opt/beedazzle/traffic/report.json',
  webUrl: (env.WEB_URL || (dev ? 'http://localhost:5197' : 'https://beedazzle.app')).replace(/\/$/, ''),
  apiUrl: (env.API_URL || (dev ? 'http://127.0.0.1:8787' : 'https://api.beedazzle.app')).replace(/\/$/, ''),
  resendKey: env.RESEND_API_KEY || '',
  emailFrom: env.EMAIL_FROM || 'BeeDazzle <login@beedazzle.app>',
  alertFrom: env.ALERT_FROM || 'BeeDazzle security <security@beedazzle.app>',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : !dev,
  // Caddy overwrites this header with the real client address; nothing else is trusted.
  ipHeader: (env.IP_HEADER || 'x-real-ip').toLowerCase(),
  backupKeep: Number(env.BACKUP_KEEP || 14),
  // SIGNUPS=closed: only existing accounts can sign in (the site says "coming soon"). Unknown emails
  // get the same answer as known ones and no email, so the sign-in form doesn't reveal who has an account.
  signupsOpen: env.SIGNUPS !== 'closed',
  // "Continue with Google" (google.js): on once both are set. The client is "BeeDazzle web sign-in" in
  // Google Cloud project beedazzle-516920; ops/google/setup-google-signin.sh puts it on the server.
  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    // Only development and tests may point these at a stand-in for Google.
    authUrl: (dev && env.GOOGLE_AUTH_URL) || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: (dev && env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token',
  },
  // Dictation (dictation.js): the server holds the Deepgram key and relays audio, so the key never
  // ships in the app or the extension. Unset key: /v1/dictation answers 503. DEEPGRAM_URL is for tests.
  deepgramKey: env.DEEPGRAM_API_KEY || '',
  deepgramUrl: env.DEEPGRAM_URL || 'wss://api.deepgram.com/v1/listen',
  // Product analytics (analytics.js): POSTHOG_KEY is the PostHog project's public, write-only token,
  // set in /etc/beedazzle/env. Unset: nothing is sent.
  posthog: {
    key: env.POSTHOG_KEY || '',
    host: (env.POSTHOG_HOST || 'https://us.i.posthog.com').replace(/\/$/, ''),
  },
  // BeeDazzle AI (ai.js): Claude and OpenAI models on Amazon Bedrock, paid by BeeDazzle's AWS account,
  // with free credits for the first accounts that use it, and people's own Anthropic/OpenAI keys sealed
  // under AI_KEYS_SECRET (32 random bytes, base64). Without the AWS keys /v1/ai answers 503 (own keys
  // still work); without AI_KEYS_SECRET own keys can't be added.
  ai: {
    accessKeyId: env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY || '',
    sessionToken: env.AWS_SESSION_TOKEN || '',
    region: env.AWS_REGION || 'us-east-1',
    keysSecret: env.AI_KEYS_SECRET || '',
    freeCreditUsd: Number(env.FREE_CREDIT_USD || 10),
    freeCreditAccounts: Number(env.FREE_CREDIT_ACCOUNTS || 100),
    // All accounts' free-credit spending in one UTC day; past it requests wait for tomorrow.
    dailyLimitUsd: Number(env.AI_DAILY_LIMIT_USD || 150),
    // Only development and tests may point these at stand-ins.
    bedrockUrl: (dev && env.BEDROCK_URL) || '',
    anthropicUrl: ((dev && env.ANTHROPIC_URL) || 'https://api.anthropic.com').replace(/\/$/, ''),
    openaiUrl: ((dev && env.OPENAI_URL) || 'https://api.openai.com').replace(/\/$/, ''),
  },
  // Agent servers (servers.js, docs/AGENT-SERVERS.md): off unless SERVERS_PROVIDER is "docker" (this
  // machine's Docker: development, tests) or "aws" (the gateway on AWS, ops/servers/README.md). Even
  // then only accounts whose plan includes servers get them.
  servers: {
    provider: env.SERVERS_PROVIDER || '',
    paused: env.SERVERS_PAUSED === '1', // stops every running server and starts none: the kill switch
    domain: (env.SERVERS_DOMAIN || (dev ? 'localhost' : 'run.beedazzle.app')).toLowerCase(),
    urlPort: env.SERVERS_URL_PORT || '', // only for development: the edge's port on this machine
    ssh: { host: env.SERVERS_SSH_HOST || (dev ? '127.0.0.1' : 'ssh.run.beedazzle.app'), port: Number(env.SERVERS_SSH_PORT || 22), user: env.SERVERS_SSH_USER || 'bd' },
    runnerUrl: env.SERVERS_RUNNER_URL || '',
    runnerSecret: env.SERVERS_RUNNER_SECRET || '',
    idleMinutes: Number(env.SERVERS_IDLE_MINUTES || 15), // a kept server stops after this long unused
    ephemeralIdleMinutes: Number(env.SERVERS_EPHEMERAL_IDLE_MINUTES || 30), // a temporary one is deleted
    ephemeralHours: Number(env.SERVERS_EPHEMERAL_HOURS || 24), // the longest a temporary server lives
    maxRunning: Number(env.SERVERS_MAX_RUNNING || 50), // all accounts' servers running at once
    // Until billing's plans decide: these accounts (ids or emails, comma-separated) get a small trial.
    allow: (env.SERVERS_ALLOW || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    docker: {
      prefix: env.SERVERS_DOCKER_PREFIX || 'bd-',
      stateDir: env.SERVERS_STATE_DIR || '',
      edgePort: Number(env.SERVERS_EDGE_PORT || 8899),
      runtime: env.SERVERS_DOCKER_RUNTIME || 'auto', // runsc (gVisor) when Docker has it
      sshdPort: Number(env.SERVERS_LOCAL_SSHD_PORT || 0), // >0: run a local sshd for server_ssh keys
    },
  },
};

export const LIMITS = {
  sessionDays: 30,
  loginMinutes: 15,
  loginAttempts: 5,
  googleMinutes: 10,
  deviceMinutes: 15,
  oauthAccessSeconds: 3600,
  oauthRefreshDays: 30,
  oauthRequestMinutes: 10,
  maxTokensPerUser: 50,
  maxBodyBytes: 2 * 1024 * 1024,
  toolTimeoutMs: 45000,
  auditDays: 180,
  // Dictation (GET /v1/dictation). Time used is the larger of the stream's wall-clock time and
  // the audio duration Deepgram reports, counted against the UTC day the stream started.
  dictationStreamsPerUser: 1,
  dictationStreamMinutes: 10,
  dictationDailyMinutes: 120,
  dictationIdleSeconds: 15, // closed after this long without an audio frame or a KeepAlive
  dictationMaxFrameBytes: 128 * 1024, // one binary frame; MediaRecorder opus chunks are a few KB
  dictationBytesPerSecond: 64 * 1024, // average audio rate allowed, after a 10 s allowance; opus speech is 3-16 KB/s
  dictationStartsPerTenMinutes: 120, // new streams per token and per address
  // BeeDazzle AI (ai.js), per account: new requests a minute and requests open at once.
  aiRequestsPerMinute: 30,
  aiOpenRequests: 3,
  aiMaxBodyBytes: 8 * 1024 * 1024, // as much as Caddy lets through to the API (ops/deploy/Caddyfile)
  aiMinOutputTokens: 4096, // near the end of the credits a request may be given fewer output tokens, never fewer than this
  aiKeysPerHour: 10, // own keys added (each is checked with the provider)
  aiUsageDays: 400, // how long the ledger keeps each request
  // Syncing changes between browsers (sync.js), in characters of CSS and JavaScript.
  syncMods: 1000, // changes an account keeps
  syncModBytes: 1_000_000, // one change
  syncAccountBytes: 30_000_000, // all of an account's
  syncReplyBytes: 4_000_000, // one answer; the browser asks again for the rest
  syncMaxBodyBytes: 7 * 1024 * 1024, // one request (Caddy lets 8 MB through)
  syncDeletedDays: 400, // how long a deleted change is remembered
  aiChatBytes: 1_000_000, // the most text kept of one chat (ai-chats.js trims the oldest tool answers first)
  // Agent servers (servers.js), per server unless it says otherwise.
  serverExecSeconds: 300, // the longest one server_exec runs
  serverOutputBytes: 100_000, // each of stdout and stderr, then cut
  serverFileBytes: 1024 * 1024, // one server_write_file
  serverKeys: 10, // SSH keys at once; a new one past this replaces the oldest
  serverCallsPerMinute: 120, // server tools per account
  serverUsageDays: 400, // how long running times are kept
};
