// The mod hub in the BeeDazzle app: the companion's side (desktop/hub.mjs: a change as hub files, a confirmed
// version installed as a change, Undo), the window's side (desktop/host/hub.mjs) against a fake hub server
// (docs/API.md, "Mod hub"), beedazzle:// links, and the real companion over its JSON-lines protocol.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NativeMods } from '../desktop/core.mjs';
import { HubMods, cleanFiles } from '../desktop/hub.mjs';
import { Hub, parseLink, appKey, hubSha } from '../desktop/host/hub.mjs';
import { Shell } from '../desktop/host/shell.mjs';

// ---- the companion's side ----
function companionSide({ live = true } = {}) {
  const state = { mods: {}, history: {}, installed: { 'app:notepad': { enabled: true, native: true } } };
  const applied = [];
  const mods = new NativeMods(state, async () => {}, async (target, name, input) => { applied.push({ target, mods: input.mods.map(m => m.id) }); return { content: 'ok' }; });
  const runtime = { version: 0, mods: [], history: [] };
  const injection = {
    sessions: new Map(live ? [['app:notepad', {}]] : []), calls: [],
    record: app => state.runtimeMods?.[app] || runtime,
    serial: fn => fn(),
    invoke: async (name, input) => {
      injection.calls.push({ name, input });
      const r = injection.record(input.app);
      if (input.version !== r.version) throw new Error('Saved code changed.');
      state.runtimeMods = { ...state.runtimeMods, [input.app]: { ...r, history: [...r.history, r.mods], mods: [...r.mods.filter(m => m.id !== input.id), { id: input.id, name: input.name, code: input.code, savedAt: 1 }], version: r.version + 1 } };
      return { content: '{}' };
    },
  };
  const emitted = [];
  const hub = new HubMods({ state, persist: async () => {}, mods, injection, emit: (type, value) => emitted.push({ type, ...value }), now: () => 1000,
    modsKey: t => t.startsWith('app:') ? t + ':installed' : t, isNative: t => !!state.installed[t]?.native, save: (key, input) => mods.change(key, 'save_mod', input) });
  return { state, mods, hub, injection, applied, emitted };
}
const MOD = { id: 'rep_calm', handle: 'maya', slug: 'calm-discord', version: 1, name: 'Calm Discord', description: 'Quieter colours.' };

test('a hub version installs as a saved change, applied at once and tracked by version; an update replaces it and Undo brings the old version back', async () => {
  const { state, mods, hub, applied } = companionSide();
  const v1 = { 'mod.json': '{"kind":"app"}', 'README.md': '# Calm', 'style.css': 'body { color: gray }' };
  const { id } = await hub.install('discord:installed', { mod: MOD, files: v1 });
  const saved = mods.list('discord:installed');
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].id, saved[0].name, saved[0].css, saved[0].js], [id, 'Calm Discord', 'body { color: gray }', '']);
  assert.deepEqual(applied.at(-1), { target: 'discord:installed', mods: [id] });
  assert.deepEqual(hub.view(), { discord: { [id]: { id: 'rep_calm', handle: 'maya', slug: 'calm-discord', version: 1, own: false, edited: false } } });

  // Version 2 replaces the same change (one undo step), and the view follows the files.
  const again = await hub.install('discord:installed', { mod: { ...MOD, version: 2 }, files: { 'style.css': 'body { color: gray } a { color: black }', 'script.js': 'console.log(1)' } });
  assert.equal(again.id, id);
  assert.equal(mods.list('discord:installed').length, 1);
  assert.equal(hub.view().discord[id].version, 2);
  await mods.undo('discord:installed');
  assert.equal(mods.list('discord:installed')[0].css, 'body { color: gray }');
  assert.deepEqual(hub.view().discord[id], { id: 'rep_calm', handle: 'maya', slug: 'calm-discord', version: 1, own: false, edited: false });

  // Edited here (an agent rewrote it): still from the hub, but no longer a version of it.
  await mods.change('discord:installed', 'save_mod', { id, name: 'Calm Discord', css: 'body { color: red }' });
  assert.equal(hub.view().discord[id].edited, true);
  assert.equal(state.hub['discord:installed'][id].id, 'rep_calm');
});

