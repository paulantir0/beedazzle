// The control socket between whatever runs servers (the API's Docker provider, or the gateway on AWS)
// and its helpers: the edge asks it where a web address goes (waking the server first) and which
// server an address belongs to; bd-enter (servers-enter.mjs) asks it how to open an SSH session.
// A Unix socket with one JSON object per line: { n, op, …args } -> { n, ok: true, … } or
// { n, ok: false, status, error }. Only processes that can open the socket file can use it.
import fs from 'node:fs';
import net from 'node:net';

const MAX_LINE = 64 * 1024;

/** Serves `handlers[op](msg)` (each returns a value or a Promise of one) on a Unix socket at `file`. */
export function serveCtl(file, handlers, { mode = 0o600 } = {}) {
  try {
    fs.unlinkSync(file);
  } catch {}
  const server = net.createServer((sock) => {
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > MAX_LINE) return sock.destroy();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return sock.destroy();
        }
        const fn = Object.hasOwn(handlers, msg?.op) ? handlers[msg.op] : null;
        Promise.resolve()
          .then(() => (fn ? fn(msg) : Promise.reject(Object.assign(new Error('Unknown operation.'), { status: 400 }))))
          .then((out) => ({ ...(out ?? {}), n: msg.n, ok: true }), (e) => ({ n: msg.n, ok: false, status: e.status ?? 500, code: e.code ?? 'error', error: e.message }))
          .then((reply) => !sock.destroyed && sock.write(`${JSON.stringify(reply)}\n`));
      }
    });
  });
  server.listen(file, () => fs.chmodSync(file, mode));
  return {
    server,
    ready: new Promise((r) => server.once('listening', r)),
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/** One connection to a control socket; call(msg) sends and resolves with the matching reply. */
export function ctlConnect(file) {
  const sock = net.connect(file);
  const waiting = new Map();
  let n = 0;
  let buf = '';
  const failAll = (e) => {
    for (const { reject } of waiting.values()) reject(e);
    waiting.clear();
  };
  sock.setEncoding('utf8');
  sock.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      const w = waiting.get(reply.n);
      if (!w) continue;
      waiting.delete(reply.n);
      if (reply.ok) w.resolve(reply);
      else w.reject(Object.assign(new Error(reply.error), { status: reply.status, code: reply.code }));
    }
  });
  sock.on('error', failAll);
  sock.on('close', () => failAll(new Error('The control socket closed.')));
  return {
    call(msg, timeoutMs = 120_000) {
      return new Promise((resolve, reject) => {
        const id = ++n;
        const timer = setTimeout(() => (waiting.delete(id), reject(new Error('The control socket did not answer.'))), timeoutMs);
        waiting.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
        sock.write(`${JSON.stringify({ ...msg, n: id })}\n`);
      });
    },
    close: () => sock.end(),
  };
}

/** One call on its own connection. */
export async function ctlCall(file, msg, timeoutMs) {
  const c = ctlConnect(file);
  try {
    return await c.call(msg, timeoutMs);
  } finally {
    c.close();
  }
}
