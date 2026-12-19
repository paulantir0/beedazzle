// The mod hub end to end: handles, publishing, versions, suggestions (accept, conflicts), stars,
// remixes, installs from the website and the app, drafts, the app's install queue, reports and
// takedowns, size and shape limits, and a real `git clone` over the dumb HTTP protocol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 19100 + Math.floor(Math.random() * 300);
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';

const { createApp } = await import('../src/main.js');
const { sentForTests } = await import('../src/email.js');
const { filesSha } = await import('../src/hub.js');

const app = createApp({ dbFile: ':memory:' });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const WEB = 'http://localhost:5197';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function client(ip) {
  let cookie = '';
  return async (method, p, body, extra = {}) => {
    const res = await fetch(BASE + p, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: WEB, ...(cookie ? { cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  };
}
async function signIn(api, email) {
  await api('POST', '/api/auth/start', { email });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const r = await api('POST', '/api/auth/verify', { email, code });
  assert.equal(r.status, 200);
  return r.body.user;
}
// The extension and the app: no cookies, an optional Bearer token.
const v1 = async (method, p, body, token) => {
  const res = await fetch(`${BASE}/v1/hub${p}`, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
};
async function desktopToken(api) {
  const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const start = await post('/v1/device/start', { client: 'desktop', name: 'BeeDazzle on Linux' });
  assert.equal((await api('POST', '/api/device/approve', { user_code: start.user_code })).status, 200);
  return (await post('/v1/device/poll', { device_code: start.device_code })).token;
}

const maya = client('198.51.100.21');
const sam = client('198.51.100.22');
const stranger = client('198.51.100.23');
let mayaUser;
let samUser;
const CSS = 'ytd-reel-shelf-renderer { display: none !important; }\n';
const JS = "document.querySelectorAll('#shorts').forEach((e) => e.remove());\n";
let repo;

test('every account gets a handle from its email, never the email itself, and can change it', async () => {
  mayaUser = await signIn(maya, 'maya.k+hub@example.com');
  samUser = await signIn(sam, 'sam@example.com');
  const me = await maya('GET', '/api/hub/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.handle, 'maya-k');
  assert.equal((await sam('GET', '/api/hub/me')).body.handle, 'sam');
  assert.equal((await maya('PATCH', '/api/hub/me', { handle: 'No Spaces' })).body.code, 'bad_handle');
  assert.equal((await maya('PATCH', '/api/hub/me', { handle: 'admin' })).body.code, 'handle_taken');
  assert.equal((await maya('PATCH', '/api/hub/me', { handle: 'sam' })).body.code, 'handle_taken');
  assert.equal((await maya('PATCH', '/api/hub/me', { handle: 'maya' })).body.handle, 'maya');
  assert.equal((await stranger('GET', '/api/hub/me')).status, 401);
  assert.equal((await stranger('GET', '/api/hub/users/maya')).status, 404, 'no profile until something is public');
});

test('publish a site mod: mod.json written, first version, sha pinned, public to everyone', async () => {
  const r = await maya('POST', '/api/hub/mods', {
    kind: 'site', name: 'Calm YouTube', description: '# Calm\nHides **Shorts** and the [comments](https://example.com).', license: 'MIT',
    matches: ['https://www.youtube.com/*'], files: { 'style.css': CSS, 'script.js': JS }, message: 'Hide Shorts', source_id: 'mod-abc',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  repo = r.body.repo;
  assert.equal(repo.slug, 'calm-youtube');
  assert.equal(repo.handle, 'maya');
  assert.equal(repo.head, 1);
  assert.equal(repo.runs_code, true);
  assert.deepEqual(repo.sites, ['youtube.com']);
  assert.equal(repo.summary, 'Hides Shorts and the comments.', 'headings stay out of the summary');
  assert.equal(repo.url, `${WEB}/mods/maya/calm-youtube`);

  const pub = await v1('GET', '/mods/maya/calm-youtube');
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('access-control-allow-origin'), '*');
  const files = pub.body.version.files;
  assert.deepEqual(Object.keys(files), ['mod.json', 'script.js', 'style.css']);
  assert.deepEqual(JSON.parse(files['mod.json']), { kind: 'site', name: 'Calm YouTube', matches: ['https://www.youtube.com/*'], license: 'MIT' });
  assert.equal(pub.body.version.sha, filesSha(files));
  assert.equal(pub.body.version.sha, sha256(JSON.stringify(Object.keys(files).sort().map((p) => [p, files[p]]))), 'clients can recompute the pin');
  assert.match(pub.body.version.commit, /^[0-9a-f]{40}$/);
  assert.equal(pub.body.viewer.signed_in, false);
  assert.equal((await maya('GET', '/api/hub/mods/maya/calm-youtube')).body.viewer.owner, true);
  assert.equal((await stranger('GET', '/api/hub/users/maya')).body.mods.length, 1);
  assert.equal((await maya('GET', '/api/hub/me/source/mod-abc')).body.repo.id, repo.id);

  const raw = await fetch(`${BASE}/api/hub/mods/maya/calm-youtube/raw/1/script.js`);
  assert.equal(raw.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.match(raw.headers.get('content-security-policy'), /sandbox/);
  assert.equal(await raw.text(), JS);
});

test('the hub lists, searches and filters public mods', async () => {
  await maya('POST', '/api/hub/mods', { kind: 'app', name: 'Compact Spotify', description: 'Smaller sidebar.', app: 'spotify', app_name: 'Spotify', files: { 'style.css': '.sidebar{width:200px}' } });
  const sites = await stranger('GET', '/api/hub/mods?kind=site');
  assert.deepEqual(sites.body.mods.map((m) => m.slug), ['calm-youtube']);
  assert.deepEqual((await v1('GET', '/mods')).body.mods.map((m) => m.kind), ['site'], 'legacy extension defaults to web');
  assert.deepEqual((await stranger('GET', '/api/hub/mods?kind=unknown')).body.mods.map((m) => m.kind), ['site']);
  const mixed = await stranger('GET', '/api/hub/mods?kind=all&sort=new');
  assert.deepEqual(mixed.body.mods.map((m) => m.kind).sort(), ['app', 'site']);
  assert.equal(mixed.body.next, null);
  assert.deepEqual((await v1('GET', '/mods?kind=all&q=Spotify')).body.mods.map((m) => m.app), ['spotify']);
  assert.deepEqual((await v1('GET', '/mods?kind=all&site=youtube.com')).body.mods.map((m) => m.slug), ['calm-youtube']);
  assert.deepEqual((await stranger('GET', '/api/hub/mods?kind=all&sort=new&cursor=1')).body.mods.map((m) => m.id), [mixed.body.mods[1].id]);
  assert.equal(sites.body.mods[0].description, undefined, 'cards leave the description out');
  assert.deepEqual((await v1('GET', '/mods?kind=app&app=spotify')).body.mods.map((m) => m.app_name), ['Spotify']);
  assert.equal((await stranger('GET', '/api/hub/mods?kind=site&q=shorts')).body.mods.length, 1);
  assert.equal((await stranger('GET', '/api/hub/mods?kind=site&q=nothing%25here')).body.mods.length, 0);
  assert.equal((await stranger('GET', '/api/hub/mods?kind=site&site=youtube.com')).body.mods.length, 1);
  assert.equal((await stranger('GET', '/api/hub/mods?kind=site&site=example.org')).body.mods.length, 0);
});

test('shapes and sizes are checked before anything is stored', async () => {
  const base = { kind: 'site', name: 'Bad', matches: ['https://example.com/*'], files: { 'style.css': 'a{}' } };
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, matches: ['javascript:alert(1)'] })).body.code, 'bad_matches');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, matches: [] })).body.code, 'bad_matches');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, files: { 'evil.html': '<script>' } })).body.code, 'bad_path');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, kind: 'app', app: 'x', files: { '../up.js': '1' } })).body.code, 'bad_path');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, files: { 'style.css': 'a'.repeat(200_001) } })).status, 413);
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, files: {} })).body.code, 'empty');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, screenshot: 'data:image/svg+xml;base64,PHN2Zz4=' })).body.code, 'bad_image');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, screenshot: `data:image/png;base64,${Buffer.from('not a png').toString('base64')}` })).body.code, 'bad_image');
  assert.equal((await maya('POST', '/api/hub/mods', { ...base, license: 'WTFPL' })).body.code, 'bad_license');
  assert.equal((await stranger('POST', '/api/hub/mods', base)).status, 401);
  const wrongOrigin = await maya('POST', '/api/hub/mods', base, { origin: 'https://evil.example' });
  assert.equal(wrongOrigin.status, 403);
});