test('a change reads back as hub files; pictures, empty changes and other targets are refused', async () => {
  const { state, mods, hub } = companionSide();
  await mods.change('discord:installed', 'save_mod', { name: 'Bigger text', description: 'Messages at 16px', css: 'p { font-size: 16px }', js: 'onCleanup(() => {})' });
  const [mod] = mods.list('discord:installed');
  assert.deepEqual(hub.files('discord:installed', mod.id), { name: 'Bigger text', description: 'Messages at 16px', files: { 'style.css': 'p { font-size: 16px }', 'script.js': 'onCleanup(() => {})' }, native: false });
  mods.list('discord:installed')[0].image = { id: 'img' };
  assert.throws(() => hub.files('discord:installed', mod.id), /picture background/);
  assert.throws(() => hub.files('discord:installed', 'nope'), /already removed/);
  assert.throws(() => hub.files('discord:installed', '../x'), /Unknown change/);
  await hub.shared('discord:installed', mod.id, { mod: { id: 'rep_mine', handle: 'me', slug: 'bigger-text', version: 1 } });
  assert.equal(hub.view().discord[mod.id].own, true);
  await assert.rejects(hub.handle({ type: 'hub-files', target: 'slack:installed', id: mod.id }, () => { throw new Error('Unknown app target.'); }), /Unknown app target/);
});

test('hub files are checked: known names only, 100 KB each, web or native but not both', () => {
  assert.deepEqual(cleanFiles({ 'style.css': 'a{}', 'README.md': 'x', 'mod.json': '{}', 'other/thing.js': 'x' }), { 'style.css': 'a{}' });
  assert.throws(() => cleanFiles({ 'README.md': 'only' }), /no files/);
  assert.throws(() => cleanFiles({ 'style.css': 'a{}', 'native.js': 'x' }), /mixes/);
  assert.throws(() => cleanFiles({ 'script.js': 'x'.repeat(100_001) }), /too large/);
  assert.throws(() => cleanFiles({ 'script.js': 42 }), /too large/);
});

test('a Windows app’s native mod installs through its live session, or into its saved set while it is closed', async () => {
  const live = companionSide();
  const { id } = await live.hub.install('app:notepad', { mod: { ...MOD, id: 'rep_np', slug: 'dark-notepad' }, files: { 'native.js': 'ctx.kit.win32.style({})' } });
  assert.equal(id, 'hub-rep_np');
  assert.deepEqual(live.injection.calls.map(c => [c.name, c.input.id, c.input.version]), [['save_runtime_mod', 'hub-rep_np', 0]]);
  await assert.rejects(live.hub.install('app:notepad', { mod: MOD, files: { 'style.css': 'a{}' } }), /changed while it runs/);
  await assert.rejects(live.hub.install('discord:installed', { mod: MOD, files: { 'native.js': 'x' } }), /Windows app/);

  const closed = companionSide({ live: false });
  await closed.hub.install('app:notepad', { mod: { ...MOD, id: 'rep_np', slug: 'dark-notepad' }, files: { 'native.js': 'v1' } });
  await closed.hub.install('app:notepad', { mod: { ...MOD, id: 'rep_np', slug: 'dark-notepad', version: 2 }, files: { 'native.js': 'v2' } });
  const record = closed.state.runtimeMods['app:notepad'];
  assert.deepEqual([record.version, record.mods.map(m => m.code), record.history.length], [2, ['v2'], 2]);
  assert.equal(closed.hub.view()['app:notepad']['hub-rep_np'].version, 2);
  assert.equal(closed.injection.calls.length, 0);
});

