// Agent servers on this machine's Docker, end to end through the MCP endpoint: create, exec, files,
// a service on the web (HTTP and WebSocket through the edge), isolation (another server, the host's
// services, the metadata address, mail ports), limits (memory, processes, CPU, output, time), plans
// and owner-only access, idle stop and waking on a web request, an SSH connection and a tool call,
// temporary servers, and delete leaving nothing behind. Everything Docker-side is named bd-test-.
//
// Runs where Docker answers (skipped in CI unless BEEDAZZLE_DOCKER_TEST=1). The first run builds the
// server image (ops/servers/image), which needs the network.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PORT = 8896;
const EDGE = 8901;
const SSHD = 2222;
const HOST_SERVICE = 8919;
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-test-servers-'));
Object.assign(process.env, {
  BD_DEV: '1', API_URL: `http://127.0.0.1:${PORT}`, WEB_URL: 'http://localhost:5197',
  SERVERS_PROVIDER: 'docker', SERVERS_DOCKER_PREFIX: 'bd-test-', SERVERS_STATE_DIR: STATE, SERVERS_EDGE_PORT: String(EDGE),
  SERVERS_URL_PORT: String(EDGE), SERVERS_DOMAIN: 'localhost', SERVERS_LOCAL_SSHD_PORT: String(SSHD), SERVERS_SSH_HOST: '127.0.0.1',
});

const { dockerVersion, docker } = await import('../src/servers-docker.js');
const version = await dockerVersion();
const skip = !version ? 'Docker is not available' : process.env.CI && process.env.BEEDAZZLE_DOCKER_TEST !== '1' ? 'set BEEDAZZLE_DOCKER_TEST=1 to run in CI' : false;

