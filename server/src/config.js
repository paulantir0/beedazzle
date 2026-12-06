// Server configuration, from the environment. In production these live in /etc/tamperagent/env.
const env = process.env;
const dev = env.TA_DEV === '1';

export const config = {
  dev,
  port: Number(env.PORT || 8787),
  bind: env.BIND || '127.0.0.1',
  dataDir: env.DATA_DIR || (dev ? new URL('../data/', import.meta.url).pathname : '/opt/tamperagent/data'),
  webUrl: (env.WEB_URL || (dev ? 'http://localhost:5197' : 'https://beedazzle.app')).replace(/\/$/, ''),
  apiUrl: (env.API_URL || (dev ? 'http://127.0.0.1:8787' : 'https://api.beedazzle.app')).replace(/\/$/, ''),
  resendKey: env.RESEND_API_KEY || '',
  emailFrom: env.EMAIL_FROM || 'BeeDazzle <login@tamperagent.com>',
  alertFrom: env.ALERT_FROM || 'BeeDazzle security <security@tamperagent.com>',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : !dev,
  // Caddy overwrites this header with the real client address; nothing else is trusted.
  ipHeader: (env.IP_HEADER || 'x-real-ip').toLowerCase(),
  backupKeep: Number(env.BACKUP_KEEP || 14),
  // SIGNUPS=closed: only existing accounts can sign in (the site says "coming soon"). Unknown emails
  // get the same answer as known ones and no email, so the sign-in form doesn't reveal who has an account.
  signupsOpen: env.SIGNUPS !== 'closed',
  // Dictation for the desktop app: the server holds the Deepgram key and relays audio, so the key
  // never ships in the app. Unset key: /v1/dictation answers 503. DEEPGRAM_URL is for tests.
  deepgramKey: env.DEEPGRAM_API_KEY || '',
  deepgramUrl: env.DEEPGRAM_URL || 'wss://api.deepgram.com/v1/listen',
};

export const LIMITS = {
  sessionDays: 30,
  loginMinutes: 15,
  loginAttempts: 5,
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
};