// ---- beedazzle:// links and app names ----
test('beedazzle:// links name a version and nothing else; anything else is refused', () => {
  const sha = 'a'.repeat(64);
  assert.deepEqual(parseLink(`beedazzle://install?mod=maya/calm-discord&version=3&sha=${sha}&queue=inq_abc123`), { handle: 'maya', slug: 'calm-discord', version: 3, sha, queue: 'inq_abc123' });
  assert.deepEqual(parseLink('beedazzle://install/?mod=maya/calm&version=1'), { handle: 'maya', slug: 'calm', version: 1 });
  assert.deepEqual(parseLink('BEEDAZZLE://install?mod=maya/calm&version=1'), { handle: 'maya', slug: 'calm', version: 1 });
  assert.deepEqual(parseLink('beedazzle://'), { open: true });
  assert.deepEqual(parseLink('beedazzle://open'), { open: true });
  for (const bad of ['https://beedazzle.app/install?mod=a/b&version=1', 'beedazzle://run?code=x', 'beedazzle://install/evil?mod=a/b&version=1', 'beedazzle://install?mod=../etc&version=1',
    'beedazzle://install?mod=a/b/c&version=1', 'beedazzle://install?mod=a/b&version=0', 'beedazzle://install?mod=a/b&version=1.5', 'beedazzle://install?mod=a/b&version=1&sha=zz', 'not a url'])
    assert.throws(() => parseLink(bad), /can’t open|incomplete/, bad);
  assert.equal(parseLink('beedazzle://install?mod=a/b&version=1&queue=../x').queue, undefined);
});

test('an app’s hub name is its display name as a slug, the same on Linux and Windows', () => {
  assert.equal(appKey('discord', 'Discord'), 'discord');
  assert.equal(appKey('app:com.spotify.client', 'Spotify'), 'spotify');
  assert.equal(appKey('app:spotify', 'Spotify'), 'spotify');
  assert.equal(appKey('app:code', 'Visual Studio Code'), 'visual-studio-code');
  assert.equal(appKey('app:x', 'Café_Notes 2.0'), 'cafe-notes-2-0');
});

