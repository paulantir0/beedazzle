# Example: an end-to-end-encrypted Discord relay on an agent server

What Paul described: "say you wanted to make a Chrome extension for your Discord server that's end-to-end encrypted:
that would require a third server." Here an agent builds both halves with BeeDazzle: a **relay** on an agent server
(it stores and forwards ciphertext and never holds a key) and a **change** on discord.com (it encrypts and decrypts in
the browser). Discord never gets these messages at all; the relay gets only ciphertext. How agent servers work is in
[AGENT-SERVERS.md](AGENT-SERVERS.md).

The relay and the change's cryptography below were run together before this was written: a message sealed by one
member opens for another, a wrong key is refused, a message can't be moved to another room, and the relay's file holds
no plaintext and no token.

## The design

- A **room** is one channel's encrypted conversation: a random id (128 bits) and a random 256-bit key, made in the
  first member's browser. Its **link** is the channel's address with `#bd-room=<id>.<key>` after it. Browsers never
  send what follows `#`, so neither Discord nor the relay sees the key; members pass the link to each other outside
  Discord (in person, Signal).
- Messages are `{ from, text }` encrypted with AES-256-GCM, a random 96-bit IV each, and the room id as additional
  data, so a message can't be replayed into another room.
- The relay lets in only people who hold the key without learning it: each member sends a **token** derived from the
  key with HKDF-SHA-256. The relay keeps the token's SHA-256, made by the first member to connect, and compares.
- In the browser the key is kept non-extractable in IndexedDB (it can be used on discord.com but never read out), the
  key leaves the address bar as soon as it's read, and the panel lives in a closed shadow root made from the change's
  own world, out of reach of Discord's page scripts.

| | Sees |
|---|---|
| Discord | nothing of these messages (they never go through Discord) |
| The relay, and BeeDazzle running it | room ids, the token's hash, ciphertext and its size, when, from which IP address |
| Anyone with the room link | everything in the room, and can post |

