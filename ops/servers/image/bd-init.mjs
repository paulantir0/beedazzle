// bd-init: the first process in every agent server, under tini (docker --init locally, Fargate's
// initProcessEnabled on AWS). It
//   - restores /root from BD_RESTORE_URL (AWS: a presigned S3 GET of the last snapshot), and refuses
//     to start if that fails, so an empty /root never overwrites the saved one;
//   - runs sshd for the gateway's own connections when BD_TRANSPORT_KEY is set (AWS);
//   - runs the server's service (/root/.beedazzle/service.json: { command, cwd, env }), starting it
//     again when it ends, with its output in /root/.beedazzle/service.log (1 MiB, then .1);
//   - on SIGTERM stops the service and, for servers that keep their files, uploads /root to the URL
//     the gateway keeps fresh in /run/beedazzle/snapshot-url.
// `bd-init.mjs reload` makes it read service.json again; `bd-init.mjs snapshot <url>` uploads now.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

const HOME = '/root';
const RUN = '/run/beedazzle';
const DIR = `${HOME}/.beedazzle`;
const SERVICE = `${DIR}/service.json`;
const LOG = `${DIR}/service.log`;
const LOG_MAX = 1 << 20;
const say = (s) => process.stderr.write(`[beedazzle] ${s}\n`);

const [, , mode, arg] = process.argv;
if (mode === 'reload') {
  process.kill(Number(fs.readFileSync(`${RUN}/init.pid`, 'utf8')), 'SIGHUP');
  process.exit(0);
}
if (mode === 'snapshot') process.exit((await snapshot(arg)) ? 0 : 1);

// ---- snapshots (AWS) ----

async function restore(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`restoring /root failed: ${res.status}`);
  const tar = spawn('tar', ['-xzf', '-', '-C', HOME], { stdio: ['pipe', 'inherit', 'inherit'] });
  Readable.fromWeb(res.body).pipe(tar.stdin);
  const code = await new Promise((r) => tar.on('exit', r));
  if (code !== 0) throw new Error(`restoring /root failed: tar ${code}`);
}

async function snapshot(url) {
  if (!/^https?:\/\//.test(url ?? '')) return say('snapshot: no URL'), false;
  const file = '/tmp/beedazzle-snapshot.tar.gz';
  // tar exits 1 when a file changed while it was read: the snapshot is still good.
  const tar = spawnSync('tar', ['-czf', file, '-C', HOME, '--exclude=./.cache', '--exclude=./.npm/_cacache', '.'], { stdio: 'inherit' });
  if (tar.status !== 0 && tar.status !== 1) return say(`snapshot: tar ${tar.status}`), false;
  const size = fs.statSync(file).size;
  const cap = Number(process.env.BD_DISK_MB || 0) * 1024 * 1024;
  if (cap && size > cap) return say(`snapshot: /root is ${Math.ceil(size / 1048576)} MB packed, more than the ${process.env.BD_DISK_MB} MB this server keeps`), false;
  const u = new URL(url);
  const ok = await new Promise((resolve) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'PUT', headers: { 'content-length': size, 'content-type': 'application/gzip' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', () => resolve(false));
    fs.createReadStream(file).pipe(req);
  });
  fs.rmSync(file, { force: true });
  say(ok ? `snapshot saved (${size} bytes)` : 'snapshot upload failed');
  return ok;
}

// ---- the service ----

const baseEnv = { ...process.env, HOME };
for (const k of ['BD_RESTORE_URL', 'BD_TRANSPORT_KEY']) delete baseEnv[k];
let svc = null;
let child = null;
let stopping = false;
let backoff = 0;
let startedAt = 0;
let restartTimer = null;

let logFd = null;
let logSize = 0;
function write(chunk) {
  try {
    if (logFd === null) {
      fs.mkdirSync(DIR, { recursive: true });
      logFd = fs.openSync(LOG, 'a');
      logSize = fs.fstatSync(logFd).size;
    }
    if (logSize + chunk.length > LOG_MAX) {
      fs.closeSync(logFd);
      fs.renameSync(LOG, `${LOG}.1`);
      logFd = fs.openSync(LOG, 'a');
      logSize = 0;
    }
    fs.writeSync(logFd, chunk);
    logSize += chunk.length;
  } catch {
    logFd = null; // /root may be full; keep running the service anyway
  }
}
const note = (s) => write(Buffer.from(`[beedazzle ${new Date().toISOString()}] ${s}\n`));

function readService() {
  try {
    const s = JSON.parse(fs.readFileSync(SERVICE, 'utf8'));
    if (typeof s?.command !== 'string' || !s.command.trim()) return null;
    const env = s.env && typeof s.env === 'object' && !Array.isArray(s.env) ? Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, String(v)])) : {};
    return { command: s.command, cwd: typeof s.cwd === 'string' && s.cwd ? s.cwd : HOME, env };
  } catch {
    return null;
  }
}

