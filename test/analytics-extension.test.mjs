// The extension's usage analytics client (extension/analytics.js, docs/ANALYTICS.md) against a fake
// `chrome` and a fake fetch: what it keeps, what it drops, when it sends, and who it says the events are from.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = {};
const area = {
  async get(keys) { return Object.fromEntries([].concat(keys).filter((k) => k in store).map((k) => [k, structuredClone(store[k])])); },
  async set(obj) { for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v); },
  async remove(keys) { for (const k of [].concat(keys)) delete store[k]; },
};
let manifest = { version: '1.2.3' };
globalThis.chrome = { storage: { local: area }, runtime: { getManifest: () => manifest } };
const posts = [];
let answer = () => ({ status: 200, body: {} });
globalThis.fetch = async (url, init = {}) => {
  posts.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
  const { status, body } = answer(url, init);
  if (status === 0) throw new TypeError('Failed to fetch');
  return { ok: status >= 200 && status < 300, status, json: async () => body };
};
const reset = () => { for (const k of Object.keys(store)) delete store[k]; posts.length = 0; answer = () => ({ status: 200, body: {} }); };
const A = await import('../extension/analytics.js');
const queue = () => store.analyticsQueue ?? [];

test('only listed properties survive, sites become domains and messages are scrubbed', () => {
  const out = A.clean({ prompt: 'make it dark', url: 'https://example.com/a', title: 'Inbox', view: 'chat', ok: true, seconds: 1.23456, domain: 'https://www.example.com/*', model: 'x'.repeat(300), steps: Infinity, message: 'failed at https://example.com/a?q=1 for someone@example.com with bd_desktop_abcdefghijklmnopqrst and sk-ant-1234567890abcdef' });
  assert.deepEqual(Object.keys(out).sort(), ['domain', 'message', 'model', 'ok', 'seconds', 'view']);
  assert.equal(out.domain, 'example.com');
  assert.equal(out.seconds, 1.235);
  assert.equal(out.model.length, 120);
  assert.equal(out.message, 'failed at <url> for <email> with <key> and <key>');
  assert.equal(A.domainOf('*://*.news.example.org/*'), 'news.example.org');
  assert.equal(A.domainOf('<all_urls>'), 'all sites');
  assert.equal(A.domainOf('file:///home/someone/notes.html'), '');
  assert.equal(A.scrub('word '.repeat(100)).length, 200);
  // BeeDazzle AI's events: the provider's id and where "Add your own key" was clicked, nothing else.
  assert.deepEqual(A.clean({ provider: 'beedazzle', key: 'sk-ant-api03-secret', from: 'panel' }), { provider: 'beedazzle', from: 'panel' });
});

test('a development copy sends nothing unless an endpoint is set', async () => {
  reset();
  await A.track('panel_opened', { view: 'chat' });
  assert.equal(queue().length, 0);
  await A.flushAnalytics();
  assert.equal(posts.length, 0);
});

test('events queue under an install id and go out as one PostHog batch', async () => {
  reset();
  store.analyticsEndpoint = 'http://127.0.0.1:9/ph';
  await A.track('panel_opened', { view: 'chat', url: 'https://example.com/' });
  await A.track('mod_saved', { domain: 'https://example.com/*', kind: 'css', new: true });
  assert.equal(queue().length, 2);
  const id = store.analyticsId;
  assert.match(id, /^[0-9a-f-]{36}$/);
  await A.flushAnalytics();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'http://127.0.0.1:9/ph/batch/');
  assert.equal(posts[0].init.credentials, 'omit');
  const { api_key, batch } = posts[0].body;
  assert.equal(api_key, 'phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3');
  assert.deepEqual(batch.map((e) => e.event), ['panel_opened', 'mod_saved']);
  for (const e of batch) {
    assert.equal(e.distinct_id, id);
    assert.ok(e.uuid && !Number.isNaN(Date.parse(e.timestamp)));
    assert.deepEqual([e.properties.surface, e.properties.version, e.properties.$lib], ['extension', '1.2.3', 'beedazzle-extension']);
    assert.equal(e.properties.url, undefined);
  }
  assert.equal(batch[1].properties.domain, 'example.com');
  assert.equal(queue().length, 0);
  await A.track('palette_opened');
  assert.equal(store.analyticsId, id, 'the same install id next time');
});

