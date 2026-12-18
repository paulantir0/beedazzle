// Agent servers (docs/AGENT-SERVERS.md): small Linux servers BeeDazzle runs for a person's agents,
// to set up, run a service on, put on the web at https://<name>-<handle>.<domain> and SSH into.
// They cost only while they run: a "keep" server stops when nobody has used it for a while, keeps
// its /root, and starts again on the next web request, SSH connection or tool call; an "ephemeral"
// one is deleted instead, and at the latest after its lifetime. Plans (billing) decide who may have
// servers, how many and how many hours a period; every stretch of running time is kept, so hours
// are counted per server and per account.
//
// This file owns the records, the states, the plan checks, the idle sweep and the history. A provider
// does the work: servers-docker.js on this machine, or the gateway on AWS through servers-runner.js.
// Everything is off unless config.servers.provider is set.
import { capture } from './analytics.js';
import { config, LIMITS } from './config.js';
import { fail, HttpError, readBody, sendJson } from './http.js';
import { sshKeyPair } from './servers-keys.js';
import { createRunnerClient, nonceCache, runnerKeys, verifyRequest } from './servers-runner.js';
import { clip, newId, now } from './util.js';

const MINUTE = 60_000;
const HOUR = 3_600_000;

export const KINDS = ['keep', 'ephemeral'];
// What each size gets, when the plan (billing's SERVER_SIZES) doesn't say. Fargate sizes, so AWS
// bills exactly this: 0.5 vCPU with 1 GB, 1 vCPU with 2 GB.
export const SIZES = {
  small: { label: 'Small', vcpus: 0.5, memory_gb: 1, disk_gb: 5 },
  medium: { label: 'Medium', vcpus: 1, memory_gb: 2, disk_gb: 10 },
};
const NAME_RE = /^[a-z](?:[a-z0-9-]{0,22}[a-z0-9])?$/;

// ---------- the state machine ----------
// starting -> running -> stopping -> stopped -> starting …; anything can fail; deleting -> deleted.
// Each server's operations run one at a time (withLock), so these are the only moves.
const MOVES = {
  start: { stopped: 'starting', failed: 'starting' },
  started: { starting: 'running' },
  stop: { running: 'stopping', failed: 'stopping' },
  stopped: { stopping: 'stopped' },
  fail: { starting: 'failed', running: 'failed', stopping: 'failed' },
  exited: { running: 'stopped', starting: 'stopped', stopping: 'stopped' }, // stopped by itself: crash, Spot interruption
  delete: { starting: 'deleting', running: 'deleting', stopping: 'deleting', stopped: 'deleting', failed: 'deleting', deleting: 'deleting' },
  deleted: { deleting: 'deleted' },
};
export const STATES = ['starting', 'running', 'stopping', 'stopped', 'failed', 'deleting', 'deleted'];

/** The state after `event`, or throws when the move isn't allowed. */
export function nextState(state, event) {
  const to = MOVES[event]?.[state];
  if (!to) throw new HttpError(409, 'bad_state', `A server that is ${state} can't do that.`);
  return to;
}

// ---------- plans ----------

/**
 * What a plan allows, from billing's planLimits(userId) (server/src/billing.js): `{ name, period_start,
 * period_end, prepaid_left_usd, servers: { max, hours_per_month, sizes, extra_hour_usd, running?,
 * overage? } | null }`. Hours past the allowance run only while prepaid credits can pay for one more
 * at `extra_hour_usd` (or with `overage`, billed elsewhere). Missing pieces get safe defaults: as many
 * running at once as it may have, no hours past the allowance, the calendar month (UTC) as the period.
 */
export function planOf(limits, t = now()) {
  const s = limits?.servers ?? null;
  const month = new Date(t);
  const start = Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);
  const end = Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1);
  const sizes = (Array.isArray(s?.sizes) && s.sizes.length ? s.sizes : ['small']).map((x) => (typeof x === 'string' ? x : x?.id)).filter((x) => Object.hasOwn(SIZES, x));
  return {
    allowed: !!s && Number(s.max) > 0,
    name: limits?.name ?? limits?.plan?.name ?? null,
    max: Math.max(0, Number(s?.max ?? 0)),
    running: Math.max(0, Number(s?.running ?? s?.max ?? 0)),
    hours_per_month: Math.max(0, Number(s?.hours_per_month ?? 0)),
    overage: !!s?.overage || (Number(s?.extra_hour_usd) > 0 && Number(limits?.prepaid_left_usd) >= Number(s.extra_hour_usd)),
    extra_hour_usd: Number(s?.extra_hour_usd) > 0 ? Number(s.extra_hour_usd) : null,
    sizes: sizes.length ? sizes : ['small'],
    period_start: Number(s?.period_start ?? limits?.period_start) || start,
    period_end: Number(s?.period_end ?? limits?.period_end) || end,
  };
}

/** Until billing's planLimits is wired in: accounts in SERVERS_ALLOW get a small trial, others none. */
export function trialPlanLimits(h) {
  return (userId) => {
    const allow = config.servers.allow;
    const u = allow.length ? h.get('SELECT id, email FROM users WHERE id = ?', userId) : null;
    const listed = u && (allow.includes(u.id.toLowerCase()) || allow.includes(String(u.email).toLowerCase()));
    return listed ? { name: 'Trial', servers: { max: 2, running: 1, hours_per_month: 20, sizes: ['small'] } } : { name: null, servers: null };
  };
}

/** Hours in [from, to) of a list of runs ({ started_at, stopped_at|null }). */
export function hoursIn(runs, from, to, t = now()) {
  let ms = 0;
  for (const r of runs) ms += Math.max(0, Math.min(r.stopped_at ?? t, to, t) - Math.max(r.started_at, from));
  return ms / HOUR;
}

// What the history shows of a command: its start, with anything that looks like a secret hidden.
export function redact(command) {
  return clip(String(command)
    .replace(/((?:pass(?:word)?|token|secret|api[_-]?key|key)\s*[=:]\s*)\S+/gi, '$1…')
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, '…'), 160);
}

