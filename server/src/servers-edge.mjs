// The edge in front of agent servers. Ingress: a request for https://<name>-<handle>.<domain> (TLS
// ends before it, at Caddy) goes to the server's exposed port, waking the server first when it is
// stopped; WebSockets too. Egress (local Docker provider only): the servers' HTTP(S) proxy, the only
// way out of their isolated networks, which refuses private addresses, mail ports and floods.
//
// createEdge() is used by the gateway on AWS (ingress only: there the NAT does egress) and by this
// file's own entry, which runs inside the local Docker provider's edge container and asks the
// provider through the control socket (servers-ctl.js, BD_CTL) where each address goes.
import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import { ctlCall } from './servers-ctl.js';
import { allowedEgressPort, isPublicIp } from './servers-net.js';

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
const HOST_RE = /^[a-z0-9.-]{1,253}$/;

function page(res, status, text, headers = {}) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(`${text}\n`);
}

function forwardedHeaders(req, host) {
  const out = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith('x-forwarded-')) out[k] = v;
  const client = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress?.replace(/^::ffff:/, '');
  out['x-forwarded-for'] = client;
  out['x-forwarded-proto'] = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
  out['x-forwarded-host'] = host;
  return out;
}

// After a server wakes its service needs a moment to listen: wait for the port (up to `ms`).
async function listening({ host, port }, ms = 20_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const ok = await new Promise((r) => {
      const s = net.connect(port, host, () => (s.destroy(), r(true)));
      s.on('error', () => r(false));
      s.setTimeout(2000, () => (s.destroy(), r(false)));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * resolve(host) -> Promise<{ id, target: { host, port }, woke? } | null>, waking the server if needed
 *   (woke: it was stopped, so wait for the service to listen);
 *   rejects with { status, message } when it can't run (out of hours, taken down…).
 * activity(id, via) -> called while a server is being used (at most every 20 s per server).
 * who(ip) -> Promise<server id | null>: which server an egress connection comes from. Without it, no egress.
 */
export function createEdge({ resolve, activity = () => {}, who = null, log = () => {}, wakeTimeoutMs = 90_000, egressLimits = { open: 64, perMinute: 240 } }) {
  const lastSeen = new Map();
  const touch = (id, via) => {
    const t = Date.now();
    if (t - (lastSeen.get(id) ?? 0) < 20_000) return;
    lastSeen.set(id, t);
    Promise.resolve().then(() => activity(id, via)).catch(() => {});
  };

  async function route(host) {
    let timer;
    const timeout = new Promise((_, reject) => (timer = setTimeout(() => reject(Object.assign(new Error('starting'), { status: 503 })), wakeTimeoutMs)));
    try {
      return await Promise.race([resolve(host), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  const hostOf = (req) => String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
  const failPage = (res, e) => e.status === 503
    ? page(res, 503, 'This server is starting. Try again in a few seconds.', { 'retry-after': '5' })
    : page(res, e.status && e.status < 600 ? e.status : 502, e.status ? e.message : 'This server could not be reached.');

  const ingress = http.createServer(async (req, res) => {
    const host = hostOf(req);
    if (!HOST_RE.test(host)) return page(res, 400, 'Bad request.');
    let r;
    try {
      r = await route(host);
    } catch (e) {
      return failPage(res, e);
    }
    if (!r?.target) return page(res, 404, 'There is no server at this address.');
    if (r.woke) await listening(r.target);
    touch(r.id, 'https');
    const up = http.request({ host: r.target.host, port: r.target.port, method: req.method, path: req.url, headers: forwardedHeaders(req, host) }, (ur) => {
      const headers = {};
      for (const [k, v] of Object.entries(ur.headers)) if (!HOP.has(k)) headers[k] = v;
      res.writeHead(ur.statusCode ?? 502, headers);
      ur.pipe(res);
    });
    up.on('error', () => page(res, 502, `Nothing is answering on port ${r.target.port} of this server.`));
    req.pipe(up);
  });

  ingress.on('upgrade', async (req, sock, head) => {
    sock.on('error', () => {});
    const host = hostOf(req);
    let r;
    try {
      r = HOST_RE.test(host) ? await route(host) : null;
    } catch {
      r = null;
    }
    if (!r?.target) return sock.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n');
    if (r.woke) await listening(r.target);
    const up = net.connect(r.target.port, r.target.host);
    up.on('error', () => sock.destroy());
    up.on('connect', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(forwardedHeaders(req, host))) for (const x of [v].flat()) lines.push(`${k}: ${x}`);
      lines.push('connection: Upgrade', `upgrade: ${req.headers.upgrade}`);
      up.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) up.write(head);
      up.pipe(sock).pipe(up);
      touch(r.id, 'https');
      const keep = setInterval(() => (lastSeen.delete(r.id), touch(r.id, 'https')), 60_000);
      const done = () => clearInterval(keep);
      sock.on('close', done);
      up.on('close', () => (done(), sock.destroy()));
    });
  });

  // ---- egress ----
  let egress = null;
  if (who) {
    const open = new Map(); // server id -> open connections
    const starts = new Map(); // server id -> recent connection times
    const admit = (id) => {
      const t = Date.now();
      const recent = (starts.get(id) ?? []).filter((x) => x > t - 60_000);
      if ((open.get(id) ?? 0) >= egressLimits.open || recent.length >= egressLimits.perMinute) return false;
      recent.push(t);
      starts.set(id, recent);
      open.set(id, (open.get(id) ?? 0) + 1);
      return true;
    };
    const release = (id) => open.set(id, Math.max(0, (open.get(id) ?? 1) - 1));

    // The one public address to connect to, or a reason it's refused. Connecting to the address that
    // was checked (not the name again) stops DNS answers changing in between.
    async function check(id, hostname, port) {
      if (!id) return { refuse: 'Not a BeeDazzle server.' };
      if (!allowedEgressPort(port)) return { refuse: `Servers can connect out only to ports 80 and 443 (not ${port}).` };
      const name = hostname.replace(/^\[|\]$/g, '');
      let addrs;
      try {
        addrs = net.isIP(name) ? [name] : (await dns.promises.lookup(name, { all: true, verbatim: true })).map((a) => a.address);
      } catch {
        return { refuse: `Can't find ${name}.`, status: 502 };
      }
      if (!addrs.length || addrs.some((a) => !isPublicIp(a))) return { refuse: `Servers can't connect to private addresses (${name}).` };
      return { address: addrs[0] };
    }

    const whoOf = async (req) => {
      try {
        return await who(String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''));
      } catch {
        return null;
      }
    };

    egress = http.createServer(async (req, res) => {
      let url;
      try {
        url = new URL(req.url);
      } catch {
        return page(res, 400, 'Use this as an HTTP proxy.');
      }
      if (url.protocol !== 'http:') return page(res, 400, 'Only http:// URLs go through the proxy as requests; use CONNECT for https.');
      const id = await whoOf(req);
      const port = Number(url.port || 80);
      const c = await check(id, url.hostname, port);
      if (c.refuse) {
        log('egress_refused', { id, host: url.hostname, port });
        return page(res, c.status ?? 403, c.refuse);
      }
      if (!admit(id)) return page(res, 429, 'Too many connections out from this server.');
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) headers[k] = v;
      const up = http.request({ host: c.address, port, method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host } }, (ur) => {
        res.writeHead(ur.statusCode ?? 502, ur.headers);
        ur.pipe(res);
      });
      up.on('error', () => page(res, 502, 'The connection failed.'));
      up.on('close', () => release(id));
      req.pipe(up);
    });
    egress.on('connect', async (req, sock, head) => {
      sock.on('error', () => {});
      const m = /^(\[[0-9a-fA-F:.]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? '');
      if (!m) return sock.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      const id = await whoOf(req);
      const c = await check(id, m[1], Number(m[2]));
      if (c.refuse) {
        log('egress_refused', { id, host: m[1], port: Number(m[2]) });
        return sock.end(`HTTP/1.1 ${c.status ?? 403} Forbidden\r\ncontent-type: text/plain\r\n\r\n${c.refuse}\n`);
      }
      if (!admit(id)) return sock.end('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      const up = net.connect(Number(m[2]), c.address, () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) up.write(head);
        up.pipe(sock).pipe(up);
      });
      up.on('error', () => sock.destroy());
      up.on('close', () => (release(id), sock.destroy()));
    });
  }

  return {
    ingress,
    egress,
    close() {
      ingress.close();
      egress?.close();
    },
  };
}

// Inside the local Docker provider's edge container.
if (import.meta.url === `file://${process.argv[1]}`) {
  const ctl = process.env.BD_CTL;
  const whoCache = new Map();
  const edge = createEdge({
    resolve: async (host) => {
      const r = await ctlCall(ctl, { op: 'route', host }, 150_000).catch((e) => Promise.reject(Object.assign(new Error(e.message), { status: e.status ?? 502 })));
      return r.target ? r : null;
    },
    activity: (id, via) => ctlCall(ctl, { op: 'activity', id, via }, 10_000),
    who: async (ip) => {
      const hit = whoCache.get(ip);
      if (hit && hit.until > Date.now()) return hit.id;
      const { id } = await ctlCall(ctl, { op: 'who', ip }, 10_000);
      whoCache.set(ip, { id, until: Date.now() + 15_000 });
      return id;
    },
    log: (what, d) => console.log(JSON.stringify({ at: new Date().toISOString(), what, ...d })),
  });
  edge.ingress.listen(Number(process.env.BD_INGRESS_PORT || 8080), '0.0.0.0');
  edge.egress.listen(Number(process.env.BD_EGRESS_PORT || 3128), '0.0.0.0');
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
}
