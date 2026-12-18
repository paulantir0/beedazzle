// The gateway's Fargate backend: one ECS task per running agent server (ops/servers/README.md). It
// runs and stops each server's task (FARGATE_SPOT for temporary servers, FARGATE for kept ones), keeps
// a kept server's /root as a snapshot in S3, and reaches into a task over SSH with a key made for that
// one start (exec, files, snapshots, bd-enter's sessions).
// The container side of this is ops/servers/image/bd-init.mjs.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { sshKeyPair } from '../../../server/src/servers-keys.js';

export const SERVER_ID = /^srv_[A-Za-z0-9]{16}$/;
const CONTAINER = 'server';
const READY = '/run/beedazzle/ready';
const URL_FILE = '/run/beedazzle/snapshot-url';
const BD_INIT = '/usr/local/lib/beedazzle/bd-init.mjs';
const URL_EVERY_MS = 10 * 60_000;
// ssh's own failures (exit 255 with one of these), as opposed to a command that exited 255.
const SSH_FAILED = /^(ssh: |kex_exchange_identification|Connection (closed|reset) by|Permission denied \(publickey)/m;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const httpError = (status, code, message) => Object.assign(new Error(message), { status, code });
const msOf = (v) => (typeof v === 'number' ? v * 1000 : Date.parse(v)); // ECS's JSON times are epoch seconds

// Fargate's CPU units and the memory (MB) each takes: 0.25 vCPU 0.5, 1 or 2 GB; above, 1 GB steps.
const steps = (from, to) => Array.from({ length: (to - from) / 1024 + 1 }, (_, i) => from + i * 1024);
const SIZES = [[256, [512, 1024, 2048]], [512, steps(1024, 4096)], [1024, steps(2048, 8192)], [2048, steps(4096, 16384)], [4096, steps(8192, 30720)]];

/** spec.size ({ vcpus, memory_mb }) rounded up to the smallest Fargate size that holds both: { cpu, memory } as strings. */
export function fargateSize({ vcpus = 0.25, memory_mb = 512 } = {}) {
  for (const [cpu, mems] of SIZES) {
    if (cpu < Number(vcpus) * 1024) continue;
    const memory = mems.find((m) => m >= Number(memory_mb));
    if (memory) return { cpu: String(cpu), memory: String(memory) };
  }
  throw httpError(400, 'bad_size', 'That size is bigger than a Fargate task can be.');
}

export const snapshotKey = (id) => `servers/${id}/root.tar.gz`;
/** One shell word: in single quotes, each ' written as '\''. */
export const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The command exec runs in the task: in `cwd`, under timeout(1), the person's command given to sh as one word. */
export function execCommand({ command, cwd = '/root', timeoutMs = 60_000 }) {
  return `cd -- ${shq(cwd)} && exec timeout -k 2 ${Math.max(1, Math.ceil(timeoutMs / 1000))} sh -c ${shq(command)}`;
}

// Every ssh into a task. The network is ours and each task's host key is new, so there is nothing to
// check it against. No config files, agents, forwarding or escapes: `~C` could otherwise open a
// forward from the gateway itself (and its metadata service) into the task.
const SSH_OPTIONS = ['-F', '/dev/null', '-e', 'none', '-a', '-x',
  ...['BatchMode=yes', 'IdentitiesOnly=yes', 'IdentityAgent=none', 'StrictHostKeyChecking=no', 'UserKnownHostsFile=/dev/null',
    'GlobalKnownHostsFile=/dev/null', 'LogLevel=ERROR', 'ClearAllForwardings=yes', 'PermitLocalCommand=no', 'ConnectTimeout=10',
    'ServerAliveInterval=15', 'ServerAliveCountMax=4'].flatMap((o) => ['-o', o])];

/** ssh's argv. `--` ends ssh's options before the address, so nothing after it can be read as one. */
export function sshArgv({ keyFile, ip, tty = false, subsystem = null, command = null }) {
  if (!net.isIPv4(String(ip))) throw httpError(502, 'no_address', 'The server has no address.');
  return ['ssh', ...SSH_OPTIONS, '-i', keyFile, tty ? '-tt' : '-T', ...(subsystem ? ['-s'] : []), '--', `root@${ip}`,
    ...(subsystem ? [subsystem] : command != null ? [command] : [])];
}

const SFTP = /^(internal-sftp|sftp|\/usr\/lib(exec)?\/(openssh\/)?sftp-server)$/;

/**
 * bd-enter's session (the ctl `enter` answer): a login shell when there is no command, sftp (scp and
 * sftp clients ask for the subsystem, which sshd passes to the forced command as "internal-sftp"), or
 * the person's command as one string, run by the server's own shell as plain ssh would.
 */
export function enterArgv({ keyFile, ip, tty = false, command = null }) {
  const c = typeof command === 'string' && command !== '' ? command : null;
  if (c != null && SFTP.test(c.trim())) return sshArgv({ keyFile, ip, subsystem: 'sftp' });
  return sshArgv({ keyFile, ip, tty, command: c });
}

/** Runs one command in a task over ssh: { code, stdout, stderr, truncated, killed, ms }, each output cut at maxBytes. */
export function runSsh({ keyFile, ip, command, stdin = '', timeoutMs = 30_000, maxBytes = 1 << 20 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const out = { stdout: [], stderr: [], size: { stdout: 0, stderr: 0 }, cut: false };
    let p;
    try {
      p = spawn('ssh', sshArgv({ keyFile, ip, command }).slice(1), { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ code: 255, stdout: '', stderr: `ssh: ${e.message}`, truncated: false, killed: false, ms: 0 });
    }
    for (const k of ['stdout', 'stderr']) {
      p[k].on('data', (b) => {
        const room = maxBytes - out.size[k];
        if (b.length > room) out.cut = true;
        if (room <= 0) return;
        out[k].push(b.subarray(0, room));
        out.size[k] += Math.min(b.length, room);
      });
    }
    let killed = false;
    let done = false;
    const timer = setTimeout(() => {
      killed = true;
      p.kill('SIGTERM');
      setTimeout(() => p.kill('SIGKILL'), 2000).unref();
    }, timeoutMs);
    const finish = (code, err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: err ?? Buffer.concat(out.stderr).toString('utf8'), truncated: out.cut, killed, ms: Date.now() - started });
    };
    p.on('error', (e) => finish(255, `ssh: ${e.message}`));
    p.on('close', (code) => finish(code ?? 255));
    p.stdin.on('error', () => {}); // the command may not read its input
    p.stdin.end(stdin);
  });
}

