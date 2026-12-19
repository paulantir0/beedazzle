// The sync endpoint by itself: who may use it, and extensions from before it (0.11 and older), which send
// their whole list over the relay. Browsers keeping the same changes: ../../test/sync.test.mjs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 18200 + Math.floor(Math.random() * 300);
Object.assign(process.env, { BD_DEV: '1', POSTHOG_KEY: '', API_URL: `http://127.0.0.1:${PORT}`, WEB_URL: 'http://localhost:5197' });
const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
after(() => { app.server.close(); app.server.closeAllConnections(); });

let cookie = '';
async function web(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost:5197', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return res.json();
}
await web('POST', '/api/auth/start', { email: 'owner@example.com' });
await web('POST', '/api/auth/verify', { email: 'owner@example.com', code: /code is (\d{6})/.exec(sentForTests.at(-1).text)[1] });
const post = (path, body, token) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
async function link(body) {
  const d = (await post('/v1/device/start', body)).body;
  await web('POST', '/api/device/approve', { user_code: d.user_code });
  return (await post('/v1/device/poll', { device_code: d.device_code })).body.token;
}
const panel = await link({ client: 'desktop', name: 'Panel' });
const change = (id, updatedAt, more = {}) => ({ id, name: id, description: '', matches: ['https://example.com/*'], css: 'a{}', js: '', enabled: true, createdAt: 1, updatedAt, ...more });
const sync = async (body, token = panel) => (await post('/v1/mods/sync', body, token)).body;
const ids = async () => (await sync({ have: {} })).mods.map((m) => m.id).sort();

test('only the extension’s own sign-ins can sync', async () => {
  const agent = (await web('POST', '/api/tokens', { name: 'Agent' })).secret;
  for (const token of [undefined, agent, 'bd_desktop_nope', 'bd_browser_nope']) assert.equal((await post('/v1/mods/sync', { have: {} }, token)).status, 401);
  assert.equal((await post('/v1/mods/sync', { have: {} }, panel)).status, 200);
});

test('odd input is refused or ignored, never stored', async () => {
  const r = await sync({ have: {}, put: [null, 'x', change('bad id!', 5), change('mod-a', 5, { matches: [] }), change('mod-ok', 5, { featuredKey: '../x', source: { repo_id: 'nope' } })], deleted: { 'no such': 5, 'mod-none': { at: 'x' } } });
  assert.deepEqual([r.skipped.map((s) => s.reason), r.mods.map((m) => m.id)], [['invalid', 'invalid', 'invalid', 'invalid'], ['mod-ok']]);
  assert.deepEqual([r.mods[0].featuredKey, r.mods[0].source], [undefined, undefined]);
  await sync({ rev: r.rev, have: {}, deleted: { 'mod-ok': { at: 9, base: 5 } } });
  assert.deepEqual(await ids(), []);
});

test('a hub mod keeps everything about where it came from; the website shows its address and version', async () => {
  const source = { repo_id: 'rep_AAAAAAAAAAAAAAAA', handle: 'maya', slug: 'calm', version: 2, sha: 'f'.repeat(64), url: 'https://beedazzle.app/mods/maya/calm', edited: true, removed: 'Spam' };
  const r = await sync({ have: {}, put: [change('hub-rep_AAAAAAAAAAAAAAAA', 5, { source: { ...source, extra: 1 } })] });
  assert.deepEqual(r.mods[0].source, source);
  assert.deepEqual((await web('GET', '/api/sites')).sites[0].mods[0].source, { repo_id: source.repo_id, handle: 'maya', slug: 'calm', version: 2 });
  await sync({ have: {}, deleted: { 'hub-rep_AAAAAAAAAAAAAAAA': { base: 5, at: 6 } } });
});

test('an older extension still sends its changes, and can’t undo what newer ones did', async () => {
  const token = await link({ browser_name: 'Old Chrome' });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/v1/browser`);
  const ready = new Promise((r) => ws.on('message', (d) => JSON.parse(d).type === 'ready' && r()));
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'hello', token, version: '0.11.1' }));
  await ready;
  const send = async (...mods) => { ws.send(JSON.stringify({ type: 'mods', mods })); await new Promise((r) => setTimeout(r, 60)); };
  const css = async (id) => (await sync({ have: {} })).mods.find((m) => m.id === id)?.css;

  await send(change('mod-1', 10), change('mod-2', 10));
  assert.deepEqual(await ids(), ['mod-1', 'mod-2']);
  // Edited in a newer browser: the old one's copy doesn't replace it, until it is edited there later.
  await sync({ have: {}, put: [change('mod-1', 20, { base: 10, css: 'new{}' })] });
  await send(change('mod-1', 10), change('mod-2', 10));
  assert.equal(await css('mod-1'), 'new{}');
  await send(change('mod-1', 30, { css: 'later{}' }), change('mod-2', 10));
  assert.equal(await css('mod-1'), 'later{}');
  // Deleted in a newer browser: the old one still lists it, and it stays deleted.
  await sync({ have: {}, deleted: { 'mod-1': { at: 40, base: 30 } } });
  await send(change('mod-1', 30), change('mod-2', 10));
  assert.deepEqual(await ids(), ['mod-2']);
  // Deleted in the old one, then undone there (its undo puts the same version back).
  await send();
  assert.deepEqual(await ids(), []);
  await send(change('mod-2', 10));
  assert.deepEqual(await ids(), ['mod-2']);
  ws.close();
});

test('what was deleted is forgotten after a while, and goes with the account', async () => {
  const rows = () => app.h.get('SELECT COUNT(*) AS n FROM mods_deleted').n;
  assert.ok(rows() > 0);
  app.h.run('UPDATE mods_deleted SET deleted_at = 1 WHERE id = ?', 'mod-1');
  const before = rows();
  app.maintain();
  assert.ok(rows() < before);
  app.h.run('DELETE FROM users');
  assert.equal(rows() + app.h.get('SELECT COUNT(*) AS n FROM mods').n, 0);
});
