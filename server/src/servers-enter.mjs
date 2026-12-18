#!/usr/bin/env node
// bd-enter: what sshd runs for every SSH connection to an agent server. The gateway's sshd (or the
// local one in tests) puts it in each key's forced command, `bd-enter <server id> <key id>`, so a key
// can only ever open its own server. It asks the control socket (BD_CTL) to wake the server and for
// the command that opens the session there (docker exec locally, ssh into the Fargate task on AWS),
// runs it with this connection's terminal, and keeps the server from idling while the session is open.
// SSH_ORIGINAL_COMMAND is passed on as one string, run by the server's own shell: never by ours.
import { spawn } from 'node:child_process';
import { ctlConnect } from './servers-ctl.js';

const id = process.argv[2] ?? '';
if (!/^srv_[A-Za-z0-9]{16}$/.test(id) || !process.env.BD_CTL) {
  process.stderr.write('beedazzle: this key is not set up for a server.\n');
  process.exit(1);
}

const ctl = ctlConnect(process.env.BD_CTL);
const slow = setTimeout(() => process.stderr.write('beedazzle: starting your server…\n'), 1500);
let r;
try {
  r = await ctl.call({ op: 'enter', id, key: process.argv[3] ?? null, tty: !!process.stdin.isTTY, command: process.env.SSH_ORIGINAL_COMMAND || null, term: process.env.TERM || null }, 150_000);
} catch (e) {
  process.stderr.write(`beedazzle: ${e.message}\n`);
  process.exit(1);
} finally {
  clearTimeout(slow);
}

const child = spawn(r.argv[0], r.argv.slice(1), { stdio: 'inherit' });
const keep = setInterval(() => ctl.call({ op: 'activity', id, via: 'ssh' }, 10_000).catch(() => {}), 60_000);
for (const s of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(s, () => child.kill(s));
child.on('error', (e) => {
  process.stderr.write(`beedazzle: ${e.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  clearInterval(keep);
  ctl.close();
  process.exit(code ?? (signal ? 1 : 0));
});