What this doesn't do, said plainly: there's no forward secrecy (a leaked link opens the whole history the relay kept:
for a fresh start make a new room); members can write under any name (the name is inside the encrypted message, not
proven); the relay could drop or reorder messages (it can't read or forge them); and the change runs on discord.com
next to Discord's own code, so it protects against Discord's servers and the relay, not against a Discord web app
that sets out to read what you type.

## What the person says

> Make my Discord group chat end-to-end encrypted: set up a relay for it on a BeeDazzle server and add the change.

## What the agent does

1. **A server that keeps its files and sleeps when idle.**
   `server_create { "name": "relay", "kind": "keep" }` → `{ "server": { "name": "relay", "state": "running", … } }`

2. **The relay's files.** `server_write_file { "server": "relay", "path": "relay/package.json", "content": "{\"type\":\"module\",\"private\":true}" }`
   and `server_write_file { "server": "relay", "path": "relay/relay.mjs", "content": <relay.mjs below> }`. Both land
   under `/root`, the folder a kept server keeps while it's stopped.

3. **Its one dependency.** `server_exec { "server": "relay", "command": "cd relay && npm install ws@8", "timeout_seconds": 120 }`.
   npm goes out through the proxy in `HTTPS_PROXY` (agent servers reach public addresses on ports 80 and 443 only).

4. **Run it, and keep it running.** `server_service { "server": "relay", "command": "node relay.mjs", "cwd": "/root/relay" }`.
   It starts now, starts again if it exits, and starts every time the server wakes.

5. **On the web.** `server_expose { "server": "relay", "port": 8080 }` → `{ "url": "https://relay-ada.run.beedazzle.app" }`.
   WebSockets go through as they are.

6. **Check it.** `server_exec { "server": "relay", "command": "curl -s localhost:8080/health" }` → `ok`, and
   `server_logs { "server": "relay" }` shows the service starting.

7. **The change on Discord**, with the relay's address in it:
   `save_mod { "name": "Encrypted chat", "description": "End-to-end-encrypted messages through your own relay", "matches": ["https://discord.com/*"], "js": <change.js below> }`.
   The change runs in Chrome's user-script world, which doesn't follow discord.com's Content-Security-Policy, so it
   can open a WebSocket to the relay.

8. **Tell the person how to start.** In a channel, open **Encrypted** (bottom right), **Make one**, and send the copied
   link to the members outside Discord. Members need the same change: "Share publicly" puts it on the mod hub, where
   they install it (the relay's address is in the code; it isn't a secret).

9. **Show the relay sees only ciphertext.** `server_exec { "server": "relay", "command": "head -c 300 /root/relay/data/*.json" }`:

   ```
   {"tokenHash":"0fd29a67…","messages":[{"n":1,"at":1797616323910,"iv":"Qm1x…","ct":"8sJ0…"}]}
   ```

## What it costs

The change connects only while someone has the panel open, so the relay runs then and for 15 minutes after, and is
stopped (no task, nothing billed but its kept files) the rest of the time. The first person to open the panel after a
quiet spell wakes it: their connection waits while it starts. A group that chats two hours a day uses about 65 server
hours a month, about $1.30 of AWS on a small server. Each start and stop, with what woke it, is in the server's
history on the dashboard's Servers page.

## relay.mjs

```js
// An end-to-end-encrypted chat relay. It keeps and forwards ciphertext per room and never sees a key:
// members prove they hold a room's key with a token derived from it, which doesn't reveal the key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { WebSocketServer } from 'ws';

const ORIGIN = 'https://discord.com';
const DATA = process.env.DATA || '/root/relay/data';
const KEEP = 500; // messages kept per room
const MAX = 16 * 1024; // characters of ciphertext per message
const ROOM = /^\/rooms\/([A-Za-z0-9_-]{22})$/; // 128 random bits, base64url
fs.mkdirSync(DATA, { recursive: true });

const rooms = new Map(); // id -> { tokenHash, messages, sockets }
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const file = (id) => `${DATA}/${id}.json`;
function load(id) {
  if (!rooms.has(id) && fs.existsSync(file(id))) {
    const saved = JSON.parse(fs.readFileSync(file(id), 'utf8'));
    rooms.set(id, { tokenHash: Buffer.from(saved.tokenHash, 'hex'), messages: saved.messages, sockets: new Set() });
  }
  return rooms.get(id) ?? null;
}
function save(id, r) {
  fs.writeFileSync(`${file(id)}.tmp`, JSON.stringify({ tokenHash: r.tokenHash.toString('hex'), messages: r.messages }));
  fs.renameSync(`${file(id)}.tmp`, file(id));
}
// The first member to connect creates the room with their token; everyone after must bring the same one.
function join(id, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  let r = load(id);
  if (!r) {
    r = { tokenHash: sha(token), messages: [], sockets: new Set() };
    rooms.set(id, r);
    save(id, r);
  }
  return crypto.timingSafeEqual(r.tokenHash, sha(token)) ? r : null;
}

const server = http.createServer((req, res) => {
  res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' });
  res.end(req.url === '/health' ? 'ok' : 'not found');
});
const wss = new WebSocketServer({ server, maxPayload: MAX + 1024 });
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://relay');
  const m = ROOM.exec(url.pathname);
  if (!m || req.headers.origin !== ORIGIN) return ws.close(1008, 'not allowed');
  let room = null;
  let sent = [];
  ws.on('message', (raw) => {
    let p;
    try {
      p = JSON.parse(raw);
    } catch {
      return ws.close(1003, 'bad message');
    }
    if (!room) {
      // The first message is { token }; then the room's messages after `since`, then live ones.
      room = join(m[1], p.token);
      if (!room) return ws.close(1008, 'wrong room key');
      const since = Number(url.searchParams.get('since')) || 0;
      for (const msg of room.messages) if (msg.n > since) ws.send(JSON.stringify(msg));
      room.sockets.add(ws);
      return;
    }
    const t = Date.now();
    sent = sent.filter((x) => x > t - 10_000);
    if (sent.length >= 20 || typeof p.iv !== 'string' || p.iv.length > 32 || typeof p.ct !== 'string' || p.ct.length > MAX) return;
    sent.push(t);
    const msg = { n: (room.messages.at(-1)?.n ?? 0) + 1, at: t, iv: p.iv, ct: p.ct };
    room.messages.push(msg);
    if (room.messages.length > KEEP) room.messages.shift();
    save(m[1], room);
    for (const s of room.sockets) s.send(JSON.stringify(msg));
  });
  ws.on('close', () => room?.sockets.delete(ws));
});
server.listen(Number(process.env.PORT || 8080));
```

## change.js (the Discord change)

```js
// Encrypted messages in a Discord channel, through your own relay. The room's key lives only in this
// browser: Discord never gets these messages and the relay gets only ciphertext. A room is opened from
// its link (…#bd-room=<id>.<key>), which members pass to each other outside Discord.
(() => {
  const RELAY = 'wss://relay-ada.run.beedazzle.app';
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  // AES-256-GCM for messages, bound to the room by its id; the relay's token is derived from the key
  // with HKDF, so it proves membership without revealing the key.
  async function roomFrom(raw) {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const hk = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
    const token = b64u(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('beedazzle relay token') }, hk, 256));
    return { key, token };
  }
  async function seal(room, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(room.id) }, room.key, enc.encode(JSON.stringify(value)));
    return { iv: b64u(iv), ct: b64u(ct) };
  }
  async function open(room, msg) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(msg.iv), additionalData: enc.encode(room.id) }, room.key, unb64u(msg.ct));
    return JSON.parse(dec.decode(pt));
  }

  // Rooms by channel, with keys that can be used here but never read out (non-extractable).
  const db = new Promise((ok, no) => {
    const r = indexedDB.open('beedazzle-e2ee', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rooms');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const rooms = async (mode, fn) => {
    const s = (await db).transaction('rooms', mode).objectStore('rooms');
    return new Promise((ok, no) => {
      const r = fn(s);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  };
  const channel = () => /^\/channels\/[^/]+\/\d+/.exec(location.pathname)?.[0] ?? null;
  async function keep(id, raw) {
    const room = { id, ...(await roomFrom(raw)) };
    raw.fill(0);
    await rooms('readwrite', (s) => s.put(room, channel()));
  }

  // The panel is in a closed shadow root made from this world, out of reach of Discord's page scripts.
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:16px;bottom:88px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    :host { font: 14px/1.4 system-ui, sans-serif; color: #111; }
    button { font: inherit; border: 0; border-radius: 8px; padding: 6px 10px; background: #ffd739; color: #111; cursor: pointer; }
    section { width: 320px; margin-bottom: 8px; padding: 10px; border-radius: 12px; background: #fff; box-shadow: 0 6px 24px #0004; }
    ol { list-style: none; margin: 0 0 8px; padding: 0; max-height: 280px; overflow: auto; }
    li { padding: 2px 0; overflow-wrap: anywhere; } b { margin-right: 4px; }
    form { display: flex; gap: 6px; } input { flex: 1; font: inherit; padding: 6px; border: 1px solid #ccc; border-radius: 8px; }
    p { margin: 6px 0 0; color: #555; font-size: 12px; overflow-wrap: anywhere; }
  </style>
  <section hidden><ol></ol><form><input maxlength="2000" placeholder="Encrypted message" aria-label="Encrypted message"><button>Send</button></form><p></p></section>
  <button class="toggle">Encrypted</button>`;
  document.body.append(host);
  const [panel, list, form, input, note, toggle] = ['section', 'ol', 'form', 'input', 'p', '.toggle'].map((q) => root.querySelector(q));
  // Keep Discord's own keyboard shortcuts from taking what's typed here.
  for (const t of ['keydown', 'keyup', 'keypress']) input.addEventListener(t, (e) => e.stopPropagation());

  let ws = null;
  let room = null;
  const name = localStorage.getItem('bd-e2ee-name') || 'me';
  function show(m) {
    const li = document.createElement('li');
    const who = document.createElement('b');
    who.textContent = `${m.from}:`;
    li.append(who, document.createTextNode(m.text));
    list.append(li);
    li.scrollIntoView({ block: 'end' });
  }
  function offerRoom() {
    note.textContent = 'No encrypted room in this channel. ';
    const make = document.createElement('button');
    make.textContent = 'Make one';
    make.onclick = async () => {
      const id = b64u(crypto.getRandomValues(new Uint8Array(16)));
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const link = `${location.origin}${channel()}#bd-room=${id}.${b64u(raw)}`;
      await keep(id, raw);
      await navigator.clipboard.writeText(link);
      note.textContent = 'Link copied. It holds the key: send it to the members outside Discord (in person, Signal…), never in this channel.';
      connect();
    };
    note.append(make);
  }
  async function connect() {
    ws?.close();
    ws = null;
    list.replaceChildren();
    note.textContent = '';
    room = channel() ? await rooms('readonly', (s) => s.get(channel())) : null;
    if (!room) return offerRoom();
    const sock = new WebSocket(`${RELAY}/rooms/${room.id}`);
    ws = sock;
    note.textContent = 'Connecting…';
    sock.onopen = () => {
      sock.send(JSON.stringify({ token: room.token }));
      note.textContent = 'End-to-end encrypted.';
    };
    sock.onmessage = async (e) => {
      try {
        show(await open(room, JSON.parse(e.data)));
      } catch {
        show({ from: '?', text: '(a message this key can\'t open)' });
      }
    };
    sock.onclose = (e) => {
      if (ws === sock) note.textContent = e.reason || 'Disconnected. Close and open the panel to try again.';
    };
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || ws?.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(await seal(room, { from: name, text })));
    input.value = '';
  };
  // Connected only while the panel is open, so the relay can sleep when nobody is reading.
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    if (panel.hidden) {
      ws?.close();
      ws = null;
    } else connect();
  };

  // A room link opened here: keep the room for this channel, then take the key out of the address bar.
  (async () => {
    const m = /bd-room=([\w-]{22})\.([\w-]{43})/.exec(location.hash);
    if (!m || !channel()) return;
    await keep(m[1], unb64u(m[2]));
    history.replaceState(history.state, '', location.pathname + location.search);
    panel.hidden = false;
    connect();
  })();
  // Discord changes channels without loading a page.
  let at = location.pathname;
  setInterval(() => {
    if (location.pathname === at) return;
    at = location.pathname;
    if (!panel.hidden) connect();
  }, 1000);
})();
```