test('a failed send keeps the queue; a refused batch is dropped; the queue holds 200 at most', async () => {
  reset();
  store.analyticsEndpoint = 'http://127.0.0.1:9/ph';
  await A.track('palette_opened');
  answer = () => ({ status: 0 });
  await A.flushAnalytics();
  assert.equal(queue().length, 1);
  answer = () => ({ status: 503 });
  await A.flushAnalytics();
  assert.equal(queue().length, 1);
  answer = () => ({ status: 400 });
  await A.flushAnalytics();
  assert.equal(queue().length, 0);
  answer = () => ({ status: 0 });
  for (let i = 0; i < 205; i++) await A.track('palette_opened');
  assert.equal(queue().length, 200);
});

test('"Share usage analytics" off: nothing queued, the queue emptied, nothing sent', async () => {
  reset();
  store.analyticsEndpoint = 'http://127.0.0.1:9/ph';
  await A.track('palette_opened');
  assert.equal(await A.analyticsOn(), true);
  await A.setAnalytics(false);
  assert.equal(await A.analyticsOn(), false);
  assert.equal(queue().length, 0);
  await A.track('palette_opened');
  await A.flushAnalytics();
  assert.equal(queue().length, 0);
  assert.equal(posts.length, 0);
});

test('the account from /v1/me identifies the install, once per sign-in; 401 forgets it', async () => {
  reset();
  store.analyticsEndpoint = 'http://127.0.0.1:9/ph';
  store.cloudApi = 'http://127.0.0.1:8';
  store.accountToken = `bd_desktop_${'a'.repeat(40)}`;
  answer = (url) => (url.endsWith('/v1/me') ? { status: 404, body: { code: 'not_found' } } : { status: 200, body: {} });
  await A.refreshAccount();
  await A.refreshAccount();
  assert.equal(posts.filter((p) => p.url.endsWith('/v1/me')).length, 1, 'a server without /v1/me is asked again only later');
  assert.equal(store.analyticsUser, undefined);

  store.accountToken = `bd_desktop_${'b'.repeat(40)}`;
  answer = (url, init) => (url.endsWith('/v1/me') ? { status: 200, body: { user_id: 'usr_ExampleUser12345', auth: init.headers.authorization } } : { status: 200, body: {} });
  await A.refreshAccount();
  assert.equal(posts.at(-1).init.headers.authorization, `Bearer bd_desktop_${'b'.repeat(40)}`);
  assert.equal(store.analyticsUser, 'usr_ExampleUser12345');
  const [identify] = queue();
  assert.equal(identify.event, '$identify');
  assert.equal(identify.distinct_id, 'usr_ExampleUser12345');
  assert.equal(identify.properties.$anon_distinct_id, store.analyticsId);
  assert.deepEqual(identify.properties.$set, { has_extension: true });
  await A.track('panel_opened', { view: 'chat' });
  assert.equal(queue().at(-1).distinct_id, 'usr_ExampleUser12345');
  const asked = posts.length;
  await A.refreshAccount();
  assert.equal(posts.length, asked, 'already identified for this sign-in');

  await A.identify('someone@example.com');
  assert.equal(store.analyticsUser, 'usr_ExampleUser12345', 'only account ids are taken');

  delete store.accountToken;
  await A.refreshAccount();
  assert.equal(store.analyticsUser, undefined, 'signed out: back to the install id');
  await A.track('panel_opened', { view: 'chat' });
  assert.equal(queue().at(-1).distinct_id, store.analyticsId);

  store.cloudToken = `bd_browser_${'c'.repeat(40)}`;
  answer = (url) => (url.endsWith('/v1/me') ? { status: 401, body: {} } : { status: 200, body: {} });
  store.analyticsUser = 'usr_ExampleUser12345';
  await A.refreshAccount();
  assert.equal(store.analyticsUser, undefined, 'a refused token forgets the account');
});

test('an account that turned "Share usage analytics" off on the website turns it off here', async () => {
  reset();
  store.analyticsEndpoint = 'http://127.0.0.1:9/ph';
  store.accountToken = `bd_desktop_${'d'.repeat(40)}`;
  await A.track('palette_opened');
  answer = (url) => (url.endsWith('/v1/me') ? { status: 200, body: { user_id: 'usr_ExampleUser12345', share_analytics: false } } : { status: 200, body: {} });
  await A.refreshAccount();
  assert.equal(await A.analyticsOn(), false);
  assert.equal(store.analyticsUser, undefined, 'and is not identified');
  assert.equal(queue().length, 0);
});

test.after(() => { reset(); manifest = { version: '1.2.3' }; });
