// The BeeDazzle app's usage analytics (desktop/analytics.mjs, docs/ANALYTICS.md): when it may send, what
// leaves the computer, who the events belong to, and the switch shared by the companion and the shell.
// Nothing here reaches PostHog: sends go to a fake fetch or a capture server on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import readline from 'node:readline';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Analytics, analyticsOff, analyticsEndpoint, scrub, API_KEY, ENDPOINT } from '../desktop/analytics.mjs';
import { Account } from '../desktop/host/account.mjs';
import { Dictation } from '../desktop/host/dictation.mjs';
import { SideBee } from '../desktop/host/sidebee.mjs';
import { Shell } from '../desktop/host/shell.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCOUNT = 'usr_AbCdEf0123456789';
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-analytics-'));
// A folder laid out like an installed copy (no .git beside desktop/), so the source-checkout rule doesn't apply.
async function installed() {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, 'bundle', 'desktop'), { recursive: true }); await fs.mkdir(path.join(dir, 'data'));
  return { dir, root: path.join(dir, 'bundle', 'desktop'), dataDir: path.join(dir, 'data') };
}
function fakeFetch({ fail = 0 } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (calls.length <= fail) throw new Error('offline');
    return { ok: true, status: 200, json: async () => ({ status: 1 }) };
  };
  return { fetch, calls };
}
const make = (where, extra = {}) => new Analytics({ dataDir: where.dataDir, root: where.root, env: {}, version: '0.20.1', platform: 'linux', arch: 'x64', ...extra });