// ---- the window's side against a fake hub ----
const fileSet = (extra = {}) => ({ 'mod.json': JSON.stringify({ kind: 'app', name: 'Calm', app: 'spotify', app_name: 'Spotify', license: 'MIT' }), 'style.css': '.home { gap: 0 }', ...extra });
async function fakeHub() {
  const repos = {
    'maya/calm': { repo: { id: 'rep_calm', handle: 'maya', slug: 'calm', kind: 'app', name: 'Calm Spotify', summary: 'Less clutter.', app: 'spotify', app_name: 'Spotify', license: 'MIT', runs_code: false, head: 2, installs: 7 },
      versions: { 1: fileSet(), 2: fileSet({ 'style.css': '.home { gap: 0 } .ad { display: none }' }) } },
    'maya/site': { repo: { id: 'rep_site', handle: 'maya', slug: 'site', kind: 'site', name: 'A site mod', head: 1 }, versions: { 1: { 'mod.json': '{}', 'style.css': 'a{}' } } },
  };
  const calls = [], queue = [], drafts = {};
  let tamper = false;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const url = new URL(req.url, 'http://x'), auth = req.headers.authorization || '';
    calls.push({ method: req.method, path: url.pathname + url.search, auth, body: body ? JSON.parse(body) : null });
    const send = (code, value) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const signed = auth === 'Bearer bd_desktop_' + 'A'.repeat(24);
    let m;
    if ((m = /^\/v1\/hub\/mods\/([^/]+)\/([^/]+)$/.exec(url.pathname)) && req.method === 'GET') { const r = repos[`${m[1]}/${m[2]}`]; return r ? send(200, { repo: r.repo }) : send(404, { error: 'No such mod.', code: 'not_found' }); }
    if ((m = /^\/v1\/hub\/mods\/([^/]+)\/([^/]+)\/versions\/(\d+)$/.exec(url.pathname))) {
      const files = repos[`${m[1]}/${m[2]}`]?.versions[m[3]];
      if (!files) return send(404, { error: 'No such version.', code: 'not_found' });
      return send(200, { version: { n: Number(m[3]), message: 'Hides ads too.', author: { handle: 'maya' }, sha: hubSha(files), created_at: 1, files: tamper ? { ...files, 'style.css': 'body { display: none }' } : files } });
    }
    if ((m = /^\/v1\/hub\/mods\/([^/]+)\/([^/]+)\/installs$/.exec(url.pathname)) && req.method === 'POST') return signed ? send(200, { installs: 8 }) : send(401, { error: 'Sign in.', code: 'unauthorized' });
    if (url.pathname === '/v1/hub/queue') return signed ? send(200, { queue }) : send(401, { error: 'Sign in.', code: 'unauthorized' });
    if ((m = /^\/v1\/hub\/queue\/([^/]+)\/done$/.exec(url.pathname))) { const i = queue.findIndex(q => q.id === m[1]); if (i >= 0) queue.splice(i, 1); return send(200, { ok: true }); }
    if (url.pathname === '/v1/hub/check') {
      const ids = url.searchParams.get('ids').split(',');
      return send(200, { mods: Object.fromEntries(ids.map(id => [id, id === 'rep_gone' ? { handle: 'x', slug: 'gone', head: 1, sha: 'b'.repeat(64), status: 'removed' } : { handle: 'maya', slug: 'calm', head: 2, sha: hubSha(repos['maya/calm'].versions[2]), status: 'public' }])) });
    }
    if (url.pathname === '/v1/hub/drafts' && req.method === 'POST') { if (!signed) return send(401, { error: 'Sign in.' }); drafts.dft_1 = { status: 'open' }; return send(200, { draft: 'dft_1', url: `http://127.0.0.1:${server.address().port}/mods/new?draft=dft_1`, expires_at: Date.now() + 3600e3 }); }
    if ((m = /^\/v1\/hub\/drafts\/([^/]+)$/.exec(url.pathname))) return drafts[m[1]] ? send(200, { draft: { id: m[1], ...drafts[m[1]] } }) : send(404, { error: 'No draft.' });
    send(404, { error: 'Not found.' });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { api: `http://127.0.0.1:${server.address().port}`, calls, queue, drafts, repos, tamperFiles: v => { tamper = v; }, close: () => new Promise(r => server.close(r)) };
}
function windowSide(hub, { signedIn = true, apps } = {}) {
  const submitted = [], opened = [], offs = [], tracked = [];
  let windows = 0;
  const account = { token: () => signedIn ? 'bd_desktop_' + 'A'.repeat(24) : null };
  const rows = apps || [{ id: 'app:com.spotify.client', name: 'Spotify', group: 'ready', state: 'ready' }, { id: 'discord', name: 'Discord', group: 'ready', state: 'ready' }, { id: 'app:notepad', name: 'Notepad', group: 'ready', state: 'ready', native: true }];
  const client = new Hub({ account, api: hub.api, web: 'https://beedazzle.example', apps: () => rows, openUrl: async u => opened.push(u), openWindow: async () => { windows++; }, turnOff: async (app, id) => offs.push([app, id]), track: (event, props) => tracked.push([event, props]),
    submit: async m => { submitted.push(m); if (m.type === 'hub-install') return { id: 'chg-1' }; if (m.type === 'hub-files') return { name: 'Calm', description: 'Less clutter', files: { 'style.css': '.home { gap: 0 }' }, native: false }; return { ok: true }; } });
  return { client, submitted, opened, offs, tracked, windows: () => windows, rows };
}

