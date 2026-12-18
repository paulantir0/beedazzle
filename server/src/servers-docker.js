// The Docker provider for agent servers: this machine's Docker, for development and tests (and a
// single self-hosted machine). It behaves like the AWS one: a server runs only while it's used, a
// stopped server keeps nothing but its /root, and it wakes on an SSH connection, a web request or a
// tool call.
//
// Each server is a container on a network of its own that is internal and has no address on the host
// (gateway mode "isolated", Docker 28.2+): it can't reach the host, the metadata service, the
// internet or another server. One edge container (servers-edge.mjs) joins every server's network: it
// forwards web requests for exposed ports (published on 127.0.0.1:edgePort) and is the servers' only
// way out, an HTTP(S) proxy that refuses private addresses. The edge asks this provider, through the
// control socket (servers-ctl.js), where an address goes; bd-enter (servers-enter.mjs) asks it how to
// open an SSH session. Containers get gVisor (runsc) when Docker has it, else runc with every
// capability a server doesn't need dropped. Everything this creates is named with `prefix`.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serveCtl } from './servers-ctl.js';

const IMAGE_DIR = fileURLToPath('../../ops/servers/image/');
const SERVER_DIR = fileURLToPath('../');
const ENTER = fileURLToPath('./servers-enter.mjs');
function fileURLToPath(rel) {
  return decodeURIComponent(new URL(rel, import.meta.url).pathname).replace(/\/$/, '');
}

const SAFE_PATH = /^[\w./-]+$/;
const ID_RE = /^srv_[A-Za-z0-9]{16}$/;

/** Runs the docker CLI: { code, stdout, stderr }, each output cut at maxBytes. */
export function docker(args, { input, timeoutMs = 120_000, maxBytes = 4 << 20 } = {}) {
  return new Promise((resolve) => {
    const p = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = { stdout: [], stderr: [], size: { stdout: 0, stderr: 0 }, cut: false };
    for (const k of ['stdout', 'stderr']) {
      p[k].on('data', (b) => {
        const room = maxBytes - out.size[k];
        if (room <= 0) return void (out.cut = true);
        out[k].push(b.length > room ? ((out.cut = true), b.subarray(0, room)) : b);
        out.size[k] += Math.min(b.length, room);
      });
    }
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => (clearTimeout(timer), resolve({ code: -1, stdout: '', stderr: e.message, cut: false })));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8'), cut: out.cut });
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input ?? undefined);
  });
}

