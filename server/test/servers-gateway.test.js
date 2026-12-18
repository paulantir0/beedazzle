// The agent-server gateway on AWS (ops/servers/gateway/), with neither AWS nor Docker: its signed runner
// API, S3 presigning against AWS's own example, Fargate sizes, start/stop/delete against a stand-in
// for ECS and S3, the authorized_keys it writes, the ssh it runs, and waking a server through the API.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const { createGateway, authorizedKeys, keyBlob, loadConfig } = await import('../../ops/servers/gateway/gateway.mjs');
const { presignS3, staticCredentials } = await import('../../ops/servers/gateway/aws.mjs');
const { fargateSize, execCommand, enterArgv, shq } = await import('../../ops/servers/gateway/fargate.mjs');
const { runnerKeys, signRequest, createRunnerClient, verifyRequest, nonceCache } = await import('../src/servers-runner.js');
const { signV4 } = await import('../src/ai-bedrock.js');
const { sshKeyPair } = await import('../src/servers-keys.js');

const GW_PORT = 8910;
const AWS_PORT = 8911;
const API_PORT = 8912;
const SECRET = crypto.randomBytes(32).toString('base64');
const KEYS = runnerKeys(SECRET);
const CREDS = { accessKeyId: 'AKIDGATEWAYTEST', secretAccessKey: 'gateway/test/secret', sessionToken: 'session-token-for-tests' };
const KEEP = 'srv_KeepServer000001';
const TEMP = 'srv_TempServerAbCdEf';
const FULL = 'srv_SpotIsFull000001';
const GHOST = 'srv_GhostTask0000001';

const readAll = (req) => new Promise((resolve) => {
  const parts = [];
  req.on('data', (b) => parts.push(b));
  req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
});
const json = (res, status, body) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(body)));
const listen = (server, port) => new Promise((r) => server.listen(port, '127.0.0.1', r));

