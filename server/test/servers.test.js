// Agent servers without Docker or AWS: the state machine, plans and hours, the runner protocol's
// signing, which addresses a server may reach, SSH keys, and the whole service (create, quotas,
// owners, idle stop and wake, temporary servers, the kill switch, crashes, takedowns, the gateway's
// signed calls) against a fake provider. servers-docker.test.js does the same on real containers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

const PORT = 8902;
process.env.BD_DEV = '1';
process.env.API_URL = `http://127.0.0.1:${PORT}`;
process.env.WEB_URL = 'http://localhost:5197';
process.env.SERVERS_PROVIDER = 'docker'; // on, with the fake provider below standing in for Docker
process.env.SERVERS_DOMAIN = 'run.example.com';

const { createApp } = await import('../src/main.js');
const { config } = await import('../src/config.js');
const { sentForTests } = await import('../src/email.js');
const { hoursIn, nextState, planOf, redact, STATES } = await import('../src/servers.js');
const { createRunnerClient, nonceCache, runnerKeys, signRequest, verifyRequest } = await import('../src/servers-runner.js');
const { isPublicIp, allowedEgressPort } = await import('../src/servers-net.js');
const { sshKeyPair, publicKeyFingerprint } = await import('../src/servers-keys.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

// ---------- pure pieces ----------

test('the state machine allows only the moves a server makes', () => {
  assert.equal(nextState('stopped', 'start'), 'starting');
  assert.equal(nextState('failed', 'start'), 'starting');
  assert.equal(nextState('starting', 'started'), 'running');
  assert.equal(nextState('running', 'stop'), 'stopping');
  assert.equal(nextState('stopping', 'stopped'), 'stopped');
  assert.equal(nextState('running', 'exited'), 'stopped');
  assert.equal(nextState('starting', 'fail'), 'failed');
  for (const s of ['starting', 'running', 'stopping', 'stopped', 'failed', 'deleting']) assert.equal(nextState(s, 'delete'), 'deleting');
  assert.equal(nextState('deleting', 'deleted'), 'deleted');
  for (const [from, ev] of [['running', 'start'], ['stopped', 'stop'], ['deleted', 'start'], ['deleted', 'delete'], ['stopped', 'started'], ['running', 'deleted']]) {
    assert.throws(() => nextState(from, ev), { code: 'bad_state' }, `${from} + ${ev}`);
  }
  assert.ok(STATES.includes('deleted'));
});

test('plans: billing\'s shape, safe defaults, and no plan', () => {
  const t = Date.UTC(2026, 11, 18, 12);
  const p = planOf({ name: 'Pro', servers: { max: 1, hours_per_month: 100, sizes: [{ id: 'small' }] } }, t);
  assert.deepEqual({ ...p }, { allowed: true, name: 'Pro', max: 1, running: 1, hours_per_month: 100, overage: false, extra_hour_usd: null, sizes: ['small'],
    period_start: Date.UTC(2026, 11, 1), period_end: Date.UTC(2027, 0, 1) });
  assert.equal(planOf({ servers: { max: 2, running: 1, hours_per_month: 5, overage: true, sizes: ['small', 'medium'], period_start: 5, period_end: 9 } }).running, 1);
  assert.equal(planOf({ servers: { max: 2, hours_per_month: 5, period_start: 5, period_end: 9 } }).period_end, 9);
  assert.equal(planOf({ servers: null }).allowed, false);
  assert.equal(planOf(null).allowed, false);
  assert.equal(planOf({ servers: { max: 0, hours_per_month: 10 } }).allowed, false);
  // billing.js's planLimits: the period at the top, hours past the allowance paid from prepaid credits.
  const billed = (prepaid) => ({ plan: 'pro', name: 'Pro', active: true, period_start: 100, period_end: 200, prepaid_left_usd: prepaid,
    servers: { max: 1, hours_per_month: 100, storage_gb: 5, extra_hour_usd: 0.05, sizes: [{ id: 'small', label: 'Small', vcpus: 0.5, memory_gb: 1 }] } });
  assert.deepEqual([planOf(billed(1)).overage, planOf(billed(0.04)).overage, planOf(billed(1)).extra_hour_usd], [true, false, 0.05]);
  assert.deepEqual([planOf(billed(1)).period_start, planOf(billed(1)).period_end, planOf(billed(1)).sizes], [100, 200, ['small']]);
  assert.equal(planOf({ name: 'Free', servers: null, prepaid_left_usd: 50 }).allowed, false);
});

test('hours count only the part of each run inside the period, and running ones up to now', () => {
  const H = 3_600_000;
  const runs = [{ started_at: 0, stopped_at: 2 * H }, { started_at: 5 * H, stopped_at: null }, { started_at: -3 * H, stopped_at: H }];
  assert.equal(hoursIn(runs, 0, 10 * H, 6 * H), 2 + 1 + 1);
  assert.equal(hoursIn(runs, H, 5.5 * H, 9 * H), 1 + 0.5);
  assert.equal(hoursIn([], 0, H), 0);
});

test('the history never keeps what looks like a secret', () => {
  assert.equal(redact('export TOKEN=abc123 && curl -H "x: sk-ant-0123456789abcdefghijklmnop" https://example.com'), 'export TOKEN=… && curl -H "x: …" https://example.com');
  assert.equal(redact('mysql --password=hunter2 db'), 'mysql --password=… db');
  assert.ok(redact('x'.repeat(500)).length <= 160);
});

test('runner requests: signed per direction, for one request, once, within a minute', () => {
  const secret = crypto.randomBytes(32).toString('base64');
  const { toRunner, toApi } = runnerKeys(secret);
  assert.notDeepEqual(toRunner, toApi);
  assert.throws(() => runnerKeys('short'), /32 random bytes/);
  const body = JSON.stringify({ spec: { id: 'srv_x' } });
  const headers = signRequest(toRunner, { method: 'POST', path: '/v1/servers/srv_x/start', body });
  const req = { method: 'POST', path: '/v1/servers/srv_x/start', headers, body };
  const nonces = nonceCache();
  assert.deepEqual(verifyRequest(toRunner, req, nonces), { ok: true });
  assert.equal(verifyRequest(toRunner, req, nonces).error, 'replayed');
  const fresh = () => ({ ...req, headers: signRequest(toRunner, { method: 'POST', path: req.path, body }) });
  assert.equal(verifyRequest(toApi, fresh(), nonceCache()).error, 'bad_signature', 'the other direction\'s key');
  assert.equal(verifyRequest(toRunner, { ...fresh(), body: body.replace('srv_x', 'srv_y') }, nonceCache()).error, 'bad_signature');
  assert.equal(verifyRequest(toRunner, { ...fresh(), path: '/v1/servers/srv_y/start' }, nonceCache()).error, 'bad_signature');
  assert.equal(verifyRequest(toRunner, { ...fresh(), method: 'DELETE' }, nonceCache()).error, 'bad_signature');
  const old = { ...req, headers: signRequest(toRunner, { method: 'POST', path: req.path, body, at: Date.now() - 120_000 }) };
  assert.equal(verifyRequest(toRunner, old, nonceCache()).error, 'stale');
  assert.equal(verifyRequest(toRunner, { ...req, headers: {} }, nonceCache()).error, 'unsigned');
});

test('the runner client signs every call the gateway checks', async () => {
  const secret = crypto.randomBytes(32).toString('base64');
  const { toRunner } = runnerKeys(secret);
  const nonces = nonceCache();
  const seen = [];
  const gw = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const ok = verifyRequest(toRunner, { method: req.method, path: req.url, headers: req.headers, body: raw }, nonces);
    seen.push([req.method, req.url, ok.ok]);
    res.writeHead(ok.ok ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok.ok ? (req.url === '/v1/servers' ? { servers: [{ id: 'srv_a', running: true }] } : { ok: true, exit_code: 0 }) : { error: 'Bad signature.', code: ok.error }));
  });
  await new Promise((r) => gw.listen(8903, '127.0.0.1', r));
  const c = createRunnerClient({ url: 'http://127.0.0.1:8903/', secret, ssh: { host: 'ssh.example.com', port: 22, user: 'bd' } });
  await c.start({ id: 'srv_a' });
  await c.exec('srv_a', { command: 'true', timeoutMs: 1000 });
  await c.setRoute('srv_a', null);
  assert.deepEqual(await c.list(), [{ id: 'srv_a', running: true }]);
  await c.remove('srv_a');
  assert.ok(seen.every((s) => s[2]), JSON.stringify(seen));
  assert.deepEqual(seen.map((s) => s[0]), ['POST', 'POST', 'PUT', 'GET', 'DELETE']);
  const wrong = createRunnerClient({ url: 'http://127.0.0.1:8903', secret: crypto.randomBytes(32).toString('base64') });
  await assert.rejects(wrong.start({ id: 'srv_a' }), { status: 401, code: 'bad_signature' });
  gw.close();
});

