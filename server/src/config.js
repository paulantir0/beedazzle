// Server configuration, from the environment. In production these live in /etc/tamperagent/env.
const env = process.env;
const dev = env.TA_DEV === '1';

export const config = {
  dev,
  port: Number(env.PORT || 8787),
  bind: env.BIND || '127.0.0.1',
  dataDir: env.DATA_DIR || (dev ? new URL('../data/', import.meta.url).pathname : '/opt/tamperagent/data'),
  webUrl: (env.WEB_URL || (dev ? 'http://localhost:5197' : 'https://tamperagent.com')).replace(/\/$/, ''),
  apiUrl: (env.API_URL || (dev ? 'http://127.0.0.1:8787' : 'https://api.tamperagent.com')).replace(/\/$/, ''),
  resendKey: env.RESEND_API_KEY || '',
  emailFrom: env.EMAIL_FROM || 'TamperAgent <login@tamperagent.com>',
  alertFrom: env.ALERT_FROM || 'TamperAgent security <security@tamperagent.com>',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : !dev,
  // Caddy overwrites this header with the real client address; nothing else is trusted.
  ipHeader: (env.IP_HEADER || 'x-real-ip').toLowerCase(),
  backupKeep: Number(env.BACKUP_KEEP || 14),
  // SIGNUPS=closed: only existing accounts can sign in (the site says "coming soon"). Unknown emails
  // get the same answer as known ones and no email, so the sign-in form doesn't reveal who has an account.
  signupsOpen: env.SIGNUPS !== 'closed',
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
};
