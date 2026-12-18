// "Continue with Google": OpenID Connect's authorization code flow with PKCE, run by this server, so no
// Google token ever reaches the browser.
//   GET /api/auth/google?next=…   stores a one-time state (PKCE verifier, nonce, next), puts the state in a
//                                 short cookie for this browser, and sends it to Google's account picker.
//   GET /api/auth/google/callback Google sends the browser back here. The state must match this browser's
//                                 cookie; the code is traded for an ID token, whose verified email signs
//                                 in that account, or creates it while sign-ups are open (the same
//                                 accountFor + openSession as an email code), then on to `next`.
// Anything that goes wrong lands on /signin?google=<reason> with the same `next`.
import crypto from 'node:crypto';
import { config, LIMITS } from './config.js';
import { cookie, parseCookies, sendRedirect } from './http.js';
import { now, randomString, safeEqual, sha256 } from './util.js';

// __Host- (which needs the path /), for the same reason as auth.js's SESSION_COOKIE.
const STATE_COOKIE = config.cookieSecure ? '__Host-bd_google' : 'bd_google';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export const googleEnabled = () => Boolean(config.google.clientId && config.google.clientSecret);
const redirectUri = () => `${config.webUrl}/api/auth/google/callback`;

// Where to land afterwards: a path on the website, never the sign-in page or the API. The website
// cleans `next` the same way before it builds the link (web/src/lib/next.ts).
export function safeNext(raw) {
  const fallback = '/dashboard';
  if (typeof raw !== 'string' || raw.length > 1000 || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  let url;
  try {
    url = new URL(raw, config.webUrl);
  } catch {
    return fallback;
  }
  if (url.origin !== new URL(config.webUrl).origin || /^\/(signin|api)(\/|$)/.test(url.pathname)) return fallback;
  return url.pathname + url.search + url.hash;
}

// The ID token comes straight from Google's token endpoint over TLS, so its claims are checked but its
// signature isn't (OpenID Connect Core 1.0, section 3.1.3.7).
function claimsOf(idToken, nonce) {
  const parts = String(idToken).split('.');
  if (parts.length !== 3) throw new Error('malformed ID token');
  const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  const aud = Array.isArray(c?.aud) ? c.aud : [c?.aud];
  if (!ISSUERS.has(c?.iss)) throw new Error('ID token from the wrong issuer');
  if (!aud.includes(config.google.clientId) || (aud.length > 1 && c.azp !== config.google.clientId)) throw new Error('ID token for another client');
  if (typeof c.exp !== 'number' || c.exp * 1000 < now() - 60_000) throw new Error('expired ID token');
  if (typeof c.nonce !== 'string' || !safeEqual(c.nonce, nonce)) throw new Error('ID token with the wrong nonce');
  if (typeof c.sub !== 'string' || !c.sub) throw new Error('ID token without a subject');
  return c;
}

export function createGoogle({ h, auth, limit }) {
  const stateCookie = (value, maxAge) => cookie(STATE_COOKIE, value, { maxAge, secure: config.cookieSecure });

  function toSignin(res, reason, next, setCookie) {
    const q = new URLSearchParams({ google: reason });
    if (next !== '/dashboard') q.set('next', next);
    sendRedirect(res, `${config.webUrl}/signin?${q}`, setCookie ? { 'set-cookie': setCookie } : {});
  }

  function start({ res, url, ip }) {
    const next = safeNext(url.searchParams.get('next'));
    if (!googleEnabled()) return toSignin(res, 'failed', next);
    if (!limit(`google:ip:${ip}`, 30, 15 * 60_000) || !limit('google:all', 1000, 15 * 60_000)) return toSignin(res, 'rate_limited', next);
    const state = randomString(43);
    const verifier = randomString(64);
    const nonce = randomString(32);
    const t = now();
    h.run('DELETE FROM google_logins WHERE expires_at < ?', t);
    h.run('INSERT INTO google_logins (state_hash, verifier, nonce, next, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      sha256(state), verifier, nonce, next, ip, t, t + LIMITS.googleMinutes * 60_000);
    const q = new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      // People with several Google accounts pick one every time instead of being signed in silently.
      prompt: 'select_account',
    });
    sendRedirect(res, `${config.google.authUrl}?${q}`, { 'set-cookie': stateCookie(state, LIMITS.googleMinutes * 60) });
  }

  async function callback({ req, res, url, ip, ua }) {
    const q = url.searchParams;
    const state = q.get('state') ?? '';
    const mine = parseCookies(req)[STATE_COOKIE] ?? '';
    const row = state && state.length <= 128 ? h.get('SELECT * FROM google_logins WHERE state_hash = ?', sha256(state)) : null;
    if (row) h.run('DELETE FROM google_logins WHERE state_hash = ?', row.state_hash); // one use, whatever happens next
    const next = row?.next ?? '/dashboard';
    const clear = stateCookie('', 0);
    const giveUp = (reason, why) => {
      if (why) console.warn(`[google] sign-in stopped: ${why}`);
      toSignin(res, reason, next, clear);
    };

    // Only the browser that went to Google may come back with its answer, so nobody can sign someone
    // else's browser in to their own account.
    if (!row || row.expires_at < now() || !mine || !safeEqual(mine, state)) return giveUp('failed');
    const error = q.get('error');
    if (error) return giveUp(error === 'access_denied' ? 'cancelled' : 'failed', error === 'access_denied' ? '' : `Google answered ${error.slice(0, 60)}`);
    const code = q.get('code');
    if (!code || !googleEnabled()) return giveUp('failed');

    let claims;
    try {
      const r = await fetch(config.google.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          code,
          client_id: config.google.clientId,
          client_secret: config.google.clientSecret,
          redirect_uri: redirectUri(),
          grant_type: 'authorization_code',
          code_verifier: row.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || typeof body.id_token !== 'string') throw new Error(`token endpoint answered ${r.status} ${String(body.error ?? '').slice(0, 60)}`);
      claims = claimsOf(body.id_token, row.nonce);
    } catch (e) {
      return giveUp('failed', e?.message ?? 'token exchange failed');
    }

    if (claims.email_verified !== true && claims.email_verified !== 'true') return giveUp('unverified');
    let email;
    try {
      email = auth.normalizeEmail(claims.email);
    } catch {
      return giveUp('unverified');
    }
    const user = auth.accountFor(email);
    if (!user) return giveUp('closed');
    const out = auth.openSession(user, { ip, ua, via: 'google' });
    sendRedirect(res, `${config.webUrl}${next}`, { 'set-cookie': [out.setCookie, clear] });
  }

  return { start, callback };
}
