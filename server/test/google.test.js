// "Continue with Google" end to end: a real server, and a stand-in for Google's token endpoint that
// checks what Google would (client, secret, redirect URI, PKCE) and hands back an ID token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

const PORT = 18900 + Math.floor(Math.random() * 200);
const GOOGLE_PORT = PORT + 300;
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-test-secret-for-the-stand-in';
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';
process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
process.env.GOOGLE_CLIENT_SECRET = CLIENT_SECRET;
process.env.GOOGLE_AUTH_URL = `http://127.0.0.1:${GOOGLE_PORT}/auth`;
process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${GOOGLE_PORT}/token`;

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { config } = await import('../src/config.js');
const { safeNext } = await import('../src/google.js');

const WEB = 'http://localhost:5197';
const BASE = `http://127.0.0.1:${PORT}`;
const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));

// The stand-in for Google. `codes` maps a code to the ID token claims it stands for and the PKCE
// challenge from the authorize request it answers.
const codes = new Map();
const google = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const f = new URLSearchParams(raw);
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (f.get('client_id') !== CLIENT_ID || f.get('client_secret') !== CLIENT_SECRET) return send(401, { error: 'invalid_client' });
  const entry = codes.get(f.get('code'));
  codes.delete(f.get('code'));
  if (!entry || f.get('grant_type') !== 'authorization_code' || f.get('redirect_uri') !== `${WEB}/api/auth/google/callback`) return send(400, { error: 'invalid_grant' });
  const challenge = crypto.createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
  if (challenge !== entry.challenge) return send(400, { error: 'invalid_grant' });
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  send(200, { access_token: 'ya29.test', id_token: `${part({ alg: 'RS256' })}.${part(entry.claims)}.c2ln`, token_type: 'Bearer' });
});
await new Promise((r) => google.listen(GOOGLE_PORT, '127.0.0.1', r));