const { createApp } = await import('../src/main.js');
const { config } = await import('../src/config.js');
const { sentForTests } = await import('../src/email.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const PRO = { name: 'Pro', servers: { max: 3, running: 2, hours_per_month: 100, sizes: ['small'] } };
const plans = new Map(); // user id -> plan limits
const app = skip ? null : createApp({ dbFile: ':memory:', planLimits: (id) => plans.get(id) ?? { servers: null } });
const BASE = `http://127.0.0.1:${PORT}`;
let hostListener;
const people = {};

function client(ip) {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(BASE + p, {
      method, headers: { 'content-type': 'application/json', 'x-real-ip': ip, origin: 'http://localhost:5197', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
async function person(name, ip, plan) {
  const web = client(ip);
  const email = `${name}@example.com`;
  await web('POST', '/api/auth/start', { email });
  const code = /code is (\d{6})/.exec(sentForTests.filter((m) => m.to === email).at(-1).text)[1];
  const user = (await web('POST', '/api/auth/verify', { email, code })).body.user;
  if (plan) plans.set(user.id, plan);
  const secret = (await web('POST', '/api/tokens', { name: `${name}'s agent` })).body.secret;
  const mcp = new Client({ name: 'servers-test', version: '0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
  const call = async (tool, args = {}) => {
    const r = await mcp.callTool({ name: tool, arguments: args }, undefined, { timeout: 180_000 });
    const text = r.content[0]?.text ?? '';
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      value = text;
    }
    return { error: r.isError ? text : null, value };
  };
  const ok = async (tool, args) => {
    const r = await call(tool, args);
    assert.equal(r.error, null, `${tool}: ${r.error}`);
    return r.value;
  };
  const sh = async (server, command, extra = {}) => ok('server_exec', { server, command, ...extra });
  return { web, user, mcp, call, ok, sh };
}

// A request through the edge, as a browser would make it to the server's address.
function viaEdge(url, pathname = '/') {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: EDGE, path: pathname, headers: { host: u.host } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}
const containerOf = (id) => `bd-test-srv-${id}`;
async function running(id) {
  const r = await docker(['inspect', '--format', '{{.State.Running}}', containerOf(id)]);
  return r.code === 0 && r.stdout.trim() === 'true';
}
const stateOf = (id) => ({ ...app.h.get('SELECT state, stop_reason FROM servers WHERE id = ?', id) });
const hostIp = () => {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !/^(172|10)\./.test(a.address)) return a.address;
  return null;
};
const ssh = (key, command) => new Promise((resolve) => {
  execFile('ssh', ['-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'BatchMode=yes',
    '-p', String(SSHD), `${os.userInfo().username}@127.0.0.1`, command], { timeout: 120_000 }, (err, stdout, stderr) => resolve({ code: err ? err.code ?? 1 : 0, stdout, stderr }));
});

const RELAY = `import http from 'node:http';
import crypto from 'node:crypto';
const s = http.createServer((q, r) => r.end('relay ok ' + q.headers['x-forwarded-proto']));
s.on('upgrade', (q, sock) => {
  const accept = crypto.createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n');
  sock.pipe(sock);
});
s.listen(8080);
`;

before(async () => {
  if (skip) return;
  await new Promise((r) => app.server.listen(PORT, '127.0.0.1', r));
  hostListener = http.createServer((q, r) => r.end('host service')).listen(HOST_SERVICE, '0.0.0.0');
  people.alice = await person('alice', '198.51.100.31', PRO);
  people.bob = await person('bob', '198.51.100.32', PRO);
  people.carol = await person('carol', '198.51.100.33', null);
});

after(async () => {
  if (skip) return;
  for (const p of Object.values(people)) await p.mcp.close().catch(() => {});
  hostListener?.close();
  const provider = await app.servers.provider();
  await app.servers.close();
  await provider.destroyAll({ image: process.env.BD_KEEP_TEST_IMAGE !== '1' });
  const left = (await docker(['ps', '-a', '--filter', 'name=bd-test-', '--format', '{{.Names}}'])).stdout.trim();
  fs.rmSync(STATE, { recursive: true, force: true });
  app.server.close();
  assert.equal(left, '', 'every bd-test- container is gone');
});

let relay;
let other;

test('an agent sees the server tools, creates a server and runs commands on it as root', { skip }, async () => {
  const { tools } = await people.alice.mcp.listTools();
  for (const t of ['server_create', 'server_exec', 'server_expose', 'server_ssh', 'server_delete']) assert.ok(tools.some((x) => x.name === t), t);
  const created = await people.alice.ok('server_create', { name: 'relay', kind: 'keep' });
  relay = created.server;
  assert.equal(relay.state, 'running');
  assert.ok(await running(relay.id));
  const out = await people.alice.sh('relay', 'id -u; echo $BD_SERVER_ID; pwd; node --version; git --version >/dev/null && echo git');
  assert.equal(out.exit_code, 0);
  const lines = out.stdout.trim().split('\n');
  assert.equal(lines[0], '0');
  assert.equal(lines[1], relay.id);
  assert.equal(lines[2], '/root');
  assert.match(lines[3], /^v24\./);
  assert.equal(lines[4], 'git');
  const listed = await people.alice.ok('server_list');
  assert.equal(listed.servers.length, 1);
  assert.equal(listed.plan.hours_per_month, 100);
});

test('a service runs in its own folder, made if it is missing (never in /root instead), and setting it again restarts it', { skip }, async () => {
  const service = { server: 'relay', command: 'echo "$$ $(pwd)" > /tmp/where; exec sleep 600', cwd: '/root/not/there/yet' };
  const where = async (not = '') => {
    for (let i = 0; i < 40; i++) {
      const out = (await people.alice.ok('server_exec', { server: 'relay', command: 'cat /tmp/where 2>/dev/null || true' })).stdout.trim();
      if (out && out !== not) return out;
      await new Promise((res) => setTimeout(res, 150));
    }
    return not;
  };
  await people.alice.ok('server_service', service);
  const first = await where();
  assert.match(first, /^\d+ \/root\/not\/there\/yet$/);
  await people.alice.ok('server_service', service);
  assert.notEqual(await where(first), first, 'another process runs now');
  await people.alice.ok('server_service', { server: 'relay', command: '' });
});

test('a service on the web: files, the service, an address, HTTP and WebSocket through the edge', { skip }, async () => {
  const w = await people.alice.ok('server_write_file', { server: 'relay', path: 'relay/relay.mjs', content: RELAY });
  assert.equal(w.path, '/root/relay/relay.mjs');
  await people.alice.ok('server_service', { server: 'relay', command: 'node relay.mjs', cwd: '/root/relay' });
  const { url } = await people.alice.ok('server_expose', { server: 'relay', port: 8080 });
  assert.equal(url, `http://relay-alice.localhost:${EDGE}`);
  let r;
  for (let i = 0; i < 40; i++) {
    r = await viaEdge(url);
    if (r.status === 200) break;
    await new Promise((res) => setTimeout(res, 150));
  }
  assert.equal(r.status, 200);
  assert.equal(r.body, 'relay ok http');
  assert.equal((await viaEdge(`http://nobody-alice.localhost:${EDGE}`)).status, 404);
  // WebSocket upgrade, then bytes both ways.
  const sock = net.connect(EDGE, '127.0.0.1');
  const got = await new Promise((resolve) => {
    let buf = '';
    sock.on('data', (c) => {
      buf += c;
      if (buf.includes('\r\n\r\n') && !buf.includes('ping-bytes')) sock.write('ping-bytes');
      if (buf.includes('ping-bytes')) resolve(buf);
    });
    sock.write(`GET /chat HTTP/1.1\r\nHost: relay-alice.localhost:${EDGE}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  });
  sock.destroy();
  assert.match(got, /^HTTP\/1\.1 101/);
  const logs = await people.alice.ok('server_logs', { server: 'relay' });
  assert.match(logs, /starting: node relay\.mjs/);
});

test('isolation: no other server, no host service, no metadata address, no mail, no private addresses through the proxy', { skip }, async () => {
  other = (await people.bob.ok('server_create', { name: 'other' })).server;
  await people.bob.ok('server_exec', { server: 'other', command: "nohup node -e \"require('http').createServer((q,r)=>r.end('bob')).listen(8080)\" >/dev/null 2>&1 &" });
  const bobIp = (await people.bob.sh('other', 'hostname -i')).stdout.trim().split(/\s+/)[0];
  assert.match(bobIp, /^\d+\.\d+\.\d+\.\d+$/);
  const lan = hostIp();
  const direct = ['169.254.169.254:80', `${bobIp}:8080`, `172.17.0.1:${HOST_SERVICE}`, `127.0.0.1:${PORT}`, ...(lan ? [`${lan}:${HOST_SERVICE}`] : [])];
  for (const target of direct) {
    const r = await people.alice.sh('relay', `curl -sS --noproxy '*' -m 3 -o /dev/null -w '%{http_code}' http://${target}/`);
    assert.notEqual(r.exit_code, 0, `reached ${target} directly: ${r.stdout}`);
  }
  // The proxy, the only way out, refuses the same places by number and by name, and mail ports.
  for (const target of ['169.254.169.254', `${bobIp}:8080`, `172.17.0.1:${HOST_SERVICE}`, 'localhost:8080', ...(lan ? [`${lan}:${HOST_SERVICE}`] : [])]) {
    const r = await people.alice.sh('relay', `curl -sS -m 5 -x http://egress:3128 --noproxy '' -o /dev/null -w '%{http_code}' http://${target}/`);
    assert.equal(r.stdout.trim(), '403', `proxy let ${target} through`);
  }
  const unknown = await people.alice.sh('relay', "curl -sS -m 5 -x http://egress:3128 --noproxy '' -o /dev/null -w '%{http_code}' http://host.docker.internal/");
  assert.match(unknown.stdout.trim(), /^(403|502)$/);
  const mail = await people.alice.sh('relay', `curl -sS -m 5 -p -o /dev/null -w '%{http_code}' http://203.0.113.10:25/`);
  assert.notEqual(mail.exit_code, 0);
  assert.match(mail.stderr, /403|CONNECT/);
  if (process.env.BEEDAZZLE_NET_TEST === '1') {
    const web = await people.alice.sh('relay', "curl -sS -m 15 -o /dev/null -w '%{http_code}' https://example.com/");
    assert.equal(web.stdout.trim(), '200');
  }
});

test('limits: memory, processes, CPU, output size and time', { skip }, async () => {
  const cg = await people.alice.sh('relay', 'cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/pids.max /sys/fs/cgroup/cpu.max');
  assert.deepEqual(cg.stdout.trim().split('\n'), [String(1024 * 1024 * 1024), '512', '50000 100000']);
  const mem = await people.alice.sh('relay', 'node -e "const a=[];for(;;)a.push(Buffer.alloc(5e7,1))"', { timeout_seconds: 60 });
  assert.notEqual(mem.exit_code, 0, 'a process past the memory limit is killed');
  await people.alice.sh('relay', "for i in $(seq 700); do sleep 2 & done 2>/dev/null; true", { timeout_seconds: 30 });
  let events = null;
  for (let i = 0; i < 20 && events?.exit_code !== 0; i++) {
    await new Promise((r) => setTimeout(r, 500)); // until the sleeps end and a new process can start
    events = await people.alice.sh('relay', 'cat /sys/fs/cgroup/pids.events');
  }
  assert.match(events.stdout, /^max [1-9]/m, 'starting more than 512 processes fails');
  const big = await people.alice.sh('relay', "head -c 300000 /dev/zero | tr '\\0' a");
  assert.equal(big.stdout.length, 100_000, JSON.stringify({ ...big, stdout: big.stdout.slice(0, 40) }));
  assert.equal(big.truncated, true);
  const slow = await people.alice.sh('relay', 'sleep 30', { timeout_seconds: 1 });
  assert.equal(slow.timed_out, true);
  assert.ok(slow.ms < 10_000);
  assert.ok(await running(relay.id), 'the server survives all of it');
});

test('plans and owners: no plan, someone else\'s server, too many at once', { skip }, async () => {
  const none = await people.carol.call('server_create', { name: 'x' });
  assert.match(none.error, /plan doesn't include servers/);
  const notHers = await people.bob.call('server_exec', { server: 'relay', command: 'true' });
  assert.match(notHers.error, /no server "relay"/);
  const byId = await people.bob.call('server_delete', { server: relay.id });
  assert.match(byId.error, /no server/);
  assert.equal((await people.bob.web('GET', '/api/servers')).body.servers.map((s) => s.name).join(), 'other');
  assert.equal((await people.bob.web('POST', `/api/servers/${relay.id}/stop`)).status, 404);
  // Two running at once is the plan's limit: a third may be created only once one stops.
  await people.alice.ok('server_create', { name: 'second', kind: 'ephemeral' });
  const third = await people.alice.call('server_create', { name: 'third' });
  assert.match(third.error, /as many as your plan runs at once/);
  await people.alice.ok('server_delete', { server: 'second' });
});

test('a kept server stops when idle, keeps /root and wakes on a web request', { skip }, async () => {
  config.servers.idleMinutes = 0.001;
  await new Promise((r) => setTimeout(r, 200));
  await app.servers.sweep();
  assert.deepEqual(stateOf(relay.id), { state: 'stopped', stop_reason: 'idle' });
  assert.equal(await running(relay.id), false);
  config.servers.idleMinutes = 15;
  const started = Date.now();
  const r = await viaEdge(`http://relay-alice.localhost:${EDGE}`);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.body, 'relay ok http', 'the service came back from the kept /root');
  assert.equal(stateOf(relay.id).state, 'running');
  assert.ok(Date.now() - started < 30_000);
  const events = (await people.alice.web('GET', `/api/servers/${relay.id}/events`)).body.events;
  assert.ok(events.some((e) => e.action === 'server_started' && e.detail.via === 'https'));
  assert.ok(events.some((e) => e.action === 'server_stopped' && e.detail.reason === 'idle'));
});

test('SSH: a key opens only its own server, wakes it, and stops working once revoked', { skip }, async () => {
  const k = await people.alice.ok('server_ssh', { server: 'relay', name: 'test' });
  assert.equal(k.port, SSHD);
  assert.match(k.private_key, /^-----BEGIN OPENSSH PRIVATE KEY-----/);
  const keyFile = path.join(STATE, 'alice-key');
  fs.writeFileSync(keyFile, k.private_key, { mode: 0o600 });
  const kb = await people.bob.ok('server_ssh', { server: 'other' });
  const bobKey = path.join(STATE, 'bob-key');
  fs.writeFileSync(bobKey, kb.private_key, { mode: 0o600 });
  await new Promise((r) => setTimeout(r, 300)); // sshd starts with the first key
  // Stop it, then connect: the connection wakes it.
  await people.alice.ok('server_stop', { server: 'relay' });
  assert.equal(await running(relay.id), false);
  const a = await ssh(keyFile, 'echo $BD_SERVER_ID; head -c 18 /root/relay/relay.mjs');
  assert.equal(a.code, 0, a.stderr);
  assert.deepEqual(a.stdout.trim().split('\n'), [relay.id, 'import http from \'']);
  const b = await ssh(bobKey, 'echo $BD_SERVER_ID');
  assert.equal(b.stdout.trim(), other.id, 'bob\'s key lands on bob\'s server');
  // The command is run on the server, never on the gateway.
  const sneaky = await ssh(keyFile, 'echo $BD_SERVER_ID; cat /etc/hostname');
  assert.equal(sneaky.stdout.trim().split('\n')[1], 'relay');
  const server = (await people.alice.web('GET', '/api/servers')).body.servers.find((s) => s.id === relay.id);
  const key = server.keys.find((x) => x.fingerprint === k.fingerprint);
  assert.ok(key.last_used_at);
  assert.equal((await people.alice.web('DELETE', `/api/servers/${relay.id}/keys/${key.id}`)).status, 200);
  const revoked = await ssh(keyFile, 'true');
  assert.notEqual(revoked.code, 0);
});

test('a temporary server is deleted when idle; a tool call wakes a stopped kept server', { skip }, async () => {
  const tmp = (await people.bob.ok('server_create', { name: 'scratch', kind: 'ephemeral' })).server;
  assert.ok(tmp.expires_at > Date.now());
  await people.bob.ok('server_stop', { server: 'other' });
  config.servers.ephemeralIdleMinutes = 0.001;
  await new Promise((r) => setTimeout(r, 200));
  await app.servers.sweep();
  config.servers.ephemeralIdleMinutes = 30;
  assert.equal(stateOf(tmp.id).state, 'deleted');
  assert.equal((await docker(['ps', '-a', '--filter', `label=app.beedazzle.server=${tmp.id}`, '--format', '{{.Names}}'])).stdout.trim(), '');
  assert.equal(await running(other.id), false);
  const woke = await people.bob.sh('other', 'echo awake');
  assert.equal(woke.stdout.trim(), 'awake');
  assert.equal(stateOf(other.id).state, 'running');
});

test('server hours are counted per server and per account', { skip }, async () => {
  const o = (await people.alice.web('GET', '/api/servers')).body;
  assert.ok(o.usage.hours > 0);
  assert.ok(o.usage.by_server.some((s) => s.id === relay.id && s.hours > 0));
  assert.equal(o.usage.hours_left, Math.round((100 - o.usage.hours) * 10_000) / 10_000);
  const runs = app.h.all('SELECT * FROM server_runs WHERE server_id = ?', relay.id);
  assert.ok(runs.length >= 3, 'one run per start');
  assert.equal(runs.filter((r) => r.stopped_at === null).length, 1);
});

test('delete removes the container, network, files, address and keys', { skip }, async () => {
  await people.alice.ok('server_ssh', { server: 'relay' });
  assert.ok(fs.readFileSync(path.join(STATE, 'ssh', 'authorized_keys'), 'utf8').includes(relay.id));
  await people.alice.ok('server_delete', { server: 'relay' });
  for (const kind of ['ps -a', 'network ls', 'volume ls']) {
    const out = (await docker([...kind.split(' '), '--filter', `label=app.beedazzle.server=${relay.id}`, '--format', '{{.Name}}{{.Names}}'])).stdout.trim();
    assert.equal(out, '', `${kind} still has ${out}`);
  }
  assert.equal((await viaEdge(`http://relay-alice.localhost:${EDGE}`)).status, 404);
  assert.ok(!fs.readFileSync(path.join(STATE, 'ssh', 'authorized_keys'), 'utf8').includes(relay.id));
  assert.equal(stateOf(relay.id).state, 'deleted');
  const again = await people.alice.ok('server_create', { name: 'relay' });
  assert.equal(again.server.state, 'running', 'the name is free again');
  await people.alice.ok('server_delete', { server: 'relay' });
});
