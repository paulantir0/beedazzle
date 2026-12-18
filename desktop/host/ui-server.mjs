import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';

// The window is a page on 127.0.0.1. Anything on this computer can reach that address, so:
// - Every request must carry Host 127.0.0.1:<port> (no DNS rebinding).
// - The window opens with a one-time code in the URL fragment (it may sit in a browser's
//   command line, which other local users can read). The page trades it once, within two
//   minutes, for a session token it keeps in sessionStorage and sends as a header. A custom
//   header also means no other website can call the API: browsers preflight it and we answer
//   no CORS.
// - The master token in ui.json (mode 0600) lets a second launch ask this one to open a window,
//   open a beedazzle:// link or quit; only a process that can read the user's data folder has it.
// - Where the OS can say who opened a connection (Linux: the socket's owner in /proc/net/tcp),
//   `peerCheck` refuses every API call from another account, even one that read the code.

const random = () => randomBytes(32).toString('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const CODE_TTL = 120000, MAX_JSON = 64 * 1024, MAX_UPLOAD = 10 * 1024 * 1024, MAX_AUDIO = 512 * 1024;
const PAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// [mac] WebKit (the Mac window; WebKitGTK shows it too) can keep the end of what a stream last received from the
// page until more data arrives, and a state line is often tens of KB (app icons). So shortly after each burst of
// lines comes an empty one, as the heartbeat is, which the page skips.
const NUDGE = 30;
const stream = res => {
  let nudge = null;
  return line => {
    res.write(line);
    if (nudge) return;
    nudge = setTimeout(() => { nudge = null; if (!res.writableEnded && !res.destroyed) res.write('\n'); }, NUDGE);
    nudge.unref?.();
  };
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// `entry` (the design preview only, desktop/host/dev): a path that answers with a fresh one-time link, so a
// browser can open the window from a bookmark. The real app never passes it.
export function createUiServer({ shell, uiDir, assets = {}, master = random(), now = Date.now, peerCheck = null, releaseDelay = 15000, entry = null }) {
  const codes = new Map(), sessions = new Set(), peers = new WeakMap();
  // Files attached in a window live only in that page's memory. Each page instance sends a random
  // id with its event stream and uploads; once its last stream has been closed for releaseDelay
  // (closed, reloaded, or not reconnected), the shell frees the files it attached.
  const pages = new Map();
  const page = id => { if (!pages.has(id)) pages.set(id, { streams: 0, timer: null }); return pages.get(id); };
  const releaseLater = id => {
    const p = page(id); clearTimeout(p.timer);
    p.timer = setTimeout(() => { if (pages.get(id) === p && p.streams === 0) { pages.delete(id); Promise.resolve(shell.releaseUploads?.(id)).catch(() => {}); } }, releaseDelay);
    p.timer.unref?.();
  };
  const pageOf = url => { const id = url.searchParams.get('page'); return id && PAGE_ID.test(id) ? id : null; };
  // Once per connection: its owner cannot change while it is open.
  const peerAllowed = socket => { if (!peers.has(socket)) peers.set(socket, Promise.resolve().then(() => peerCheck(socket)).then(ok => ok === true, () => false)); return peers.get(socket); };
  let port = 0;
  const mint = () => {
    for (const [c, t] of codes) if (t < now()) codes.delete(c);
    const code = random(); codes.set(code, now() + CODE_TTL);
    return code;
  };
  // /box: the same page in its compact view, the side bee's box (sidebee.mjs). /bee.html: the bee's tab,
  // a static page with no script of its own (bee-preload.cjs passes its click on).
  const files = {
    '/': [path.join(uiDir, 'index.html'), 'text/html; charset=utf-8'],
    '/box': [path.join(uiDir, 'index.html'), 'text/html; charset=utf-8'],
    '/bee.html': [path.join(uiDir, 'bee.html'), 'text/html; charset=utf-8'],
    '/bee.css': [path.join(uiDir, 'bee.css'), 'text/css; charset=utf-8'],
    '/app.js': [path.join(uiDir, 'app.js'), 'text/javascript; charset=utf-8'],
    '/style.css': [path.join(uiDir, 'style.css'), 'text/css; charset=utf-8'],
    // [mac] The Mac app's window chrome and Settings sections (MAC-WINDOW.md); they do nothing elsewhere.
    '/mac.js': [path.join(uiDir, 'mac.js'), 'text/javascript; charset=utf-8'],
    '/mac.css': [path.join(uiDir, 'mac.css'), 'text/css; charset=utf-8'],
    '/icon.png': [assets.icon, 'image/png'],
    '/cat-bee.png': [assets.beeCat, 'image/png'],
    '/fonts/fraunces.woff2': [path.join(uiDir, 'fonts/fraunces-1.woff2'), 'font/woff2'],
    '/fonts/inter.woff2': [path.join(uiDir, 'fonts/inter-1.woff2'), 'font/woff2'],
  };
  const headers = (type, extra = {}) => ({ 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', ...extra });
  const json = (res, code, body) => { res.writeHead(code, headers('application/json')); res.end(JSON.stringify(body)); };
  async function body(req, limit) {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error('Too large.'), { status: 413 }); chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  const jsonBody = async req => {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON required.'), { status: 415 });
    try { return JSON.parse((await body(req, MAX_JSON)).toString('utf8') || '{}'); } catch (e) { throw e.status ? e : Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 421, { error: 'Open BeeDazzle from its own window.' });
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const origin = req.headers.origin;
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'GET only.' });
        if (entry && url.pathname === entry) {
          // ?box: the side bee's box instead of the window.
          const query = new URLSearchParams(url.search), box = query.has('box'); query.delete('box');
          res.writeHead(302, headers('text/plain', { location: `${box ? '/box' : '/'}${query.size ? `?${query}` : ''}#${mint()}` })); return res.end();
        }
        const file = files[url.pathname];
        if (!file?.[0]) return json(res, 404, { error: 'Not found.' });
        const data = await fs.readFile(file[0]);
        res.writeHead(200, headers(file[1], file[1].startsWith('text/html') ? { 'content-security-policy': CSP, 'x-frame-options': 'DENY' } : {}));
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      if (peerCheck && !await peerAllowed(req.socket)) return json(res, 403, { error: 'BeeDazzle could not confirm that this connection comes from the account it runs for.' });
      // Calls from the shell's own command line: no Origin, master token.
      if (url.pathname === '/api/ping' || url.pathname === '/api/open' || url.pathname === '/api/link' || url.pathname === '/api/quit') {
        if (origin || !same(req.headers['x-beedazzle-master'], master)) return json(res, 403, { error: 'Forbidden.' });
        if (url.pathname === '/api/ping') return json(res, 200, { ok: true, pid: process.pid });
        if (req.method !== 'POST') return json(res, 405, { error: 'POST only.' });
        // ?bee=1: a second launch from the app's icon, which also shows the floating bee if it was hidden.
        if (url.pathname === '/api/open') { await shell.openWindow(); if (url.searchParams.get('bee') === '1') await shell.showBee?.(); return json(res, 200, { ok: true }); }
        // A beedazzle:// link a second launch was started with (host.mjs). The shell checks it and asks
        // about it in the window, which it opens.
        if (url.pathname === '/api/link') {
          const link = (await jsonBody(req))?.url;
          if (typeof link !== 'string' || link.length > 2000 || !/^beedazzle:/i.test(link)) return json(res, 400, { error: 'Not a BeeDazzle link.' });
          await (shell.openLink ? shell.openLink(link) : shell.openWindow());
          return json(res, 200, { ok: true });
        }
        json(res, 200, { ok: true }); setTimeout(() => shell.quit(), 50); return;
      }
      if (origin && origin !== `http://127.0.0.1:${port}`) return json(res, 403, { error: 'Forbidden.' });
      const getRoute = url.pathname === '/api/events' || url.pathname === '/api/dictation-events' || url.pathname === '/api/media';
      if (req.method !== 'POST' && !(req.method === 'GET' && getRoute)) return json(res, 405, { error: 'POST only.' });
      if (url.pathname === '/api/session') {
        const { code } = await jsonBody(req);
        const expires = typeof code === 'string' ? codes.get(code) : undefined;
        if (expires === undefined) return json(res, 401, { error: 'This link has expired or was already used. Open BeeDazzle again from your apps menu.' });
        codes.delete(code);
        if (expires < now()) return json(res, 401, { error: 'This link has expired. Open BeeDazzle again from your apps menu.' });
        const session = random(); sessions.add(session);
        return json(res, 200, { session });
      }
      const session = req.headers['x-beedazzle-session'];
      if (typeof session !== 'string' || ![...sessions].some(s => same(s, session))) return json(res, 401, { error: 'Open BeeDazzle again from your apps menu.' });
      if (url.pathname === '/api/events') {
        const id = pageOf(url);
        if (id) { const p = page(id); p.streams++; clearTimeout(p.timer); req.on('close', () => { if (--p.streams === 0) releaseLater(id); }); }
        res.writeHead(200, headers('application/x-ndjson'));
        const unsubscribe = shell.subscribe(stream(res));
        const beat = setInterval(() => res.write('\n'), 15000);
        req.on('close', () => { clearInterval(beat); unsubscribe(); });
        return;
      }
      if (url.pathname === '/api/command') {
        const value = await shell.command(await jsonBody(req));
        return json(res, 200, { ok: true, ...(value ? { value } : {}) });
      }
      // A picture a chat shows. Images can't send the session header, so the page fetches them here and
      // shows them from blob: URLs.
      if (url.pathname === '/api/media') {
        if (!shell.media) return json(res, 404, { error: 'Not found.' });
        const { data, type } = await shell.media(url.searchParams.get('name'));
        res.writeHead(200, headers(type, { 'cache-control': 'private, max-age=86400' }));
        return res.end(data);
      }
      if (url.pathname === '/api/upload') {
        if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: 'Upload a file.' });
        const id = pageOf(url);
        const file = await shell.upload(url.searchParams.get('name'), await body(req, MAX_UPLOAD), id);
        // A page whose stream is not open (yet) still gets its files freed if it never shows up.
        if (id && page(id).streams === 0) releaseLater(id);
        return json(res, 200, file);
      }
      // Dictation: the page posts the microphone's pieces in order and reads the transcripts on their own
      // stream; the shell relays both to BeeDazzle's server. A dictation the shell doesn't know ends the stream
      // with an Error line.
      if (url.pathname === '/api/dictation-audio') {
        if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: 'Send audio.' });
        if (!shell.dictationAudio) return json(res, 404, { error: 'Dictation isn’t available.' });
        await shell.dictationAudio(url.searchParams.get('id'), Number(url.searchParams.get('seq')), await body(req, MAX_AUDIO));
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/dictation-events') {
        if (!shell.dictationEvents) return json(res, 404, { error: 'Dictation isn’t available.' });
        res.writeHead(200, headers('application/x-ndjson'));
        const write = stream(res), off = shell.dictationEvents(url.searchParams.get('id'), line => { if (line == null) res.end(); else write(line); });
        const beat = setInterval(() => res.write('\n'), 15000);
        req.on('close', () => { clearInterval(beat); off?.(); });
        return;
      }
      return json(res, 404, { error: 'Not found.' });
    } catch (e) {
      if (!res.headersSent) json(res, e.status || 400, { error: e.expected || e.status ? e.message : (e.message || 'Something went wrong.') });
      else res.end();
    }
  });
  server.requestTimeout = 0; // the event stream stays open
  server.headersTimeout = 10000;

  return {
    master,
    get port() { return port; },
    listen(at = 0) { return new Promise((resolve, reject) => { server.once('error', reject); server.listen(at, '127.0.0.1', () => { port = server.address().port; resolve(port); }); }); },
    // A fresh one-time link for a window: the main window's page, or another view of it (/box).
    link(view = '/') { return `http://127.0.0.1:${port}${view === '/box' ? '/box' : '/'}#${mint()}`; },
    close() { for (const p of pages.values()) clearTimeout(p.timer); pages.clear(); return new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); }); },
  };
}
