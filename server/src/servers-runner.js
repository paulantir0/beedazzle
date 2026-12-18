// The runner protocol: how the API (servers.js) and an agent-server gateway (ops/servers/gateway/) talk.
// Plain HTTPS with JSON bodies, each request signed with HMAC-SHA256 under a secret both sides hold
// (SERVERS_RUNNER_SECRET on the API, RUNNER_SECRET on the gateway: 32 random bytes, base64). Each
// direction signs with its own key derived from that secret, so a request one side sent can't be
// replayed to the other, and a signature is good for one request: its method, path and query,
// body, time (60 s either way) and a nonce the receiver remembers until the time has passed.
//
// API -> gateway (createRunnerClient below is the "aws" provider servers.js uses):
//   POST   /v1/servers/:id/start   { spec }                         -> { ok, ip? }   creates on first start; waits until running
//   POST   /v1/servers/:id/stop    { keep_files }                   -> { ok }
//   DELETE /v1/servers/:id                                          -> { ok }        everything: task, files, route, keys
//   POST   /v1/servers/:id/exec    { command, cwd, timeout_ms, max_bytes, stdin } -> { exit_code, stdout, stderr, truncated, timed_out, ms }
//   POST   /v1/servers/:id/files   { path, data (base64), mode }   -> { bytes }
//   PUT    /v1/servers/:id/route   { host, port } | { host: null }  -> { ok }
//   PUT    /v1/servers/:id/keys    { keys: [ { id, public_key } ] } -> { ok }
//   GET    /v1/servers                                             -> { servers: [ { id, running } ] }
//   PUT    /v1/sync                { servers: [ { id, route, keys } ] } -> { ok }   the whole wanted state, after an API restart
//   GET    /v1/health                                              -> { ok, provider, version }
// gateway -> API (servers.js answers at https://api.beedazzle.app/v1/servers/runner/*):
//   POST /v1/servers/runner/wake      { id, via: "https"|"ssh", key? } -> { ok, started } once it runs (started: it was
//                                       stopped, so its service may need a moment), or { ok: false, error, code, status }
//   POST /v1/servers/runner/activity  { items: [ { id, via, at } ] } -> { ok }
//   POST /v1/servers/runner/events    { items: [ { id, event: "exited"|"interrupted"|"failed", at, detail } ] } -> { ok }
// Errors are { error, code } with a 4xx/5xx status, as everywhere else.
import crypto from 'node:crypto';

export const PROTOCOL = 'v1';
const SKEW_MS = 60_000;

const sha256hex = (b) => crypto.createHash('sha256').update(b ?? '').digest('hex');

/** The two signing keys, one per direction, from the shared secret (base64, at least 32 bytes). */
export function runnerKeys(secret) {
  const ikm = Buffer.from(String(secret ?? ''), 'base64');
  if (ikm.length < 32) throw new Error('The runner secret must be at least 32 random bytes, base64 (openssl rand -base64 32).');
  const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', ikm, Buffer.from('beedazzle-runner'), Buffer.from(info), 32));
  return { toRunner: derive('api->runner'), toApi: derive('runner->api') };
}

const stringToSign = ({ method, path, at, nonce, body }) => [PROTOCOL, String(method).toUpperCase(), path, String(at), nonce, sha256hex(body)].join('\n');

/** Headers that sign one request. `path` is the path and query exactly as sent. */
export function signRequest(key, { method, path, body = '', at = Date.now(), nonce = crypto.randomBytes(16).toString('hex') }) {
  const signature = crypto.createHmac('sha256', key).update(stringToSign({ method, path, at, nonce, body })).digest('hex');
  return { 'x-bd-time': String(at), 'x-bd-nonce': nonce, 'x-bd-signature': `${PROTOCOL}=${signature}` };
}

/** Remembers nonces until they could no longer verify, so a captured request can't be sent twice. */
export function nonceCache() {
  const seen = new Map();
  return {
    use(nonce, at) {
      const t = Date.now();
      for (const [n, until] of seen) if (until < t) seen.delete(n);
      if (seen.has(nonce)) return false;
      seen.set(nonce, Math.max(at, t) + SKEW_MS * 2);
      return true;
    },
  };
}