test('servers reach only the public internet, and only the web', () => {
  for (const ip of ['169.254.169.254', '169.254.170.2', '10.0.0.1', '172.17.0.1', '172.31.255.255', '192.168.1.1', '127.0.0.1', '0.0.0.0', '100.64.0.1',
    '198.18.0.1', '203.0.113.7', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::1', '2001:db8::1', 'ff02::1', 'not-an-ip']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '93.184.215.14', '172.32.0.1', '2606:4700:4700::1111', '::ffff:1.1.1.1', '64:ff9b::101:101']) assert.equal(isPublicIp(ip), true, ip);
  assert.equal(allowedEgressPort(443), true);
  assert.equal(allowedEgressPort(80), true);
  for (const p of [25, 465, 587, 2525, 22, 6379]) assert.equal(allowedEgressPort(p), false, String(p));
});

test('SSH keys are ed25519 in OpenSSH\'s formats', () => {
  const k = sshKeyPair('key_abc; rm -rf /');
  assert.match(k.publicKey, /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]+=* key_abcrm-rf$/);
  assert.match(k.privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END OPENSSH PRIVATE KEY-----\n$/);
  assert.equal(publicKeyFingerprint(k.publicKey), k.fingerprint);
  assert.match(k.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  assert.equal(publicKeyFingerprint('ssh-rsa AAAA'), null);
  assert.equal(publicKeyFingerprint('ssh-ed25519 AAAA command="x"'), null);
});

// ---------- the service, with a fake provider ----------

function fakeProvider() {
  const p = {
    name: 'fake', ssh: { host: 'ssh.example.com', port: 22, user: 'bd' }, calls: [], running: new Set(), known: new Set(), routes: new Map(), keys: new Map(),
    failStart: null, failRemove: null,
    async start(spec) {
      p.calls.push(['start', spec.id, spec.size.memory_mb, spec.spot]);
      if (p.failStart) throw new Error(p.failStart);
      p.running.add(spec.id);
      p.known.add(spec.id);
      return {};
    },
    async stop(id, o) {
      p.calls.push(['stop', id, o.keepFiles]);
      p.running.delete(id);
    },
    async remove(id) {
      p.calls.push(['remove', id]);
      if (p.failRemove) throw new Error(p.failRemove);
      p.running.delete(id);
      p.known.delete(id);
      p.routes.delete(id);
      p.keys.delete(id);
    },
    async exec(id, o) {
      p.calls.push(['exec', id, o.command, o.timeoutMs]);
      return { exit_code: 0, stdout: o.command.startsWith('tail') ? 'line 1\nline 2\n' : 'ok\n', stderr: '', truncated: false, timed_out: false, ms: 3 };
    },
    async writeFile(id, o) {
      p.calls.push(['write', id, o.path, Buffer.from(o.data, 'base64').toString()]);
      return { bytes: Buffer.from(o.data, 'base64').length };
    },
    async setRoute(id, r) {
      if (r) p.routes.set(id, r);
      else p.routes.delete(id);
    },
    async setKeys(id, keys) {
      p.keys.set(id, keys);
    },
    async list() {
      return [...p.known].map((id) => ({ id, running: p.running.has(id) }));
    },
    async sync() {},
    async close() {},
  };
  return p;
}

const fake = fakeProvider();
const plans = new Map();
const charged = new Map(); // ref -> hours, like billing's chargeServerHours: a ref is charged once
let canPay = true;
const chargeServerHours = (userId, hours, { ref }) => {
  if (charged.has(ref)) return { ok: true, usd: 0 };
  if (!canPay) return { ok: false, code: 'no_credits' };
  charged.set(ref, hours);
  return { ok: true, usd: hours * 0.05 };
};
const app = createApp({ dbFile: ':memory:', serversProvider: fake, chargeServerHours, planLimits: (id) => (typeof plans.get(id) === 'function' ? plans.get(id)() : plans.get(id)) ?? { servers: null } });
await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${PORT}`;
const PRO = { name: 'Pro', servers: { max: 2, running: 1, hours_per_month: 10, sizes: ['small'] } };

function web(ip) {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: 'http://localhost:5197', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
async function person(name, plan) {
  const w = web(`198.51.100.${40 + name.length}`);
  const email = `${name}@example.com`;
  await w('POST', '/api/auth/start', { email });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const user = (await w('POST', '/api/auth/verify', { email, code })).body.user;
  if (plan) plans.set(user.id, plan);
  const auth = { userId: user.id, actor: { type: 'agent', id: `tok_${name}`, name: `${name}'s agent` }, scopes: ['servers'] };
  const tool = async (t, args = {}) => {
    const r = await app.servers.runTool(auth, t, args, { ip: '198.51.100.9' });
    let value;
    try {
      value = JSON.parse(r.content[0].text);
    } catch {
      value = r.content[0].text;
    }
    return { error: r.isError ? r.content[0].text : null, value };
  };
  return { web: w, user, tool };
}
const row = (id) => ({ ...app.h.get('SELECT * FROM servers WHERE id = ?', id) });

const dana = await person('dana', PRO);
const eli = await person('eli', PRO);
const finn = await person('finn', null);

test('server tools are listed only while servers are on, and need the servers permission', async () => {
  const secret = (await dana.web('POST', '/api/tokens', { name: 'Agent' })).body.secret;
  const readOnly = (await dana.web('POST', '/api/tokens', { name: 'Reader', scopes: ['read'] })).body.secret;
  const names = async (s) => {
    const c = new Client({ name: 't', version: '0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${s}` } } }));
    const out = (await c.listTools()).tools.map((t) => t.name);
    await c.close();
    return out;
  };
  assert.ok((await names(secret)).includes('server_create'));
  assert.ok(!(await names(readOnly)).includes('server_create'));
  config.servers.provider = '';
  assert.ok(!(await names(secret)).some((n) => n.startsWith('server_')));
  assert.deepEqual((await dana.web('GET', '/api/servers')).body, { enabled: false, servers: [] });
  assert.equal((await dana.web('GET', '/api/me')).body.servers, false);
  config.servers.provider = 'docker';
  assert.equal((await dana.web('GET', '/api/me')).body.servers, true);
  assert.equal((await finn.web('GET', '/api/me')).body.servers, false, 'no plan, no servers: the page stays hidden');
  assert.ok((await dana.web('GET', '/api/me')).body.scopes.some((s) => s.id === 'servers'));
});

let relay;
test('create: names, kinds, the plan\'s sizes, and a server that runs', async () => {
  assert.match((await finn.tool('server_create', { name: 'x' })).error, /plan doesn't include servers/);
  assert.match((await dana.tool('server_create', { name: 'Bad Name' })).error, /lower-case letters/);
  assert.match((await dana.tool('server_create', { name: 'x', size: 'medium' })).error, /doesn't include medium/);
  const r = await dana.tool('server_create', { name: 'relay' });
  assert.equal(r.error, null);
  relay = r.value.server;
  assert.equal(relay.state, 'running');
  assert.equal(relay.kind, 'keep');
  assert.deepEqual(fake.calls.at(-1), ['start', relay.id, 1024, false]);
  assert.match((await dana.tool('server_create', { name: 'relay' })).error, /already have a server called "relay"/);
  const ev = app.h.get("SELECT * FROM events WHERE action = 'server_created' AND user_id = ?", dana.user.id);
  assert.equal(ev.kind, 'servers');
  assert.equal(ev.target, 'relay');
});

test('quotas: running at once, servers in all, and hours', async () => {
  // One runs at once on this plan.
  assert.match((await dana.tool('server_create', { name: 'second' })).error, /as many as your plan runs at once/);
  assert.equal(app.h.get("SELECT COUNT(*) AS n FROM servers WHERE user_id = ? AND name = 'second'", dana.user.id).n, 0, 'nothing kept for a refused create');
  await dana.tool('server_stop', { server: 'relay' });
  assert.equal((await dana.tool('server_create', { name: 'second' })).error, null);
  await dana.tool('server_stop', { server: 'second' });
  assert.match((await dana.tool('server_create', { name: 'third' })).error, /as many as your plan includes/);
  await dana.tool('server_delete', { server: 'second' });
  // Hours: 10 a period; 9.5 used by an earlier run.
  const p = planOf(PRO);
  app.h.run('INSERT INTO server_runs (id, server_id, user_id, size, started_at, stopped_at) VALUES (?, ?, ?, ?, ?, ?)', 'run_old', relay.id, dana.user.id, 'small', p.period_start + 1000, p.period_start + 1000 + 10.5 * 3_600_000);
  const out = await dana.tool('server_start', { server: 'relay' });
  assert.match(out.error, /used the 10 server hours your plan includes/);
  app.h.run("UPDATE server_runs SET stopped_at = started_at + 3600000 WHERE id = 'run_old'");
  assert.equal((await dana.tool('server_start', { server: 'relay' })).error, null);
  const o = (await dana.web('GET', '/api/servers')).body;
  assert.ok(o.usage.hours >= 1 && o.usage.hours < 1.01);
  assert.ok(o.usage.hours_left > 8.99);
  // Past the hours, the sweep stops what runs (no overage on this plan).
  app.h.run("UPDATE server_runs SET stopped_at = started_at + 36000000 WHERE id = 'run_old'");
  await app.servers.sweep();
  assert.equal(row(relay.id).state, 'stopped');
  assert.equal(row(relay.id).stop_reason, 'hours');
  app.h.run("UPDATE server_runs SET stopped_at = started_at + 3600000 WHERE id = 'run_old'");
  // With overage allowed, past the hours is fine (billing charges it).
  plans.set(dana.user.id, { ...PRO, servers: { ...PRO.servers, overage: true, hours_per_month: 0.5 } });
  assert.equal((await dana.tool('server_start', { server: 'relay' })).error, null);
  assert.equal((await dana.web('GET', '/api/servers')).body.usage.hours_left, null);
  plans.set(dana.user.id, PRO);
});

test('only the owner sees or touches a server', async () => {
  for (const t of ['server_exec', 'server_stop', 'server_delete', 'server_ssh', 'server_expose', 'server_logs']) {
    const r = await eli.tool(t, { server: relay.id, command: 'true', port: 80 });
    assert.match(r.error, /no server/, t);
  }
  assert.equal((await eli.web('POST', `/api/servers/${relay.id}/stop`)).status, 404);
  assert.equal((await eli.web('GET', `/api/servers/${relay.id}/events`)).status, 404);
  assert.equal((await eli.web('DELETE', `/api/servers/${relay.id}/keys/key_x`)).status, 404);
  assert.deepEqual((await eli.web('GET', '/api/servers')).body.servers, []);
  assert.equal(row(relay.id).state, 'running');
});

test('exec, files, the service and its log, an address, and the history', async () => {
  const ok = await dana.tool('server_exec', { server: 'relay', command: 'API_KEY=sk-live-0123456789abcdefghijklmn node app.js', timeout_seconds: 999 });
  assert.equal(ok.value.stdout, 'ok\n');
  assert.equal(fake.calls.at(-1)[3], 300_000, 'never longer than 5 minutes');
  const w = await dana.tool('server_write_file', { server: 'relay', path: 'app/a.txt', content: 'hello' });
  assert.deepEqual(w.value, { path: '/root/app/a.txt', bytes: 5 });
  assert.match((await dana.tool('server_write_file', { server: 'relay', path: 'big', content: 'x'.repeat(1024 * 1024 + 1) })).error, /at most 1 MB/);
  const svc = await dana.tool('server_service', { server: 'relay', command: 'node relay.mjs', cwd: '/root/app', env: { PORT: '8080' } });
  assert.deepEqual(svc.value, { service: { command: 'node relay.mjs', cwd: '/root/app' } });
  const write = fake.calls.findLast((c) => c[0] === 'write');
  assert.deepEqual(JSON.parse(write[3]), { command: 'node relay.mjs', cwd: '/root/app', env: { PORT: '8080' } });
  assert.match(fake.calls.at(-1)[2], /bd-init\.mjs reload/);
  assert.equal((await dana.tool('server_logs', { server: 'relay', lines: 2 })).value, 'line 1\nline 2\n');
  const ex2 = await dana.tool('server_expose', { server: 'relay', port: 8080 });
  assert.deepEqual(ex2.value, { url: 'https://relay-dana.run.example.com', port: 8080 });
  assert.deepEqual(fake.routes.get(relay.id), { host: 'relay-dana.run.example.com', port: 8080 });
  assert.match((await dana.tool('server_expose', { server: 'relay', port: 22 })).error, /can't be put on the web/);
  const events = (await dana.web('GET', `/api/servers/${relay.id}/events`)).body.events;
  const exec = events.find((e) => e.action === 'server_exec');
  assert.equal(exec.detail.command, 'API_KEY=… node app.js');
  assert.equal(exec.by.name, "dana's agent");
  assert.ok(events.some((e) => e.action === 'server_exposed' && e.detail.url === 'https://relay-dana.run.example.com'));
  // The dashboard can take it off the web, never put it on.
  assert.equal((await dana.web('POST', `/api/servers/${relay.id}/expose`, { port: 9000 })).status, 400);
  assert.equal((await dana.web('POST', `/api/servers/${relay.id}/expose`, { port: null })).body.server.url, null);
  assert.equal(fake.routes.has(relay.id), false);
  await dana.tool('server_expose', { server: 'relay', port: 8080 });
});

test('SSH keys: shown once, public halves to the provider, a cap, revoking', async () => {
  const k = await dana.tool('server_ssh', { server: 'relay', name: 'laptop' });
  assert.match(k.value.private_key, /BEGIN OPENSSH PRIVATE KEY/);
  assert.equal(k.value.host, 'ssh.example.com');
  assert.match(k.value.note, /isn't shown again/);
  const stored = app.h.get('SELECT * FROM server_keys WHERE fingerprint = ?', k.value.fingerprint);
  assert.ok(!JSON.stringify(stored).includes('PRIVATE'));
  assert.equal(fake.keys.get(relay.id).length, 1);
  for (let i = 0; i < 10; i++) await dana.tool('server_ssh', { server: 'relay' });
  assert.equal(fake.keys.get(relay.id).length, 10, 'the oldest goes past ten');
  assert.ok(!fake.keys.get(relay.id).some((x) => x.id === stored.id));
  const viaWeb = (await dana.web('POST', `/api/servers/${relay.id}/keys`, { name: 'Phone' })).body;
  assert.match(viaWeb.ssh.command, /^ssh -i ~\/\.ssh\/relay-key -o IdentitiesOnly=yes -p 22 bd@ssh\.example\.com$/);
  assert.equal((await dana.web('DELETE', `/api/servers/${relay.id}/keys/${viaWeb.key.id}`)).status, 200);
  assert.ok(!fake.keys.get(relay.id).some((x) => x.id === viaWeb.key.id));
  assert.ok(app.h.get("SELECT 1 FROM events WHERE action = 'server_key_revoked' AND user_id = ?", dana.user.id));
});

test('idle: a kept server stops and wakes for the web, SSH or a tool; the provider may wake it', async () => {
  app.h.run('UPDATE servers SET last_active_at = ? WHERE id = ?', Date.now() - 16 * 60_000, relay.id);
  await app.servers.sweep();
  assert.equal(row(relay.id).state, 'stopped');
  assert.equal(row(relay.id).stop_reason, 'idle');
  assert.deepEqual(fake.calls.findLast((c) => c[0] === 'stop'), ['stop', relay.id, true]);
  const w = await app.servers.hooks.wake(relay.id, 'https');
  assert.equal(w.started, true);
  assert.equal(row(relay.id).state, 'running');
  assert.equal((await app.servers.hooks.wake(relay.id, 'https')).started, false);
  const runs = app.h.all("SELECT woke_by FROM server_runs WHERE server_id = ? AND id != 'run_old' ORDER BY started_at", relay.id).map((r) => r.woke_by);
  assert.equal(runs.at(-1), 'https');
  // Activity keeps it up.
  app.h.run('UPDATE servers SET last_active_at = ? WHERE id = ?', Date.now() - 16 * 60_000, relay.id);
  app.servers.hooks.activity(relay.id, 'ssh');
  await app.servers.sweep();
  assert.equal(row(relay.id).state, 'running');
  // Waking can still be refused.
  await dana.tool('server_stop', { server: 'relay' });
  plans.set(dana.user.id, { servers: null });
  await assert.rejects(app.servers.hooks.wake(relay.id, 'ssh'), /plan doesn't include servers/);
  plans.set(dana.user.id, PRO);
  await dana.tool('server_start', { server: 'relay' });
});

test('a temporary server is deleted when idle, at its lifetime, or when stopped', async () => {
  await dana.tool('server_stop', { server: 'relay' });
  const t = (await dana.tool('server_create', { name: 'scratch', kind: 'ephemeral' })).value.server;
  assert.equal(fake.calls.at(-1)[3], true, 'temporary servers may run on Spot');
  assert.ok(t.expires_at - Date.now() > 23 * 3_600_000);
  app.h.run('UPDATE servers SET expires_at = ? WHERE id = ?', Date.now() - 1, t.id);
  await app.servers.sweep();
  assert.equal(row(t.id).state, 'deleted');
  assert.equal(row(t.id).stop_reason, 'lifetime');
  assert.deepEqual(fake.calls.at(-1), ['remove', t.id]);
  const t2 = (await dana.tool('server_create', { name: 'scratch', kind: 'ephemeral' })).value.server;
  await dana.tool('server_stop', { server: 'scratch' });
  assert.equal(row(t2.id).state, 'deleted', 'stopping a temporary server deletes it');
});

test('the kill switch, a crash, a failed start and a delete that has to be retried', async () => {
  await dana.tool('server_start', { server: 'relay' });
  config.servers.paused = true;
  await app.servers.sweep();
  assert.equal(row(relay.id).stop_reason, 'paused');
  assert.match((await dana.tool('server_start', { server: 'relay' })).error, /paused/);
  config.servers.paused = false;
  await dana.tool('server_start', { server: 'relay' });
  fake.running.delete(relay.id); // stopped by itself
  await app.servers.sweep();
  assert.equal(row(relay.id).state, 'stopped');
  assert.equal(row(relay.id).stop_reason, 'interrupted');
  assert.equal(app.h.get('SELECT COUNT(*) AS n FROM server_runs WHERE server_id = ? AND stopped_at IS NULL', relay.id).n, 0);
  fake.failStart = 'no capacity';
  assert.match((await dana.tool('server_start', { server: 'relay' })).error, /didn't start: no capacity/);
  assert.equal(row(relay.id).state, 'failed');
  fake.failStart = null;
  assert.equal((await dana.tool('server_start', { server: 'relay' })).error, null);
  const gone = (await eli.tool('server_create', { name: 'gone' })).value.server;
  fake.failRemove = 'busy';
  assert.match((await eli.tool('server_delete', { server: 'gone' })).error, /keeps trying/);
  assert.equal(row(gone.id).state, 'deleting');
  fake.failRemove = null;
  await app.servers.sweep();
  assert.equal(row(gone.id).state, 'deleted');
});

test('hours past the plan\'s are paid from prepaid credits, one charge per hour started, and stop when they can\'t be', async () => {
  const gus = await person('gus', null);
  const period = planOf({ servers: { max: 1 } });
  let prepaid = 1;
  plans.set(gus.user.id, () => ({ plan: 'pro', name: 'Pro', active: true, period_start: period.period_start, period_end: period.period_end, prepaid_left_usd: prepaid,
    servers: { max: 1, hours_per_month: 1, storage_gb: 5, extra_hour_usd: 0.05, sizes: [{ id: 'small', label: 'Small', vcpus: 0.5, memory_gb: 1 }] } }));
  const s = (await gus.tool('server_create', { name: 'billed' })).value.server;
  app.h.run('INSERT INTO server_runs (id, server_id, user_id, size, started_at, stopped_at) VALUES (?, ?, ?, ?, ?, ?)', 'run_gus', s.id, gus.user.id, 'small', period.period_start + 1000, period.period_start + 1000 + 2.5 * 3_600_000);
  await app.servers.sweep();
  await app.servers.sweep();
  const refs = [...charged.keys()].filter((r) => r.startsWith(`servers:${gus.user.id}:`));
  assert.deepEqual(refs.map((r) => r.split(':').at(-1)), ['1', '2'], 'two hours started past the allowance, each charged once');
  assert.equal(row(s.id).state, 'running');
  const o = (await gus.web('GET', '/api/servers')).body;
  assert.equal(o.plan.extra_hour_usd, 0.05);
  assert.equal(o.usage.hours_left, null);
  app.h.run("UPDATE server_runs SET stopped_at = stopped_at + 3600000 WHERE id = 'run_gus'"); // a third hour starts
  canPay = false;
  prepaid = 0;
  await app.servers.sweep();
  assert.equal(row(s.id).state, 'stopped');
  assert.equal(row(s.id).stop_reason, 'hours');
  assert.match((await gus.tool('server_start', { server: 'billed' })).error, /includes until .*Prepaid credits pay for more, at \$0\.05 an hour/);
  canPay = true;
});

test('the gateway\'s calls must be signed with the runner secret', async () => {
  const secret = crypto.randomBytes(32).toString('base64');
  Object.assign(config.servers, { provider: 'aws', runnerSecret: secret });
  const post = async (p, body, sign = true) => {
    const raw = JSON.stringify(body);
    const headers = { 'content-type': 'application/json', ...(sign ? signRequest(runnerKeys(secret).toApi, { method: 'POST', path: p, body: raw }) : {}) };
    const res = await fetch(BASE + p, { method: 'POST', headers, body: raw });
    return { status: res.status, body: await res.json() };
  };
  await dana.tool('server_stop', { server: 'relay' });
  assert.equal((await post('/v1/servers/runner/wake', { id: relay.id, via: 'https' }, false)).status, 401);
  const toRunner = runnerKeys(secret).toRunner; // the wrong direction's key
  const raw = JSON.stringify({ id: relay.id, via: 'https' });
  const wrong = await fetch(`${BASE}/v1/servers/runner/wake`, { method: 'POST', headers: { 'content-type': 'application/json', ...signRequest(toRunner, { method: 'POST', path: '/v1/servers/runner/wake', body: raw }) }, body: raw });
  assert.equal(wrong.status, 401);
  assert.equal(row(relay.id).state, 'stopped');
  const woke = await post('/v1/servers/runner/wake', { id: relay.id, via: 'https' });
  assert.deepEqual(woke.body, { ok: true, started: true });
  assert.equal(row(relay.id).state, 'running');
  const nope = await post('/v1/servers/runner/wake', { id: 'srv_nonexistent00000', via: 'ssh' });
  assert.equal(nope.body.ok, false);
  await post('/v1/servers/runner/events', { items: [{ id: relay.id, event: 'interrupted', at: Date.now() }] });
  assert.equal(row(relay.id).stop_reason, 'interrupted');
  Object.assign(config.servers, { provider: 'docker', runnerSecret: '' });
  assert.equal((await post('/v1/servers/runner/wake', { id: relay.id })).status, 404, 'only with the AWS provider');
});

test('reports and the admin\'s takedown', async () => {
  await dana.tool('server_start', { server: 'relay' });
  const anyone = web('198.51.100.99');
  assert.equal((await anyone('POST', '/api/servers/report', { url: 'https://nothing-here.run.example.com/', reason: 'phishing' })).status, 404);
  assert.equal((await anyone('POST', '/api/servers/report', { url: 'https://relay-dana.run.example.com/login', reason: 'phishing', details: 'fake bank page' })).status, 200);
  assert.equal((await eli.web('GET', '/api/servers/admin/reports')).status, 404, 'not the admin');
  process.env.BD_HUB_ADMIN_SHA256 = crypto.createHash('sha256').update(eli.user.id).digest('hex');
  const reports = (await eli.web('GET', '/api/servers/admin/reports')).body.reports;
  assert.equal(reports.length, 1);
  assert.equal(reports[0].server_id, relay.id);
  assert.equal((await eli.web('POST', `/api/servers/${relay.id}/takedown`, { reason: 'A phishing page.', block_account: true })).status, 200);
  delete process.env.BD_HUB_ADMIN_SHA256;
  const r = row(relay.id);
  assert.equal(r.state, 'stopped');
  assert.equal(r.host, null);
  assert.equal(fake.routes.has(relay.id), false);
  assert.deepEqual(fake.keys.get(relay.id), []);
  assert.match((await dana.tool('server_start', { server: 'relay' })).error, /taken down: A phishing page/);
  assert.match((await dana.tool('server_create', { name: 'again' })).error, /taken down/);
  assert.ok(sentForTests.some((m) => m.to === 'dana@example.com' && /was taken down/.test(m.subject)));
  assert.equal((await dana.web('GET', '/api/servers')).body.plan.allowed, false);
});

test('deleting the account takes its servers\' rows with it', async () => {
  const before = app.h.get('SELECT COUNT(*) AS n FROM servers WHERE user_id = ?', eli.user.id).n;
  assert.ok(before > 0);
  app.h.run('DELETE FROM users WHERE id = ?', eli.user.id);
  assert.equal(app.h.get('SELECT COUNT(*) AS n FROM servers WHERE user_id = ?', eli.user.id).n, 0);
  assert.equal(app.h.get('SELECT COUNT(*) AS n FROM server_runs WHERE user_id = ?', eli.user.id).n, 0);
  await app.servers.close();
  app.server.close();
});
