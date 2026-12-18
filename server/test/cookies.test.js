// In production the sign-in cookies have the __Host- prefix: agents' servers are pages on a subdomain of
// beedazzle.app, and only this prefix keeps a subdomain from setting a cookie the site would read.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const PORT = 19400 + Math.floor(Math.random() * 200);
process.env.BD_DEV = '1';
process.env.COOKIE_SECURE = 'true';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'GOCSPX-test-secret-for-the-stand-in';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const headers = { 'content-type': 'application/json', 'x-real-ip': '198.51.100.30', origin: 'http://localhost:5197' };

// What a browser demands of a __Host- cookie: Secure, Path=/ and no Domain.
function hostOnly(line) {
  assert.match(line, /^__Host-/);
  assert.match(line, /; Secure/);
  assert.match(line, /; Path=\/;/);
  assert.doesNotMatch(line, /Domain=/i);
}

test('the session cookie can only come from the site itself, and the old name no longer signs anyone in', async () => {
  const email = 'host-cookie@example.com';
  await fetch(`${BASE}/api/auth/start`, { method: 'POST', headers, body: JSON.stringify({ email }) });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const r = await fetch(`${BASE}/api/auth/verify`, { method: 'POST', headers, body: JSON.stringify({ email, code }) });
  const line = r.headers.get('set-cookie');
  hostOnly(line);
  const [name, value] = line.split(';')[0].split('=');
  assert.equal(name, '__Host-bd_session');
  assert.equal((await fetch(`${BASE}/api/me`, { headers: { ...headers, cookie: `__Host-bd_session=${value}` } })).status, 200);
  assert.equal((await fetch(`${BASE}/api/me`, { headers: { ...headers, cookie: `bd_session=${value}` } })).status, 401);
  const out = await fetch(`${BASE}/api/auth/signout`, { method: 'POST', headers: { ...headers, cookie: `__Host-bd_session=${value}` } });
  hostOnly(out.headers.get('set-cookie'));
});

test('the Google sign-in state cookie can only come from the site itself', async () => {
  const r = await fetch(`${BASE}/api/auth/google`, { redirect: 'manual', headers });
  assert.equal(r.status, 302);
  hostOnly(r.headers.get('set-cookie'));
});

test.after(() => {
  app.server.close();
  app.server.closeAllConnections?.();
});
