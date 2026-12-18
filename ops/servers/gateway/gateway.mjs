// beedazzle-gateway: the agent-server gateway on AWS (ops/servers/README.md). One Node process that
//   - answers the runner protocol (server/src/servers-runner.js) from the BeeDazzle API on 127.0.0.1:7070,
//     behind Caddy (gw.run.beedazzle.app:7443), every request signed;
//   - runs servers as ECS tasks on Fargate (fargate.mjs);
//   - is the ingress for https://<name>-<handle>.run.beedazzle.app (servers-edge.mjs) on 127.0.0.1:8080;
//   - writes the authorized_keys of the sshd people's agents connect to, and answers bd-enter on the
//     control socket (servers-ctl.js) with the ssh that opens their session in the task;
//   - tells the API when a stopped server is wanted (wake), used (activity) or stopped by itself (events).
// State (routes, keys, tasks) is /var/lib/beedazzle-gateway/state.json. Importing this file starts
// nothing: createGateway() for the tests, the entry at the bottom for systemd.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nonceCache, runnerKeys, signedFetch, verifyRequest } from '../../../server/src/servers-runner.js';
import { createEdge } from '../../../server/src/servers-edge.mjs';
import { serveCtl } from '../../../server/src/servers-ctl.js';
import { ecsClient, imdsCredentials, s3Bucket, ssmClient } from './aws.mjs';
import { SERVER_ID, atomicWrite, createFargate, enterArgv } from './fargate.mjs';

export { SERVER_ID };
export const KEY_ID = /^key_[A-Za-z0-9]{16}$/;
export const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/=]+( [\w.@-]{0,60})?$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const MAX_BODY = 48 << 20; // files arrive base64 in the body

const httpError = (status, code, message) => Object.assign(new Error(message), { status, code });

/** The base64 blob of an ed25519 public key line, or null: the line, its base64 and the key inside must all be exact. */
export function keyBlob(line) {
  const s = String(line ?? '');
  if (!PUBLIC_KEY.test(s)) return null;
  const blob = s.split(' ')[1];
  const raw = Buffer.from(blob, 'base64');
  if (raw.toString('base64') !== blob || raw.length !== 51 || raw.readUInt32BE(0) !== 11 || raw.toString('latin1', 4, 15) !== 'ssh-ed25519' || raw.readUInt32BE(15) !== 32) return null;
  return blob;
}

/**
 * The authorized_keys file for the gateway's sshd: each key may only run bd-enter for its own server.
 * Only checked ids and the key's own base64 go into a line (never its comment), so nothing from the
 * API can add options or lines. sshd uses the first line a key matches, so a key on two servers
 * stays only on the first (ids sorted); the API makes a new key for each server, so it never happens.
 */
export function authorizedKeys(servers, enter = '/usr/local/bin/bd-enter') {
  const lines = [];
  const skipped = [];
  const seen = new Set();
  for (const id of Object.keys(servers).sort()) {
    if (!SERVER_ID.test(id)) continue;
    for (const k of servers[id]?.keys ?? []) {
      const blob = keyBlob(k?.public_key);
      if (!blob || !KEY_ID.test(String(k?.id))) skipped.push({ id, key: String(k?.id ?? '').slice(0, 40), why: 'invalid' });
      else if (seen.has(blob)) skipped.push({ id, key: k.id, why: 'on another server' });
      else {
        seen.add(blob);
        lines.push(`restrict,pty,command="${enter} ${id} ${k.id}" ssh-ed25519 ${blob} ${k.id}`);
      }
    }
  }
  return { text: lines.length ? `${lines.join('\n')}\n` : '', skipped };
}