const ipOfTask = (t) => t?.attachments?.find((a) => a.type === 'ElasticNetworkInterface')?.details?.find((d) => d.name === 'privateIPv4Address')?.value
  ?? t?.containers?.[0]?.networkInterfaces?.[0]?.privateIpv4Address ?? null;

function atomicWrite(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.fchmodSync(fd, mode); // the service's umask would narrow `mode`
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}
export { atomicWrite };

/**
 * ecs: jsonClient call; s3: s3Bucket; state: the gateway's state (get, peek, all, data, save);
 * config: { cluster, taskDefinition, subnets, securityGroup, dataDir }.
 * transport and keyPair are for the tests.
 */
export function createFargate({ ecs, s3, state, config, transport = runSsh, keyPair = sshKeyPair, log = console, pollMs = 2000, startTimeoutMs = 140_000 }) {
  const tasksDir = path.join(config.dataDir, 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.chmodSync(tasksDir, 0o750);
  const keyFiles = (id) => ({ dir: path.join(tasksDir, id), own: path.join(tasksDir, id, 'key'), enter: path.join(tasksDir, id, 'key-enter') });
  state.data.cleanup ??= [];

  // One start, stop or delete at a time per server; a second start waits and finds it running.
  const locks = new Map();
  function locked(id, fn) {
    const run = (locks.get(id) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => {});
    locks.set(id, tail);
    tail.then(() => locks.get(id) === tail && locks.delete(id));
    return run;
  }

  // A key pair for this start only: the public half goes to the task (BD_TRANSPORT_KEY). ssh refuses
  // a private key its owner's group can read, so the gateway's copy is 0600; bd-enter runs as `bd`,
  // the service's group, and gets its own copy, 0640.
  function newTransportKey(id) {
    const pair = keyPair(`bd-gateway-${id}`);
    const f = keyFiles(id);
    fs.rmSync(f.dir, { recursive: true, force: true });
    fs.mkdirSync(f.dir);
    fs.chmodSync(f.dir, 0o750);
    atomicWrite(f.own, pair.privateKey, 0o600);
    atomicWrite(f.enter, pair.privateKey, 0o640);
    return pair.publicKey;
  }

  function forget(id) {
    const rec = state.peek(id);
    if (rec) delete rec.task;
    fs.rmSync(keyFiles(id).dir, { recursive: true, force: true });
    state.save();
  }

  async function describe(arns) {
    const out = new Map();
    for (let i = 0; i < arns.length; i += 100) {
      const r = await ecs('DescribeTasks', { cluster: config.cluster, tasks: arns.slice(i, i + 100) });
      for (const t of r.tasks ?? []) out.set(t.taskArn, t);
    }
    return out; // a task ECS no longer knows is missing
  }

  async function listRunning() {
    const arns = [];
    let nextToken;
    do {
      const r = await ecs('ListTasks', { cluster: config.cluster, desiredStatus: 'RUNNING', maxResults: 100, ...(nextToken ? { nextToken } : {}) });
      arns.push(...(r.taskArns ?? []));
      nextToken = r.nextToken;
    } while (nextToken);
    return arns.length ? [...(await describe(arns)).values()] : [];
  }

  async function stopTask(arn, reason) {
    try {
      await ecs('StopTask', { cluster: config.cluster, task: arn, reason: reason.slice(0, 255) });
    } catch (e) {
      if (e.awsCode !== 'InvalidParameterException') throw e; // a task ECS no longer knows: stopped already
    }
  }

  // Every server runs the one task definition provision.sh registers (beedazzle-server: ARM64, no task
  // role); a start only sets its size and environment. startedBy and the tag say which server it is.
  async function runTask(id, size, env, spot, keepFiles) {
    const body = {
      cluster: config.cluster,
      taskDefinition: config.taskDefinition,
      count: 1,
      capacityProviderStrategy: [{ capacityProvider: spot ? 'FARGATE_SPOT' : 'FARGATE', weight: 1 }],
      platformVersion: 'LATEST',
      networkConfiguration: { awsvpcConfiguration: { subnets: config.subnets, securityGroups: [config.securityGroup], assignPublicIp: 'DISABLED' } },
      overrides: {
        cpu: size.cpu,
        memory: size.memory,
        containerOverrides: [{ name: CONTAINER, environment: Object.entries(env).map(([name, value]) => ({ name, value })) }],
      },
      enableExecuteCommand: false,
      propagateTags: 'TASK_DEFINITION',
      tags: [{ key: 'beedazzle:server', value: id }, { key: 'beedazzle:kind', value: keepFiles ? 'keep' : 'ephemeral' }],
      startedBy: id,
      clientToken: crypto.randomUUID(), // the same RunTask if a retry repeats it
    };
    const r = await ecs('RunTask', body);
    const task = r.tasks?.[0];
    if (task?.taskArn) return task.taskArn;
    const why = (r.failures ?? []).map((f) => [f.reason, f.detail].filter(Boolean).join(': ')).join('; ') || 'no task';
    throw Object.assign(httpError(503, 'no_capacity', `Fargate didn't start the task: ${why}`), { capacity: /capacity/i.test(why) });
  }

  // Running, with an address, and bd-init has restored the files and started the service.
  async function waitReady(id, rec, deadline) {
    for (;;) {
      const t = (await describe([rec.task.arn])).get(rec.task.arn);
      if (!t || t.lastStatus === 'STOPPED' || t.desiredStatus === 'STOPPED') {
        const why = t?.stoppedReason || 'the task is gone';
        throw Object.assign(httpError(502, 'start_failed', `The task stopped: ${why}`), { capacity: /capacity/i.test(why) });
      }
      const ip = t.lastStatus === 'RUNNING' ? ipOfTask(t) : null;
      if (ip) {
        if (rec.task.ip !== ip) {
          rec.task.ip = ip;
          state.save();
        }
        const r = await transport({ keyFile: keyFiles(id).own, ip, command: `test -e ${READY}`, timeoutMs: 15_000, maxBytes: 4096 });
        if (r.code === 0) return ip;
      }
      if (Date.now() > deadline) throw httpError(504, 'start_timeout', 'The server took too long to start.');
      await sleep(pollMs);
    }
  }

  // Where bd-init uploads /root when the task is stopped without us (Spot, a crash): a PUT URL good
  // for an hour, renewed every 10 minutes. Written only once the server is ready, so a task stopped
  // half-way through restoring never uploads a half-restored /root over the snapshot.
  async function refreshUrl(id, rec) {
    const url = await s3.url('PUT', snapshotKey(id), 3600);
    const r = await transport({ keyFile: keyFiles(id).own, ip: rec.task.ip, command: `mkdir -p /run/beedazzle && umask 077 && cat > ${URL_FILE}.new && mv ${URL_FILE}.new ${URL_FILE}`, stdin: url, timeoutMs: 15_000, maxBytes: 4096 });
    if (r.code !== 0) throw new Error(`could not leave the snapshot URL: ${r.stderr.trim().slice(0, 200)}`);
    rec.task.urlAt = Date.now();
    state.save();
  }

  async function launch(id, spec, rec, deadline, spot) {
    const keepFiles = Boolean(spec.keep_files ?? spec.kind === 'keep');
    const size = fargateSize(spec.size);
    const env = {
      BD_SERVER_ID: id,
      BD_SERVER_NAME: String(spec.name ?? '').slice(0, 64),
      BD_KEEP_FILES: keepFiles ? '1' : '0',
      BD_DISK_MB: String(Math.round(Number(spec.size?.disk_mb) || 5120)),
      BD_TRANSPORT_KEY: newTransportKey(id),
    };
    // bd-init won't start when its restore URL fails, so a URL goes only with a snapshot that exists:
    // one this gateway saved (rec.snapshot), or one S3 has that it didn't see made (bd-init's upload when
    // Spot took the task back, or a gateway whose state was lost).
    if (keepFiles) {
      const exists = await s3.exists(snapshotKey(id));
      if (exists) {
        env.BD_RESTORE_URL = await s3.url('GET', snapshotKey(id), 900);
        rec.snapshot = true;
      } else if (rec.snapshot) {
        // Never start a kept server without its files: its next snapshot would replace them with nothing.
        throw httpError(500, 'files_missing', 'This server\'s saved files are missing, so it was not started.');
      }
    }
    const arn = await runTask(id, size, env, spot, keepFiles);
    rec.task = { arn, spot, keepFiles, ip: null, ready: false, startedAt: Date.now() };
    state.save();
    try {
      const ip = await waitReady(id, rec, deadline);
      rec.task.ready = true;
      state.save();
      if (keepFiles) await refreshUrl(id, rec).catch((e) => log.warn(`[fargate] ${id}: ${e.message}`));
      return { ok: true, ip };
    } catch (e) {
      await stopTask(arn, 'BeeDazzle: the start failed').catch(() => {});
      forget(id);
      throw e;
    }
  }

  async function start(spec) {
    const id = String(spec?.id ?? '');
    if (!SERVER_ID.test(id)) throw httpError(400, 'bad_id', 'Bad server id.');
    return locked(id, async () => {
      const deadline = Date.now() + startTimeoutMs;
      const rec = state.get(id);
      if (rec.task) {
        const t = (await describe([rec.task.arn])).get(rec.task.arn);
        if (t && t.desiredStatus === 'RUNNING' && t.lastStatus !== 'STOPPED') {
          if (rec.task.ready && t.lastStatus === 'RUNNING') return { ok: true, ip: rec.task.ip };
          try {
            const ip = await waitReady(id, rec, deadline);
            rec.task.ready = true;
            state.save();
            return { ok: true, ip };
          } catch (e) {
            await stopTask(rec.task.arn, 'BeeDazzle: the start failed').catch(() => {});
          }
        }
        forget(id);
      }
      try {
        return await launch(id, spec, rec, deadline, Boolean(spec.spot));
      } catch (e) {
        if (!e.capacity || !spec.spot) throw e;
        // No Spot capacity just now: a temporary server runs at the on-demand price rather than not at all.
        log.warn(`[fargate] ${id}: no Fargate Spot capacity, starting on demand`);
        return launch(id, spec, rec, Math.max(deadline, Date.now() + 60_000), false);
      }
    });
  }

  async function stop(id, { keepFiles = true } = {}) {
    if (!SERVER_ID.test(String(id))) throw httpError(400, 'bad_id', 'Bad server id.');
    return locked(id, async () => {
      const rec = state.peek(id);
      if (!rec?.task) return { ok: true };
      const { arn, ip, ready } = rec.task;
      let saved = null;
      if (rec.task.keepFiles && ready && ip) {
        const own = keyFiles(id).own;
        if (keepFiles) {
          // Save /root now; on success bd-init needn't upload again on SIGTERM.
          const url = await s3.url('PUT', snapshotKey(id), 3600);
          const r = await transport({ keyFile: own, ip, command: `node ${BD_INIT} snapshot "$(cat)" && rm -f ${URL_FILE}`, stdin: url, timeoutMs: 110_000, maxBytes: 16_384 });
          saved = r.code === 0;
          if (saved) rec.snapshot = true;
          else log.warn(`[fargate] ${id}: snapshot failed (${r.code}): ${r.stderr.trim().slice(-300)}; bd-init tries again on SIGTERM`);
        } else {
          await transport({ keyFile: own, ip, command: `rm -f ${URL_FILE}`, timeoutMs: 15_000, maxBytes: 4096 });
        }
      }
      await stopTask(arn, 'BeeDazzle: stopped');
      forget(id);
      return saved === false ? { ok: true, files_saved: false } : { ok: true };
    });
  }

  async function remove(id) {
    if (!SERVER_ID.test(String(id))) throw httpError(400, 'bad_id', 'Bad server id.');
    return locked(id, async () => {
      const rec = state.peek(id);
      if (rec?.task) {
        if (rec.task.ready && rec.task.ip) await transport({ keyFile: keyFiles(id).own, ip: rec.task.ip, command: `rm -f ${URL_FILE}`, timeoutMs: 15_000, maxBytes: 4096 });
        await stopTask(rec.task.arn, 'BeeDazzle: deleted');
        forget(id);
      }
      await s3.remove(snapshotKey(id));
      // A task that was mid-way through a SIGTERM upload could still write the snapshot: delete it again later.
      state.data.cleanup.push({ key: snapshotKey(id), after: Date.now() + 5 * 60_000 });
      if (rec) delete rec.snapshot;
      state.save();
      return { ok: true };
    });
  }

  function live(id) {
    if (!SERVER_ID.test(String(id))) throw httpError(400, 'bad_id', 'Bad server id.');
    const t = state.peek(id)?.task;
    if (!t?.ready || !t.ip) throw httpError(409, 'not_running', 'The server is not running.');
    return { ip: t.ip, keyFile: keyFiles(id).own };
  }

  async function exec(id, { command, cwd = '/root', timeoutMs = 60_000, maxBytes = 100_000, stdin } = {}) {
    const { ip, keyFile } = live(id);
    if (typeof command !== 'string' || !command) throw httpError(400, 'bad_command', 'No command.');
    if (typeof cwd !== 'string' || !cwd || cwd.includes('\0')) throw httpError(400, 'bad_cwd', 'Bad working folder.');
    timeoutMs = Math.min(Math.max(Number(timeoutMs) || 60_000, 1000), 3_600_000);
    maxBytes = Math.min(Math.max(Number(maxBytes) || 100_000, 1), 8 << 20);
    const r = await transport({ keyFile, ip, command: execCommand({ command, cwd, timeoutMs }), stdin: typeof stdin === 'string' ? stdin : '', timeoutMs: timeoutMs + 15_000, maxBytes });
    if (r.code === 255 && SSH_FAILED.test(r.stderr)) throw httpError(502, 'transport_failed', `Could not reach the server: ${r.stderr.trim().slice(0, 200)}`);
    const timedOut = r.killed || r.code === 124 || r.code === 137;
    return { exit_code: r.killed ? 124 : r.code, stdout: r.stdout, stderr: r.stderr, truncated: r.truncated, timed_out: timedOut, ms: r.ms };
  }

  async function writeFile(id, { path: file, data, mode = '644' } = {}) {
    const { ip, keyFile } = live(id);
    if (typeof file !== 'string' || !file.startsWith('/') || file.includes('\0') || file.length > 4096) throw httpError(400, 'bad_path', 'The path must be absolute.');
    const m = typeof mode === 'number' ? mode.toString(8) : String(mode ?? '644');
    if (!/^[0-7]{3,4}$/.test(m)) throw httpError(400, 'bad_mode', 'The mode must be octal, like 644.');
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), 'base64');
    const r = await transport({ keyFile, ip, command: `mkdir -p -- ${shq(path.posix.dirname(file))} && cat > ${shq(file)} && chmod ${m} -- ${shq(file)}`, stdin: buf, timeoutMs: 60_000, maxBytes: 16_384 });
    if (r.code !== 0) throw httpError(r.code === 255 && SSH_FAILED.test(r.stderr) ? 502 : 422, 'write_failed', r.stderr.trim().slice(0, 300) || 'Could not write the file.');
    return { bytes: buf.length };
  }

  /** Every server task ECS runs (or is starting) in the cluster: [{ id, running }]. */
  async function list() {
    const out = new Map();
    for (const t of await listRunning()) {
      if (SERVER_ID.test(t.startedBy ?? '')) out.set(t.startedBy, { id: t.startedBy, running: t.lastStatus === 'RUNNING' || !!out.get(t.startedBy)?.running });
    }
    return [...out.values()];
  }

  /**
   * Every minute: tasks that stopped by themselves (Spot took one back, it crashed) become events for
   * the API; tasks no record knows are stopped; snapshot URLs are renewed; late deletes are done.
   */
  async function reconcile() {
    const events = [];
    const known = Object.entries(state.all()).filter(([, r]) => r.task?.arn);
    const seen = known.length ? await describe(known.map(([, r]) => r.task.arn)) : new Map();
    for (const [id, rec] of known) {
      if (locks.has(id)) continue; // a start, stop or delete has it
      const t = seen.get(rec.task.arn);
      if (t && t.lastStatus !== 'STOPPED') {
        if (rec.task.ready && rec.task.keepFiles && Date.now() - (rec.task.urlAt ?? 0) >= URL_EVERY_MS - 30_000) {
          await refreshUrl(id, rec).catch((e) => log.warn(`[fargate] ${id}: ${e.message}`));
        }
        continue;
      }
      const code = t?.stopCode ?? '';
      const event = /SpotInterruption|TerminationNotice/.test(code) ? 'interrupted' : code === 'TaskFailedToStart' ? 'failed' : 'exited';
      events.push({ id, event, at: msOf(t?.stoppedAt) || Date.now(), detail: String(t?.stoppedReason || 'The task is gone.').slice(0, 300) });
      forget(id);
    }
    // A task no record knows (the state was lost, a start died half-way) can't be reached: stop it.
    for (const t of await listRunning()) {
      const id = t.startedBy ?? '';
      if (!SERVER_ID.test(id) || locks.has(id) || state.peek(id)?.task?.arn === t.taskArn) continue;
      if (Date.now() - (msOf(t.createdAt) || 0) < 5 * 60_000) continue;
      log.warn(`[fargate] ${id}: stopping task ${t.taskArn}, which no record knows`);
      await stopTask(t.taskArn, 'BeeDazzle: unknown to the gateway');
      events.push({ id, event: 'exited', at: Date.now(), detail: 'The gateway had lost track of it.' });
    }
    const due = state.data.cleanup.filter((c) => c.after <= Date.now());
    for (const c of due) {
      try {
        await s3.remove(c.key);
        state.data.cleanup = state.data.cleanup.filter((x) => x !== c);
      } catch (e) {
        log.warn(`[fargate] cleanup ${c.key}: ${e.message}`);
      }
    }
    if (due.length) state.save();
    return events;
  }

  return {
    name: 'fargate',
    start,
    stop,
    remove,
    exec,
    writeFile,
    list,
    reconcile,
    busy: (id) => locks.has(id),
    /** The task's address once it is ready, else null. */
    ipOf: (id) => (state.peek(id)?.task?.ready ? state.peek(id).task.ip : null),
    idOfIp(ip) {
      for (const [id, r] of Object.entries(state.all())) if (r.task?.ready && r.task.ip === ip) return id;
      return null;
    },
    enterKeyFile: (id) => keyFiles(id).enter,
  };
}