// A browser: a cookie jar (path-aware enough for /api/auth/google) and no automatic redirects.
function browser(ip = '198.51.100.20') {
  const jar = new Map();
  async function go(path, { method = 'GET', body } = {}) {
    const cookies = [...jar.values()].filter((c) => path.startsWith(c.path)).map((c) => `${c.name}=${c.value}`).join('; ');
    const res = await fetch(BASE + path, {
      method,
      redirect: 'manual',
      headers: { 'x-real-ip': ip, origin: WEB, 'content-type': 'application/json', ...(cookies ? { cookie: cookies } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';').map((s) => s.trim());
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      const path = attrs.find((a) => a.startsWith('Path='))?.slice(5) ?? '/';
      if (attrs.includes('Max-Age=0')) jar.delete(name);
      else jar.set(name, { name, value, path });
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, location: res.headers.get('location'), setCookie: res.headers.getSetCookie(), body: json };
  }
  return { go, jar };
}

// Click "Continue with Google": returns Google's URL as a URL object.
async function toGoogle(b, next) {
  const r = await b.go(`/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  assert.equal(r.status, 302);
  const url = new URL(r.location);
  assert.equal(`${url.origin}${url.pathname}`, process.env.GOOGLE_AUTH_URL);
  return url;
}

// Google's side: the person picks an account, and Google sends the browser back with a code.
function pick(googleUrl, claims = {}) {
  const p = googleUrl.searchParams;
  const code = `code-${crypto.randomUUID()}`;
  codes.set(code, {
    challenge: p.get('code_challenge'),
    claims: {
      iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub: '1234567890', email: 'pat@example.com',
      email_verified: true, nonce: p.get('nonce'), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
      ...claims,
    },
  });
  return `/api/auth/google/callback?${new URLSearchParams({ state: p.get('state'), code, scope: 'email openid' })}`;
}

test('the sign-in page is told Google is on', async () => {
  const r = await browser().go('/api/auth/providers');
  assert.deepEqual(r.body, { google: true });
});

test('a new Google account signs up, lands on next, and starts setup like an email signup', async () => {
  const b = browser();
  const g = await toGoogle(b, '/dashboard/ips?x=1');
  const p = g.searchParams;
  assert.equal(p.get('client_id'), CLIENT_ID);
  assert.equal(p.get('redirect_uri'), `${WEB}/api/auth/google/callback`);
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('scope'), 'openid email');
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.equal(p.get('prompt'), 'select_account');
  assert.ok(p.get('state').length >= 40 && p.get('nonce').length >= 30);
  const state = b.jar.get('bd_google');
  assert.equal(state.value, p.get('state'));
  assert.equal(state.path, '/api/auth/google');

  const back = await b.go(pick(g, { email: 'New.Person@Example.com' }));
  assert.equal(back.status, 302);
  assert.equal(back.location, `${WEB}/dashboard/ips?x=1`);
  assert.ok(back.setCookie.some((c) => c.startsWith('bd_session=') && c.includes('HttpOnly') && c.includes('SameSite=Lax')));
  assert.ok(!b.jar.has('bd_google'), 'the state cookie is cleared');

  const me = await b.go('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'new.person@example.com');
  const setup = await b.go('/api/setup');
  assert.equal(setup.body.done, false);
  assert.equal(setup.body.extension.linked, false);
  const events = await b.go('/api/activity?kind=auth');
  assert.equal(events.body.events[0].action, 'signin');
  assert.deepEqual(events.body.events[0].detail, { via: 'google' });
});

test('Google signs in to the account an email code already made, without a second account', async () => {
  const email = 'both@example.com';
  const viaEmail = browser('198.51.100.21');
  await viaEmail.go('/api/auth/start', { method: 'POST', body: { email } });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const first = await viaEmail.go('/api/auth/verify', { method: 'POST', body: { email, code } });
  assert.equal(first.status, 200);

  const b = browser('198.51.100.21');
  const back = await b.go(pick(await toGoogle(b), { email: 'Both@Example.com' }));
  assert.equal(back.location, `${WEB}/dashboard`);
  assert.equal((await b.go('/api/me')).body.user.id, first.body.user.id);
});

test('cancelling at Google goes back to the sign-in page with next kept', async () => {
  const b = browser();
  const g = await toGoogle(b, '/link?code=ABCD-EFGH');
  const back = await b.go(`/api/auth/google/callback?state=${g.searchParams.get('state')}&error=access_denied`);
  assert.equal(back.location, `${WEB}/signin?google=cancelled&next=%2Flink%3Fcode%3DABCD-EFGH`);
  assert.equal((await b.go('/api/me')).status, 401);
});

test('a state from another browser, a used state, or no state does not sign in', async () => {
  const mine = browser();
  const g = await toGoogle(mine);
  const theirs = browser('203.0.113.9');
  const forged = await theirs.go(pick(g));
  assert.equal(forged.location, `${WEB}/signin?google=failed`);
  assert.equal((await theirs.go('/api/me')).status, 401);
  // That attempt used the state up, so the right browser can't finish it either.
  const late = await mine.go(pick(g));
  assert.equal(late.location, `${WEB}/signin?google=failed`);
  assert.equal((await mine.go('/api/me')).status, 401);
  const none = await browser().go('/api/auth/google/callback?code=abc');
  assert.equal(none.location, `${WEB}/signin?google=failed`);
});

test('ID tokens with the wrong nonce, audience or issuer, or an expired one, are refused', async () => {
  for (const claims of [{ nonce: 'not-the-nonce-we-sent-xxxxxxxxxxxx' }, { aud: 'someone-else' }, { iss: 'https://evil.example' }, { exp: 1 }]) {
    const b = browser();
    const back = await b.go(pick(await toGoogle(b), claims));
    assert.equal(back.location, `${WEB}/signin?google=failed`, JSON.stringify(claims));
    assert.equal((await b.go('/api/me')).status, 401);
  }
});

test('a Google account whose email is not verified does not sign in', async () => {
  const b = browser();
  const back = await b.go(pick(await toGoogle(b), { email: 'unverified@example.com', email_verified: false }));
  assert.equal(back.location, `${WEB}/signin?google=unverified`);
  assert.equal((await b.go('/api/me')).status, 401);
});

test('with sign-ups closed, only existing accounts get in with Google', async () => {
  config.signupsOpen = false;
  try {
    const b = browser();
    const back = await b.go(pick(await toGoogle(b), { email: 'latecomer@example.com' }));
    assert.equal(back.location, `${WEB}/signin?google=closed`);
    const known = browser();
    const ok = await known.go(pick(await toGoogle(known), { email: 'both@example.com' }));
    assert.equal(ok.location, `${WEB}/dashboard`);
  } finally {
    config.signupsOpen = true;
  }
});

test('next stays on the website', () => {
  assert.equal(safeNext('/dashboard/ips'), '/dashboard/ips');
  assert.equal(safeNext('/oauth/consent?request=abc'), '/oauth/consent?request=abc');
  for (const bad of [null, '', 'https://evil.example/', '//evil.example', '/\\evil.example', '/signin?next=/x', '/api/me', '/\t/evil.example']) {
    assert.equal(safeNext(bad), '/dashboard', String(bad));
  }
});

test('with no client configured, the button stays hidden and the route sends people back', async () => {
  const saved = { ...config.google };
  config.google.clientSecret = '';
  try {
    const b = browser();
    assert.deepEqual((await b.go('/api/auth/providers')).body, { google: false });
    const r = await b.go('/api/auth/google');
    assert.equal(r.location, `${WEB}/signin?google=failed`);
  } finally {
    Object.assign(config.google, saved);
  }
});

test.after(() => {
  app.server.close();
  google.close();
  app.server.closeAllConnections?.();
  google.closeAllConnections?.();
});