test('the website’s “Send to my BeeDazzle app” becomes a confirm pinned to its version; Install sends exactly those files and settles the queue', async () => {
  const hub = await fakeHub();
  try {
    const sha = hubSha(hub.repos['maya/calm'].versions[1]);
    hub.queue.push({ id: 'inq_one', repo: hub.repos['maya/calm'].repo, version: 1, sha, requested_at: Date.now() });
    const { client, submitted, windows, tracked } = windowSide(hub);
    await client.pollQueue();
    let [offer] = client.view().offers;
    assert.equal(offer.problem, '');
    assert.deepEqual([offer.kind, offer.app.id, offer.mod.name, offer.version.n, offer.version.sha], ['install', 'app:com.spotify.client', 'Calm Spotify', 1, sha]);
    assert.deepEqual(offer.files, { 'style.css': '.home { gap: 0 }' });
    assert.equal(windows(), 1);
    // The same mod and version from a beedazzle:// link joins it rather than asking twice; polling again adds nothing.
    await client.openLink(`beedazzle://install?mod=maya/calm&version=1&sha=${sha}`);
    await client.pollQueue();
    assert.equal(client.view().offers.length, 1);
    assert.equal(submitted.length, 0, 'nothing is installed before Install');
    assert.deepEqual(await client.accept(offer.key), { app: 'app:com.spotify.client', id: 'chg-1' });
    assert.deepEqual(submitted, [{ type: 'hub-install', target: 'app:com.spotify.client', mod: { id: 'rep_calm', handle: 'maya', slug: 'calm', version: 1, name: 'Calm Spotify', description: 'Less clutter.' }, files: { 'style.css': '.home { gap: 0 }' } }]);
    await new Promise(r => setTimeout(r, 100));
    const done = hub.calls.find(c => c.path === '/v1/hub/queue/inq_one/done');
    assert.deepEqual([done.body, done.auth.startsWith('Bearer bd_desktop_')], [{ installed: true }, true]);
    assert.deepEqual(hub.calls.find(c => c.path.endsWith('/installs')).body, { version: 1 });
    assert.equal(hub.queue.length, 0);
    assert.equal(client.view().offers.length, 0);
    // Usage analytics: the app by its hub name, the kind and how it came; never the mod's name, author or code.
    const about = { app: 'spotify', kind: 'css', update: false, via: 'queue' };
    assert.deepEqual(tracked, [['mod_install_offered', { ...about, ok: true }], ['mod_installed', about]]);
    assert.doesNotMatch(JSON.stringify(tracked), /Calm|maya|gap/);
  } finally { await hub.close(); }
});

test('Not now settles the queue as not installed; files that don’t match their sha, website mods and missing apps can’t be installed', async () => {
  const hub = await fakeHub();
  try {
    const { client, submitted, tracked } = windowSide(hub);
    hub.queue.push({ id: 'inq_two', repo: hub.repos['maya/calm'].repo, version: 2, sha: hubSha(hub.repos['maya/calm'].versions[2]), requested_at: 0 });
    await client.pollQueue();
    await client.decline(client.view().offers[0].key);
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(hub.calls.find(c => c.path === '/v1/hub/queue/inq_two/done').body, { installed: false });
    assert.deepEqual(tracked.map(t => t[0]), ['mod_install_offered', 'mod_install_cancelled']);

    hub.tamperFiles(true);
    await client.openLink('beedazzle://install?mod=maya/calm&version=1');
    hub.tamperFiles(false);
    await client.openLink('beedazzle://install?mod=maya/calm&version=2&sha=' + 'c'.repeat(64));
    await client.openLink('beedazzle://install?mod=maya/site&version=1');
    const problems = client.view().offers.map(o => o.problem);
    assert.match(problems[0], /don’t match/);
    assert.match(problems[1], /don’t match/);
    assert.match(problems[2], /changes websites/);
    await assert.rejects(client.accept(client.view().offers[0].key), /don’t match/);

    const elsewhere = windowSide(hub, { apps: [{ id: 'discord', name: 'Discord', group: 'ready', state: 'ready' }] });
    await elsewhere.client.openLink('beedazzle://install?mod=maya/calm&version=1');
    assert.match(elsewhere.client.view().offers[0].problem, /Spotify isn’t on this computer/);
    // BeeDazzle was still listing the apps: once Spotify is listed, the same mod can be installed.
    elsewhere.rows.push({ id: 'app:spotify', name: 'Spotify', group: 'ready', state: 'ready' });
    await elsewhere.client.appsChanged();
    assert.deepEqual([elsewhere.client.view().offers[0].problem, elsewhere.client.view().offers[0].app.id], ['', 'app:spotify']);
    const native = windowSide(hub, { apps: [{ id: 'app:spotify', name: 'Spotify', group: 'ready', state: 'ready', native: true }] });
    await native.client.openLink('beedazzle://install?mod=maya/calm&version=1');
    assert.match(native.client.view().offers[0].problem, /web frontend/);
    assert.equal(submitted.length, 0);
  } finally { await hub.close(); }
});

test('an app that isn’t turned on yet must be turned on before Install', async () => {
  const hub = await fakeHub();
  try {
    const { client, rows } = windowSide(hub, { apps: [{ id: 'app:spotify', name: 'Spotify', group: 'ready', state: 'enable' }] });
    await client.openLink('beedazzle://install?mod=maya/calm&version=1');
    const [offer] = client.view().offers;
    assert.equal(offer.needsEnable, true);
    await assert.rejects(client.accept(offer.key), /Turn on changes for Spotify first/);
    rows[0].state = 'ready';
    assert.equal((await client.accept(offer.key)).app, 'app:spotify');
  } finally { await hub.close(); }
});

