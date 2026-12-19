// In-memory catalog. Every route, including authentication and the installer fetch,
// targets this throwaway process. Neither an email provider nor a live site is used.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hub, hubSha } from '../../desktop/host/hub.mjs';
import { cleanFiles as desktopFiles, HubMods } from '../../desktop/hub.mjs';

const port = Number(process.env.TEST_PORT || 0);
assert(Number.isInteger(port) && port >= 0 && port < 65536);
process.env.BD_DEV = '1';
process.env.API_URL = 'http://127.0.0.1:' + port;
process.env.WEB_URL = 'http://localhost:5197';
process.env.RESEND_API_KEY = '';
process.env.POSTHOG_PROJECT_KEY = '';
process.env.POSTHOG_API_KEY = '';
const realFetch = globalThis.fetch;
let base;
globalThis.fetch = (url, options = {}) => {
  assert.ok(base && new URL(url).origin === base, 'Only the local test server is allowed');
  return realFetch(url, { ...options, redirect: 'error' });
};
// The extension initializes three browser listeners on import. Only hashing runs here.
const event = { addListener() {} };
globalThis.chrome = { debugger: { onDetach: event, onEvent: event }, tabs: { onRemoved: event } };
const { filesSha: browserSha } = await import('../../extension/hub.js');
delete globalThis.chrome;
const { createApp } = await import('../../server/src/main.js');
const { config } = await import('../../server/src/config.js');
const { sentForTests } = await import('../../server/src/email.js');
const { offerings } = await import('./offerings.mjs');
const { validate } = await import('./pack.mjs');
assert.ok(config.dev && !config.resendKey);
const app = createApp({ dbFile: ':memory:' });
app.server.listen(port, '127.0.0.1');
await once(app.server, 'listening');
base = 'http://127.0.0.1:' + app.server.address().port;
let cookie = '';
async function request(path, body, asWeb = false) {
  const headers = { 'content-type': 'application/json' };
  if (asWeb) {
    headers.origin = process.env.WEB_URL;
    if (cookie) headers.cookie = cookie;
  }
  const res = await fetch(base + path, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
  if (asWeb && res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
  const json = await res.json();
  assert.equal(res.status, 200, path + ' ' + String(json.code || ''));
  return json;
}

try {
  const email = 'studio@example.com',
    info = console.log;
  try {
    console.log = () => {};
    await request('/api/auth/start', { email }, true);
    const code = sentForTests.findLast((m) => m.to === email).text.match(/code is (\d{6})/)[1];
    await request('/api/auth/verify', { email, code }, true);
  } finally {
    console.log = info;
  }
  const world = 'a'.repeat(32);
  const accepted = [];
  const images = [];
  const drafts = offerings();
  assert.equal(drafts.length, 10);
  const fixtures = {
    'liftoff-desktop': { id: 'discord', name: 'Discord', target: 'discord:installed' },
    'needle-desktop': { id: 'app:com.spotify.client', name: 'Spotify', target: 'app:com.spotify.client' },
    'shuffle-desktop': { id: 'app:linear', name: 'Linear', target: 'app:linear' },
  };
  // Exercise the real installer without touching any connected app or sync store.
  const saved = new Map();
  const installer = new HubMods({
    state: {},
    persist: async () => {},
    mods: { list: (key) => saved.get(key) || [] },
    modsKey: (key) => key,
    isNative: () => false,
    save: async (key, input) => {
      const list = [{ ...input, id: 'sample-' + saved.size }];
      saved.set(key, list);
      return { content: JSON.stringify(list) };
    },
  });
  const client = new Hub({
    account: { token: () => null },
    api: base,
    apps: () => Object.values(fixtures).map(({ id, name }) => ({ id, name, group: 'ready', state: 'ready' })),
    minecraft: {
      target: async () => ({ world }),
      update: async (id, settings) => {
        assert.equal(id, world);
        assert.deepEqual(settings, { gold: true, bees: true });
        accepted.push('gold-and-honey');
        return { id: 'minecraft-java' };
      },
    },
    submit: async ({ type, target, mod, files }) => {
      assert.equal(type, 'hub-install');
      assert.equal(target, fixtures[mod.slug].target);
      const source = drafts.find((m) => m.key === mod.slug.replace(/-desktop$/, ''));
      const expected = desktopFiles(source.draft.files);
      assert.deepEqual(desktopFiles(files), expected);
      const installed = await installer.install(target, { mod, files });
      const actual = installer.files(target, installed.id);
      assert.deepEqual(actual.files, expected);
      assert.equal(actual.link.edited, false);
      assert.equal(actual.link.slug, mod.slug);
      accepted.push(mod.slug);
      return installed;
    },
  });
  for (const { key, draft } of drafts) {
    const hash = validate(draft);
    const data = await request('/v1/hub/drafts', draft);
    assert.match(data.draft, /^dft_[A-Za-z0-9]{40}$/);
    const stored = JSON.parse(app.h.get('SELECT data FROM hub_drafts WHERE id=?', data.draft).data);
    assert.deepEqual(stored.files, draft.files);
    assert.equal(stored.name, draft.name);
    // The website regenerates the manifest and asks for a license at this step.
    // Do not rely on the draft endpoint preserving the input license.
    const files = { ...stored.files };
    delete files['mod.json'];
    const jpg = process.argv[2] ? await readFile(join(process.argv[2], 'Listing images', key + '.jpg')) : null;
    const screenshot = jpg ? 'data:image/jpeg;base64,' + jpg.toString('base64') : undefined;
    const { repo } = await request(
      '/api/hub/mods',
      { ...stored, files, license: draft.license, draft: data.draft, slug: key, screenshot },
      true,
    );
    if (jpg) images.push([new URL(repo.screenshot).pathname, jpg]);
    assert.equal(repo.license, draft.license);
    const path = '/v1/hub/mods/' + repo.handle + '/' + repo.slug;
    const { version } = await request(path + '/versions/1');
    assert.equal(version.sha, hash);
    assert.equal(hubSha(version.files), hash);
    assert.deepEqual(version.files, draft.files);
    assert.equal(repo.runs_code, Boolean(draft.files['script.js']));
    if (draft.kind === 'site') {
      assert.equal(await browserSha(version.files), hash);
      assert.deepEqual((await request(path)).repo.matches, draft.matches);
    } else {
      assert.equal(repo.app, draft.app);
      assert.equal(repo.app_name, draft.app_name);
      const count = accepted.length;
      const offer = await client.offer({ handle: repo.handle, slug: repo.slug, version: 1, sha: hash, source: 'link' });
      assert.equal(offer.problem, '');
      assert.equal(accepted.length, count);
      await client.accept(offer.key);
      assert.equal(accepted.at(-1), key);
    }
    console.log('OK', key, hash.slice(0, 12));
  }
  assert.deepEqual(accepted.sort(), ['gold-and-honey', ...Object.keys(fixtures)].sort());
  assert.equal(saved.size, 3);
  if (process.argv[2]) {
    assert.equal(images.length, 10);
    assert.equal(new Set(images.map(([url]) => url)).size, 10);
  }
  for (const [path, jpg] of images) {
    assert.match(path, /^\/api\/hub\/media\/[0-9a-f]{32}\.jpg$/);
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(jpg));
  }
  if (images.length) console.log(images.length, 'images retrieved and verified byte-for-byte.');
  console.log('Ten in-memory versions match the drafts. No external requests.');
} finally {
  app.server.close();
  app.server.closeAllConnections();
  globalThis.fetch = realFetch;
}