test('sends nothing under CI, in a test run, when turned off, or from a source checkout, unless a test points it somewhere', async () => {
  const where = await installed();
  try {
    const { root } = where;
    assert.equal(analyticsOff({ env: {}, root }), false, 'an installed copy sends');
    for (const env of [{ CI: 'true' }, { NODE_TEST_CONTEXT: 'child-v8' }, { npm_lifecycle_event: 'test' }, { npm_lifecycle_event: 'test:quickstart' }, { BEEDAZZLE_NO_ANALYTICS: '1' }, { BEEDAZZLE_NO_ANALYTICS: 'true' }])
      assert.equal(analyticsOff({ env, root }), true, JSON.stringify(env));
    assert.equal(analyticsOff({ env: { npm_lifecycle_event: 'start' }, root }), false);
    // A source checkout: .git (a folder, or a worktree's file) next to desktop/.
    const checkout = path.join(where.dir, 'checkout'), worktree = path.join(where.dir, 'worktree');
    await fs.mkdir(path.join(checkout, '.git'), { recursive: true }); await fs.mkdir(path.join(checkout, 'desktop'));
    await fs.mkdir(path.join(worktree, 'desktop'), { recursive: true }); await fs.writeFile(path.join(worktree, '.git'), 'gitdir: /elsewhere\n');
    assert.equal(analyticsOff({ env: {}, root: path.join(checkout, 'desktop') }), true);
    assert.equal(analyticsOff({ env: {}, root: path.join(worktree, 'desktop') }), true);
    assert.equal(analyticsOff({ env: {} }), true, 'this repository is a source checkout');
    // A test's endpoint lifts all of those, but never BEEDAZZLE_NO_ANALYTICS; only https, or http on this computer.
    const url = 'http://127.0.0.1:9';
    assert.equal(analyticsOff({ env: { BEEDAZZLE_ANALYTICS_URL: url, CI: '1', NODE_TEST_CONTEXT: 'child' }, root: path.join(checkout, 'desktop') }), false);
    assert.equal(analyticsOff({ env: { BEEDAZZLE_ANALYTICS_URL: url, BEEDAZZLE_NO_ANALYTICS: '1' }, root }), true);
    assert.equal(analyticsOff({ env: { BEEDAZZLE_ANALYTICS_URL: 'http://example.com/ph' }, root }), true);
    assert.equal(analyticsOff({ env: { BEEDAZZLE_ANALYTICS_URL: 'not a url' }, root }), true);
    assert.equal(analyticsEndpoint({}), ENDPOINT);
    assert.equal(analyticsEndpoint({ BEEDAZZLE_ANALYTICS_URL: 'https://example.com/ph/' }), 'https://example.com/ph');
    assert.equal(analyticsEndpoint({ BEEDAZZLE_ANALYTICS_URL: url }), url);

    // Off: nothing queued, nothing sent, no file written.
    const { fetch, calls } = fakeFetch();
    const off = make(where, { env: { CI: 'true' }, fetch });
    off.track('app_opened', { shell: 'linux' });
    assert.equal(off.queue.length, 0);
    await off.flush(); await off.close();
    assert.equal(calls.length, 0);
    await assert.rejects(fs.access(path.join(where.dataDir, 'analytics.json')));
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('only the listed properties leave, scrubbed, in batches with the common properties', async () => {
  const where = await installed();
  try {
    const { fetch, calls } = fakeFetch();
    const a = make(where, { env: { BEEDAZZLE_ANALYTICS_URL: 'http://127.0.0.1:9/ph', CI: 'true' }, fetch, flushDelay: 60000 });
    a.track('request_finished', {
      via: 'app', from: 'window', agent: 'claude', app: 'discord', ok: true, seconds: 12, steps: 4, tokens: 1200, cost_usd: 0.0123, stopped: false,
      text: 'Make my bank statement page purple', prompt: 'Make my bank statement page purple', url: 'https://example.com/private', title: 'My bank',
      nested: { a: 1 }, list: [1], nan: NaN, model: 'm'.repeat(300),
    });
    a.track('error', { type: 'request', message: 'Could not reach https://example.com/account?id=7 for person@example.com with bd_desktop_ABCDEFGHIJKLMNOPQRSTUV and sk-proj-abc123def456 in /home/someone/secret/file.txt ' + 'x '.repeat(200) });
    a.track('change saved', { app: 'discord' });
    a.track('mod_toggled', { app: 'discord', on: false, enabled: false });
    assert.equal(a.queue.length, 3, 'an event the contract doesn’t list (an old name) is dropped');
    await a.flush();
    assert.equal(calls.length, 1);
    const [{ url, init, body }] = calls;
    assert.equal(url, 'http://127.0.0.1:9/ph/batch/');
    assert.equal(init.method, 'POST'); assert.equal(init.headers['content-type'], 'application/json'); assert.ok(init.signal);
    assert.deepEqual(Object.keys(body).sort(), ['api_key', 'batch']); assert.equal(body.api_key, API_KEY);
    const [finished, error, toggled] = body.batch;
    assert.deepEqual([toggled.event, toggled.properties.on, 'enabled' in toggled.properties], ['mod_toggled', false, false]);
    for (const e of body.batch) {
      assert.deepEqual(Object.keys(e).sort(), ['distinct_id', 'event', 'properties', 'timestamp', 'uuid']);
      assert.match(e.uuid, UUID); assert.match(e.distinct_id, UUID); assert.equal(new Date(e.timestamp).toISOString(), e.timestamp);
    }
    assert.equal(finished.event, 'request_finished');
    assert.deepEqual(finished.properties, { via: 'app', from: 'window', agent: 'claude', app: 'discord', ok: true, seconds: 12, steps: 4, tokens: 1200, cost_usd: 0.0123, stopped: false, model: 'm'.repeat(120),
      surface: 'app', version: '0.20.1', os: 'Linux', arch: 'x64', $lib: 'beedazzle-app', $lib_version: '0.20.1' });
    assert.equal(error.properties.type, 'request');
    assert.ok(error.properties.message.length <= 200);
    assert.match(error.properties.message, /^Could not reach <url> for <email> with <key> and <key> in <path>/);
    const sent = init.body;
    for (const secret of ['bank', 'example.com', 'person@', 'bd_desktop_', 'sk-proj', 'someone', 'secret', 'file.txt']) assert.ok(!sent.includes(secret), `${secret} was sent`);
    // Scrubbing on its own.
    assert.equal(scrub('see www.example.com and C:\\Users\\someone\\a.txt'), 'see <url> and <path>');
    assert.equal(scrub('a long token AbCdEfGhIjKlMnOpQrStUvWxYz012345 here'), 'a long token <key> here');
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('the install id is made once and kept; identify joins the account, forget goes back', async () => {
  const where = await installed();
  try {
    const { fetch, calls } = fakeFetch();
    const a = make(where, { fetch, flushDelay: 60000 });
    const file = path.join(where.dataDir, 'analytics.json');
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.match(saved.installId, UUID); assert.equal(saved.enabled, true);
    if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    assert.equal(make(where, { fetch }).installId(), saved.installId, 'a second start reuses it');

    a.track('app_opened', { shell: 'linux' });
    assert.equal(a.identify('not an account'), false);
    assert.equal(a.identify(ACCOUNT), true);
    assert.equal(a.identify(ACCOUNT), false, 'once per account');
    a.track('window_opened');
    await a.flush();
    const batch = calls[0].body.batch;
    assert.deepEqual(batch.map(e => e.event), ['app_opened', '$identify', 'window_opened']);
    const identify = batch[1];
    assert.equal(identify.distinct_id, ACCOUNT);
    assert.equal(identify.properties.$anon_distinct_id, saved.installId);
    assert.deepEqual(identify.properties.$set, { has_app: true });
    // Events go out under the account from then on (also ones queued before the server answered).
    assert.ok(batch.every(e => e.distinct_id === ACCOUNT));
    assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).accountId, ACCOUNT);

    a.forget();
    a.track('window_opened');
    await a.flush();
    assert.equal(calls[1].body.batch[0].distinct_id, saved.installId);
    assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).accountId, null);
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('turning it off empties the queue and sends nothing; the companion and the shell share the switch', async () => {
  const where = await installed();
  try {
    let now = 1_000_000;
    const shellSide = fakeFetch(), companionSide = fakeFetch();
    const shell = make(where, { fetch: shellSide.fetch, now: () => now, flushDelay: 60000 });
    const companion = make(where, { fetch: companionSide.fetch, now: () => now, flushDelay: 60000 });
    assert.equal(companion.installId(), shell.installId());

    shell.track('window_opened');
    shell.setEnabled(false);
    assert.equal(shell.queue.length, 0);
    assert.equal(shell.enabled(), false);
    shell.track('window_opened');
    assert.equal(shell.queue.length, 0);
    await shell.flush();
    assert.equal(shellSide.calls.length, 0);

    // The companion queued before it read the switch: its next send reads the file and drops them.
    companion.track('request_sent', { via: 'app' });
    assert.equal(companion.queue.length, 1);
    await companion.flush();
    assert.equal(companionSide.calls.length, 0);
    assert.equal(companion.queue.length, 0);
    companion.track('request_sent', { via: 'app' });
    assert.equal(companion.queue.length, 0, 'and it queues nothing more');

    // On again in the window: the companion notices within a few seconds, and follows the shell's account.
    shell.setEnabled(true);
    shell.identify(ACCOUNT);
    now += 6000;
    assert.equal(companion.enabled(), true);
    companion.track('request_sent', { via: 'app' });
    await companion.flush();
    assert.equal(companionSide.calls[0].body.batch[0].distinct_id, ACCOUNT);
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('a failed send is tried again later, and the queue keeps at most 200', async () => {
  const where = await installed();
  try {
    const { fetch, calls } = fakeFetch({ fail: 1 });
    const a = make(where, { fetch, flushDelay: 60000, retryDelay: 60000 });
    a.track('app_opened', { shell: 'linux' });
    await a.flush();
    assert.equal(calls.length, 1); assert.equal(a.queue.length, 1, 'kept after a failure');
    await a.flush();
    assert.equal(calls.length, 2); assert.equal(a.queue.length, 0);
    assert.equal(calls[1].body.batch[0].event, 'app_opened');
    for (let i = 0; i < 250; i++) a.track('setting_changed', { setting: `s${i}` });
    assert.equal(a.queue.length, 200);
    assert.equal(a.queue[0].properties.setting, 's50', 'the oldest went');
    await a.close();
    assert.equal(calls.length, 3); assert.equal(calls[2].body.batch.length, 200);
    a.track('window_opened');
    assert.equal(a.queue.length, 0, 'nothing after closing');
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('the account id comes from /v1/me; a server without it is fine', async () => {
  const dir = await tmp();
  try {
    const token = 'bd_desktop_' + 'A'.repeat(24), seen = [];
    let answer = { status: 404, body: { error: 'Not found.' } };
    const fetch = async (url, init) => { seen.push({ url, auth: init.headers.authorization }); if (answer === 'offline') throw new Error('offline'); return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }; };
    const account = new Account({ dataDir: dir, api: 'https://api.example.com', fetch });
    assert.equal(await account.me(), null, 'signed out: nothing to ask');
    assert.equal(seen.length, 0);
    await account.save({ token, desktopId: '', linkedAt: 1 });
    assert.equal(await account.me(), undefined);
    assert.deepEqual(seen[0], { url: 'https://api.example.com/v1/me', auth: `Bearer ${token}` });
    answer = 'offline'; assert.equal(await account.me(), undefined);
    answer = { status: 200, body: 'not json' }; assert.equal(await account.me(), undefined);
    answer = { status: 200, body: { user_id: 'not-an-id' } }; assert.deepEqual(await account.me(), { userId: null, share: true });
    answer = { status: 200, body: { user_id: ACCOUNT } }; assert.deepEqual(await account.me(), { userId: ACCOUNT, share: true });
    answer = { status: 200, body: { user_id: ACCOUNT, share_analytics: true } }; assert.deepEqual(await account.me(), { userId: ACCOUNT, share: true });
    answer = { status: 200, body: { user_id: ACCOUNT, share_analytics: false } }; assert.deepEqual(await account.me(), { userId: ACCOUNT, share: false });
    answer = { status: 401, body: { code: 'unauthorized' } }; assert.equal(await account.me(), null);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// The Linux/Windows shell: the window's switch, its settings, who asked (the window or the side bee's box),
// and the account it follows. The companion is a fake that records what it is sent.
test('the shell keeps the switch, counts settings, says who asked, and follows the account', async () => {
  const where = await installed();
  const sent = [], child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.stdin.on('data', b => { for (const line of String(b).split('\n').filter(Boolean)) sent.push(JSON.parse(line)); });
  child.kill = () => child.emit('exit', 0);
  child.stdin.on('finish', () => setImmediate(() => child.emit('exit', 0)));
  const tick = () => new Promise(r => setTimeout(r, 20));
  try {
    const token = 'bd_desktop_' + 'A'.repeat(24);
    await fs.writeFile(path.join(where.dataDir, 'account.json'), JSON.stringify({ token, desktopId: '', linkedAt: 1 }));
    const asked = [];
    let meAnswer = { user_id: ACCOUNT, share_analytics: true };
    const accountFetch = async (url, init) => { asked.push([url, init.headers.authorization]); return { ok: true, status: 200, json: async () => meAnswer }; };
    const { fetch, calls } = fakeFetch();
    const analytics = make(where, { fetch, flushDelay: 60000 });
    const adapter = { os: 'linux', label: 'Linux', agentPath: async () => [], inventory: async () => [], autostart: { on: false, async enabled() { return this.on; }, async set(on) { this.on = on; } },
      focus: async () => {}, openExternal: async () => {} };
    const shell = new Shell({ adapter, desktopDir: '/b/desktop', bundleDir: '/b', dataDir: where.dataDir, env: { PATH: '/usr/bin' }, spawn: () => child, fetch: accountFetch, analytics, api: 'https://api.example.com' });
    await shell.start(); await tick();
    assert.equal(shell.analytics.version, '', 'the version comes from the companion’s /health (none in this fake bundle)');
    // Signed in at start: asked once who the account is, and identified.
    assert.deepEqual(asked, [['https://api.example.com/v1/me', `Bearer ${token}`]]);
    assert.equal(analytics.accountId(), ACCOUNT);
    assert.deepEqual(analytics.queue.map(e => e.event), ['$identify']);

    await shell.command({ type: 'autostart', on: true });
    await shell.command({ type: 'side-bee', on: false });
    await shell.command({ type: 'update-auto', on: false });
    assert.deepEqual(analytics.queue.slice(1).map(e => [e.event, e.properties.setting]), [['setting_changed', 'open at login'], ['setting_changed', 'side bee'], ['setting_changed', 'automatic updates']]);
    assert.ok(analytics.queue.every(e => !('on' in e.properties)), 'never the value');

    // Who asked goes with the request: the window, or the side bee's box.
    const ask = async (body, from) => {
      const pending = shell.command({ type: 'ask', app: 'discord', text: 'Make it blue', ...body }); await tick();
      const message = sent.filter(m => m.type === 'ask').at(-1);
      assert.equal(message.from, from);
      child.stdout.write(JSON.stringify({ type: 'request-result', id: message.requestID }) + '\n'); await pending;
      child.stdout.write(JSON.stringify({ type: 'reply', target: 'discord:installed', text: 'Blue.' }) + '\n'); await tick();
    };
    await ask({}, 'window');
    await ask({ from: 'side bee' }, 'side bee');
    await ask({ from: 'somewhere else' }, 'window');

    // The switch: kept in analytics.json, shown in the window, sends nothing itself and empties the queue.
    assert.deepEqual(shell.view().analytics, { on: true, sends: true });
    await shell.command({ type: 'analytics', on: false });
    assert.deepEqual(shell.view().analytics, { on: false, sends: true });
    assert.equal(JSON.parse(await fs.readFile(path.join(where.dataDir, 'analytics.json'), 'utf8')).enabled, false);
    assert.equal(analytics.queue.length, 0);
    await shell.command({ type: 'side-bee', on: true });
    assert.equal(analytics.queue.length, 0);
    await shell.command({ type: 'analytics', on: true });
    assert.equal(analytics.queue.length, 0, 'turning it on sends nothing either');

    // Signing out goes back to the install id.
    await shell.command({ type: 'account-signout' });
    assert.equal(analytics.accountId(), null);
    // Signing in to an account that turned "Share usage analytics" off on the website turns it off here.
    meAnswer = { user_id: ACCOUNT, share_analytics: false };
    await shell.account.share(token); await tick();
    assert.equal(asked.length, 2);
    assert.deepEqual(shell.view().analytics, { on: false, sends: true });
    assert.equal(analytics.accountId(), null, 'and identifies nothing');
    await shell.quit();
    assert.equal(calls.length, 0, 'nothing was left to send');
  } finally { await fs.rm(where.dir, { recursive: true, force: true }); }
});

test('a dictation that sent audio is counted with its seconds and language; the side bee counts its box opening', async () => {
  const used = [], sockets = [];
  const connect = async () => { const ws = new EventEmitter(); ws.sent = []; ws.send = d => ws.sent.push(d); ws.close = () => {}; sockets.push(ws); return ws; };
  let now = 0;
  const d = new Dictation({ account: { token: () => 'bd_desktop_' + 'A'.repeat(24), signOut: async () => {} }, connect, onUsed: u => used.push(u), now: () => now });
  const first = await d.start();
  d.audio(first.id, 0, Buffer.from('opus'));
  sockets[0].emit('message', JSON.stringify({ type: 'Closed', seconds: 7.4 }), false);
  assert.deepEqual(used, [{ seconds: 7, language: 'multi' }]);
  const second = await d.start();
  now = 3000; d.audio(second.id, 0, Buffer.from('opus'));
  d.stop(second.id, true);
  assert.deepEqual(used.at(-1), { seconds: 3, language: 'multi' }, 'no count from the server: the time it ran');
  const silent = await d.start(); d.stop(silent.id, true);
  assert.equal(used.length, 2, 'no audio, no dictation');

  let opened = 0;
  const view = { showBee() {}, hideBee() {}, showBox() {}, hideBox() {}, mainFocused: () => false };
  const bee = new SideBee({ adapter: { foreground: async () => null }, shell: { apps: () => [{ id: 'discord', group: 'ready', name: 'Discord' }] }, view, onOpen: () => opened++,
    displays: () => [{ bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 0, width: 1000, height: 800 }, primary: true }] });
  bee.onForeground({ app: 'discord', name: 'Discord', window: 'w1', bounds: { x: 0, y: 0, width: 800, height: 600 }, pid: 5 }, '');
  bee.toggle(); assert.equal(opened, 1);
  bee.toggle(); bee.toggle(); assert.equal(opened, 2);
  bee.pick('discord'); assert.equal(opened, 2, 'already open');
});

// The real companion with BEEDAZZLE_ANALYTICS_URL on a capture server here, fake Claude Code and Codex, and
// a request from the Linux window: what it sends, and that the request's words aren't in it.
test('the companion counts app opened and the window’s requests, without their words', { timeout: 45000, skip: process.platform !== 'linux' && 'the fake agents are POSIX scripts' }, async () => {
  const dir = await tmp();
  const bin = path.join(dir, 'bin'), home = path.join(dir, 'home'), data = path.join(dir, 'data');
  await fs.mkdir(bin); await fs.mkdir(path.join(home, '.config', 'google-chrome'), { recursive: true }); await fs.mkdir(data);
  const fake = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === 'login' && a[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (a[0] === 'auth' && a[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0); }
let input = ''; process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => { const i = a.indexOf('--output-last-message'); if (i >= 0) require('fs').writeFileSync(a[i + 1], 'Done.'); else process.stdout.write('Done.'); });
`;
  for (const name of ['claude', 'codex']) await fs.writeFile(path.join(bin, name), fake, { mode: 0o700 });
  const bodies = [];
  const capture = http.createServer((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { bodies.push({ path: req.url, body: b }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":1}'); }); });
  await new Promise(resolve => capture.listen(0, '127.0.0.1', resolve));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: home, BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(port), BEEDAZZLE_ANALYTICS_URL: `http://127.0.0.1:${capture.address().port}/ph`,
    BEEDAZZLE_LAUNCH: JSON.stringify({ command: '/opt/BeeDazzle/BeeDazzle', args: ['--background'] }) };
  delete env.CODEX_HOME; delete env.XDG_CONFIG_HOME; delete env.BEEDAZZLE_NO_ANALYTICS;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  const messages = [], waiters = [];
  const send = m => child.stdin.write(JSON.stringify(m) + '\n');
  const wait = predicate => {
    const seen = messages.find(predicate); if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The companion did not answer. ' + errors.slice(-2000))), 15000);
      waiters.push({ predicate, resolve: m => { clearTimeout(timer); resolve(m); } });
    });
  };
  child.stderr.on('data', d => { errors += d; });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line); messages.push(m);
    if (m.type === 'host') send({ type: 'host-result', id: m.id, result: m.name === 'inventory' ? { apps: [] } : { ok: true } });
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) waiters.splice(i, 1)[0].resolve(m);
  });
  try {
    await wait(m => m.type === 'listening');
    await wait(m => m.type === 'status' && m.agents.filter(a => a.ready).length === 2);
    const secret = 'Paint the gift button the colour of my secret password';
    send({ type: 'ask', target: 'discord:installed', text: secret, agent: 'claude', model: 'opus', effort: 'high', chat: 'chat-1', history: [], files: [], from: 'window', requestID: 'r1' });
    assert.equal((await wait(m => m.type === 'request-result' && m.id === 'r1')).error, undefined);
    const reply = await wait(m => m.type === 'reply' && m.target === 'discord:installed');
    assert.deepEqual([reply.text, reply.error], ['Done.', false]);
    // A window command that fails is an error with only its type: nothing was undone.
    send({ type: 'undo', target: 'discord:installed', requestID: 'u1' });
    assert.match((await wait(m => m.type === 'request-result' && m.id === 'u1')).error, /No changes to undo/);
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.stdin.end(); // quitting sends what is queued
    await exited;
    assert.ok(bodies.length >= 1, 'something was sent');
    assert.ok(bodies.every(b => b.path === '/ph/batch/'));
    const installId = JSON.parse(await fs.readFile(path.join(data, 'analytics.json'), 'utf8')).installId;
    const events = bodies.flatMap(b => JSON.parse(b.body).batch);
    assert.ok(events.every(e => e.distinct_id === installId));
    const named = name => events.find(e => e.event === name)?.properties;
    assert.equal(named('app_opened').shell, 'linux');
    assert.equal(named('app_opened').$lib, 'beedazzle-app');
    const about = { via: 'app', from: 'window', agent: 'claude', model: 'opus', effort: 'high', attachments: 0, app: 'discord' };
    for (const [k, v] of Object.entries(about)) { assert.equal(named('request_sent')[k], v, k); assert.equal(named('request_finished')[k], v, k); }
    assert.equal(named('request_finished').ok, true); assert.equal(named('request_finished').stopped, false);
    assert.equal(typeof named('request_finished').seconds, 'number'); assert.equal(named('request_finished').steps, 0);
    assert.deepEqual(events.filter(e => e.event === 'error').map(e => [e.properties.type, e.properties.message]), [['command', 'undo failed']]);
    assert.ok(!events.some(e => e.event === 'mod_undone'));
    const all = bodies.map(b => b.body).join('\n');
    for (const word of ['secret', 'password', 'gift button', 'chat-1']) assert.ok(!all.includes(word), `${word} was sent`);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    capture.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