test('authors’ updates are found by id, offered with the change’s current files, never installed by themselves; a mod taken down goes off', async () => {
  const hub = await fakeHub();
  try {
    const { client, submitted, offs, tracked } = windowSide(hub);
    client.setLinks({ 'app:com.spotify.client': { 'chg-1': { id: 'rep_calm', handle: 'maya', slug: 'calm', version: 1, own: false, edited: false } }, discord: { 'chg-2': { id: 'rep_gone', handle: 'x', slug: 'gone', version: 1, own: false, edited: false } } });
    await client.checkUpdates();
    const view = client.view();
    assert.equal(view.links['app:com.spotify.client']['chg-1'].update, 2);
    assert.equal(view.links.discord['chg-2'].removed, true);
    assert.deepEqual(offs, [['discord', 'chg-2']]);
    assert.deepEqual(tracked, [['mod_taken_down', { app: 'discord' }]]);
    await client.checkUpdates();
    assert.equal(offs.length, 1, 'turned off once');
    assert.equal(submitted.filter(m => m.type === 'hub-install').length, 0);
    await client.update('app:com.spotify.client', 'chg-1');
    const [offer] = client.view().offers;
    assert.deepEqual([offer.kind, offer.version.n, offer.previous.version, offer.previous.files['style.css']], ['update', 2, 1, '.home { gap: 0 }']);
    assert.deepEqual(tracked.at(-1), ['mod_install_offered', { app: 'spotify', kind: 'css', update: true, via: 'update', ok: true }]);
    await assert.rejects(client.update('discord', 'chg-2'), /no newer version/);
  } finally { await hub.close(); }
});

test('Share publicly needs a sign-in, sends a draft with the change’s files and opens it; once published the change is marked shared', async () => {
  const hub = await fakeHub();
  try {
    await assert.rejects(windowSide(hub, { signedIn: false }).client.share('discord', 'chg-9'), /Sign in to share/);
    const { client, submitted, opened, tracked } = windowSide(hub);
    await client.share('discord', 'chg-9');
    assert.deepEqual(tracked, [['mod_share_started', { app: 'discord', kind: 'css' }]]);
    const draft = hub.calls.find(c => c.path === '/v1/hub/drafts');
    assert.equal(draft.auth, 'Bearer bd_desktop_' + 'A'.repeat(24));
    assert.deepEqual(JSON.parse(draft.body.files['mod.json']), { kind: 'app', name: 'Calm', app: 'discord', app_name: 'Discord', license: 'MIT' });
    assert.deepEqual([draft.body.kind, draft.body.app, draft.body.source_id, draft.body.files['style.css'], draft.body.repo_id], ['app', 'discord', 'chg-9', '.home { gap: 0 }', undefined]);
    assert.match(opened[0], /\/mods\/new\?draft=dft_1$/);
    assert.equal(client.view().shares['discord|chg-9'].status, 'open');
    await client.pollShares();
    assert.equal(client.view().shares['discord|chg-9'].status, 'open');
    hub.drafts.dft_1 = { status: 'published', source_id: 'chg-9', repo: { id: 'rep_new', handle: 'me', slug: 'calm' }, version: 1 };
    await client.pollShares();
    assert.deepEqual(submitted.at(-1), { type: 'hub-shared', target: 'discord:installed', id: 'chg-9', mod: { id: 'rep_new', handle: 'me', slug: 'calm', version: 1 } });
    assert.equal(client.view().shares['discord|chg-9'], undefined);
  } finally { await hub.close(); }
});