/** The gateway's state file: { servers: { [id]: { route, keys, task, snapshot } }, cleanup }. Saved whole, atomically. */
export function createState(file) {
  const data = { servers: {}, cleanup: [] };
  try {
    Object.assign(data, JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${file}: ${e.message}`); // never start over on a bad file: it knows the running tasks
  }
  return {
    data,
    get: (id) => (data.servers[id] ??= {}),
    peek: (id) => data.servers[id] ?? null,
    drop: (id) => void delete data.servers[id],
    all: () => data.servers,
    save: () => atomicWrite(file, JSON.stringify(data), 0o600),
  };
}

function readEnvFile(file) {
  const out = {};
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** The gateway's settings: the environment first (systemd's EnvironmentFile), then the env file itself. */
export function loadConfig(env = process.env, file = '/etc/beedazzle-gateway/env') {
  const fromFile = readEnvFile(file);
  const get = (k, d = '') => env[k] ?? fromFile[k] ?? d;
  const addr = (v) => {
    const m = /^(.*):(\d+)$/.exec(v);
    return { host: m[1], port: Number(m[2]) };
  };
  return {
    region: get('AWS_REGION', 'us-east-1'),
    apiUrl: get('API_URL', 'https://api.beedazzle.app').replace(/\/$/, ''),
    runnerSecret: get('RUNNER_SECRET'),
    secretParameter: get('RUNNER_SECRET_PARAMETER', '/beedazzle/servers/runner-secret'),
    cluster: get('ECS_CLUSTER', 'bd-servers'),
    taskDefinition: get('TASK_DEFINITION', 'beedazzle-server'), // provision.sh registers it; ECS runs its newest revision
    subnets: get('TASK_SUBNETS').split(',').map((s) => s.trim()).filter(Boolean),
    securityGroup: get('TASK_SECURITY_GROUP'),
    bucket: get('FILES_BUCKET'),
    dataDir: get('DATA_DIR', '/var/lib/beedazzle-gateway'),
    ctlSocket: get('CTL_SOCKET', '/run/beedazzle-gateway/ctl.sock'),
    listen: addr(get('LISTEN', '127.0.0.1:7070')),
    ingress: addr(get('INGRESS', '127.0.0.1:8080')),
    enterCommand: get('ENTER_COMMAND', '/usr/local/bin/bd-enter'),
    version: get('BD_GATEWAY_VERSION', 'dev'),
    // Stand-ins for AWS, for tests only.
    awsEndpoint: get('GATEWAY_AWS_ENDPOINT'),
    s3Endpoint: get('GATEWAY_S3_ENDPOINT'),
    imdsEndpoint: get('GATEWAY_IMDS_ENDPOINT', 'http://169.254.169.254'),
  };
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (b) => {
      size += b.length;
      if (size > max) {
        reject(httpError(413, 'too_large', 'The request is too large.'));
        req.destroy();
      } else parts.push(b);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

/**
 * config: loadConfig()'s shape, with runnerSecret. credentials: an async function (aws.mjs).
 * backend, ecs, s3, transport, keyPair, fetchImpl and pollMs are for the tests.
 */
export function createGateway({ config, credentials, backend = null, ecs = null, s3 = null, transport, keyPair, fetchImpl = fetch, log = console, pollMs }) {
  if (!/^[\w./-]+$/.test(config.enterCommand)) throw new Error('ENTER_COMMAND must be a plain path.');
  const keys = runnerKeys(config.runnerSecret);
  const nonces = nonceCache();
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.chmodSync(config.dataDir, 0o750); // the `bd` group reaches ssh/authorized_keys and its tasks' key-enter files
  const state = createState(path.join(config.dataDir, 'state.json'));
  ecs ??= ecsClient({ region: config.region, credentials, endpoint: config.awsEndpoint, fetchImpl });
  s3 ??= s3Bucket({ bucket: config.bucket, region: config.region, credentials, endpoint: config.s3Endpoint, fetchImpl });
  backend ??= createFargate({ ecs, s3, state, config, log, ...(transport ? { transport } : {}), ...(keyPair ? { keyPair } : {}), ...(pollMs ? { pollMs } : {}) });

  const toApi = (method, p, body, timeoutMs) => signedFetch(keys.toApi, config.apiUrl, method, p, body, { timeoutMs, fetchImpl });

  // ---- routes and keys ----
  let routes = new Map(); // host -> { id, port }
  function indexRoutes() {
    routes = new Map();
    for (const [id, r] of Object.entries(state.all())) if (r.route?.host) routes.set(r.route.host, { id, port: r.route.port });
  }
  indexRoutes();

  function checkRoute(route) {
    if (route == null || route.host == null) return null;
    const host = String(route.host).toLowerCase();
    const port = Number(route.port);
    if (!HOST.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw httpError(400, 'bad_route', 'A route is { host, port } with a hostname and a port from 1 to 65535.');
    return { host, port };
  }
  const checkKeys = (list) => {
    if (!Array.isArray(list)) throw httpError(400, 'bad_keys', 'keys must be a list.');
    return list.map((k) => {
      if (!KEY_ID.test(String(k?.id)) || !keyBlob(k?.public_key)) throw httpError(400, 'bad_key', 'Each key is { id: "key_…", public_key: "ssh-ed25519 …" }.');
      return { id: k.id, public_key: k.public_key };
    });
  };

  function writeKeys() {
    const { text, skipped } = authorizedKeys(state.all(), config.enterCommand);
    for (const s of skipped) log.warn(`[gateway] key ${s.key} of ${s.id} left out: ${s.why}`);
    const dir = path.join(config.dataDir, 'ssh');
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o750);
    atomicWrite(path.join(dir, 'authorized_keys'), text, 0o640); // sshd reads it as `bd`
  }

  function setRoute(id, route) {
    const r = checkRoute(route);
    for (const [other, rec] of Object.entries(state.all())) if (r && other !== id && rec.route?.host === r.host) rec.route = null;
    state.get(id).route = r;
    state.save();
    indexRoutes();
  }

  function setKeys(id, list) {
    state.get(id).keys = checkKeys(list);
    state.save();
    writeKeys();
  }

  // The whole wanted state, after the API restarts: entries that fail the checks are left out.
  function sync(body) {
    if (!Array.isArray(body?.servers)) throw httpError(400, 'bad_request', 'servers must be a list.');
    const wanted = new Map();
    let skipped = 0;
    for (const s of body.servers) {
      if (!SERVER_ID.test(String(s?.id))) {
        skipped++;
        continue;
      }
      let route = null;
      try {
        route = checkRoute(s.route);
      } catch {
        skipped++;
      }
      const list = (Array.isArray(s.keys) ? s.keys : []).filter((k) => KEY_ID.test(String(k?.id)) && keyBlob(k?.public_key)).map((k) => ({ id: k.id, public_key: k.public_key }));
      skipped += (Array.isArray(s.keys) ? s.keys.length : 0) - list.length;
      wanted.set(s.id, { route, keys: list });
    }
    for (const [id, rec] of Object.entries(state.all())) {
      if (wanted.has(id)) continue;
      rec.route = null;
      rec.keys = [];
      if (!rec.task && !rec.snapshot) state.drop(id);
    }
    for (const [id, w] of wanted) Object.assign(state.get(id), w);
    state.save();
    indexRoutes();
    writeKeys();
    return { ok: true, ...(skipped ? { skipped } : {}) };
  }

  // ---- calls to the API ----
  // One wake at a time per server; the API answers once the server runs (it calls our /start).
  const waking = new Map();
  function wake(id, via, key = null) {
    if (!waking.has(id)) {
      const body = { id, via, ...(KEY_ID.test(String(key ?? '')) ? { key } : {}) };
      waking.set(id, toApi('POST', '/v1/servers/runner/wake', body, 170_000)
        .then((r) => {
          if (r.ok === false) throw httpError(r.status ?? 503, r.code ?? 'wake_failed', r.error ?? 'The server could not start.');
          return { started: !!r.started };
        }, (e) => {
          log.warn(`[gateway] wake ${id}: ${e.message}`);
          throw httpError(502, 'api_unreachable', 'This server could not be started just now.');
        })
        .finally(() => waking.delete(id)));
    }
    return waking.get(id);
  }

  const activityQueue = new Map(); // "id via" -> { id, via, at }
  function noteActivity(id, via) {
    if (SERVER_ID.test(String(id))) activityQueue.set(`${id} ${via}`, { id, via: via === 'ssh' ? 'ssh' : 'https', at: Date.now() });
  }
  async function flushActivity() {
    if (!activityQueue.size) return;
    const items = [...activityQueue.values()];
    activityQueue.clear();
    try {
      await toApi('POST', '/v1/servers/runner/activity', { items }, 15_000);
    } catch (e) {
      for (const it of items) if (!activityQueue.has(`${it.id} ${it.via}`)) activityQueue.set(`${it.id} ${it.via}`, it);
      log.warn(`[gateway] activity: ${e.message}`);
    }
  }

  let events = [];
  async function flushEvents() {
    if (!events.length) return;
    const items = events.slice(0, 500);
    try {
      await toApi('POST', '/v1/servers/runner/events', { items }, 15_000);
      events = events.slice(items.length);
    } catch (e) {
      log.warn(`[gateway] events: ${e.message}`);
      events = events.slice(-1000);
    }
  }

  let ticking = false;
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      events.push(...(await backend.reconcile()));
    } catch (e) {
      log.warn(`[gateway] reconcile: ${e.message}`);
    }
    await flushEvents();
    ticking = false;
  }

  // ---- the ingress and bd-enter ----
  async function resolve(rawHost) {
    const host = String(rawHost ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    const hit = routes.get(host);
    if (!hit) return null;
    let ip = backend.ipOf(hit.id);
    let woke = false;
    if (!ip) {
      woke = (await wake(hit.id, 'https')).started;
      ip = backend.ipOf(hit.id);
    }
    if (!ip) throw httpError(503, 'not_running', 'starting');
    return { id: hit.id, target: { host: ip, port: hit.port }, woke };
  }

  const ctlHandlers = {
    async route({ host }) {
      return (await resolve(host)) ?? { target: null };
    },
    who({ ip }) {
      return { id: backend.idOfIp(String(ip ?? '')) };
    },
    activity({ id, via }) {
      noteActivity(id, via);
      return {};
    },
    async enter({ id, key, tty, command }) {
      const rec = SERVER_ID.test(String(id)) ? state.peek(id) : null;
      if (!rec?.keys?.some((k) => k.id === key)) throw httpError(403, 'no_server', 'This key is not set up for a server.');
      let ip = backend.ipOf(id);
      if (!ip) {
        await wake(id, 'ssh', key);
        ip = backend.ipOf(id);
      }
      if (!ip) throw httpError(503, 'not_running', 'The server is not running.');
      noteActivity(id, 'ssh');
      return { argv: enterArgv({ keyFile: backend.enterKeyFile(id), ip, tty: !!tty, command: typeof command === 'string' ? command : null }) };
    },
  };

  // ---- the runner protocol ----
  async function route(method, pathname, b) {
    if (method === 'GET' && pathname === '/v1/health') return { ok: true, provider: 'aws', version: config.version };
    if (method === 'GET' && pathname === '/v1/servers') return { servers: await backend.list() };
    if (method === 'PUT' && pathname === '/v1/sync') return sync(b);
    const m = /^\/v1\/servers\/([^/]+)(?:\/(start|stop|exec|files|route|keys))?$/.exec(pathname);
    if (!m) throw httpError(404, 'not_found', 'Not found.');
    const id = decodeURIComponent(m[1]);
    if (!SERVER_ID.test(id)) throw httpError(400, 'bad_id', 'Bad server id.');
    switch (`${method} ${m[2] ?? ''}`) {
      case 'POST start':
        if (b.spec?.id !== id) throw httpError(400, 'bad_spec', 'The spec is for another server.');
        return backend.start(b.spec);
      case 'POST stop':
        return backend.stop(id, { keepFiles: b.keep_files !== false });
      case 'DELETE ': {
        await backend.remove(id);
        state.drop(id);
        state.save();
        indexRoutes();
        writeKeys();
        return { ok: true };
      }
      case 'POST exec':
        return backend.exec(id, { command: b.command, cwd: b.cwd ?? '/root', timeoutMs: b.timeout_ms, maxBytes: b.max_bytes, stdin: b.stdin });
      case 'POST files':
        return backend.writeFile(id, { path: b.path, data: Buffer.from(String(b.data ?? ''), 'base64'), mode: b.mode ?? '644' });
      case 'PUT route':
        setRoute(id, b);
        return { ok: true };
      case 'PUT keys':
        setKeys(id, b.keys);
        return { ok: true };
      default:
        throw httpError(405, 'method_not_allowed', 'Not allowed.');
    }
  }

  const api = http.createServer(async (req, res) => {
    try {
      const raw = await readBody(req, MAX_BODY);
      const check = verifyRequest(keys.toRunner, { method: req.method, path: req.url, headers: req.headers, body: raw }, nonces);
      if (!check.ok) return send(res, 401, { error: 'Not signed by the BeeDazzle API.', code: check.error });
      let body = {};
      try {
        body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
      } catch {
        return send(res, 400, { error: 'Bad JSON.', code: 'bad_json' });
      }
      send(res, 200, await route(req.method, new URL(req.url, 'http://gateway').pathname, body ?? {}));
    } catch (e) {
      const status = Number.isInteger(e.status) && e.status >= 400 && e.status < 600 ? e.status : 500;
      if (status >= 500) log.error(`[gateway] ${req.method} ${req.url?.split('?')[0]}: ${e.message}`);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'The gateway failed.' : e.message, code: e.code ?? 'gateway_error' });
    }
  });

  // ---- running ----
  const timers = [];
  let edge = null;
  let ctl = null;
  const listenOn = (server, { host, port }) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => (server.off('error', reject), resolve()));
  });

  return {
    api,
    state,
    backend,
    resolve,
    ctlHandlers,
    noteActivity,
    flushActivity,
    tick,
    writeKeys,
    /** Everything: the runner API, the ingress, the control socket (group `bd` may use it) and the timers. */
    async listen() {
      writeKeys();
      await listenOn(api, config.listen);
      // A Fargate start can take two minutes: hold a visitor's request as long as the wake call may take.
      edge = createEdge({ resolve, activity: noteActivity, wakeTimeoutMs: 170_000, log: (what, d) => log.info(JSON.stringify({ what, ...d })) });
      await listenOn(edge.ingress, config.ingress);
      fs.mkdirSync(path.dirname(config.ctlSocket), { recursive: true });
      ctl = serveCtl(config.ctlSocket, ctlHandlers, { mode: 0o660 });
      await ctl.ready;
      timers.push(setInterval(flushActivity, 30_000), setInterval(tick, 60_000));
      tick();
    },
    async close() {
      for (const t of timers) clearInterval(t);
      await flushActivity().catch(() => {});
      await new Promise((r) => api.close(() => r()));
      edge?.close();
      await ctl?.close();
    },
  };
}

async function main() {
  const config = loadConfig();
  const need = { subnets: 'TASK_SUBNETS', securityGroup: 'TASK_SECURITY_GROUP', bucket: 'FILES_BUCKET' };
  const missing = Object.entries(need).filter(([k]) => !config[k]?.length).map(([, v]) => v);
  if (missing.length) {
    console.error(`beedazzle-gateway: set ${missing.join(', ')} in /etc/beedazzle-gateway/env`);
    process.exit(1);
  }
  const credentials = imdsCredentials({ endpoint: config.imdsEndpoint });
  if (!config.runnerSecret) {
    // From Parameter Store at each start, so the secret is never on the gateway's disk.
    const ssm = ssmClient({ region: config.region, credentials, endpoint: config.awsEndpoint });
    config.runnerSecret = (await ssm('GetParameter', { Name: config.secretParameter, WithDecryption: true })).Parameter?.Value ?? '';
  }
  const gw = createGateway({ config, credentials });
  await gw.listen();
  console.log(`beedazzle-gateway ${config.version}: runner API ${config.listen.host}:${config.listen.port}, ingress ${config.ingress.host}:${config.ingress.port}, control ${config.ctlSocket}`);
  const quit = () => gw.close().finally(() => process.exit(0));
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`beedazzle-gateway: ${e.message}`);
    process.exit(1);
  });
}