// ---- a stand-in for ECS (JSON 1.1, signatures checked) and S3 (presigned, path-style under /s3) ----
const aws = { calls: [], tasks: new Map(), objects: new Map(), s3: [], spotFull: false, n: 0 };
const view = (t) => ({
  taskArn: t.taskArn, lastStatus: t.lastStatus, desiredStatus: t.desiredStatus, startedBy: t.startedBy, createdAt: t.createdAt,
  stopCode: t.stopCode, stoppedReason: t.stoppedReason, stoppedAt: t.stoppedAt,
  attachments: t.lastStatus === 'RUNNING' ? [{ type: 'ElasticNetworkInterface', details: [{ name: 'subnetId', value: 'subnet-a' }, { name: 'privateIPv4Address', value: t.ip }] }] : [],
});
const fakeAws = http.createServer(async (req, res) => {
  const body = await readAll(req);
  const url = new URL(req.url, `http://127.0.0.1:${AWS_PORT}`);
  if (url.pathname.startsWith('/s3/')) {
    const q = url.searchParams;
    aws.s3.push({ method: req.method, path: url.pathname, expires: q.get('X-Amz-Expires') });
    if (!q.get('X-Amz-Signature') || !q.get('X-Amz-Credential')?.startsWith(`${CREDS.accessKeyId}/`) || q.get('X-Amz-Security-Token') !== CREDS.sessionToken) return (res.writeHead(403), res.end());
    const key = url.pathname.slice('/s3/bd-files/'.length);
    if (req.method === 'PUT') return (aws.objects.set(key, body), res.writeHead(200), res.end());
    if (req.method === 'DELETE') return (aws.objects.delete(key), res.writeHead(204), res.end());
    if (!aws.objects.has(key)) return (res.writeHead(404), res.end());
    res.writeHead(200);
    return res.end(req.method === 'HEAD' ? undefined : aws.objects.get(key));
  }
  // ECS checks the signature the way AWS would.
  const amz = String(req.headers['x-amz-date']);
  const date = new Date(amz.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
  const want = signV4({ method: 'POST', url: `http://127.0.0.1:${AWS_PORT}/`, body, credentials: CREDS, region: 'us-east-1', service: 'ecs', date,
    headers: { 'content-type': req.headers['content-type'], 'x-amz-target': req.headers['x-amz-target'] } });
  if (want.authorization !== req.headers.authorization) return json(res, 403, { __type: 'InvalidSignatureException', message: 'Signature mismatch.' });
  const action = String(req.headers['x-amz-target']).replace('AmazonEC2ContainerServiceV20141113.', '');
  const b = JSON.parse(body);
  aws.calls.push({ action, body: b });
  if (action === 'RunTask') {
    if (aws.spotFull && b.capacityProviderStrategy[0].capacityProvider === 'FARGATE_SPOT') {
      return json(res, 200, { tasks: [], failures: [{ reason: 'Capacity is unavailable at this time. Please try again later or in a different availability zone' }] });
    }
    const t = { taskArn: `arn:aws:ecs:us-east-1:111122223333:task/bd-servers/${crypto.randomBytes(16).toString('hex')}`, lastStatus: 'PROVISIONING', desiredStatus: 'RUNNING',
      startedBy: b.startedBy, createdAt: Date.now() / 1000, polls: 0, ip: `10.42.128.${++aws.n}` };
    aws.tasks.set(t.taskArn, t);
    return json(res, 200, { tasks: [view(t)], failures: [] });
  }
  if (action === 'DescribeTasks') {
    const tasks = [];
    const failures = [];
    for (const arn of b.tasks) {
      const t = aws.tasks.get(arn);
      if (!t) failures.push({ arn, reason: 'MISSING' });
      else {
        if (t.lastStatus === 'PROVISIONING' && ++t.polls >= 2) t.lastStatus = 'RUNNING';
        tasks.push(view(t));
      }
    }
    return json(res, 200, { tasks, failures });
  }
  if (action === 'StopTask') {
    const t = aws.tasks.get(b.task);
    if (!t) return json(res, 400, { __type: 'InvalidParameterException', message: 'The referenced task was not found.' });
    Object.assign(t, { desiredStatus: 'STOPPED', lastStatus: 'STOPPED', stopCode: 'UserInitiated', stoppedReason: b.reason, stoppedAt: Date.now() / 1000 });
    return json(res, 200, { task: view(t) });
  }
  if (action === 'ListTasks') return json(res, 200, { taskArns: [...aws.tasks.values()].filter((t) => t.desiredStatus === b.desiredStatus).map((t) => t.taskArn) });
  return json(res, 400, { __type: 'InvalidAction', message: action });
});

// ---- a stand-in for the BeeDazzle API's runner endpoints: checks the gateway's signature; a wake starts
// the server through the gateway's own runner API, as servers.js does ----
const api = { wake: [], activity: [], events: [] };
const specs = new Map();
const runner = createRunnerClient({ url: `http://127.0.0.1:${GW_PORT}`, secret: SECRET, ssh: { host: 'ssh.run.beedazzle.app', port: 22, user: 'bd' } });
const apiNonces = nonceCache();
const fakeApi = http.createServer(async (req, res) => {
  const raw = await readAll(req);
  const check = verifyRequest(KEYS.toApi, { method: req.method, path: req.url, headers: req.headers, body: raw }, apiNonces);
  if (!check.ok) return json(res, 401, { error: 'Bad signature.', code: check.error });
  const b = JSON.parse(raw || '{}');
  const what = req.url.replace('/v1/servers/runner/', '');
  api[what].push(b);
  if (what === 'wake') {
    await runner.start(specs.get(b.id));
    return json(res, 200, { ok: true, started: true });
  }
  return json(res, 200, { ok: true });
});

// ---- the ssh into tasks, played here: readiness, snapshots (uploaded to the stand-in S3), exec ----
const ssh = { calls: [], snapshotOk: true };
async function transport(o) {
  ssh.calls.push({ ...o, stdin: Buffer.isBuffer(o.stdin) ? o.stdin.toString('utf8') : String(o.stdin ?? '') });
  assert.equal(fs.statSync(o.keyFile).mode & 0o777, 0o600, 'the gateway uses its own 0600 copy of the key');
  assert.match(fs.readFileSync(o.keyFile, 'utf8'), /^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
  const done = (code, stdout = '') => ({ code, stdout, stderr: code ? 'failed' : '', truncated: false, killed: false, ms: 3 });
  if (o.command.includes('bd-init.mjs snapshot')) {
    if (!ssh.snapshotOk) return done(1);
    return done((await fetch(String(o.stdin), { method: 'PUT', body: 'a tarball' })).ok ? 0 : 1);
  }
  if (o.command.startsWith('cd -- ')) return done(0, 'hello\n');
  return done(0);
}

const warnings = [];
const log = { info() {}, warn: (m) => warnings.push(m), error: (m) => warnings.push(m) };
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-gateway-test-'));
const config = {
  ...loadConfig({}, '/nonexistent'),
  runnerSecret: SECRET, apiUrl: `http://127.0.0.1:${API_PORT}`, subnets: ['subnet-a', 'subnet-b'], securityGroup: 'sg-servers', bucket: 'bd-files', dataDir,
  awsEndpoint: `http://127.0.0.1:${AWS_PORT}`, s3Endpoint: `http://127.0.0.1:${AWS_PORT}/s3`,
};
const gw = createGateway({ config, credentials: staticCredentials(CREDS), transport, pollMs: 5, log });
await Promise.all([listen(gw.api, GW_PORT), listen(fakeAws, AWS_PORT), listen(fakeApi, API_PORT)]);
after(() => {
  for (const s of [gw.api, fakeAws, fakeApi]) s.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const callsOf = (action) => aws.calls.filter((c) => c.action === action);
const envOf = (run) => Object.fromEntries(run.body.overrides.containerOverrides[0].environment.map((e) => [e.name, e.value]));
const newKey = (id) => ({ id, public_key: sshKeyPair(id).publicKey });

test('the runner API answers only requests the API signed, each once', async () => {
  const get = async (p, headers = {}, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${GW_PORT}${p}`, { method, headers, body });
    return { status: res.status, body: await res.json() };
  };
  let r = await get('/v1/health');
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'unsigned');

  const good = signRequest(KEYS.toRunner, { method: 'GET', path: '/v1/health' });
  r = await get('/v1/health', good);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, provider: 'aws', version: 'dev' });
  r = await get('/v1/health', good);
  assert.equal(r.body.code, 'replayed');

  r = await get('/v1/health', signRequest(KEYS.toRunner, { method: 'GET', path: '/v1/health', at: Date.now() - 5 * 60_000 }));
  assert.equal(r.body.code, 'stale');
  // The gateway's own direction, another path, another method: none of them verify.
  for (const h of [signRequest(KEYS.toApi, { method: 'GET', path: '/v1/health' }), signRequest(KEYS.toRunner, { method: 'GET', path: '/v1/servers' }), signRequest(KEYS.toRunner, { method: 'POST', path: '/v1/health' })]) {
    r = await get('/v1/health', h);
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'bad_signature');
  }
  // A body changed after signing.
  const p = `/v1/servers/${KEEP}/route`;
  const signed = signRequest(KEYS.toRunner, { method: 'PUT', path: p, body: '{"host":"blog-ada.run.beedazzle.app","port":80}' });
  r = await get(p, { ...signed, 'content-type': 'application/json' }, 'PUT', '{"host":"blog-ada.run.beedazzle.app","port":81}');
  assert.equal(r.body.code, 'bad_signature');
  assert.equal(gw.state.peek(KEEP), null);
  r = await get(p, { 'x-bd-time': String(Date.now()), 'x-bd-nonce': 'zz', 'x-bd-signature': 'v1=00' });
  assert.equal(r.body.code, 'unsigned');

  assert.deepEqual(await runner.health(), { ok: true, provider: 'aws', version: 'dev' });
  await assert.rejects(runner.exec('srv_bad', { command: 'true' }), (e) => e.status === 400 && e.code === 'bad_id');
});

test('S3 presigning matches AWS\'s own example and an independent computation', () => {
  // docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html: GET examplebucket/test.txt.
  const url = presignS3({ method: 'GET', base: 'https://examplebucket.s3.amazonaws.com', key: 'test.txt', region: 'us-east-1', expires: 86400,
    date: new Date('2013-05-24T00:00:00Z'), credentials: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' } });
  assert.equal(url, 'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request'
    + '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');

  // A PUT with a session token and a key that needs encoding, worked out by hand.
  const date = new Date('2026-12-18T10:20:30Z');
  const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret/key+example', sessionToken: 'tok/en+=' };
  const got = presignS3({ method: 'PUT', base: 'https://bd-files.s3.us-east-1.amazonaws.com', key: 'servers/srv_A b/root.tar.gz', region: 'us-east-1', expires: 3600, date, credentials: creds });
  const query = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261218%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20261218T102030Z'
    + '&X-Amz-Expires=3600&X-Amz-Security-Token=tok%2Fen%2B%3D&X-Amz-SignedHeaders=host';
  const canonical = `PUT\n/servers/srv_A%20b/root.tar.gz\n${query}\nhost:bd-files.s3.us-east-1.amazonaws.com\n\nhost\nUNSIGNED-PAYLOAD`;
  const toSign = `AWS4-HMAC-SHA256\n20261218T102030Z\n20261218/us-east-1/s3/aws4_request\n${crypto.createHash('sha256').update(canonical).digest('hex')}`;
  let k = Buffer.from('AWS4secret/key+example');
  for (const part of ['20261218', 'us-east-1', 's3', 'aws4_request']) k = crypto.createHmac('sha256', k).update(part).digest();
  const sig = crypto.createHmac('sha256', k).update(toSign).digest('hex');
  assert.equal(got, `https://bd-files.s3.us-east-1.amazonaws.com/servers/srv_A%20b/root.tar.gz?${query}&X-Amz-Signature=${sig}`);
});

test('sizes round up to a Fargate CPU and memory pair', () => {
  const cases = [
    [{ vcpus: 0.25, memory_mb: 512 }, ['256', '512']],
    [{ vcpus: 0.25, memory_mb: 600 }, ['256', '1024']],
    [{ vcpus: 0.25, memory_mb: 3000 }, ['512', '3072']],
    [{ vcpus: 0.3, memory_mb: 512 }, ['512', '1024']],
    [{ vcpus: 0.5, memory_mb: 1024 }, ['512', '1024']],
    [{ vcpus: 1, memory_mb: 1024 }, ['1024', '2048']],
    [{ vcpus: 1, memory_mb: 2048 }, ['1024', '2048']],
    [{ vcpus: 1, memory_mb: 9000 }, ['2048', '9216']],
    [{ vcpus: 2, memory_mb: 4096 }, ['2048', '4096']],
    [{ vcpus: 2, memory_mb: 20000 }, ['4096', '20480']],
  ];
  for (const [size, [cpu, memory]] of cases) assert.deepEqual(fargateSize(size), { cpu, memory }, JSON.stringify(size));
  assert.throws(() => fargateSize({ vcpus: 8, memory_mb: 1024 }), (e) => e.code === 'bad_size');
  assert.throws(() => fargateSize({ vcpus: 4, memory_mb: 64000 }), (e) => e.code === 'bad_size');
});

test('a kept server: start, its files saved on stop and restored on the next start, exec, files, delete', async () => {
  const spec = { id: KEEP, name: 'blog', kind: 'keep', keep_files: true, spot: false, size: { id: 'small', vcpus: 0.5, memory_mb: 1024, disk_mb: 5120, pids: 512 }, host: 'blog-ada.run.beedazzle.app', port: 8080 };
  specs.set(KEEP, spec);
  await runner.setKeys(KEEP, [newKey('key_KeepKey000000001')]);
  await runner.setRoute(KEEP, { host: 'Blog-Ada.run.beedazzle.app', port: 8080 });

  assert.deepEqual(await runner.start(spec), { ok: true, ip: '10.42.128.1' });
  const [run] = callsOf('RunTask');
  assert.equal(run.body.cluster, 'bd-servers');
  assert.equal(run.body.taskDefinition, 'beedazzle-server');
  assert.deepEqual(run.body.capacityProviderStrategy, [{ capacityProvider: 'FARGATE', weight: 1 }]);
  assert.equal(run.body.launchType, undefined, 'a capacity provider strategy, never a launch type');
  assert.deepEqual(run.body.networkConfiguration, { awsvpcConfiguration: { subnets: ['subnet-a', 'subnet-b'], securityGroups: ['sg-servers'], assignPublicIp: 'DISABLED' } });
  assert.equal(run.body.overrides.cpu, '512');
  assert.equal(run.body.overrides.memory, '1024');
  assert.equal(run.body.overrides.taskRoleArn, undefined, 'no AWS credentials inside a server');
  assert.equal(run.body.overrides.containerOverrides[0].name, 'server');
  assert.equal(run.body.enableExecuteCommand, false);
  assert.equal(run.body.startedBy, KEEP);
  assert.deepEqual(run.body.tags.find((t) => t.key === 'beedazzle:server'), { key: 'beedazzle:server', value: KEEP });
  const env = envOf(run);
  assert.equal(env.BD_SERVER_ID, KEEP);
  assert.equal(env.BD_SERVER_NAME, 'blog');
  assert.equal(env.BD_KEEP_FILES, '1');
  assert.equal(env.BD_DISK_MB, '5120');
  assert.match(env.BD_TRANSPORT_KEY, new RegExp(`^ssh-ed25519 [A-Za-z0-9+/]+=* bd-gateway-${KEEP}$`));
  const firstArn = [...aws.tasks.values()].find((t) => t.startedBy === KEEP).taskArn;
  assert.equal(env.BD_RESTORE_URL, undefined, 'no snapshot yet: no restore URL');
  assert.equal(callsOf('RegisterTaskDefinition').length, 0, 'the one task definition is provision.sh\'s');

  // The two copies of the start's key: the gateway's 0600, bd-enter's 0640 (group `bd`).
  const keyDir = path.join(dataDir, 'tasks', KEEP);
  assert.equal(fs.statSync(path.join(keyDir, 'key')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(keyDir, 'key-enter')).mode & 0o777, 0o640);
  assert.equal(fs.readFileSync(path.join(keyDir, 'key'), 'utf8'), fs.readFileSync(path.join(keyDir, 'key-enter'), 'utf8'));
  // Ready checked, then the snapshot URL left in the task (stdin, never argv) for bd-init's SIGTERM upload.
  assert.ok(ssh.calls.some((c) => c.command === 'test -e /run/beedazzle/ready'));
  const urlWrite = ssh.calls.find((c) => c.command.includes('/run/beedazzle/snapshot-url'));
  assert.match(urlWrite.stdin, new RegExp(`/s3/bd-files/servers/${KEEP}/root\\.tar\\.gz\\?.*X-Amz-Expires=3600`));
  assert.ok(!urlWrite.command.includes('X-Amz'));

  // Starting a running server again is quick: no second task.
  assert.deepEqual(await runner.start(spec), { ok: true, ip: '10.42.128.1' });
  assert.equal(callsOf('RunTask').length, 1);

  const out = await runner.exec(KEEP, { command: "echo 'hi' > x", cwd: '/root/app', timeoutMs: 5000, maxBytes: 1000, stdin: 'input' });
  assert.deepEqual(out, { exit_code: 0, stdout: 'hello\n', stderr: '', truncated: false, timed_out: false, ms: 3 });
  const ex = ssh.calls.at(-1);
  assert.equal(ex.command, `cd -- '/root/app' && exec timeout -k 2 5 sh -c 'echo '\\''hi'\\'' > x'`);
  assert.equal(ex.stdin, 'input');
  assert.equal(ex.maxBytes, 1000);

  assert.deepEqual(await runner.writeFile(KEEP, { path: '/root/app/a b.txt', data: Buffer.from('hey').toString('base64'), mode: '600' }), { bytes: 3 });
  assert.equal(ssh.calls.at(-1).command, `mkdir -p -- '/root/app' && cat > '/root/app/a b.txt' && chmod 600 -- '/root/app/a b.txt'`);
  assert.equal(ssh.calls.at(-1).stdin, 'hey');
  await assert.rejects(runner.writeFile(KEEP, { path: 'relative', data: '' }), (e) => e.code === 'bad_path');
  await assert.rejects(runner.writeFile(KEEP, { path: '/x', data: '', mode: '9; rm -rf /' }), (e) => e.code === 'bad_mode');

  assert.deepEqual(await runner.list(), [{ id: KEEP, running: true }]);

  // Stop: /root saved now (URL on stdin), then the task stopped.
  assert.deepEqual(await runner.stop(KEEP), { ok: true });
  const snap = ssh.calls.find((c) => c.command.includes('bd-init.mjs snapshot'));
  assert.equal(snap.command, 'node /usr/local/lib/beedazzle/bd-init.mjs snapshot "$(cat)" && rm -f /run/beedazzle/snapshot-url');
  assert.equal(aws.objects.get(`servers/${KEEP}/root.tar.gz`), 'a tarball');
  assert.equal(callsOf('StopTask').at(-1).body.task, firstArn);
  assert.equal(gw.state.peek(KEEP).snapshot, true);
  assert.equal(gw.state.peek(KEEP).task, undefined);
  assert.ok(!fs.existsSync(keyDir), 'the start\'s key goes with its task');
  await assert.rejects(runner.exec(KEEP, { command: 'true' }), (e) => e.status === 409 && e.code === 'not_running');

  // The next start restores: a 15-minute GET URL for the same snapshot, and a new transport key.
  await runner.start(spec);
  const env2 = envOf(callsOf('RunTask').at(-1));
  assert.match(env2.BD_RESTORE_URL, new RegExp(`^http://127\\.0\\.0\\.1:${AWS_PORT}/s3/bd-files/servers/${KEEP}/root\\.tar\\.gz\\?.*X-Amz-Expires=900`));
  assert.notEqual(env2.BD_TRANSPORT_KEY, env.BD_TRANSPORT_KEY);

  // A failed snapshot still stops the server (bd-init tries again on SIGTERM), and says so.
  ssh.snapshotOk = false;
  assert.deepEqual(await runner.stop(KEEP), { ok: true, files_saved: false });
  ssh.snapshotOk = true;

  // A snapshot the state says exists but S3 lacks: not started, so nothing overwrites the files.
  aws.objects.delete(`servers/${KEEP}/root.tar.gz`);
  const runs = callsOf('RunTask').length;
  await assert.rejects(runner.start(spec), (e) => e.code === 'files_missing');
  assert.equal(callsOf('RunTask').length, runs);
  aws.objects.set(`servers/${KEEP}/root.tar.gz`, 'a tarball');

  await runner.start(spec);
  const arn = [...aws.tasks.values()].find((t) => t.startedBy === KEEP && t.desiredStatus === 'RUNNING').taskArn;
  assert.deepEqual(await runner.remove(KEEP), { ok: true });
  assert.equal(callsOf('StopTask').at(-1).body.task, arn);
  assert.equal(callsOf('StopTask').at(-1).body.reason, 'BeeDazzle: deleted');
  assert.ok(!aws.objects.has(`servers/${KEEP}/root.tar.gz`));
  assert.ok(aws.s3.some((r) => r.method === 'DELETE' && r.path.endsWith(`${KEEP}/root.tar.gz`)));
  assert.equal(gw.state.peek(KEEP), null);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'ssh', 'authorized_keys'), 'utf8').includes(KEEP));
  assert.equal(await gw.resolve('blog-ada.run.beedazzle.app'), null);
});

test('a temporary server runs on Fargate Spot, and on demand when Spot has no room', async () => {
  const spec = { id: TEMP, name: 'scratch', kind: 'ephemeral', keep_files: false, spot: true, size: { vcpus: 0.25, memory_mb: 512, disk_mb: 2048 } };
  const heads = aws.s3.filter((r) => r.method === 'HEAD').length;
  await runner.start(spec);
  const run = callsOf('RunTask').at(-1);
  assert.deepEqual(run.body.capacityProviderStrategy, [{ capacityProvider: 'FARGATE_SPOT', weight: 1 }]);
  assert.deepEqual([run.body.overrides.cpu, run.body.overrides.memory], ['256', '512']);
  assert.equal(envOf(run).BD_KEEP_FILES, '0');
  assert.equal(envOf(run).BD_DISK_MB, '2048');
  assert.equal(envOf(run).BD_RESTORE_URL, undefined);
  assert.equal(aws.s3.filter((r) => r.method === 'HEAD').length, heads, 'a temporary server has no snapshot to look for');
  assert.ok(!ssh.calls.some((c) => c.command.includes('snapshot-url') && c.keyFile.includes(TEMP)));

  aws.spotFull = true;
  const before = callsOf('RunTask').length;
  await runner.start({ ...spec, id: FULL });
  const tries = callsOf('RunTask').slice(before).map((c) => c.body.capacityProviderStrategy[0].capacityProvider);
  assert.deepEqual(tries, ['FARGATE_SPOT', 'FARGATE']);
  aws.spotFull = false;
  assert.ok(warnings.some((w) => w.includes('no Fargate Spot capacity')));
});

test('tasks that stop by themselves become events for the API; unknown tasks are stopped', async () => {
  const t = [...aws.tasks.values()].find((x) => x.startedBy === TEMP && x.desiredStatus === 'RUNNING');
  Object.assign(t, { lastStatus: 'STOPPED', desiredStatus: 'STOPPED', stopCode: 'SpotInterruption', stoppedReason: 'Your Spot Task was interrupted.', stoppedAt: Date.now() / 1000 });
  const ghost = { taskArn: 'arn:aws:ecs:us-east-1:111122223333:task/bd-servers/ghost', lastStatus: 'RUNNING', desiredStatus: 'RUNNING', startedBy: GHOST, createdAt: Date.now() / 1000 - 600, ip: '10.42.144.9' };
  aws.tasks.set(ghost.taskArn, ghost);
  await gw.tick();
  const items = api.events.flatMap((e) => e.items);
  const temp = items.find((i) => i.id === TEMP);
  assert.equal(temp.event, 'interrupted');
  assert.equal(temp.detail, 'Your Spot Task was interrupted.');
  assert.ok(Math.abs(temp.at - Date.now()) < 60_000, 'ECS times are seconds; events carry milliseconds');
  assert.equal(items.find((i) => i.id === GHOST)?.event, 'exited');
  assert.equal(ghost.desiredStatus, 'STOPPED');
  assert.equal(gw.state.peek(TEMP)?.task, undefined);
  assert.equal(gw.state.peek(FULL).task.ready, true, 'a running server is left alone');
  await runner.remove(FULL);
});

test('a web request or an SSH session wakes a stopped server through the API', async () => {
  const id = 'srv_WakeMe0000000001';
  specs.set(id, { id, name: 'shop', kind: 'keep', keep_files: true, spot: false, size: { vcpus: 0.5, memory_mb: 1024, disk_mb: 5120 } });
  await runner.sync([
    { id, route: { host: 'shop-ada.run.beedazzle.app', port: 3000 }, keys: [newKey('key_WakeKey000000001')] },
    { id: 'srv_bad', route: null, keys: [] },
  ]);
  assert.equal(await gw.resolve('nothing-here.run.beedazzle.app'), null);
  const r = await gw.resolve('shop-ada.run.beedazzle.app');
  assert.equal(r.id, id);
  assert.equal(r.woke, true, 'the API said it started: the edge waits for the port');
  assert.equal(r.target.port, 3000);
  assert.match(r.target.host, /^10\.42\.128\.\d+$/);
  assert.deepEqual(api.wake.at(-1), { id, via: 'https' });
  // Running now: no second wake.
  const again = await gw.resolve('shop-ada.run.beedazzle.app:443');
  assert.equal(again.woke, false);
  assert.equal(api.wake.length, 1);

  // bd-enter: only the server's own key, then the session's ssh.
  await assert.rejects(gw.ctlHandlers.enter({ id, key: 'key_SomeoneElse00001', tty: true }), (e) => e.status === 403);
  const enter = await gw.ctlHandlers.enter({ id, key: 'key_WakeKey000000001', tty: true, command: null });
  const argv = enter.argv;
  assert.equal(argv[0], 'ssh');
  assert.equal(argv[argv.indexOf('-i') + 1], path.join(dataDir, 'tasks', id, 'key-enter'));
  assert.ok(argv.includes('-tt'));
  assert.equal(argv.at(-1), `root@${r.target.host}`);
  assert.equal(argv.at(-2), '--');

  await runner.stop(id);
  await gw.ctlHandlers.enter({ id, key: 'key_WakeKey000000001', tty: false, command: 'internal-sftp' });
  assert.deepEqual(api.wake.at(-1), { id, via: 'ssh', key: 'key_WakeKey000000001' });

  gw.noteActivity(id, 'https');
  gw.noteActivity(id, 'ssh');
  await gw.flushActivity();
  assert.deepEqual(api.activity.at(-1).items.map((i) => [i.id, i.via]).sort(), [[id, 'https'], [id, 'ssh']]);
  await runner.remove(id);
});

test('ssh into a task: options nobody can add to, sftp as a subsystem, commands as one word', () => {
  const base = { keyFile: '/var/lib/beedazzle-gateway/tasks/srv_x/key-enter', ip: '10.42.128.7' };
  const shell = enterArgv({ ...base, tty: true });
  for (const o of ['-e', 'none', 'ClearAllForwardings=yes', 'StrictHostKeyChecking=no', 'UserKnownHostsFile=/dev/null', 'IdentitiesOnly=yes', 'PermitLocalCommand=no']) assert.ok(shell.includes(o), o);
  assert.deepEqual(shell.slice(-3), ['-tt', '--', 'root@10.42.128.7']);
  const cmd = enterArgv({ ...base, tty: false, command: '-oProxyCommand=sh rsync --server .' });
  assert.deepEqual(cmd.slice(-4), ['-T', '--', 'root@10.42.128.7', '-oProxyCommand=sh rsync --server .']);
  for (const c of ['internal-sftp', '/usr/lib/openssh/sftp-server', 'sftp']) assert.deepEqual(enterArgv({ ...base, command: c }).slice(-5), ['-T', '-s', '--', 'root@10.42.128.7', 'sftp']);
  assert.throws(() => enterArgv({ ...base, ip: '10.0.0.1 -oProxyCommand=x' }), (e) => e.code === 'no_address');

  // The remote shell gets back exactly what was quoted.
  for (const s of ["it's", '$(id) `id` $HOME', 'a\nb', "'''", '-n', '']) assert.equal(execFileSync('sh', ['-c', `printf %s ${shq(s)}`], { encoding: 'utf8' }), s);
  assert.equal(execCommand({ command: 'ls', cwd: "/root/it's", timeoutMs: 1500 }), `cd -- '/root/it'\\''s' && exec timeout -k 2 2 sh -c 'ls'`);
});

test('authorized_keys: each key forced into bd-enter for its own server, nothing else gets in', () => {
  const good = sshKeyPair('mine').publicKey;
  const blob = good.split(' ')[1];
  const other = sshKeyPair('other').publicKey;
  const servers = {
    srv_B000000000000000: { keys: [{ id: 'key_B000000000000001', public_key: good }] },
    srv_A000000000000000: { keys: [{ id: 'key_A000000000000001', public_key: good }, { id: 'key_A000000000000002', public_key: other }] },
    'srv_x" ,command="sh': { keys: [{ id: 'key_X000000000000001', public_key: other }] },
    srv_C000000000000000: {
      keys: [
        { id: 'key_C000000000000001', public_key: `${good}\nssh-ed25519 ${blob} evil` },
        { id: 'key_C000000000000002', public_key: `command="sh" ${good}` },
        { id: 'key_C000000000000003', public_key: `ssh-ed25519 ${blob} "quoted"` },
        { id: 'key_C000000000000004', public_key: `ssh-ed25519 ${blob.slice(0, -4)}` },
        { id: 'key_C000000000000005', public_key: `ssh-ed25519 ${Buffer.from('ssh-rsa not an ed25519 key at all, but base64').toString('base64')}` },
        { id: 'key_C" command="sh', public_key: other },
        { id: 'key_C000000000000006', public_key: `ssh-ed25519  ${blob}` },
      ],
    },
  };
  const { text, skipped } = authorizedKeys(servers, '/usr/local/bin/bd-enter');
  const lines = text.trim().split('\n');
  assert.deepEqual(lines, [
    `restrict,pty,command="/usr/local/bin/bd-enter srv_A000000000000000 key_A000000000000001" ssh-ed25519 ${blob} key_A000000000000001`,
    `restrict,pty,command="/usr/local/bin/bd-enter srv_A000000000000000 key_A000000000000002" ${other.split(' ').slice(0, 2).join(' ')} key_A000000000000002`,
  ]);
  assert.ok(skipped.some((s) => s.id === 'srv_B000000000000000' && s.why === 'on another server'));
  assert.equal(skipped.filter((s) => s.id === 'srv_C000000000000000').length, 7);
  assert.equal(keyBlob(good), blob);
  assert.equal(keyBlob(`${good} `), null);

  // OpenSSH itself reads every line as options + one ed25519 key (where ssh-keygen is installed).
  let sshKeygen = true;
  try {
    execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
  } catch (e) {
    sshKeygen = e.code !== 'ENOENT';
  }
  if (sshKeygen) {
    const file = path.join(dataDir, 'check_keys');
    fs.writeFileSync(file, text);
    const out = execFileSync('ssh-keygen', ['-l', '-f', file], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(out.length, 2);
    for (const l of out) assert.match(l, /^256 SHA256:\S+ key_A00000000000000[12] \(ED25519\)$/);
  }
});

test('keys and routes from the API are checked; the file sshd reads is written whole', async () => {
  const id = 'srv_Keys000000000001';
  await assert.rejects(runner.setKeys(id, [{ id: 'key_Keys000000000001', public_key: `${sshKeyPair().publicKey}\nssh-ed25519 AAAA x` }]), (e) => e.status === 400 && e.code === 'bad_key');
  await assert.rejects(runner.setKeys(id, [{ id: 'key with space', public_key: sshKeyPair().publicKey }]), (e) => e.code === 'bad_key');
  await assert.rejects(runner.setRoute(id, { host: 'bad host.run.beedazzle.app', port: 80 }), (e) => e.code === 'bad_route');
  await assert.rejects(runner.setRoute(id, { host: 'ok.run.beedazzle.app', port: 70000 }), (e) => e.code === 'bad_route');
  await runner.setKeys(id, [newKey('key_Keys000000000001')]);
  const file = path.join(dataDir, 'ssh', 'authorized_keys');
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`command="/usr/local/bin/bd-enter ${id} key_Keys000000000001"`));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['authorized_keys'], 'no temporary file left behind');
  // A sync replaces everything: this server is gone from it.
  await runner.sync([]);
  assert.equal(fs.readFileSync(file, 'utf8'), '');
  assert.equal(fs.statSync(path.join(dataDir, 'state.json')).mode & 0o777, 0o600);
});