async function must(args, opts) {
  const r = await docker(args, opts);
  if (r.code !== 0) throw new Error(`docker ${args[0]} ${args[1] ?? ''}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout.trim();
}

/** Docker's server version, or null when Docker isn't reachable. */
export async function dockerVersion() {
  const r = await docker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 8000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

/** The image's tag: its Dockerfile and bd-init, hashed, so a change builds a new one. */
export function imageTag(prefix) {
  const hash = crypto.createHash('sha256');
  for (const f of ['Dockerfile', 'bd-init.mjs']) hash.update(fs.readFileSync(path.join(IMAGE_DIR, f)));
  return `${prefix}server:${hash.digest('hex').slice(0, 12)}`;
}

/**
 * hooks: { wake(id, via) -> Promise (throws { status, message } when it may not run), activity(id, via) }.
 * sshd: { port } to run a local sshd (as this user) that takes the servers' keys.
 */
export function createDockerProvider({ prefix = 'bd-', stateDir, edgePort = 8899, runtime = 'auto', hooks, ssh = null, sshd = null, log = () => {} }) {
  if (!SAFE_PATH.test(stateDir) || !SAFE_PATH.test(SERVER_DIR) || !SAFE_PATH.test(process.execPath)) throw new Error('The servers state folder, the server folder and node must have plain paths.');
  const label = `app.beedazzle.prefix=${prefix}`;
  const names = {
    container: (id) => `${prefix}srv-${id}`,
    network: (id) => `${prefix}net-${id}`,
    volume: (id) => `${prefix}home-${id}`,
    edge: `${prefix}edge`,
    edgeNet: `${prefix}edge-net`,
  };
  const ctlDir = path.join(stateDir, 'ctl');
  const ctlFile = path.join(ctlDir, 'ctl.sock');
  const sshDir = path.join(stateDir, 'ssh');
  const routes = new Map(); // host -> { id, port }
  const keys = new Map(); // server id -> [{ id, public_key }]
  const ips = new Map(); // server id -> its address on its network
  let image = null;
  let runtimeName = null;
  let ctl = null;
  let sshdProc = null;

  // ---- setup, once ----
  let readyPromise = null;
  const ready = () => (readyPromise ??= setup().catch((e) => ((readyPromise = null), Promise.reject(e))));
  async function setup() {
    fs.mkdirSync(ctlDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    image = imageTag(prefix);
    if ((await docker(['image', 'inspect', image], { timeoutMs: 20_000 })).code !== 0) {
      log('building', { image });
      await must(['build', '-q', '--label', label, '-t', image, IMAGE_DIR], { timeoutMs: 900_000 });
    }
    if (runtime === 'auto') {
      const rt = await docker(['info', '--format', '{{json .Runtimes}}']);
      runtimeName = rt.code === 0 && /"runsc"/.test(rt.stdout) ? 'runsc' : null;
    } else runtimeName = runtime === 'runc' ? null : runtime;
    ctl = serveCtl(ctlFile, ctlHandlers);
    await ctl.ready;
    await ensureEdge();
    writeAuthorizedKeys();
    if (sshd?.port) startSshd();
  }

  async function exists(kind, name) {
    return (await docker([kind, 'inspect', name], { timeoutMs: 20_000 })).code === 0;
  }

  async function ensureEdge() {
    if (!(await exists('network', names.edgeNet))) await must(['network', 'create', '--label', label, names.edgeNet]);
    const config = crypto.createHash('sha256').update(JSON.stringify([image, edgePort, ctlDir, SERVER_DIR, process.getuid?.()])).digest('hex').slice(0, 12);
    const have = await docker(['inspect', '--format', '{{index .Config.Labels "app.beedazzle.edge"}} {{.State.Running}}', names.edge]);
    if (have.code === 0 && have.stdout.trim() === `${config} true`) return;
    if (have.code === 0) await docker(['rm', '-f', names.edge]);
    await must(['run', '-d', '--name', names.edge, '--label', label, '--label', `app.beedazzle.edge=${config}`,
      '--network', names.edgeNet, '--init', '--user', `${process.getuid()}:${process.getgid()}`, '--read-only', '--tmpfs', '/tmp:size=16m',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '256m', '--pids-limit', '256', '--restart', 'unless-stopped',
      '-p', `127.0.0.1:${edgePort}:8080`, '-v', `${ctlDir}:/ctl`, '-e', 'BD_CTL=/ctl/ctl.sock',
      // Only the edge's own files, read-only: never the rest of the server folder (its data).
      ...['package.json', 'src/servers-edge.mjs', 'src/servers-ctl.js', 'src/servers-net.js'].flatMap((f) => ['-v', `${path.join(SERVER_DIR, f)}:/edge/${f}:ro`]),
      ...(runtimeName ? ['--runtime', runtimeName] : []), '--entrypoint', 'node', image, '/edge/src/servers-edge.mjs']);
    // A new edge joins the networks of the servers that already exist.
    const nets = (await must(['network', 'ls', '--filter', `label=${label}`, '--format', '{{.Name}}'])).split('\n').filter((n) => n.startsWith(`${prefix}net-`));
    for (const n of nets) await docker(['network', 'connect', '--alias', 'egress', n, names.edge]);
  }

  // ---- SSH: one authorized_keys file, each key forced into bd-enter for its own server ----
  function writeAuthorizedKeys() {
    const lines = [];
    for (const [id, list] of keys) {
      if (!ID_RE.test(id)) continue;
      for (const k of list) {
        if (!/^key_[A-Za-z0-9]{16}$/.test(k.id) || !/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/.test(k.public_key.split(' ').slice(0, 2).join(' '))) continue;
        lines.push(`restrict,pty,command="BD_CTL=${ctlFile} ${process.execPath} ${ENTER} ${id} ${k.id}" ${k.public_key.split(' ').slice(0, 2).join(' ')} ${k.id}`);
      }
    }
    const file = path.join(sshDir, 'authorized_keys');
    fs.writeFileSync(`${file}.tmp`, lines.length ? `${lines.join('\n')}\n` : '', { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  function startSshd() {
    const hostKey = path.join(sshDir, 'host_ed25519');
    if (!fs.existsSync(hostKey)) {
      const r = spawn('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', hostKey], { stdio: 'ignore' });
      return void r.on('close', () => startSshd());
    }
    const conf = path.join(sshDir, 'sshd_config');
    fs.writeFileSync(conf, [
      `Port ${sshd.port}`, 'ListenAddress 127.0.0.1', `HostKey ${hostKey}`, `PidFile ${path.join(sshDir, 'sshd.pid')}`,
      `AuthorizedKeysFile ${path.join(sshDir, 'authorized_keys')}`, 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no',
      'KbdInteractiveAuthentication no', `AllowUsers ${os.userInfo().username}`, 'PermitUserEnvironment no', 'AllowTcpForwarding no',
      'X11Forwarding no', 'PrintMotd no', '',
    ].join('\n'));
    sshdProc = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', conf], { stdio: ['ignore', 'ignore', 'pipe'] });
    sshdProc.stderr.on('data', () => {});
    sshdProc.on('exit', () => (sshdProc = null));
  }

  // ---- the control socket ----
  async function ipOf(id) {
    if (ips.has(id)) return ips.get(id);
    const ip = (await docker(['inspect', '--format', `{{(index .NetworkSettings.Networks "${names.network(id)}").IPAddress}}`, names.container(id)])).stdout.trim();
    if (ip) ips.set(id, ip);
    return ip || null;
  }
  const ctlHandlers = {
    async route({ host }) {
      const r = routes.get(String(host ?? '').toLowerCase());
      if (!r) return { target: null };
      const { started } = await hooks.wake(r.id, 'https');
      const ip = await ipOf(r.id);
      return ip ? { id: r.id, target: { host: ip, port: r.port }, woke: started } : Promise.reject(Object.assign(new Error('The server has no address.'), { status: 502 }));
    },
    async who({ ip }) {
      for (const [id, a] of ips) if (a === ip) return { id };
      // Not seen since this process started (servers outlive the API): look at what runs.
      const ids = (await docker(['ps', '--filter', `label=${label}`, '--format', '{{.Label "app.beedazzle.server"}}'])).stdout.split('\n').filter((x) => ID_RE.test(x));
      for (const id of ids) if (!ips.has(id) && (await ipOf(id)) === ip) return { id };
      return { id: null };
    },
    activity({ id, via }) {
      if (ID_RE.test(id ?? '')) hooks.activity(id, via === 'ssh' ? 'ssh' : 'https');
      return {};
    },
    async enter({ id, key, tty, command, term }) {
      if (!ID_RE.test(id ?? '') || !keys.get(id)?.length) throw Object.assign(new Error('This key is not set up for a server.'), { status: 403 });
      await hooks.wake(id, 'ssh', key);
      const c = names.container(id);
      const base = ['docker', 'exec', '-i', ...(tty ? ['-t'] : []), '-e', `TERM=${/^[\w.-]{1,40}$/.test(term ?? '') ? term : 'xterm'}`, '-w', '/root', c];
      const cmd = command == null ? ['bash', '-l']
        : /^(internal-sftp|sftp|\/usr\/lib\/(openssh\/)?sftp-server)$/.test(command.trim()) ? ['/usr/lib/openssh/sftp-server']
        : ['sh', '-lc', command];
      return { argv: [...base, ...cmd] };
    },
  };

  // ---- the provider interface (servers.js) ----
  const limitsOf = (size) => {
    const mem = Math.max(256, Math.round(size.memory_mb ?? 1024));
    return ['--cpus', String(size.vcpus ?? 0.5), '--memory', `${mem}m`, '--memory-swap', `${mem}m`, '--pids-limit', String(size.pids ?? 512), '--ulimit', 'nofile=4096:8192'];
  };

  async function ensureNetwork(id) {
    const net = names.network(id);
    if (!(await exists('network', net))) {
      await must(['network', 'create', '--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', '--label', label, '--label', `app.beedazzle.server=${id}`, net]);
      // Older Docker ignores "isolated" and gives the host an address on the network: then a server could reach the host.
      const ipam = JSON.parse(await must(['network', 'inspect', '--format', '{{json .IPAM.Config}}', net]) || '[]');
      if (ipam.some((c) => c.Gateway)) {
        await docker(['network', 'rm', net]);
        throw new Error('This Docker can\'t isolate servers from the host (it needs Docker 28.2 or later).');
      }
    }
    const joined = await must(['inspect', '--format', '{{json .NetworkSettings.Networks}}', names.edge]);
    if (!JSON.parse(joined)[net]) await must(['network', 'connect', '--alias', 'egress', net, names.edge]);
    return net;
  }

  async function start(spec) {
    await ready();
    await ensureEdge();
    const { id } = spec;
    if (!ID_RE.test(id)) throw new Error('Bad server id.');
    const c = names.container(id);
    const state = await docker(['inspect', '--format', '{{.State.Running}}', c]);
    if (state.code === 0 && state.stdout.trim() === 'true') return { ip: await ipOf(id) };
    if (state.code === 0) await docker(['rm', '-f', c]);
    const net = await ensureNetwork(id);
    if (!(await exists('volume', names.volume(id)))) await must(['volume', 'create', '--label', label, '--label', `app.beedazzle.server=${id}`, names.volume(id)]);
    ips.delete(id);
    const proxy = 'http://egress:3128';
    await must(['run', '-d', '--name', c, '--hostname', String(spec.name ?? 'server').slice(0, 24), '--network', net, '--init',
      '--label', label, '--label', `app.beedazzle.server=${id}`,
      ...limitsOf(spec.size ?? {}),
      '--cap-drop', 'ALL', ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'SETGID', 'SETUID', 'NET_BIND_SERVICE'].flatMap((cap) => ['--cap-add', cap]),
      '--security-opt', 'no-new-privileges', '--log-opt', 'max-size=1m', '--log-opt', 'max-file=2',
      ...(runtimeName ? ['--runtime', runtimeName] : []),
      '-v', `${names.volume(id)}:/root`,
      '-e', `BD_SERVER_ID=${id}`, '-e', `BD_SERVER_NAME=${spec.name ?? ''}`, '-e', `BD_KEEP_FILES=${spec.kind === 'keep' ? 1 : 0}`,
      '-e', `BD_DISK_MB=${spec.size?.disk_mb ?? 5120}`,
      ...['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].flatMap((k) => ['-e', `${k}=${proxy}`]),
      '-e', 'NO_PROXY=localhost,127.0.0.1', '-e', 'no_proxy=localhost,127.0.0.1',
      image]);
    // Ready once bd-init has started the service.
    for (let i = 0; i < 100; i++) {
      if ((await docker(['exec', c, 'test', '-f', '/run/beedazzle/ready'], { timeoutMs: 10_000 })).code === 0) return { ip: await ipOf(id) };
      await new Promise((r) => setTimeout(r, 150));
    }
    const logs = await docker(['logs', '--tail', '20', c]);
    throw new Error(`the server didn't start: ${(logs.stderr || logs.stdout).trim().slice(-300)}`);
  }

  async function stop(id, { keepFiles = true } = {}) {
    await ready();
    const c = names.container(id);
    await docker(['stop', '-t', '10', c], { timeoutMs: 30_000 });
    await docker(['rm', '-f', c]);
    ips.delete(id);
    if (!keepFiles) await docker(['volume', 'rm', '-f', names.volume(id)]);
  }

  async function remove(id) {
    await ready();
    await docker(['rm', '-f', names.container(id)]);
    await docker(['network', 'disconnect', '-f', names.network(id), names.edge]);
    await docker(['network', 'rm', names.network(id)]);
    await docker(['volume', 'rm', '-f', names.volume(id)]);
    ips.delete(id);
    for (const [host, r] of routes) if (r.id === id) routes.delete(host);
    keys.delete(id);
    writeAuthorizedKeys();
    const left = await docker(['ps', '-a', '--filter', `label=app.beedazzle.server=${id}`, '--format', '{{.Names}}']);
    if (left.stdout.trim()) throw new Error(`could not remove ${left.stdout.trim()}`);
  }

  async function exec(id, { command, cwd = '/root', timeoutMs = 60_000, maxBytes = 100_000, stdin }) {
    await ready();
    const started = Date.now();
    const secs = Math.max(1, Math.ceil(timeoutMs / 1000));
    const r = await docker(['exec', '-i', '-w', cwd, names.container(id), 'timeout', '-k', '2', String(secs), 'sh', '-c', command],
      { input: stdin ?? '', timeoutMs: timeoutMs + 10_000, maxBytes });
    return { exit_code: r.code, stdout: r.stdout, stderr: r.stderr, truncated: r.cut, timed_out: r.code === 124 || r.code === 137, ms: Date.now() - started };
  }

  async function writeFile(id, { path: file, data, mode = '644' }) {
    await ready();
    const buf = Buffer.from(data, 'base64');
    const r = await docker(['exec', '-i', names.container(id), 'sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod "$2" "$1"', 'sh', file, mode], { input: buf, timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(r.stderr.trim().slice(0, 300) || 'could not write the file');
    return { bytes: buf.length };
  }

  return {
    name: 'docker',
    ssh,
    ready,
    start,
    stop,
    remove,
    exec,
    writeFile,
    async setRoute(id, route) {
      for (const [host, r] of routes) if (r.id === id) routes.delete(host);
      if (route?.host) routes.set(route.host.toLowerCase(), { id, port: route.port });
      return { ok: true };
    },
    async setKeys(id, list) {
      if (list?.length) keys.set(id, list);
      else keys.delete(id);
      if (readyPromise) writeAuthorizedKeys();
      return { ok: true };
    },
    async sync(servers) {
      routes.clear();
      keys.clear();
      for (const s of servers) {
        if (s.route?.host) routes.set(s.route.host.toLowerCase(), { id: s.id, port: s.route.port });
        if (s.keys?.length) keys.set(s.id, s.keys);
      }
      if (readyPromise) writeAuthorizedKeys();
      return { ok: true };
    },
    async list() {
      const out = await must(['ps', '-a', '--filter', `label=${label}`, '--filter', 'label=app.beedazzle.server', '--format', '{{.Label "app.beedazzle.server"}} {{.State}}']);
      return out.split('\n').filter(Boolean).map((l) => {
        const [id, st] = l.split(' ');
        return { id, running: st === 'running' };
      });
    },
    edgeUrl: `http://127.0.0.1:${edgePort}`,
    names,
    async close() {
      sshdProc?.kill('SIGTERM');
      await ctl?.close();
    },
    // Tests and development: remove every container, network and volume with this prefix.
    async destroyAll({ image: alsoImage = false } = {}) {
      const ids = (await docker(['ps', '-aq', '--filter', `label=${label}`])).stdout.split('\n').filter(Boolean);
      if (ids.length) await docker(['rm', '-f', ...ids]);
      const nets = (await docker(['network', 'ls', '-q', '--filter', `label=${label}`])).stdout.split('\n').filter(Boolean);
      if (nets.length) await docker(['network', 'rm', ...nets]);
      const vols = (await docker(['volume', 'ls', '-q', '--filter', `label=${label}`])).stdout.split('\n').filter(Boolean);
      if (vols.length) await docker(['volume', 'rm', '-f', ...vols]);
      if (alsoImage && image) await docker(['rmi', '-f', image]);
    },
  };
}
