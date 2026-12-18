// Sign-in by email (a 6-digit code and a one-time link in the same email), dashboard sessions,
// and the CSRF check for cookie-authenticated requests. Google sign-in (google.js) ends in the same
// accountFor + openSession steps.
import crypto from 'node:crypto';
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { layout, sendEmail } from './email.js';
import { cookie, fail, parseCookies } from './http.js';
import { clip, newId, newSecret, now, sha256 } from './util.js';

// __Host-: browsers take it only from beedazzle.app itself, over HTTPS, so a page on a subdomain (people's
// servers live under run.beedazzle.app) can't set one and sign a visitor into another account. Plain HTTP
// in development can't have the prefix.
export const SESSION_COOKIE = config.cookieSecure ? '__Host-bd_session' : 'bd_session';
const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function createAuth({ h, sec, limit }) {
  const normalizeEmail = (email) => {
    const e = String(email ?? '').trim().toLowerCase();
    if (e.length > 254 || !EMAIL_RE.test(e)) fail(400, 'bad_email', 'That doesn\'t look like an email address.');
    return e;
  };

  async function start({ email, ip, ua }) {
    email = normalizeEmail(email);
    if (!limit(`signin:ip:${ip}`, 20, 15 * 60_000) || !limit(`signin:email:${email}`, 5, 15 * 60_000) || !limit('signin:all', 500, 15 * 60_000)) {
      fail(429, 'rate_limited', 'Too many sign-in emails. Wait a few minutes and try again.');
    }
    const user = h.get('SELECT id FROM users WHERE email = ?', email);
    if (!user && !config.signupsOpen) return { ok: true };
    const id = newId('lgn');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const link = newSecret('lnk');
    const t = now();
    h.run('DELETE FROM login_codes WHERE expires_at < ?', t - 86_400_000);
    h.run('INSERT INTO login_codes (id, email, code_hash, link_hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, email, sha256(`${id}:${code}`), sha256(link), t, t + LIMITS.loginMinutes * 60_000, ip);
    const url = `${config.webUrl}/signin?token=${encodeURIComponent(link)}`;
    if (user) sec.record(user.id, { action: 'code_sent', ip, actor: { type: 'web' }, ua });
    await sendEmail({
      to: email,
      subject: `Your BeeDazzle code: ${code}`,
      text: `Your BeeDazzle sign-in code is ${code}\n\nOr open this link: ${url}\n\nIt expires in ${LIMITS.loginMinutes} minutes. Requested from ${ip}. If you didn't ask for it, ignore this email.`,
      html: layout([
        { text: 'Your BeeDazzle sign-in code:' },
        { code },
        { link: url, label: 'Or sign in with this link' },
        { muted: `It expires in ${LIMITS.loginMinutes} minutes. Requested from ${ip}. If you didn't ask for it, ignore this email.` },
      ]),
    });
    return { ok: true };
  }

  function verify({ email, code, token, ip, ua }) {
    if (!limit(`verify:ip:${ip}`, 30, 15 * 60_000)) fail(429, 'rate_limited', 'Too many attempts. Wait a few minutes.');
    const t = now();
    let row;
    if (token) {
      row = h.get('SELECT * FROM login_codes WHERE link_hash = ?', sha256(String(token).slice(0, 128)));
      if (!row || row.used_at || row.expires_at < t) fail(400, 'expired', 'This link has expired or was already used.');
    } else {
      email = normalizeEmail(email);
      code = String(code ?? '').replace(/\D/g, '');
      row = h.get('SELECT * FROM login_codes WHERE email = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1', email, t);
      if (!row) fail(400, 'expired', 'That code has expired. Ask for a new one.');
      if (row.attempts >= LIMITS.loginAttempts) fail(400, 'expired', 'Too many wrong codes. Ask for a new one.');
      h.run('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
      if (sha256(`${row.id}:${code}`) !== row.code_hash) {
        const u = h.get('SELECT id FROM users WHERE email = ?', email);
        if (u) sec.record(u.id, { action: 'signin_failed', ip, actor: { type: 'web' }, ok: false, ua });
        fail(400, 'invalid_code', 'That code isn\'t right.');
      }
    }
    // Consume atomically, so a code or link can only ever be used once.
    const used = h.run('UPDATE login_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', t, row.id);
    if (!used.changes) fail(400, 'expired', 'This code was already used.');

    const user = accountFor(row.email);
    if (!user) fail(400, 'expired', 'This code has expired. Ask for a new one.');
    return openSession(user, { ip, ua, via: token ? 'link' : 'code' });
  }

  // The account for an email address its owner has just proved: the existing one, or a new one while
  // sign-ups are open (null when they're closed). A new account starts empty; the dashboard's setup
  // checklist takes it from there.
  function accountFor(email) {
    const user = h.get('SELECT * FROM users WHERE email = ?', email);
    if (user) return user;
    if (!config.signupsOpen) return null;
    const id = newId('usr');
    h.run('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)', id, email, now());
    return h.get('SELECT * FROM users WHERE id = ?', id);
  }

  // A new dashboard session for a signed-in user: the row, the audit event and the cookie.
  function openSession(user, { ip, ua, via }) {
    const t = now();
    const first = !user.last_signin_at;
    h.run('UPDATE users SET last_signin_at = ? WHERE id = ?', t, user.id);
    const secret = newSecret('ses');
    const sessionId = newId('ses');
    h.run('INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      sessionId, user.id, sha256(secret), t, t, t + LIMITS.sessionDays * 86_400_000, ip, clip(ua, 300));
    const actor = { type: 'web', id: sessionId, name: 'dashboard' };
    sec.record(user.id, { action: 'signin', ip, actor, detail: { via }, ua });
    sec.seen(user.id, ip, actor, 'signin', ua);
    // For analytics, an account's first sign-in is its sign-up.
    if (first) capture(user.id, 'signed_up', { method: via }, { set: { email: user.email }, setOnce: { signed_up_at: new Date(user.created_at).toISOString() } });
    capture(user.id, 'signed_in', { method: via }, { set: { email: user.email, last_sign_in_method: via } });
    return {
      user: publicUser(h.get('SELECT * FROM users WHERE id = ?', user.id)),
      setCookie: cookie(SESSION_COOKIE, secret, { maxAge: LIMITS.sessionDays * 86400, secure: config.cookieSecure }),
    };
  }

  // The signed-in user for a cookie request, or null. Touches last_seen at most once a minute.
  function fromRequest(req, ip, ua) {
    const secret = parseCookies(req)[SESSION_COOKIE];
    if (!secret || secret.length > 128) return null;
    const s = h.get('SELECT * FROM sessions WHERE token_hash = ?', sha256(secret));
    const t = now();
    if (!s || s.revoked_at || s.expires_at < t) return null;
    const user = h.get('SELECT * FROM users WHERE id = ?', s.user_id);
    if (!user) return null;
    if (t - s.last_seen_at > 60_000 || s.ip !== ip) {
      h.run('UPDATE sessions SET last_seen_at = ?, ip = ? WHERE id = ?', t, ip, s.id);
    }
    sec.seen(user.id, ip, { type: 'web', id: s.id, name: 'dashboard' }, 'dashboard', ua);
    return { user, session: s };
  }

  // Cookie requests that change something must come from the website itself.
  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return; // non-browser clients; SameSite=Lax already keeps cookies off cross-site posts
    const allowed = [config.webUrl, ...(config.dev ? ['http://localhost:5197', 'http://127.0.0.1:5197'] : [])];
    if (!allowed.includes(origin)) fail(403, 'bad_origin', 'Request blocked: wrong origin.');
  }

  const clearCookie = cookie(SESSION_COOKIE, '', { maxAge: 0, secure: config.cookieSecure });

  return { start, verify, accountFor, openSession, fromRequest, checkOrigin, clearCookie, normalizeEmail };
}

export const publicUser = (u) => ({ id: u.id, email: u.email, created_at: u.created_at });