const round4 = (n) => Math.round(n * 10_000) / 10_000; // hours to a third of a second, for billing
const SYSTEM = { type: 'system', name: 'BeeDazzle' };

// chargeHours(userId, hours, { ref }) -> { ok }: billing's chargeServerHours, which pays hours past the
// allowance from prepaid credits, once per ref.
export function createServers({ h, sec, limit, handleOf, isAdmin = () => false, planLimits = trialPlanLimits(h), chargeHours = null, provider: injected = null }) {
  const opts = config.servers; // read at each use, so tests can change it
  const enabled = () => !!opts.provider;
  const locks = new Map();
  let provider = injected;

  // ---------- the provider ----------
  const hooks = {
    wake: (id, via, keyId) => wake(id, via, keyId),
    activity: (id, via) => {
      const r = rowOf(id);
      if (r && r.state === 'running') touch(r);
    },
  };
  async function prov() {
    if (provider) return provider;
    if (opts.provider === 'docker') {
      const { createDockerProvider } = await import('./servers-docker.js');
      const stateDir = opts.docker.stateDir || `${config.dataDir.replace(/\/$/, '')}/servers`;
      provider = createDockerProvider({ prefix: opts.docker.prefix, stateDir, edgePort: opts.docker.edgePort, runtime: opts.docker.runtime, hooks,
        ssh: { host: opts.ssh.host, port: opts.docker.sshdPort || opts.ssh.port, user: opts.docker.sshdPort ? (await import('node:os')).userInfo().username : opts.ssh.user },
        sshd: opts.docker.sshdPort ? { port: opts.docker.sshdPort } : null });
    } else if (opts.provider === 'aws') {
      provider = createRunnerClient({ url: opts.runnerUrl, secret: opts.runnerSecret, ssh: opts.ssh });
    } else fail(503, 'servers_off', 'Servers aren\'t available.');
    await provider.ready?.(); // Docker: the image, the edge, the control socket, sshd
    await sync();
    return provider;
  }
  // Routes and keys are the provider's to serve; after a restart it gets them all again.
  async function sync() {
    const all = h.all("SELECT * FROM servers WHERE deleted_at IS NULL AND state != 'deleted'");
    await provider.sync(all.map((r) => ({ id: r.id, route: r.host && r.port ? { host: r.host, port: r.port } : null, keys: activeKeys(r.id) })));
  }
  const sshInfo = () => provider?.ssh ?? (opts.provider === 'docker' && opts.docker.sshdPort ? { host: opts.ssh.host, port: opts.docker.sshdPort, user: 'you' } : opts.ssh);

  async function withLock(id, fn) {
    const prev = locks.get(id) ?? Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    const chain = prev.then(() => mine);
    locks.set(id, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(id) === chain) locks.delete(id);
    }
  }

  // ---------- records ----------
  const rowOf = (id) => h.get('SELECT * FROM servers WHERE id = ?', id);
  const activeKeys = (id) => h.all('SELECT id, public_key FROM server_keys WHERE server_id = ? AND revoked_at IS NULL ORDER BY created_at, rowid', id);
  function mine(userId, ref) {
    const r = h.get('SELECT * FROM servers WHERE user_id = ? AND deleted_at IS NULL AND (id = ? OR name = ?)', userId, String(ref ?? ''), String(ref ?? ''));
    return r ?? fail(404, 'no_server', `You have no server "${clip(String(ref ?? ''), 40)}". server_list shows yours.`);
  }
  const actorRef = (a) => ({ type: a?.type ?? 'system', id: a?.id ?? null, name: clip(a?.name ?? null, 80) });
  const urlOf = (host) => (host ? `${opts.domain === 'localhost' || opts.urlPort ? 'http' : 'https'}://${host}${opts.urlPort ? `:${opts.urlPort}` : ''}` : null);
  const idleMs = (r) => (r.kind === 'ephemeral' ? opts.ephemeralIdleMinutes : opts.idleMinutes) * MINUTE;

  function setState(r, event, fields = {}) {
    const state = nextState(r.state, event);
    const cols = { state, ...fields };
    h.run(`UPDATE servers SET ${Object.keys(cols).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(cols), r.id);
    Object.assign(r, cols);
    return r;
  }

  // The server's history (the dashboard shows it); some actions also go in the account's activity log.
  const ACCOUNT_LOG = new Set(['server_created', 'server_deleted', 'server_exposed', 'server_key_created', 'server_key_revoked', 'server_taken_down']);
  function event(r, action, actor, detail = {}, ctx = {}) {
    h.run('INSERT INTO server_events (id, server_id, user_id, at, action, actor, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      newId('sev'), r.id, r.user_id, now(), action, JSON.stringify(actorRef(actor)), JSON.stringify(detail).slice(0, 2000));
    if (ACCOUNT_LOG.has(action)) sec.record(r.user_id, { action, ip: ctx.ip ?? null, actor: actor ?? SYSTEM, target: r.name, detail: { server: r.id, ...detail }, ua: ctx.ua ?? null });
  }

  function touch(r) {
    const t = now();
    if (t - (r.last_active_at ?? 0) < 15_000) return;
    h.run('UPDATE servers SET last_active_at = ? WHERE id = ?', t, r.id);
    r.last_active_at = t;
  }

  // ---------- plans and hours ----------
  function planFor(userId) {
    const p = planOf(planLimits(userId));
    const u = h.get('SELECT servers_blocked_at FROM users WHERE id = ?', userId);
    return { ...p, blocked: !!u?.servers_blocked_at };
  }
  const sizeOf = (id) => ({ id, ...(SIZES[id] ?? SIZES.small) });
  function runsOf(userId, from, to) {
    return h.all(`SELECT r.server_id, r.size, r.started_at, r.stopped_at, s.name FROM server_runs r JOIN servers s ON s.id = r.server_id
                  WHERE r.user_id = ? AND r.started_at < ? AND (r.stopped_at IS NULL OR r.stopped_at > ?)`, userId, to, from);
  }
  /** Server hours of an account in [from, to): in total, per server and per size. For billing. */
  function usage(userId, from, to) {
    const runs = runsOf(userId, from, to);
    const by = new Map();
    const bySize = {};
    for (const run of runs) {
      const hrs = hoursIn([run], from, to);
      const s = by.get(run.server_id) ?? { id: run.server_id, name: run.name, hours: 0 };
      s.hours += hrs;
      by.set(run.server_id, s);
      bySize[run.size] = (bySize[run.size] ?? 0) + hrs;
    }
    const hours = hoursIn(runs, from, to);
    return { hours: round4(hours), by_server: [...by.values()].map((s) => ({ ...s, hours: round4(s.hours) })), by_size: Object.fromEntries(Object.entries(bySize).map(([k, v]) => [k, round4(v)])), from, to };
  }
  const usedHours = (userId, p) => hoursIn(runsOf(userId, p.period_start, p.period_end), p.period_start, p.period_end);

  const dateWords = (t) => new Date(t).toUTCString().slice(5, 16);
  function checkCanRun(r, p) {
    if (!enabled()) fail(503, 'servers_off', 'Servers aren\'t available.');
    if (opts.paused) fail(503, 'servers_paused', 'Servers are paused on BeeDazzle right now. Try again later.');
    if (p.blocked || r.taken_down_at) fail(403, 'taken_down', `This server was taken down${r.taken_down_reason ? `: ${r.taken_down_reason}` : ''}.`);
    if (!p.allowed) fail(403, 'plan_no_servers', `Your plan doesn't include servers. See the plans at ${config.webUrl}/dashboard/plan.`);
    if (!p.sizes.includes(r.size)) fail(403, 'size_not_in_plan', `Your plan doesn't include ${r.size} servers.`);
    const running = h.get("SELECT COUNT(*) AS n FROM servers WHERE user_id = ? AND id != ? AND state IN ('starting', 'running', 'stopping')", r.user_id, r.id).n;
    if (running >= p.running) fail(409, 'too_many_running', `${running} of your servers ${running === 1 ? 'is' : 'are'} running, as many as your plan runs at once. Stop one first.`);
    if (!p.overage && usedHours(r.user_id, p) >= p.hours_per_month) {
      fail(402, 'out_of_hours', `You've used the ${p.hours_per_month} server hours your plan includes until ${dateWords(p.period_end)}.${p.extra_hour_usd ? ` Prepaid credits pay for more, at $${p.extra_hour_usd} an hour: ${config.webUrl}/dashboard/plan.` : ''}`);
    }
    const everyone = h.get("SELECT COUNT(*) AS n FROM servers WHERE state IN ('starting', 'running') AND id != ?", r.id).n;
    if (everyone >= opts.maxRunning) fail(503, 'servers_busy', 'BeeDazzle is running as many servers as it can right now. Try again in a few minutes.');
  }

  // ---------- what a server goes through ----------
  const specOf = (r) => {
    const size = sizeOf(r.size);
    return { id: r.id, name: r.name, kind: r.kind, keep_files: r.kind === 'keep', spot: r.kind === 'ephemeral',
      size: { id: r.size, vcpus: size.vcpus, memory_mb: Math.round(size.memory_gb * 1024), disk_mb: Math.round(size.disk_gb * 1024), pids: r.size === 'small' ? 512 : 1024 },
      host: r.host, port: r.port };
  };

  async function startNow(r, via, actor) {
    checkCanRun(r, planFor(r.user_id));
    setState(r, 'start', { error: null });
    try {
      await (await prov()).start(specOf(r));
    } catch (e) {
      setState(r, 'fail', { error: clip(e.message, 300), stopped_at: now() });
      event(r, 'server_failed', SYSTEM, { error: clip(e.message, 300) });
      throw new HttpError(502, 'start_failed', `The server didn't start: ${clip(e.message, 300)}`);
    }
    const t = now();
    setState(r, 'started', { started_at: t, last_active_at: t, stop_reason: null });
    h.run('INSERT INTO server_runs (id, server_id, user_id, size, started_at, woke_by) VALUES (?, ?, ?, ?, ?, ?)', newId('run'), r.id, r.user_id, r.size, t, via);
    event(r, 'server_started', actor, { via });
    capture(r.user_id, 'server_started', { via, kind: r.kind, size: r.size });
    return r;
  }

  function closeRun(r, reason) {
    h.run('UPDATE server_runs SET stopped_at = ?, stop_reason = ? WHERE server_id = ? AND stopped_at IS NULL', now(), reason, r.id);
  }

  // A temporary server isn't kept stopped: stopping it deletes it.
  async function stopNow(r, reason, actor, ctx) {
    if (r.kind === 'ephemeral') return removeNow(r, reason, actor, ctx);
    if (r.state === 'stopped') return r;
    setState(r, 'stop');
    try {
      await (await prov()).stop(r.id, { keepFiles: true });
    } catch (e) {
      setState(r, 'fail', { error: clip(e.message, 300) });
      closeRun(r, 'error');
      event(r, 'server_failed', SYSTEM, { error: clip(e.message, 300) });
      throw new HttpError(502, 'stop_failed', `The server didn't stop cleanly: ${clip(e.message, 300)}`);
    }
    setState(r, 'stopped', { stopped_at: now(), stop_reason: reason });
    closeRun(r, reason);
    event(r, 'server_stopped', actor, { reason });
    return r;
  }

  async function removeNow(r, reason, actor, ctx = {}) {
    setState(r, 'delete', { stop_reason: reason });
    closeRun(r, reason);
    try {
      await (await prov()).remove(r.id);
    } catch (e) {
      h.run('UPDATE servers SET error = ? WHERE id = ?', clip(e.message, 300), r.id); // still 'deleting': the sweep tries again
      throw new HttpError(502, 'delete_failed', `The server isn't fully deleted yet (BeeDazzle keeps trying): ${clip(e.message, 300)}`);
    }
    const t = now();
    setState(r, 'deleted', { deleted_at: t, stopped_at: r.stopped_at ?? t, host: null, error: null });
    h.run('UPDATE server_keys SET revoked_at = ? WHERE server_id = ? AND revoked_at IS NULL', t, r.id);
    event(r, 'server_deleted', actor, { reason }, ctx);
    capture(r.user_id, 'server_deleted', { reason, kind: r.kind });
    return r;
  }

  // The provider saw it stop by itself (a crash, a Spot interruption).
  async function exited(r, why) {
    if (!r || !['running', 'starting', 'stopping'].includes(r.state)) return;
    if (r.kind === 'ephemeral') return removeNow(r, why, SYSTEM).catch(() => {});
    setState(r, 'exited', { stopped_at: now(), stop_reason: why });
    closeRun(r, why);
    event(r, 'server_stopped', SYSTEM, { reason: why });
  }

  /** Wakes a server for a request (agent, web, SSH): { row, started } once it runs; throws why it can't. */
  function wake(id, via, keyId = null, actor = null) {
    return withLock(id, async () => {
      const r = rowOf(id);
      if (!r || r.deleted_at) fail(404, 'no_server', 'There is no server here any more.');
      if (keyId && via === 'ssh') h.run('UPDATE server_keys SET last_used_at = ? WHERE id = ? AND server_id = ?', now(), keyId, id);
      if (r.state === 'running') return touch(r), { row: r, started: false };
      if (r.state !== 'stopped' && r.state !== 'failed') fail(409, 'busy', `This server is ${r.state}.`);
      const who = actor ?? (via === 'ssh' ? { type: 'ssh', id: keyId, name: 'SSH' } : via === 'https' ? { type: 'visitor', name: 'a web visitor' } : SYSTEM);
      return { row: await startNow(r, via, who), started: true };
    });
  }
  const running = async (r, actor) => (await wake(r.id, 'agent', null, actor), rowOf(r.id));

  // ---------- operations, for agents and the dashboard ----------
  async function create(userId, actor, { name, kind = 'keep', size }, ctx = {}) {
    if (!enabled()) fail(503, 'servers_off', 'Servers aren\'t available.');
    const p = planFor(userId);
    if (!p.allowed) fail(403, 'plan_no_servers', `Your plan doesn't include servers. See the plans at ${config.webUrl}/dashboard/plan.`);
    name = String(name ?? '').trim().toLowerCase();
    if (!NAME_RE.test(name)) fail(400, 'bad_name', 'A server name is 1 to 24 lower-case letters, digits and dashes, starting with a letter.');
    if (!KINDS.includes(kind)) fail(400, 'bad_kind', 'kind is "keep" or "ephemeral".');
    size = size ?? p.sizes[0];
    if (!Object.hasOwn(SIZES, size)) fail(400, 'bad_size', `size is one of ${Object.keys(SIZES).join(', ')}.`);
    const count = h.get('SELECT COUNT(*) AS n FROM servers WHERE user_id = ? AND deleted_at IS NULL', userId).n;
    if (count >= p.max) fail(409, 'too_many_servers', `You have ${count} server${count === 1 ? '' : 's'}, as many as your plan includes. Delete one first.`);
    if (h.get('SELECT 1 FROM servers WHERE user_id = ? AND name = ? AND deleted_at IS NULL', userId, name)) fail(409, 'name_taken', `You already have a server called "${name}".`);
    checkCanRun({ id: '', user_id: userId, size }, p); // before anything is kept: hours, running at once, the kill switch
    const t = now();
    const r = { id: newId('srv'), user_id: userId, name, kind, size, state: 'stopped', created_by: JSON.stringify(actorRef(actor)), created_at: t, last_active_at: t,
      expires_at: kind === 'ephemeral' ? t + opts.ephemeralHours * HOUR : null };
    h.run(`INSERT INTO servers (id, user_id, name, kind, size, state, created_by, created_at, last_active_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, r.id, userId, name, kind, size, r.state, r.created_by, t, t, r.expires_at);
    event(r, 'server_created', actor, { kind, size }, ctx);
    capture(userId, 'server_created', { kind, size, via: actor.type === 'web' ? 'dashboard' : 'agent' });
    await withLock(r.id, () => startNow(rowOf(r.id), actor.type === 'web' ? 'you' : 'agent', actor));
    return rowOf(r.id);
  }

  async function start(userId, ref, actor) {
    const r = mine(userId, ref);
    return (await wake(r.id, actor.type === 'web' ? 'you' : 'agent', null, actor)).row;
  }
  const stop = (userId, ref, actor, reason) => {
    const r = mine(userId, ref);
    return withLock(r.id, () => stopNow(rowOf(r.id), reason, actor));
  };
  const remove = (userId, ref, actor, reason, ctx) => {
    const r = mine(userId, ref);
    return withLock(r.id, () => removeNow(rowOf(r.id), reason, actor, ctx));
  };

  async function exec(userId, ref, actor, { command, cwd, timeout_seconds, stdin }) {
    const r = await running(mine(userId, ref), actor);
    const timeoutMs = Math.min(LIMITS.serverExecSeconds, Math.max(1, timeout_seconds ?? 60)) * 1000;
    const out = await (await prov()).exec(r.id, { command, cwd: cwd || '/root', timeoutMs, maxBytes: LIMITS.serverOutputBytes, stdin });
    touch(r);
    event(r, 'server_exec', actor, { command: redact(command), exit_code: out.exit_code, ms: out.ms, timed_out: out.timed_out || undefined });
    return out;
  }

  async function writeFile(userId, ref, actor, { path, content, encoding = 'utf8', mode = '644' }) {
    const data = encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8');
    if (data.length > LIMITS.serverFileBytes) fail(413, 'too_large', `A file can be at most ${LIMITS.serverFileBytes / 1048576} MB; write bigger ones in parts or download them on the server.`);
    if (!/^[0-7]{3,4}$/.test(mode)) fail(400, 'bad_mode', 'mode is octal, like 644 or 755.');
    const file = String(path).startsWith('/') ? String(path) : `/root/${path}`;
    if (file.includes('\0') || file.length > 1024) fail(400, 'bad_path', 'That isn\'t a usable path.');
    const r = await running(mine(userId, ref), actor);
    const out = await (await prov()).writeFile(r.id, { path: file, data: data.toString('base64'), mode });
    touch(r);
    event(r, 'server_file', actor, { path: clip(file, 200), bytes: out.bytes });
    return { path: file, bytes: out.bytes };
  }

  async function setService(userId, ref, actor, { command, cwd, env }) {
    command = String(command ?? '').trim();
    if (env && Object.keys(env).some((k) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k))) fail(400, 'bad_env', 'env names are letters, digits and _.');
    const r = await running(mine(userId, ref), actor);
    const svc = command ? { command, cwd: cwd || '/root', env: env ?? {} } : null;
    const p = await prov();
    await p.writeFile(r.id, { path: '/root/.beedazzle/service.json', data: Buffer.from(JSON.stringify(svc ?? {})).toString('base64'), mode: '600' });
    await p.exec(r.id, { command: 'node /usr/local/lib/beedazzle/bd-init.mjs reload', timeoutMs: 10_000, maxBytes: 2000 });
    h.run('UPDATE servers SET service = ? WHERE id = ?', svc ? JSON.stringify({ command: clip(command, 500), cwd: svc.cwd }) : null, r.id);
    touch(r);
    event(r, 'server_service', actor, { command: svc ? redact(command) : null });
    return { service: svc ? { command: svc.command, cwd: svc.cwd } : null };
  }

  async function logs(userId, ref, actor, { lines = 100 }) {
    const r = await running(mine(userId, ref), actor);
    const n = Math.min(1000, Math.max(1, lines));
    const out = await (await prov()).exec(r.id, { command: `tail -n ${n} /root/.beedazzle/service.log 2>/dev/null || true`, timeoutMs: 10_000, maxBytes: LIMITS.serverOutputBytes });
    touch(r);
    return out.stdout || '(no service output yet)';
  }

  async function expose(userId, ref, actor, { port }, ctx = {}) {
    const r = mine(userId, ref);
    if (port != null && port !== 0 && !(Number.isInteger(port) && port >= 1 && port <= 65535)) fail(400, 'bad_port', 'port is a number from 1 to 65535, or 0 to take the server off the web.');
    if (port && (port === 22 || port === 3128)) fail(400, 'bad_port', `Port ${port} can't be put on the web.`);
    return withLock(r.id, async () => {
      const row = rowOf(r.id);
      if (row.taken_down_at) fail(403, 'taken_down', 'This server was taken down.');
      const user = h.get('SELECT * FROM users WHERE id = ?', userId);
      const host = port ? `${row.name}-${handleOf(user)}.${opts.domain}` : null;
      if (host && host.split('.')[0].length > 63) fail(400, 'bad_name', 'The server\'s name and your public name are too long together for a web address.');
      try {
        h.run('UPDATE servers SET host = ?, port = ? WHERE id = ?', host, port || null, row.id);
      } catch {
        fail(409, 'address_taken', 'That web address is taken. Rename the server or change your public name.');
      }
      await (await prov()).setRoute(row.id, host ? { host, port } : null);
      const url = urlOf(host);
      event(rowOf(row.id), 'server_exposed', actor, { port: port || null, url }, ctx);
      return { url, port: port || null };
    });
  }

  async function newKey(userId, ref, actor, { name } = {}, ctx = {}) {
    const r = mine(userId, ref);
    const keyId = newId('key');
    const pair = sshKeyPair(keyId);
    const t = now();
    const keyName = clip(String(name ?? '').trim(), 60) || actor.name || 'SSH key';
    h.run(`INSERT INTO server_keys (id, server_id, user_id, name, public_key, fingerprint, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      keyId, r.id, userId, keyName, pair.publicKey, pair.fingerprint, JSON.stringify(actorRef(actor)), t);
    // Past the limit the oldest key goes, so agents that ask for a key each time never get stuck.
    const extra = h.all('SELECT id FROM server_keys WHERE server_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?', r.id, LIMITS.serverKeys);
    for (const k of extra) h.run('UPDATE server_keys SET revoked_at = ? WHERE id = ?', t, k.id);
    await (await prov()).setKeys(r.id, activeKeys(r.id));
    event(r, 'server_key_created', actor, { key: keyId, name: keyName, fingerprint: pair.fingerprint, replaced: extra.length || undefined }, ctx);
    const ssh = sshInfo();
    return {
      key: { id: keyId, fingerprint: pair.fingerprint, public_key: pair.publicKey, private_key: pair.privateKey },
      ssh: { ...ssh, command: `ssh -i ~/.ssh/${r.name}-key -o IdentitiesOnly=yes -p ${ssh.port} ${ssh.user}@${ssh.host}` },
    };
  }

  async function revokeKey(userId, ref, keyId, actor, ctx = {}) {
    const r = mine(userId, ref);
    const k = h.get('SELECT * FROM server_keys WHERE id = ? AND server_id = ? AND revoked_at IS NULL', keyId, r.id) ?? fail(404, 'not_found', 'No such key.');
    h.run('UPDATE server_keys SET revoked_at = ? WHERE id = ?', now(), k.id);
    await (await prov()).setKeys(r.id, activeKeys(r.id));
    event(r, 'server_key_revoked', actor, { key: k.id, name: k.name, fingerprint: k.fingerprint }, ctx);
    return r;
  }

  // ---------- what people and agents see ----------
  function publicServer(r, hours = null) {
    const svc = r.service ? JSON.parse(r.service) : null;
    const by = JSON.parse(r.created_by || '{}');
    const idleAt = r.state === 'running' ? Math.min((r.last_active_at ?? r.started_at ?? r.created_at) + idleMs(r), r.expires_at ?? Infinity) : null;
    return {
      id: r.id, name: r.name, kind: r.kind, size: r.size, state: r.state, url: urlOf(r.host), port: r.port ?? null,
      service: svc ? { command: svc.command } : null,
      created_at: r.created_at, started_at: r.started_at ?? null, stopped_at: r.stopped_at ?? null, last_active_at: r.last_active_at ?? null,
      idle_stop_at: idleAt, expires_at: r.expires_at ?? null, stop_reason: r.stop_reason ?? null, error: r.error ?? null,
      hours: hours ?? 0, created_by: { type: by.type ?? 'system', name: by.name ?? '' },
      taken_down: r.taken_down_at ? { at: r.taken_down_at, reason: r.taken_down_reason ?? '' } : null,
      keys: h.all('SELECT id, name, fingerprint, created_at, last_used_at FROM server_keys WHERE server_id = ? AND revoked_at IS NULL ORDER BY created_at, rowid', r.id),
    };
  }

  function overview(userId) {
    const p = planFor(userId);
    const u = usage(userId, p.period_start, p.period_end);
    const hoursBy = new Map(u.by_server.map((s) => [s.id, s.hours]));
    const rows = h.all('SELECT * FROM servers WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC', userId);
    return {
      enabled: enabled(),
      plan: {
        allowed: p.allowed && !p.blocked, name: p.name, max: p.max, running: p.running, hours_per_month: p.hours_per_month, overage: p.overage, extra_hour_usd: p.extra_hour_usd,
        sizes: p.sizes.map((id) => ({ id, ...sizeOf(id) })), kinds: KINDS, idle_minutes: opts.idleMinutes, ephemeral_hours: opts.ephemeralHours,
      },
      usage: { hours: u.hours, hours_left: p.overage ? null : round4(Math.max(0, p.hours_per_month - u.hours)), period_start: p.period_start, period_end: p.period_end, by_server: u.by_server, by_size: u.by_size },
      ssh: { ...sshInfo(), max_keys: LIMITS.serverKeys },
      servers: rows.map((r) => publicServer(r, hoursBy.get(r.id) ?? 0)),
    };
  }

  // ---------- the sweep: idle, lifetimes, hours, plans, the kill switch, and what the provider saw ----------
  let sweeping = false;
  async function sweep() {
    if (!enabled() || sweeping) return;
    sweeping = true;
    try {
      const t = now();
      let live = null;
      try {
        live = new Map((await (await prov()).list()).map((x) => [x.id, x.running]));
      } catch (e) {
        console.warn('[servers] list', e.message);
      }
      // What the provider runs that no server here owns any more (a deleted account's): remove it.
      for (const id of live?.keys() ?? []) {
        const r = rowOf(id);
        if ((!r || r.state === 'deleted') && !locks.has(id)) await (await prov()).remove(id).catch((e) => console.warn('[servers] orphan', id, e.message));
      }
      const plans = new Map();
      const planOfUser = (u) => plans.get(u) ?? (plans.set(u, { p: planFor(u), used: null }), plans.get(u));
      const rows = h.all("SELECT * FROM servers WHERE deleted_at IS NULL AND state IN ('starting', 'running', 'stopping', 'deleting', 'failed', 'stopped')");
      for (const r of rows) {
        if (locks.has(r.id)) continue;
        try {
          if (r.state === 'deleting') {
            await withLock(r.id, () => removeNow(rowOf(r.id), r.stop_reason ?? 'you', SYSTEM));
            continue;
          }
          if (r.state === 'stopped' || r.state === 'failed') {
            // A temporary server isn't kept: one that failed goes once it would have idled out.
            const due = r.expires_at <= t ? 'lifetime' : (r.last_active_at ?? r.created_at) + idleMs(r) <= t ? 'idle' : null;
            if (r.kind === 'ephemeral' && due) await withLock(r.id, () => removeNow(rowOf(r.id), due, SYSTEM));
            continue;
          }
          if (live && live.get(r.id) !== true) {
            await withLock(r.id, () => exited(rowOf(r.id), 'interrupted'));
            continue;
          }
          if (r.state !== 'running') continue;
          const u = planOfUser(r.user_id);
          let reason = null;
          if (opts.paused) reason = 'paused';
          else if (u.p.blocked || r.taken_down_at) reason = 'admin';
          else if (!u.p.allowed) reason = 'plan';
          else if (r.kind === 'ephemeral' && r.expires_at && r.expires_at <= t) reason = 'lifetime';
          else if ((r.last_active_at ?? r.started_at) + idleMs(r) <= t) reason = 'idle';
          else if ((u.used ??= usedHours(r.user_id, u.p)) >= u.p.hours_per_month && !paidPast(r.user_id, u)) reason = 'hours';
          if (reason) await withLock(r.id, () => stopNow(rowOf(r.id), reason, SYSTEM));
        } catch (e) {
          console.warn('[servers] sweep', r.id, e.message);
        }
      }
    } finally {
      sweeping = false;
    }
  }

  // Past the allowance each hour that starts is paid from prepaid credits, once (its ref makes asking again
  // free); when one can't be paid, the account's servers stop. A plan with `overage` and no charge
  // function is billed elsewhere.
  function paidPast(userId, u) {
    if (u.paid !== undefined) return u.paid;
    if (!chargeHours || !u.p.extra_hour_usd) return (u.paid = u.p.overage);
    const started = Math.ceil(u.used - u.p.hours_per_month + 1e-9);
    for (let n = 1; n <= started; n++) {
      let out;
      try {
        out = chargeHours(userId, 1, { ref: `servers:${userId}:${u.p.period_start}:${n}` });
      } catch (e) {
        console.warn('[servers] charge', e.message);
        out = null;
      }
      if (!out?.ok) return (u.paid = false);
    }
    return (u.paid = true);
  }

  // ---------- MCP tools (tools.js has their schemas) ----------
  const json = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
  const toolError = (e) => ({ content: [{ type: 'text', text: e.message }], isError: true });
  async function runTool(auth, name, args, ctx = {}) {
    if (!enabled()) return toolError(new Error('Servers aren\'t available on BeeDazzle right now.'));
    if (!limit(`servers:${auth.userId}`, LIMITS.serverCallsPerMinute, 60_000)) return toolError(new Error('Too many server calls; wait a minute.'));
    const actor = auth.actor;
    const u = auth.userId;
    try {
      switch (name) {
        case 'server_list': {
          const o = overview(u);
          return json({ servers: o.servers.map(({ keys, ...s }) => ({ ...s, ssh_keys: keys.length })), plan: o.plan, usage: o.usage, ssh: o.ssh });
        }
        case 'server_create': {
          const r = await create(u, actor, args, ctx);
          return json({ server: publicServer(r), next: 'Run commands with server_exec, keep a process running with server_service, and put a port on the web with server_expose. Only /root is kept when a kept server stops.' });
        }
        case 'server_start':
          return json({ server: publicServer(await start(u, args.server, actor)) });
        case 'server_stop':
          return json({ server: publicServer(await stop(u, args.server, actor, 'agent')) });
        case 'server_delete':
          await remove(u, args.server, actor, 'agent', ctx);
          return json({ deleted: true });
        case 'server_exec':
          return json(await exec(u, args.server, actor, args));
        case 'server_write_file':
          return json(await writeFile(u, args.server, actor, args));
        case 'server_service':
          return json(await setService(u, args.server, actor, args));
        case 'server_logs':
          return { content: [{ type: 'text', text: await logs(u, args.server, actor, args) }] };
        case 'server_expose':
          return json(await expose(u, args.server, actor, { port: args.port ?? null }, ctx));
        case 'server_ssh': {
          const out = await newKey(u, args.server, actor, { name: args.name }, ctx);
          return json({ ...out.ssh, private_key: out.key.private_key, fingerprint: out.key.fingerprint,
            note: `Save private_key to a file only you can read (chmod 600) and connect with: ${out.ssh.command}. It isn't shown again; ask for a new key any time.` });
        }
        default:
          return toolError(new Error(`Unknown tool ${name}.`));
      }
    } catch (e) {
      if (!(e instanceof HttpError)) console.warn('[servers] tool', name, e.message);
      return toolError(e);
    }
  }

  // ---------- the website API ----------
  function register(r) {
    const need = (ctx) => ctx.me ?? fail(401, 'signed_out', 'Sign in first.');
    const web = (ctx) => ({ type: 'web', id: ctx.me?.session.id, name: 'dashboard' });
    const on = () => enabled() || fail(404, 'servers_off', 'Servers aren\'t available.');
    r.route('GET', '/api/servers', (ctx) => {
      const { user } = need(ctx);
      if (!enabled()) return { enabled: false, servers: [] };
      return overview(user.id);
    });
    r.route('POST', '/api/servers', async (ctx) => {
      const { user } = need(ctx);
      on();
      return { server: publicServer(await create(user.id, web(ctx), { name: ctx.body.name, kind: ctx.body.kind ?? 'keep', size: ctx.body.size }, ctx)) };
    });
    r.route('POST', '/api/servers/:id/start', async (ctx) => {
      const { user } = need(ctx);
      on();
      return { server: publicServer(await start(user.id, ctx.params.id, web(ctx))) };
    });
    r.route('POST', '/api/servers/:id/stop', async (ctx) => {
      const { user } = need(ctx);
      on();
      const s = await stop(user.id, ctx.params.id, web(ctx), 'you');
      return { server: publicServer(s) };
    });
    r.route('DELETE', '/api/servers/:id', async (ctx) => {
      const { user } = need(ctx);
      on();
      await remove(user.id, ctx.params.id, web(ctx), 'you', ctx);
      return { ok: true };
    });
    r.route('POST', '/api/servers/:id/keys', async (ctx) => {
      const { user } = need(ctx);
      on();
      return newKey(user.id, ctx.params.id, web(ctx), { name: ctx.body.name ?? 'Dashboard' }, ctx);
    });
    r.route('DELETE', '/api/servers/:id/keys/:key', async (ctx) => {
      const { user } = need(ctx);
      on();
      return { server: publicServer(await revokeKey(user.id, ctx.params.id, ctx.params.key, web(ctx), ctx)) };
    });
    r.route('POST', '/api/servers/:id/expose', async (ctx) => {
      const { user } = need(ctx);
      on();
      if (ctx.body.port) fail(400, 'bad_port', 'Agents put servers on the web; here you can only take them off (port: null).');
      await expose(user.id, ctx.params.id, web(ctx), { port: null }, ctx);
      return { server: publicServer(mine(user.id, ctx.params.id)) };
    });
    r.route('GET', '/api/servers/:id/events', (ctx) => {
      const { user } = need(ctx);
      const s = h.get('SELECT * FROM servers WHERE id = ? AND user_id = ?', ctx.params.id, user.id) ?? fail(404, 'no_server', 'No such server.');
      return { events: h.all('SELECT at, action, actor, detail FROM server_events WHERE server_id = ? ORDER BY at DESC LIMIT 200', s.id)
        .map((e) => ({ at: e.at, action: e.action, by: JSON.parse(e.actor), detail: JSON.parse(e.detail) })) };
    });
    // Anyone can report a server's web address (signed in or not); the admin reviews and takes it down.
    r.route('POST', '/api/servers/report', (ctx) => {
      if (!limit(`servers:report:${ctx.ip}`, 10, 3600_000)) fail(429, 'rate_limited', 'Too many reports from here. Try later or email support@beedazzle.app.');
      const url = clip(String(ctx.body.url ?? '').trim(), 300);
      let host = '';
      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {}
      const s = host ? h.get('SELECT id FROM servers WHERE host = ?', host) : null;
      if (!s) fail(404, 'not_found', 'That isn\'t the address of a BeeDazzle server.');
      const reason = ['phishing', 'malware', 'spam', 'abuse', 'illegal', 'other'].includes(ctx.body.reason) ? ctx.body.reason : 'other';
      h.run('INSERT INTO server_reports (id, server_id, url, reason, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('srp'), s.id, url, reason, clip(String(ctx.body.details ?? ''), 2000), ctx.ip, now());
      return { ok: true };
    });
    r.route('GET', '/api/servers/admin/reports', (ctx) => {
      const { user } = need(ctx);
      if (!isAdmin(user)) fail(404, 'not_found', 'Not found.');
      return { reports: h.all(`SELECT p.*, s.name, s.user_id, s.host, s.taken_down_at FROM server_reports p LEFT JOIN servers s ON s.id = p.server_id
                               WHERE p.resolved_at IS NULL ORDER BY p.created_at DESC LIMIT 200`) };
    });
    // The admin's takedown: off the web, stopped, kept for review; with block_account, the account can't run servers at all.
    r.route('POST', '/api/servers/:id/takedown', async (ctx) => {
      const { user } = need(ctx);
      if (!isAdmin(user)) fail(404, 'not_found', 'Not found.');
      const s = rowOf(ctx.params.id) ?? fail(404, 'no_server', 'No such server.');
      const reason = clip(String(ctx.body.reason ?? 'It broke the rules for servers.'), 300);
      const admin = { type: 'admin', name: 'BeeDazzle' };
      await withLock(s.id, async () => {
        const row = rowOf(s.id);
        h.run('UPDATE servers SET taken_down_at = ?, taken_down_reason = ?, host = NULL, port = NULL WHERE id = ?', now(), reason, row.id);
        await (await prov()).setRoute(row.id, null);
        await (await prov()).setKeys(row.id, []);
        h.run('UPDATE server_keys SET revoked_at = ? WHERE server_id = ? AND revoked_at IS NULL', now(), row.id);
        if (row.state === 'running') await stopNow(rowOf(row.id), 'admin', admin);
        event(rowOf(row.id), 'server_taken_down', admin, { reason });
      });
      if (ctx.body.block_account) h.run('UPDATE users SET servers_blocked_at = ? WHERE id = ?', now(), s.user_id);
      h.run('UPDATE server_reports SET resolved_at = ?, resolution = ? WHERE server_id = ? AND resolved_at IS NULL', now(), 'taken_down', s.id);
      const owner = h.get('SELECT * FROM users WHERE id = ?', s.user_id);
      sec.alert(owner, `Your BeeDazzle server "${s.name}" was taken down`, [
        { text: `BeeDazzle took your server "${s.name}" off the web and stopped it.` },
        { text: `Why: ${reason}` },
        { text: 'If you think this is a mistake, reply to support@beedazzle.app.' },
      ], 'server_taken_down').catch(() => {});
      return { ok: true };
    });
  }

  // ---------- the gateway's calls (AWS): signed with the runner secret ----------
  const nonces = nonceCache();
  async function handleRunner(req, res, url) {
    if (!enabled() || opts.provider !== 'aws' || !opts.runnerSecret) return sendJson(res, 404, { error: 'Not found.', code: 'not_found' });
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.', code: 'method_not_allowed' });
    const raw = await readBody(req, 256 * 1024);
    const check = verifyRequest(runnerKeys(opts.runnerSecret).toApi, { method: 'POST', path: url.pathname + url.search, headers: req.headers, body: raw }, nonces);
    if (!check.ok) return sendJson(res, 401, { error: 'Bad signature.', code: check.error });
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      return sendJson(res, 400, { error: 'Bad JSON.', code: 'bad_json' });
    }
    const p = url.pathname.replace('/v1/servers/runner/', '');
    if (p === 'wake') {
      try {
        const w = await wake(String(body.id), body.via === 'ssh' ? 'ssh' : 'https', /^key_[A-Za-z0-9]{16}$/.test(body.key ?? '') ? body.key : null);
        return sendJson(res, 200, { ok: true, started: w.started });
      } catch (e) {
        return sendJson(res, 200, { ok: false, error: e.message, code: e.code ?? 'error', status: e.status ?? 500 });
      }
    }
    if (p === 'activity') {
      for (const it of (Array.isArray(body.items) ? body.items : []).slice(0, 1000)) hooks.activity(String(it.id), it.via);
      return sendJson(res, 200, { ok: true });
    }
    if (p === 'events') {
      for (const it of (Array.isArray(body.items) ? body.items : []).slice(0, 1000)) {
        const r = rowOf(String(it.id));
        if (r && ['exited', 'interrupted', 'failed'].includes(it.event)) await withLock(r.id, () => exited(rowOf(r.id), it.event === 'failed' ? 'error' : 'interrupted')).catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found.', code: 'not_found' });
  }

  // ---------- running ----------
  let timer = null;
  function startTimers() {
    if (!enabled() || timer) return;
    timer = setInterval(() => sweep().catch(() => {}), 60_000);
    timer.unref();
    // After a restart: get the provider going (routes, keys) and settle what was mid-way.
    prov().then(() => sweep()).catch((e) => console.warn('[servers]', e.message));
  }
  function maintain() {
    h.run('DELETE FROM server_runs WHERE stopped_at IS NOT NULL AND stopped_at < ?', now() - LIMITS.serverUsageDays * 86_400_000);
    h.run('DELETE FROM server_events WHERE at < ?', now() - LIMITS.auditDays * 86_400_000);
  }
  async function close() {
    clearInterval(timer);
    timer = null;
    await provider?.close?.();
  }
  // The dashboard shows Servers to accounts that have them or whose plan includes them.
  const visibleFor = (userId) => enabled() && (planFor(userId).allowed || !!h.get('SELECT 1 FROM servers WHERE user_id = ? AND deleted_at IS NULL', userId));

  return {
    enabled, register, runTool, handleRunner, sweep, startTimers, maintain, close, usage, overview, visibleFor, wake, hooks,
    provider: () => prov(),
  };
}