test('the window’s commands reach the hub: Browse mods for an app opens the hub filtered by its name', async () => {
  const opened = [];
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-hub-shell-'));
  const shell = new Shell({ adapter: { label: 'Linux', openExternal: async u => opened.push(u) }, desktopDir: '/nonexistent', bundleDir: '/nonexistent', dataDir, env: { BEEDAZZLE_WEB: 'https://beedazzle.example' }, fetch: async () => { throw new Error('offline'); } });
  shell.listed = [{ id: 'app:com.spotify.client', name: 'Spotify', engine: 'electron' }];
  await shell.command({ type: 'hub-browse', app: 'app:com.spotify.client' });
  await shell.command({ type: 'hub-browse', app: 'discord' });
  await shell.command({ type: 'hub-browse' });
  assert.deepEqual(opened, ['https://beedazzle.example/mods?app=spotify', 'https://beedazzle.example/mods?app=discord', 'https://beedazzle.example/mods?kind=app']);
  await assert.rejects(shell.command({ type: 'hub-accept', key: 'nope' }), /no longer waiting/);
  await assert.rejects(shell.command({ type: 'hub-share', app: 'discord', id: 'x' }), /Sign in to share/);
  assert.deepEqual(shell.view().hub, { signedIn: false, offers: [], links: {}, shares: {} });
  await fs.rm(dataDir, { recursive: true, force: true });
});

// ---- the real companion: hub-install and hub-files over its JSON-lines protocol ----
test('the companion installs a confirmed hub version into a closed app and reports it as a hub link; an update replaces it', { timeout: 30000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-hub-companion-'));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const env = { ...process.env, HOME: dir, BEEDAZZLE_DATA_DIR: path.join(dir, 'data'), BEEDAZZLE_PORT: String(port), PATH: '/usr/bin:/bin' };
  const child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', d => { errors += d; });
  const messages = [], waiters = [];
  const send = m => child.stdin.write(JSON.stringify(m) + '\n');
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line); messages.push(m);
    if (m.type === 'host') send({ type: 'host-result', id: m.id, result: m.name === 'inventory' ? { apps: [] } : { ok: true } });
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) waiters.splice(i, 1)[0].resolve(m);
  });
  const wait = predicate => { const seen = messages.find(predicate); if (seen) return Promise.resolve(seen); return new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('No answer. ' + errors.slice(-1500))), 12000); waiters.push({ predicate, resolve: m => { clearTimeout(t); resolve(m); } }); }); };
  const ask = async m => { const requestID = Math.random().toString(36).slice(2); send({ ...m, requestID }); const r = await wait(x => x.type === 'request-result' && x.id === requestID); if (r.error) throw new Error(r.error); return r.value; };
  try {
    await wait(m => m.type === 'listening');
    const mod = { id: 'rep_calm', handle: 'maya', slug: 'calm-discord', version: 1, name: 'Calm Discord', description: 'Quieter colours.' };
    const { id } = await ask({ type: 'hub-install', target: 'discord:installed', mod, files: { 'mod.json': '{}', 'style.css': 'body { color: gray }' } });
    assert.match(id, /^[0-9a-f-]{36}$/);
    const links = await wait(m => m.type === 'hub-links' && m.links.discord?.[id]);
    assert.deepEqual(links.links.discord[id], { id: 'rep_calm', handle: 'maya', slug: 'calm-discord', version: 1, own: false, edited: false });
    assert.deepEqual((await ask({ type: 'hub-files', target: 'discord:installed', id })).files, { 'style.css': 'body { color: gray }' });
    await ask({ type: 'hub-install', target: 'discord:installed', mod: { ...mod, version: 2 }, files: { 'style.css': 'body { color: black }' } });
    await wait(m => m.type === 'hub-links' && m.links.discord?.[id]?.version === 2);
    // Discord isn't running here, so its changes are kept for its next start (Undo needs it connected; the
    // unit tests above cover Undo bringing the earlier version back).
    assert.equal(messages.filter(m => m.type === 'error').length, 0);
    await assert.rejects(ask({ type: 'hub-install', target: 'slack:installed', mod, files: { 'style.css': 'a{}' } }), /Unknown app target/);
    await assert.rejects(ask({ type: 'hub-install', target: 'discord:installed', mod: { ...mod, id: '../x' }, files: { 'style.css': 'a{}' } }), /Unknown mod/);
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'data', 'state.json'), 'utf8'));
    assert.equal(saved.hub['discord:installed'][id].id, 'rep_calm');
  } finally {
    child.stdin.end();
    await new Promise(r => child.once('exit', r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