function startService() {
  restartTimer = null;
  if (!svc || child || stopping) return;
  // A folder that isn't there yet is made. Never another folder in its place: a file server started in
  // /root would put everything in it on the web.
  try {
    fs.mkdirSync(svc.cwd, { recursive: true });
  } catch (e) {
    note(`can't use the folder ${svc.cwd}: ${e.message}`);
    restartTimer = setTimeout(startService, Math.min(30, 2 ** backoff++) * 1000);
    return;
  }
  note(`starting: ${svc.command}`);
  startedAt = Date.now();
  child = spawn('sh', ['-c', svc.command], { cwd: svc.cwd, env: { ...baseEnv, ...svc.env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.on('error', (e) => note(`could not start: ${e.message}`));
  child.on('exit', (code, signal) => {
    child = null;
    note(`ended (${signal ?? `exit code ${code}`})`);
    if (stopping || !svc) return;
    if (Date.now() - startedAt > 60_000) backoff = 0;
    const wait = Math.min(30, 2 ** backoff++);
    note(`starting again in ${wait} s`);
    restartTimer = setTimeout(startService, wait * 1000);
  });
}

function stopService() {
  clearTimeout(restartTimer);
  restartTimer = null;
  if (!child) return Promise.resolve();
  const c = child;
  return new Promise((resolve) => {
    const kill = setTimeout(() => {
      try {
        process.kill(-c.pid, 'SIGKILL');
      } catch {}
    }, 10_000);
    c.once('exit', () => (clearTimeout(kill), resolve()));
    try {
      process.kill(-c.pid, 'SIGTERM'); // the whole process group: sh and what it started
    } catch {
      resolve();
    }
  });
}

// Setting the same service again restarts it: that is how an agent puts new code in place.
async function reload() {
  const next = readService();
  stopping = true;
  await stopService();
  stopping = false;
  svc = next;
  backoff = 0;
  if (!svc) note('no service');
  startService();
}

// ---- start ----

fs.mkdirSync(RUN, { recursive: true });
fs.writeFileSync(`${RUN}/init.pid`, String(process.pid));
fs.rmSync(`${RUN}/ready`, { force: true });
try {
  if (process.env.BD_RESTORE_URL) await restore(process.env.BD_RESTORE_URL);
} catch (e) {
  say(e.message);
  process.exit(1);
}
fs.mkdirSync(DIR, { recursive: true });

let sshd = null;
if (process.env.BD_TRANSPORT_KEY) {
  fs.writeFileSync('/etc/ssh/beedazzle_transport_keys', `${process.env.BD_TRANSPORT_KEY.trim()}\n`, { mode: 0o600 });
  spawnSync('ssh-keygen', ['-A'], { stdio: 'ignore' });
  const startSshd = () => {
    sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-o', 'AuthorizedKeysFile=/etc/ssh/beedazzle_transport_keys', '-o', 'PermitRootLogin=prohibit-password',
      '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'UsePAM=no', '-o', 'X11Forwarding=no',
      '-o', 'AllowAgentForwarding=no', '-o', 'PermitTunnel=no'], { stdio: 'inherit' });
    sshd.on('exit', () => !stopping && setTimeout(startSshd, 1000));
  };
  startSshd();
}

svc = readService();
startService();
fs.writeFileSync(`${RUN}/ready`, String(Date.now()));
process.on('SIGHUP', () => void reload());
process.on('SIGTERM', async () => {
  stopping = true;
  await stopService();
  const url = (() => {
    try {
      return fs.readFileSync(`${RUN}/snapshot-url`, 'utf8').trim();
    } catch {
      return '';
    }
  })();
  if (process.env.BD_KEEP_FILES === '1' && url) await snapshot(url);
  sshd?.kill('SIGTERM');
  process.exit(0);
});
setInterval(() => {}, 1 << 30);