/**
 * Checks one request's signature: { ok: true } or { ok: false, error }. `headers` are Node's
 * lower-cased request headers; `body` the raw body (string or Buffer).
 */
export function verifyRequest(key, { method, path, headers, body = '' }, nonces, now = Date.now()) {
  const at = Number(headers['x-bd-time']);
  const nonce = String(headers['x-bd-nonce'] ?? '');
  const sig = String(headers['x-bd-signature'] ?? '');
  if (!Number.isFinite(at) || !/^[0-9a-f]{16,64}$/.test(nonce) || !sig.startsWith(`${PROTOCOL}=`)) return { ok: false, error: 'unsigned' };
  if (Math.abs(now - at) > SKEW_MS) return { ok: false, error: 'stale' };
  const want = crypto.createHmac('sha256', key).update(stringToSign({ method, path, at, nonce, body })).digest();
  const got = Buffer.from(sig.slice(PROTOCOL.length + 1), 'hex');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { ok: false, error: 'bad_signature' };
  if (nonces && !nonces.use(nonce, at)) return { ok: false, error: 'replayed' };
  return { ok: true };
}

/** A signed JSON request. Throws an Error with .status and .code on a non-2xx answer. */
export async function signedFetch(key, base, method, path, body, { timeoutMs = 30_000, fetchImpl = fetch } = {}) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const headers = { ...signRequest(key, { method, path, body: raw }), ...(raw ? { 'content-type': 'application/json' } : {}) };
  const res = await fetchImpl(`${base}${path}`, { method, headers, body: raw || undefined, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let out = {};
  try {
    out = text ? JSON.parse(text) : {};
  } catch {
    out = { error: text.slice(0, 200) };
  }
  if (!res.ok) throw Object.assign(new Error(out.error || `The server host answered ${res.status}.`), { status: res.status, code: out.code || 'runner_error' });
  return out;
}

/**
 * The "aws" provider: every operation is a signed request to the gateway at `url`. The gateway does
 * the work on ECS/Fargate (ops/servers/gateway/). Same interface as the Docker provider.
 */
export function createRunnerClient({ url, secret, ssh, fetchImpl = fetch }) {
  const { toRunner } = runnerKeys(secret);
  const base = String(url).replace(/\/$/, '');
  const call = (method, path, body, timeoutMs) => signedFetch(toRunner, base, method, path, body, { timeoutMs, fetchImpl });
  const at = (id) => `/v1/servers/${encodeURIComponent(id)}`;
  return {
    name: 'aws',
    ssh, // { host, port, user } where agents connect: the gateway's sshd
    // Fargate takes 20-60 s to start a task; the gateway answers once it runs.
    start: (spec) => call('POST', `${at(spec.id)}/start`, { spec }, 150_000),
    stop: (id, { keepFiles = true } = {}) => call('POST', `${at(id)}/stop`, { keep_files: keepFiles }, 150_000),
    remove: (id) => call('DELETE', at(id), undefined, 150_000),
    exec: (id, opts) => call('POST', `${at(id)}/exec`, { command: opts.command, cwd: opts.cwd, timeout_ms: opts.timeoutMs, max_bytes: opts.maxBytes, stdin: opts.stdin }, (opts.timeoutMs ?? 30_000) + 20_000),
    writeFile: (id, { path, data, mode }) => call('POST', `${at(id)}/files`, { path, data, mode }, 60_000),
    setRoute: (id, route) => call('PUT', `${at(id)}/route`, route ?? { host: null }),
    setKeys: (id, keys) => call('PUT', `${at(id)}/keys`, { keys }),
    list: async () => (await call('GET', '/v1/servers')).servers ?? [],
    sync: (servers) => call('PUT', '/v1/sync', { servers }, 60_000),
    health: () => call('GET', '/v1/health', undefined, 10_000),
    close() {},
  };
}
