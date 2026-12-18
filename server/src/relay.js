// The browser relay: each linked extension holds a WebSocket here. Agent tool calls are routed to
// the user's browser over it; chat messages typed in the extension come back the same way.
import { WebSocketServer } from 'ws';
import { capture } from './analytics.js';
import { LIMITS } from './config.js';
import { clip, domainOf, newId, now } from './util.js';

const HELLO_TIMEOUT_MS = 10_000;
const PING_MS = 20_000;

// The site a mod is about, from its first match pattern.
export function modDomain(matches) {
  const p = Array.isArray(matches) && matches[0] ? String(matches[0]) : '';
  if (p === '<all_urls>') return 'all sites';
  const m = /^[^:]+:\/\/(\*\.)?([^/]+)/.exec(p);
  return m ? m[2].replace(/^\*$/, 'all sites') : 'unknown';
}

// A mod installed from the mod hub says where it came from; only these fields, in these shapes, are kept.
export function hubSource(src) {
  if (!src || typeof src !== 'object' || !/^rep_[A-Za-z0-9]{16}$/.test(String(src.repo_id ?? ''))) return null;
  const word = (v) => (/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(v ?? '')) ? String(v) : null);
  const version = Number(src.version);
  return JSON.stringify({ repo_id: src.repo_id, handle: word(src.handle), slug: word(src.slug), version: Number.isInteger(version) && version > 0 ? version : null });
}