test('listen(): the ingress, the control socket and bd-enter\'s answer, wired together', async () => {
  const { ctlCall } = await import('../src/servers-ctl.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-gateway-listen-'));
  const id = 'srv_Listening0000001';
  // A "task": the app a server exposes, here on this machine.
  const app = http.createServer((req, res) => res.end(`hello from ${req.headers.host} ${req.headers['x-forwarded-proto']}`));
  await listen(app, 8914);
  const backend = {
    ipOf: (x) => (x === id ? '127.0.0.1' : null),
    idOfIp: (ip) => (ip === '127.0.0.1' ? id : null),
    enterKeyFile: (x) => path.join(dir, 'tasks', x, 'key-enter'),
    list: async () => [],
    reconcile: async () => [],
  };
  const gw2 = createGateway({
    config: { ...config, dataDir: dir, ctlSocket: path.join(dir, 'run', 'ctl.sock'), listen: { host: '127.0.0.1', port: 8913 }, ingress: { host: '127.0.0.1', port: 8915 } },
    credentials: staticCredentials(CREDS), backend, log,
  });
  try {
    await gw2.listen();
    const client = createRunnerClient({ url: 'http://127.0.0.1:8913', secret: SECRET });
    await client.sync([{ id, route: { host: 'app-ada.run.beedazzle.app', port: 8914 }, keys: [newKey('key_Listening000001A')] }]);

    const body = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: 8915, path: '/', headers: { host: 'app-ada.run.beedazzle.app', 'x-forwarded-proto': 'https' } }, (res) => {
        let s = '';
        res.on('data', (b) => (s += b));
        res.on('end', () => resolve(`${res.statusCode} ${s}`));
      }).on('error', reject);
    });
    assert.equal(body, '200 hello from app-ada.run.beedazzle.app https');
    const unknown = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: 8915, path: '/', headers: { host: 'nobody-here.run.beedazzle.app' } }, (res) => (res.resume(), resolve(res.statusCode))));
    assert.equal(unknown, 404);

    const sock = path.join(dir, 'run', 'ctl.sock');
    assert.equal(fs.statSync(sock).mode & 0o777, 0o660, 'group `bd` (bd-enter) may use the socket');
    const r = await ctlCall(sock, { op: 'enter', id, key: 'key_Listening000001A', tty: false, command: 'ls -la' }, 5000);
    assert.deepEqual(r.argv.slice(-4), ['-T', '--', 'root@127.0.0.1', 'ls -la']);
    await assert.rejects(ctlCall(sock, { op: 'enter', id, key: 'key_SomeoneElse00001', tty: true }, 5000), (e) => e.status === 403);
    assert.deepEqual((await ctlCall(sock, { op: 'who', ip: '127.0.0.1' }, 5000)).id, id);
  } finally {
    await gw2.close();
    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(api.activity.some((a) => a.items.some((i) => i.id === id && i.via === 'https')), 'the request counted as activity');
});