test('a screenshot is stored as an image and served sandboxed', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const r = await maya('PATCH', '/api/hub/mods/maya/calm-youtube', { screenshot: `data:image/png;base64,${png.toString('base64')}` });
  assert.equal(r.status, 200);
  const url = new URL(r.body.repo.screenshot);
  const img = await fetch(BASE + url.pathname);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
});

test('the author publishes versions; stale bases are refused', async () => {
  const head = (await maya('GET', '/api/hub/mods/maya/calm-youtube')).body.version.files;
  assert.equal((await maya('POST', '/api/hub/mods/maya/calm-youtube/versions', { base: 0, files: head, message: 'x' })).body.code, 'stale');
  assert.equal((await maya('POST', '/api/hub/mods/maya/calm-youtube/versions', { base: 1, files: head, message: 'x' })).body.code, 'no_changes');
  const r = await maya('POST', '/api/hub/mods/maya/calm-youtube/versions', { base: 1, files: { ...head, 'style.css': `${CSS}#comments { display: none; }\n` }, message: 'Hide comments too' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.version.n, 2);
  assert.deepEqual(r.body.version.changed, ['style.css']);
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/versions', { base: 2, files: head, message: 'x' })).status, 403);
  const versions = (await v1('GET', '/mods/maya/calm-youtube/versions')).body.versions;
  assert.deepEqual(versions.map((v) => v.n), [2, 1]);
  assert.equal(versions[0].files, undefined);
});

test('suggestions: anyone signed in proposes, the author comments and accepts with credit; conflicts are caught', async () => {
  const v1files = (await sam('GET', '/api/hub/mods/maya/calm-youtube/versions/1')).body.version.files;
  assert.equal((await maya('POST', '/api/hub/mods/maya/calm-youtube/suggestions', { title: 'x', base: 1, files: v1files })).body.code, 'own_mod');
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/suggestions', { title: 'x', base: 1, files: v1files })).body.code, 'no_changes');
  // Made from version 1, changing only script.js: merges cleanly onto version 2.
  const s1 = await sam('POST', '/api/hub/mods/maya/calm-youtube/suggestions', {
    title: 'Also hide the Shorts tab', body: 'Works on the home page too.', base: 1, files: { ...v1files, 'script.js': `${JS}document.querySelector('[title="Shorts"]')?.remove();\n` },
  });
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal(s1.body.suggestion.n, 1);
  assert.deepEqual(s1.body.suggestion.changed, ['script.js']);
  assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube')).body.repo.open_suggestions, 1);
  assert.equal((await maya('POST', '/api/hub/mods/maya/calm-youtube/suggestions/1/comments', { body: 'Nice, <b>thanks</b>!' })).status, 200);
  const detail = await stranger('GET', '/api/hub/mods/maya/calm-youtube/suggestions/1');
  assert.equal(detail.body.comments[0].body, 'Nice, <b>thanks</b>!', 'stored as written; the website shows it as text');
  assert.equal(detail.body.comments[0].author.handle, 'maya');
  assert.equal(detail.body.suggestion.base_files['script.js'], JS);
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/suggestions/1/accept')).status, 403);
  const acc = await maya('POST', '/api/hub/mods/maya/calm-youtube/suggestions/1/accept');
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  assert.equal(acc.body.version.n, 3);
  assert.equal(acc.body.version.author.handle, 'sam');
  assert.equal(acc.body.version.accepted_by.handle, 'maya');
  assert.equal(acc.body.version.suggestion, 1);
  assert.match(acc.body.version.files['style.css'], /#comments/, 'version 2\'s change is kept');
  assert.match(acc.body.version.files['script.js'], /Shorts/);
  assert.equal(acc.body.suggestion.status, 'accepted');
  assert.equal(acc.body.suggestion.accepted_version, 3);

  // Made from version 1, changing style.css, which version 2 also changed: a conflict.
  const s2 = await sam('POST', '/api/hub/mods/maya/calm-youtube/suggestions', { title: 'Red', base: 1, files: { ...v1files, 'style.css': 'body{color:red}' } });
  const conflict = await maya('POST', `/api/hub/mods/maya/calm-youtube/suggestions/${s2.body.suggestion.n}/accept`);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'conflict');
  assert.match(conflict.body.error, /style\.css/);
  const closed = await sam('POST', `/api/hub/mods/maya/calm-youtube/suggestions/${s2.body.suggestion.n}/close`);
  assert.equal(closed.body.suggestion.status, 'closed');
  assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube/suggestions?status=closed')).body.suggestions.length, 2);
  assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube')).body.repo.open_suggestions, 0);
});

test('stars and remixes: a remix is a private copy that credits the original', async () => {
  assert.deepEqual((await sam('POST', '/api/hub/mods/maya/calm-youtube/star', { on: true })).body, { stars: 1, starred: true });
  assert.deepEqual((await sam('POST', '/api/hub/mods/maya/calm-youtube/star', { on: true })).body, { stars: 1, starred: true });
  assert.equal((await sam('GET', '/api/hub/mods/maya/calm-youtube')).body.viewer.starred, true);
  const remix = await sam('POST', '/api/hub/mods/maya/calm-youtube/remix');
  assert.equal(remix.status, 200);
  assert.equal(remix.body.repo.visibility, 'private');
  for (const reader of [stranger, sam]) {
    const mixed = (await reader('GET', '/api/hub/mods?kind=all')).body.mods;
    assert.ok(!mixed.some((m) => m.id === remix.body.repo.id), 'even the owner only browses public results');
  }
  assert.deepEqual(remix.body.repo.remixed_from, { handle: 'maya', slug: 'calm-youtube', name: 'Calm YouTube' });
  assert.equal((await stranger('GET', '/api/hub/mods/sam/calm-youtube')).status, 404, 'private');
  assert.equal((await stranger('GET', '/api/hub/mods/sam/calm-youtube/raw/1/style.css')).status, 404);
  assert.equal((await sam('GET', '/api/hub/mods/sam/calm-youtube')).status, 200);
  assert.equal((await stranger('GET', '/api/hub/users/sam')).status, 404, 'nothing public yet');
  assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube')).body.repo.remixes, 1);
  assert.equal((await sam('PATCH', '/api/hub/mods/sam/calm-youtube', { visibility: 'public' })).body.repo.visibility, 'public');
  assert.equal((await stranger('GET', '/api/hub/users/sam')).body.mods.length, 1);
  assert.equal((await sam('DELETE', '/api/hub/mods/sam/calm-youtube', { confirm: 'nope' })).body.code, 'confirm_slug');
  assert.equal((await sam('DELETE', '/api/hub/mods/sam/calm-youtube', { confirm: 'calm-youtube' })).status, 200);
  assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube')).body.repo.remixes, 0);
});

let desktop;
test('installs are counted once per account, from the website or the app; other tokens are refused', async () => {
  assert.equal((await stranger('POST', '/api/hub/mods/maya/calm-youtube/installs', { version: 3 })).status, 401);
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/installs', { version: 9 })).body.code, 'bad_version');
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/installs', { version: 3 })).body.installs, 1);
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/installs', { version: 3 })).body.installs, 1);
  desktop = await desktopToken(maya);
  assert.match(desktop, /^bd_desktop_/);
  assert.equal((await v1('POST', '/mods/maya/calm-youtube/installs', { version: 2 }, desktop)).body.installs, 2);
  assert.equal((await v1('POST', '/mods/maya/calm-youtube/installs', { version: 2 })).status, 401);
  const agent = (await maya('POST', '/api/tokens', { name: 'Agent' })).body.secret;
  assert.equal((await v1('POST', '/mods/maya/calm-youtube/installs', { version: 2 }, agent)).status, 401, 'agent tokens have no business here');
  assert.equal((await v1('POST', '/mods', { kind: 'site' }, desktop)).status, 405, 'no publishing from tokens');
});

test('drafts: the extension or the app hands a mod over, the website publishes it, the app sees it', async () => {
  const d = await v1('POST', '/drafts', { kind: 'site', name: 'Big text', matches: ['https://en.wikipedia.org/*'], files: { 'style.css': 'body{font-size:20px}' }, source_id: 'mod-big' }, desktop);
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.match(d.body.draft, /^dft_[A-Za-z0-9]{40}$/);
  assert.equal(d.body.url, `${WEB}/mods/new?draft=${d.body.draft}`);
  assert.equal((await sam('GET', `/api/hub/drafts/${d.body.draft}`)).status, 404, 'bound to the account whose token made it');
  const got = await maya('GET', `/api/hub/drafts/${d.body.draft}`);
  assert.equal(got.body.draft.name, 'Big text');
  assert.deepEqual(got.body.draft.files, { 'style.css': 'body{font-size:20px}' });
  assert.equal((await v1('GET', `/drafts/${d.body.draft}`, undefined, desktop)).body.draft.status, 'open');
  const pub = await maya('POST', '/api/hub/mods', { kind: 'site', name: 'Big text', matches: got.body.draft.matches, files: got.body.draft.files, draft: d.body.draft, source_id: 'mod-big' });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const after = await v1('GET', `/drafts/${d.body.draft}`, undefined, desktop);
  assert.equal(after.body.draft.status, 'published');
  assert.equal(after.body.draft.repo.slug, 'big-text');
  assert.equal(after.body.draft.version, 1);
  assert.equal((await maya('POST', '/api/hub/mods', { kind: 'site', name: 'Again', matches: ['https://example.com/*'], files: { 'style.css': 'a{}' }, draft: d.body.draft })).body.code, 'draft_used');
  // Unbound drafts (no token) open for whoever signs in with the link.
  const anon = await v1('POST', '/drafts', { kind: 'app', app: 'discord', app_name: 'Discord', files: { 'style.css': 'x{}' }, repo_id: repo.id });
  assert.equal((await sam('GET', `/api/hub/drafts/${anon.body.draft}`)).body.draft.repo, null, 'repo_id only finds your own repo');
  assert.equal((await maya('GET', `/api/hub/drafts/${anon.body.draft}`)).body.draft.repo.id, repo.id);
});

test('the website queues an app mod for the BeeDazzle app, which picks it up with its token', async () => {
  assert.equal((await maya('POST', '/api/hub/mods/maya/calm-youtube/queue', { version: 3 })).body.code, 'not_app');
  const q = await maya('POST', '/api/hub/mods/maya/compact-spotify/queue', { version: 1 });
  assert.match(q.body.id, /^inq_/);
  assert.equal((await v1('GET', '/queue')).status, 401);
  const list = await v1('GET', '/queue', undefined, desktop);
  assert.equal(list.body.queue.length, 1);
  assert.equal(list.body.queue[0].repo.app, 'spotify');
  assert.equal(list.body.queue[0].version, 1);
  assert.match(list.body.queue[0].sha, /^[0-9a-f]{64}$/);
  assert.equal((await v1('POST', `/queue/${q.body.id}/done`, { installed: true }, desktop)).status, 200);
  assert.equal((await v1('GET', '/queue', undefined, desktop)).body.queue.length, 0);
  assert.equal((await stranger('GET', '/api/hub/mods/maya/compact-spotify')).body.repo.installs, 1);
});

test('reports reach the admin, who can take a mod down; installed copies learn it from check', async () => {
  assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/report', { reason: 'nope' })).body.code, 'bad_reason');
  assert.equal((await sam('GET', '/api/hub/admin/reports')).status, 404);
  process.env.BD_HUB_ADMIN_SHA256 = sha256(samUser.id);
  try {
    assert.equal((await sam('POST', '/api/hub/mods/maya/calm-youtube/report', { reason: 'malicious', details: 'Sends what I type somewhere.' })).status, 200);
    assert.ok(sentForTests.some((m) => m.to === 'sam@example.com' && /reported maya\/calm-youtube/.test(m.text)), 'the admin is emailed');
    const reports = await sam('GET', '/api/hub/admin/reports');
    assert.equal(reports.body.reports.length, 1);
    assert.equal(reports.body.reports[0].reporter.handle, 'sam');
    assert.equal((await maya('POST', '/api/hub/admin/takedown', { repo_id: repo.id, reason: 'x' })).status, 404, 'only the admin');
    assert.equal((await sam('POST', '/api/hub/admin/takedown', { repo_id: repo.id, reason: 'Sends keystrokes to another site.' })).status, 200);
    assert.ok(sentForTests.some((m) => m.to === 'maya.k+hub@example.com' && /took down/.test(m.subject)), 'the author is told');
    assert.equal((await stranger('GET', '/api/hub/mods/maya/calm-youtube')).status, 404);
    const own = await maya('GET', '/api/hub/mods/maya/calm-youtube');
    assert.equal(own.body.repo.removed.reason, 'Sends keystrokes to another site.');
    assert.ok(!(await v1('GET', '/mods?kind=all')).body.mods.some((m) => m.id === repo.id));
    assert.equal((await maya('PATCH', '/api/hub/mods/maya/calm-youtube', { visibility: 'public' })).body.code, 'removed');
    const check = await v1('GET', `/check?ids=${repo.id},rep_AAAAAAAAAAAAAAAA`);
    assert.equal(check.body.mods[repo.id].status, 'removed');
    assert.equal(check.body.mods.rep_AAAAAAAAAAAAAAAA.status, 'unavailable');
    assert.equal((await sam('GET', '/api/hub/admin/reports')).body.reports.length, 0);
    assert.equal((await sam('POST', '/api/hub/admin/restore', { repo_id: repo.id })).status, 200);
    const back = await v1('GET', `/check?ids=${repo.id}`);
    assert.equal(back.body.mods[repo.id].status, 'public');
    assert.equal(back.body.mods[repo.id].head, 3);
  } finally {
    delete process.env.BD_HUB_ADMIN_SHA256;
  }
});

test('git clone works, read-only, with one commit per version and the same ids the API shows', { skip: !hasGit() && 'git is not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hub-git-'));
  try {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', HOME: dir };
    const run = (args, cwd = dir) => new Promise((resolve, reject) => {
      import('node:child_process').then(({ execFile }) => execFile('git', args, { cwd, env }, (e, out, err) => (e ? reject(new Error(err || e.message)) : resolve(out))));
    });
    await run(['clone', '-q', `${BASE}/mods/maya/calm-youtube.git`, 'calm']);
    const work = path.join(dir, 'calm');
    const versions = (await v1('GET', '/mods/maya/calm-youtube/versions')).body.versions;
    const log = (await run(['log', '--format=%H %an %s'], work)).trim().split('\n');
    assert.equal(log.length, 3);
    assert.deepEqual(log.map((l) => l.split(' ')[0]), versions.map((v) => v.commit));
    assert.match(log[0], / sam Also hide the Shorts tab$/);
    const head = (await v1('GET', '/mods/maya/calm-youtube')).body.version.files;
    for (const [p, content] of Object.entries(head)) assert.equal(fs.readFileSync(path.join(work, p), 'utf8'), content);
    await run(['fsck', '--strict'], work);
    // Without .git works too, and pushing is refused.
    await run(['clone', '-q', `${BASE}/mods/maya/calm-youtube`, 'again']);
    const push = await fetch(`${BASE}/mods/maya/calm-youtube.git/info/refs?service=git-receive-pack`, { method: 'POST' });
    assert.equal(push.status, 405);
    assert.equal((await fetch(`${BASE}/mods/sam/nothing.git/info/refs`)).status, 404);
    const bare = await fetch(`${BASE}/mods/maya/calm-youtube.git`, { redirect: 'manual' });
    assert.equal(bare.headers.get('location'), '/mods/maya/calm-youtube');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function hasGit() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test('a mod installed from the hub syncs with where it came from', async () => {
  const { default: WebSocket } = await import('ws');
  const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const start = await post('/v1/device/start', { browser_name: 'Chrome on Linux' });
  await sam('POST', '/api/device/approve', { user_code: start.user_code });
  const { token } = await post('/v1/device/poll', { device_code: start.device_code });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/v1/browser`);
  await new Promise((resolve) => {
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token, version: 'test' })));
    ws.on('message', (d) => JSON.parse(String(d)).type === 'ready' && resolve());
  });
  const mod = { id: `hub-${repo.id}`, name: 'Calm YouTube', matches: ['https://www.youtube.com/*'], css: CSS, js: '', enabled: true, updatedAt: Date.now() };
  ws.send(JSON.stringify({ type: 'mods', mods: [{ ...mod, source: { repo_id: repo.id, handle: 'maya', slug: 'calm-youtube', version: 3, sha: 'x', evil: '<b>' } }, { ...mod, id: 'mine', source: { repo_id: 'nope' } }] }));
  let sites;
  for (let i = 0; i < 50 && !sites?.[0]?.mods?.length; i++) {
    await new Promise((r) => setTimeout(r, 20));
    sites = (await sam('GET', '/api/sites')).body.sites;
  }
  const byId = Object.fromEntries(sites[0].mods.map((m) => [m.id, m]));
  assert.deepEqual(byId[`hub-${repo.id}`].source, { repo_id: repo.id, handle: 'maya', slug: 'calm-youtube', version: 3 });
  assert.equal(byId.mine.source, null);
  assert.deepEqual((await sam('GET', `/api/mods/hub-${repo.id}`)).body.mod.source.slug, 'calm-youtube');
  ws.close();
});

test('deleting an account removes its mods', async () => {
  assert.equal((await maya('DELETE', '/api/account', { confirm: 'maya.k+hub@example.com' })).status, 200);
  assert.equal((await stranger('GET', '/api/hub/mods?kind=site')).body.mods.length, 0);
  assert.equal(app.h.get('SELECT COUNT(*) AS n FROM hub_versions').n, 0);
  app.server.close();
  app.server.closeAllConnections?.();
});