export function createRelay({ h, sec, tokens, limit }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const conns = new Map(); // browserId -> connection
  const inbox = new Map(); // userId -> queued chat messages
  const waiters = new Map(); // userId -> Set of pending wait_for_message calls
  const agentSeen = new Map(); // userId -> last time an agent called a tool
  const lastDisconnect = new Map(); // browserId -> time, to keep reconnect noise out of the log
  const scriptsSeen = new Map(); // browserId -> last known "Allow User Scripts" state, kept while it is offline

  const userConns = (userId) => [...conns.values()].filter((c) => c.userId === userId);
  const listening = (userId) => (waiters.get(userId)?.size ?? 0) > 0 || now() - (agentSeen.get(userId) ?? 0) < 60_000;

  function send(conn, msg) {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  }

  function announceListening(userId) {
    const value = listening(userId);
    for (const c of userConns(userId)) {
      if (c.lastListening === value) continue;
      c.lastListening = value;
      send(c, { type: 'agent', listening: value });
    }
  }

  function handleUpgrade(req, socket, head, ip, ua) {
    if (!limit(`ws:${ip}`, 60, 600_000)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, ip, ua));
  }

  function onSocket(ws, ip, ua) {
    let conn = null;
    const helloTimer = setTimeout(() => ws.close(4001, 'hello timeout'), HELLO_TIMEOUT_MS);
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return ws.close(4002, 'bad json');
      }
      if (!conn) {
        if (msg.type !== 'hello') return ws.close(4003, 'hello first');
        clearTimeout(helloTimer);
        const auth = tokens.resolve(msg.token, ip, ua, 'browser_connected');
        if (!auth || auth.kind !== 'browser') {
          send({ ws }, { type: 'bye', reason: 'unlinked' });
          return ws.close(4004, 'bad token');
        }
        conn = register(ws, auth, msg, ip, ua);
        return;
      }
      onMessage(conn, msg);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (conn && conns.get(conn.browserId) === conn) {
        conns.delete(conn.browserId);
        lastDisconnect.set(conn.browserId, now());
        for (const [, p] of conn.pending) p.resolve({ content: 'The browser disconnected before answering.', isError: true });
      }
    });
    ws.on('error', () => {});
  }

  function register(ws, auth, hello, ip, ua) {
    const browserId = auth.tokenId;
    const old = conns.get(browserId);
    if (old) old.ws.close(4005, 'replaced');
    const conn = {
      ws, browserId, userId: auth.userId, name: auth.actor.name, ip, ua,
      version: clip(String(hello.version ?? ''), 20), connectedAt: now(), lastActive: now(),
      userScripts: typeof hello.user_scripts === 'boolean' ? hello.user_scripts : null,
      pending: new Map(), alive: true, lastListening: null,
    };
    conns.set(browserId, conn);
    const quiet = now() - (lastDisconnect.get(browserId) ?? 0) < 10 * 60_000;
    if (!quiet) sec.record(auth.userId, { action: 'browser_connected', ip, actor: auth.actor, detail: { version: conn.version }, ua });
    const user = h.get('SELECT email FROM users WHERE id = ?', auth.userId);
    send(conn, { type: 'ready', browser_id: browserId, user_email: user?.email ?? null });
    announceListening(auth.userId);
    ws.on('pong', () => (conn.alive = true));
    return conn;
  }

  function onMessage(conn, msg) {
    conn.alive = true;
    switch (msg.type) {
      case 'result': {
        const p = conn.pending.get(msg.id);
        if (!p) return;
        conn.pending.delete(msg.id);
        p.resolve({
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? ''),
          isError: !!msg.isError,
          image: msg.image && typeof msg.image.data === 'string' ? { data: msg.image.data, mimeType: msg.image.mimeType || 'image/jpeg' } : null,
          meta: msg.meta && typeof msg.meta === 'object' ? msg.meta : {},
        });
        return;
      }
      case 'state': {
        if (typeof msg.user_scripts === 'boolean') scriptsSeen.set(conn.browserId, (conn.userScripts = msg.user_scripts));
        return;
      }
      case 'chat': {
        if (typeof msg.text !== 'string' || !msg.text.trim()) return;
        conn.lastActive = now();
        const m = {
          text: clip(msg.text, 8000), url: clip(String(msg.url ?? ''), 2000), title: clip(String(msg.title ?? ''), 300),
          mods: Array.isArray(msg.mods) ? msg.mods.slice(0, 50) : [], errors: Array.isArray(msg.errors) ? msg.errors.slice(0, 20).map((e) => clip(String(e), 1000)) : [],
          browserId: conn.browserId, browserName: conn.name, at: now(),
        };
        const set = waiters.get(conn.userId);
        const w = set && [...set][0];
        if (w) {
          set.delete(w);
          clearTimeout(w.timer);
          w.resolve(m);
        } else {
          const q = inbox.get(conn.userId) ?? [];
          q.push(m);
          inbox.set(conn.userId, q.slice(-50));
        }
        send(conn, { type: 'agent', listening: listening(conn.userId), received: true });
        return;
      }
      case 'mods':
        if (Array.isArray(msg.mods)) syncMods(conn, msg.mods);
        return;
      case 'focus':
        conn.lastActive = now();
        return;
      case 'pong':
        return;
    }
  }

  // Keep the server's copy of a browser's mods in step with the extension.
  function syncMods(conn, mods) {
    const t = now();
    const seenIds = new Set();
    h.tx(() => {
      for (const m of mods.slice(0, 1000)) {
        if (!m || typeof m.id !== 'string' || !Array.isArray(m.matches)) continue;
        const id = clip(m.id, 80);
        seenIds.add(id);
        const old = h.get('SELECT updated_at, browser_id FROM mods WHERE user_id = ? AND id = ?', conn.userId, id);
        const updated = Number(m.updatedAt ?? m.updated_at ?? t);
        if (old && old.updated_at === updated && old.browser_id === conn.browserId) continue;
        h.run(`INSERT INTO mods (user_id, id, browser_id, domain, name, description, matches, css, js, enabled, created_at, updated_at, source)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (user_id, id) DO UPDATE SET browser_id = excluded.browser_id, domain = excluded.domain, name = excluded.name,
                 description = excluded.description, matches = excluded.matches, css = excluded.css, js = excluded.js,
                 enabled = excluded.enabled, updated_at = excluded.updated_at, source = excluded.source`,
          conn.userId, id, conn.browserId, modDomain(m.matches), clip(String(m.name ?? 'Untitled'), 120), clip(String(m.description ?? ''), 500),
          JSON.stringify(m.matches.slice(0, 20).map((x) => clip(String(x), 300))), clip(String(m.css ?? ''), 200_000), clip(String(m.js ?? ''), 200_000),
          m.enabled === false ? 0 : 1, Number(m.createdAt ?? m.created_at ?? t), updated, hubSource(m.source));
        sec.record(conn.userId, { action: 'mod_saved', ip: conn.ip, actor: { type: 'browser', id: conn.browserId, name: conn.name }, target: modDomain(m.matches), detail: { id, name: clip(String(m.name ?? ''), 120), enabled: m.enabled !== false } });
        capture(conn.userId, 'mod_saved', { domain: modDomain(m.matches) });
      }
      for (const row of h.all('SELECT id, domain, name FROM mods WHERE user_id = ? AND browser_id = ?', conn.userId, conn.browserId)) {
        if (seenIds.has(row.id)) continue;
        h.run('DELETE FROM mods WHERE user_id = ? AND id = ?', conn.userId, row.id);
        sec.record(conn.userId, { action: 'mod_deleted', ip: conn.ip, actor: { type: 'browser', id: conn.browserId, name: conn.name }, target: row.domain, detail: { id: row.id, name: row.name } });
      }
    });
  }

  // The browser a call goes to: the requested one, else the most recently active connected one.
  function pick(userId, browserId) {
    if (browserId) {
      const c = conns.get(browserId);
      return c && c.userId === userId ? c : null;
    }
    return userConns(userId).sort((a, b) => b.lastActive - a.lastActive)[0] ?? null;
  }

  function call(userId, browserId, tool, input, timeoutMs = LIMITS.toolTimeoutMs) {
    agentSeen.set(userId, now());
    announceListening(userId);
    const conn = pick(userId, browserId);
    if (!conn) {
      const linked = h.get("SELECT COUNT(*) AS n FROM tokens WHERE user_id = ? AND kind = 'browser' AND revoked_at IS NULL", userId).n;
      return Promise.resolve({
        content: linked
          ? `No linked browser is connected${browserId ? ` with id ${browserId}` : ''}. Ask the user to open Chrome (BeeDazzle reconnects on its own), then call status.`
          : 'No browser is linked to this account yet. Ask the user to install the BeeDazzle extension, open Advanced settings from its panel and click Link this browser.',
        isError: true,
      });
    }
    const id = newId('call');
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        resolve({ content: `The browser didn't answer ${tool} within ${Math.round(timeoutMs / 1000)}s.`, isError: true });
      }, timeoutMs);
      conn.pending.set(id, { resolve: (r) => (clearTimeout(timer), resolve({ ...r, browserId: conn.browserId })) });
      send(conn, { type: 'call', id, tool, input });
    });
  }

  function waitForMessage(userId, seconds) {
    agentSeen.set(userId, now());
    const q = inbox.get(userId);
    if (q?.length) return Promise.resolve(q.shift());
    return new Promise((resolve) => {
      const set = waiters.get(userId) ?? new Set();
      waiters.set(userId, set);
      const w = { resolve };
      w.timer = setTimeout(() => {
        set.delete(w);
        resolve(null);
        announceListening(userId);
      }, seconds * 1000);
      set.add(w);
      announceListening(userId);
    });
  }

  function browsers(userId) {
    return h.all("SELECT id, name, user_agent, created_at, last_used_at, last_ip FROM tokens WHERE user_id = ? AND kind = 'browser' AND revoked_at IS NULL ORDER BY created_at DESC", userId)
      .map((b) => {
        const c = conns.get(b.id);
        return {
          id: b.id, name: b.name, user_agent: b.user_agent, connected: !!c, version: c?.version ?? null,
          user_scripts: c?.userScripts ?? scriptsSeen.get(b.id) ?? null,
          last_ip: c?.ip ?? b.last_ip, last_seen_at: c ? now() : b.last_used_at, created_at: b.created_at,
        };
      });
  }

  function disconnect(browserId, reason) {
    const c = conns.get(browserId);
    if (!c) return;
    send(c, { type: 'bye', reason });
    c.ws.close(4006, reason);
  }
  const disconnectUser = (userId, reason) => userConns(userId).forEach((c) => disconnect(c.browserId, reason));

  // Heartbeat: protocol pings keep proxies happy; app pings keep the extension's service worker awake.
  setInterval(() => {
    for (const c of conns.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      send(c, { type: 'ping' });
    }
  }, PING_MS).unref();

  return { handleUpgrade, call, waitForMessage, browsers, disconnect, disconnectUser, listening, connected: (userId) => userConns(userId).length, domainOf };
}
