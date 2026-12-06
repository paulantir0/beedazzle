import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { spawn as spawnChild } from 'node:child_process';

// The Linux/Windows counterpart of HarnessModel in BeeDazzle.swift: runs desktop/companion.mjs,
// answers its host requests through the platform adapter, and keeps the state the window shows.
// The companion and its JSON-lines protocol are shared with the Mac app; see PLATFORMS.md.

export const APPS = ['discord', 'notion'];
const TARGET = /^(discord|notion):installed$/;
const LINKS = { setup: 'https://beedazzle.app/docs', extension: 'https://beedazzle.app/?browser=chrome#extension' };
const UPLOAD_LIMIT = 10 * 1024 * 1024, UPLOAD_COUNT = 6, UPLOAD_SLOTS = 24;
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = text => Object.assign(new Error(text), { expected: true });
// A file name that is safe on every OS: no separators or characters Windows forbids, no leading
// dots, no trailing dots or spaces (Windows drops them), never a device name such as CON or COM1
// with or without an extension (Windows would open the device instead), and at most NAME_BYTES of
// UTF-8 (Linux allows 255 bytes; Windows 255 UTF-16 units), cut between whole characters with the
// extension kept.
const NAME_BYTES = 150;
function fitBytes(name, max) {
  if (Buffer.byteLength(name) <= max) return name;
  const ext = /\.[^.\s]{1,16}$/.exec(name)?.[0] || '';
  let out = '', used = Buffer.byteLength(ext);
  for (const ch of name.slice(0, name.length - ext.length)) { used += Buffer.byteLength(ch); if (used > max) break; out += ch; }
  return out + ext;
}
export function uploadName(name) {
  let clean = String(name || '').slice(0, 1024).toWellFormed().replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '').replace(/^[.\s]+/, '');
  clean = fitBytes(clean, NAME_BYTES).replace(/[.\s]+$/, '');
  if (/^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$)\s*(\.|$)/i.test(clean)) clean = '_' + clean;
  return clean || 'Attachment';
}

// The last line a window's event stream gets: BeeDazzle is quitting.
const QUIT = '{"type":"quit"}\n';

export function initialState(adapter) {
  return { os: adapter.label, companion: 'starting', status: 'Starting your companion…', agents: [], selectedAgent: 'codex', busy: false, progress: null,
    browserConnected: false, pairing: null, connections: [], connectionExport: null, externalActivity: '', replies: {}, error: '', installedApps: [], autostart: false,
    downloads: adapter.downloads, submitting: null };
}

export class Shell {
  constructor({ adapter, desktopDir, bundleDir, dataDir, node = process.execPath, spawn = spawnChild, env = process.env, launcher, onQuit = () => {} }) {
    Object.assign(this, { adapter, desktopDir, bundleDir, dataDir, node, spawn, env, launcher, onQuit });
    this.extensionDir = path.join(bundleDir, 'extension');
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.state = initialState(adapter);
    this.subscribers = new Set(); this.pending = new Map(); this.uploads = new Map(); this.sending = new Set();
    this.child = null; this.stopping = false; this.restarts = []; this.stderr = '';
  }

  // ---- state for the window ----
  change(patch) { Object.assign(this.state, patch); this.publish(); }
  publish() { const line = JSON.stringify(this.view()) + '\n'; for (const write of this.subscribers) { try { write(line); } catch {} } }
  subscribe(write) { this.subscribers.add(write); write(this.stopping ? QUIT : JSON.stringify(this.view()) + '\n'); return () => this.subscribers.delete(write); }
  view() { return { ...this.state, extensionDir: this.extensionDir }; }
  statusText() {
    const s = this.state, ready = s.agents.some(a => a.ready);
    if (s.companion === 'stopped') return 'The companion stopped';
    if (s.busy) return s.progress?.text || 'Starting your agent…';
    return ready ? 'Your agent is ready' : s.companion === 'starting' ? 'Starting your companion…' : 'Sign in to Claude Code or Codex';
  }

  // ---- the companion process ----
  async start() {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await fs.rm(this.uploadsDir, { recursive: true, force: true });
    this.change({ autostart: await this.adapter.autostart.enabled().catch(() => false) });
    await this.startCompanion();
  }
  async startCompanion() {
    const extra = await this.adapter.agentPath();
    const own = (this.env.PATH || this.env.Path || '').split(path.delimiter).filter(Boolean);
    const env = { ...this.env, PATH: [...new Set([...own, ...extra])].join(path.delimiter) };
    if (process.platform === 'win32') delete env.Path;
    const child = this.spawn(this.node, [path.join(this.desktopDir, 'companion.mjs')], { stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true });
    this.child = child; this.stderr = '';
    this.change({ companion: 'starting', status: 'Starting your companion…' });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message && typeof message.type === 'string') this.receive(message).catch(e => this.change({ error: e.message }));
    });
    child.stderr.on('data', b => { this.stderr = (this.stderr + b).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', e => this.change({ companion: 'stopped', error: `Could not start the bundled runtime: ${e.message}` }));
    child.on('exit', code => {
      if (this.child !== child) return;
      this.child = null;
      for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(fail('The companion stopped before answering.')); this.pending.delete(id); }
      if (this.stopping) return;
      const recent = this.restarts.filter(t => Date.now() - t < 60000);
      const detail = this.stderr.trim().split('\n').slice(-3).join(' ').slice(-600);
      if (recent.length < 3) {
        this.restarts = [...recent, Date.now()];
        this.change({ companion: 'starting', busy: false, error: `The companion stopped (exit ${code}) and is restarting.${detail ? ' ' + detail : ''}` });
        setTimeout(() => { if (!this.stopping) this.startCompanion().catch(e => this.change({ companion: 'stopped', error: e.message })); }, 1000).unref?.();
      } else this.change({ companion: 'stopped', busy: false, status: 'The companion stopped', error: `The companion keeps stopping. Quit BeeDazzle and open it again.${detail ? ' ' + detail : ''}` });
    });
  }
  send(message) {
    if (!this.child?.stdin?.writable) throw fail('The companion is not running. Quit BeeDazzle and open it again.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  submit(message, timeout = 30000) {
    const requestID = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestID); reject(fail('The request was not acknowledged. Check BeeDazzle before sending again.')); }, timeout);
      this.pending.set(requestID, { resolve, reject, timer });
      try { this.send({ ...message, requestID }); } catch (e) { clearTimeout(timer); this.pending.delete(requestID); reject(e); }
    });
  }

  async receive(m) {
    switch (m.type) {
      case 'listening': this.change({ companion: 'running' }); break;
      case 'status': {
        const agents = (Array.isArray(m.agents) ? m.agents : []).map(a => ({ name: String(a.name), installed: !!a.installed, ready: !!a.ready }));
        Object.assign(this.state, { agents, selectedAgent: m.selectedAgent || 'codex', busy: !!m.busy, browserConnected: !!m.browserConnected, progress: m.progress || null });
        if (this.state.companion === 'starting') this.state.companion = 'running';
        this.change({ status: this.statusText() });
        break;
      }
      case 'pair': this.change({ pairing: { id: String(m.id || ''), code: String(m.code || ''), origin: String(m.origin || '') } }); break;
      case 'paired': this.change({ pairing: null }); break;
      case 'browser-setup': this.change({ error: 'Connect the BeeDazzle Chrome extension first: add it in Chrome, click the bee, then Connect.' }); break;
      case 'connections': {
        const connections = (m.connections || []).filter(c => !c.revoked).map(c => ({ id: String(c.id), name: String(c.name || 'Agent'), apps: Array.isArray(c.apps) ? c.apps.map(String) : [] }));
        this.change({ connections, connectionExport: connections.some(c => c.id === this.state.connectionExport?.id) ? this.state.connectionExport : null });
        break;
      }
      case 'agent-export': this.change({ connectionExport: { id: String(m.id), name: String(m.name || ''), config: String(m.config || ''), url: String(m.url || ''), token: String(m.token || ''), setup: String(m.setup || '') } }); break;
      case 'external-activity': this.change({ externalActivity: `${m.name || 'Agent'} · ${m.tool || ''} · ${m.app || ''}` }); break;
      case 'reply': this.change({ replies: { ...this.state.replies, [String(m.target || '')]: { text: String(m.text || ''), error: !!m.error } } }); break;
      case 'error': this.change({ error: String(m.text || 'Something went wrong.') }); break;
      case 'request-result': {
        const p = this.pending.get(m.id); if (!p) break;
        clearTimeout(p.timer); this.pending.delete(m.id);
        if (m.error) p.reject(fail(m.error)); else p.resolve();
        break;
      }
      case 'installed-status': this.change({ installedApps: (m.apps || []).filter(a => APPS.includes(a.app)).map(a => ({ app: a.app, status: String(a.status || 'checking'), message: String(a.message || ''), installed: !!a.installed, enabled: !!a.enabled, changes: Number(a.changes) || 0 })) }); break;
      case 'native': this.send({ type: 'native-result', id: m.id, result: { isError: true, content: 'The local demo runs in the Mac app only.' } }); break;
      case 'host': await this.host(m); break;
      default: break; // mac-apps, panel-result: Mac-only features
    }
  }
  async host({ id, name, input = {} }) {
    let result;
    try {
      const a = this.adapter;
      if (name === 'inventory') result = { apps: await a.inventory(Array.isArray(input.apps) ? input.apps.filter(x => typeof x === 'string') : []) };
      else if (name === 'engine-discover') result = await a.metadata(String(input.app || ''));
      else if (name === 'launch-installed') result = await a.launch({ app: String(input.app || ''), expectedPID: Number(input.expectedPID) || 0, port: Number(input.port) });
      else if (name === 'focus-installed') { await a.focus(String(input.app || '')); result = { ok: true }; }
      else if (name === 'attachment-preview') result = await a.preview({ data: input.data, mime: String(input.mime || '') });
      else if (name === 'accessibility-status') result = { granted: false, message: `Accessibility controls are available in the Mac app only. On ${a.label}, BeeDazzle changes apps through their web frontend.` };
      else if (name === 'mac-sync') result = { ok: true };
      else if (typeof name === 'string' && name.startsWith('mac-')) throw fail(`Side-toggle panels are available in the Mac app only.`);
      else throw fail('Unknown app operation.');
      this.send({ type: 'host-result', id, result });
    } catch (e) {
      try { this.send({ type: 'host-result', id, error: e.message || 'The app operation failed.' }); } catch {}
    }
  }

  // ---- what the window may ask for (everything is validated here, never trusted) ----
  async command(body) {
    const app = () => { if (!APPS.includes(body.app)) throw fail('Choose Discord or Notion.'); return body.app; };
    const target = () => { if (!TARGET.test(body.target || '')) throw fail('Choose Discord or Notion.'); return body.target; };
    const id = () => { if (typeof body.id !== 'string' || !/^[\w-]{1,80}$/.test(body.id)) throw fail('Unknown item.'); return body.id; };
    switch (body?.type) {
      case 'agents': case 'refresh-apps': case 'cancel': this.send({ type: body.type }); return;
      case 'select-agent': if (!['codex', 'claude'].includes(body.name)) throw fail('Unknown agent.'); this.send({ type: 'select-agent', name: body.name }); return;
      case 'approve-pair': if (!this.state.pairing || id() !== this.state.pairing.id) throw fail('This pairing request has ended. Click Connect in the extension again.'); this.send({ type: 'approve-pair', id: body.id }); return;
      case 'deny-pair': this.change({ pairing: null }); return;
      case 'create-connection': {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 80) throw fail('Name the agent (up to 80 characters).');
        this.send({ type: 'create-connection', name, macos: false }); return;
      }
      case 'export-connection': case 'revoke-connection': this.send({ type: body.type, id: id() }); return;
      case 'enable-app': case 'disable-app': this.send({ type: body.type, app: app() }); return;
      case 'open-app': await this.adapter.focus(app()); return;
      case 'undo': case 'reset': this.send({ type: body.type, target: target() }); return;
      case 'ask': return this.ask(body.target, body.text, body.uploads);
      // The window removed an attached file before sending it.
      case 'drop-upload': {
        if (typeof body.id !== 'string' || !UPLOAD_ID.test(body.id)) throw fail('Unknown item.');
        if (!this.sending.has(body.id)) await this.dropUpload(body.id); return;
      }
      case 'autostart': {
        await this.adapter.autostart.set(!!body.on, this.launcher);
        this.change({ autostart: await this.adapter.autostart.enabled() }); return;
      }
      case 'open-extension-folder': await this.adapter.reveal(this.extensionDir); return;
      case 'open-extensions-page': await this.adapter.openExtensionsPage(); return;
      case 'open-link': {
        const url = LINKS[body.link] || (APPS.includes(body.link) ? this.adapter.downloads?.[body.link] : null);
        if (!url) throw fail('Unknown link.'); await this.adapter.openExternal(url); return;
      }
      case 'dismiss-error': this.change({ error: '' }); return;
      case 'restart-companion': if (this.child) throw fail('The companion is running.'); this.restarts = []; await this.startCompanion(); return;
      case 'quit': setTimeout(() => this.quit(), 50); return;
      default: throw fail('Unknown command.');
    }
  }
  // Sent or refused, the files attached to a request are removed (the window clears them either
  // way), except those of a request still being sent.
  async ask(target, text, uploads = []) {
    const ids = Array.isArray(uploads) ? [...new Set(uploads.slice(0, UPLOAD_SLOTS).filter(u => typeof u === 'string' && this.uploads.has(u) && !this.sending.has(u)))] : [];
    try {
      if (!TARGET.test(target || '')) throw fail('Choose Discord or Notion.');
      if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw fail('Write a request up to 8,000 characters.');
      if (!Array.isArray(uploads) || uploads.length > UPLOAD_COUNT) throw fail(`Attach up to ${UPLOAD_COUNT} files.`);
      const files = uploads.map(u => { const f = this.uploads.get(u); if (!f) throw fail('Attach the file again.'); return f; });
      if (this.state.submitting) throw fail('Your last request is still being sent.');
      for (const u of ids) this.sending.add(u);
      this.change({ submitting: target, error: '' });
      try {
        await this.adapter.focus(target.split(':')[0]).catch(() => {});
        await this.submit({ type: 'ask', target, text: text.trim(), files: files.map(f => f.path) });
      } finally { this.change({ submitting: null }); }
    } finally {
      // The companion has read the files into memory once it acknowledges the request.
      for (const u of ids) { this.sending.delete(u); await this.dropUpload(u); }
    }
  }
  async upload(name, body, owner = null) {
    if (this.uploads.size >= UPLOAD_SLOTS) throw fail('Send or remove the files you attached first.');
    if (!Buffer.isBuffer(body) || !body.length || body.length > UPLOAD_LIMIT) throw fail('Attach files up to 10 MB.');
    const clean = uploadName(name);
    const id = randomUUID(), dir = path.join(this.uploadsDir, id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, clean);
    await fs.writeFile(file, body, { mode: 0o600, flag: 'wx' });
    this.uploads.set(id, { path: file, name: clean, bytes: body.length, owner });
    return { id, name: clean, bytes: body.length };
  }
  // The window page that attached these files is gone (ui-server.mjs): free them, except any a
  // request is sending right now.
  async releaseUploads(owner) {
    if (!owner) return;
    for (const [id, f] of [...this.uploads]) if (f.owner === owner && !this.sending.has(id)) await this.dropUpload(id);
  }
  async dropUpload(id) {
    const f = this.uploads.get(id); if (!f) return;
    this.uploads.delete(id);
    // A file Windows still holds open is retried, then left for the cleanup at the next start.
    await fs.rm(path.dirname(f.path), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }

  async quit() {
    if (this.stopping) return;
    this.stopping = true;
    // Its windows close themselves; the next start (an update, or the person) opens a new one.
    for (const write of this.subscribers) { try { write(QUIT); } catch {} }
    const child = this.child;
    if (child) {
      // Closing stdin is the companion's signal to clean up its renderer hooks and exit.
      await new Promise(resolve => {
        const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 4000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        try { child.stdin.end(); } catch { clearTimeout(timer); resolve(); }
      });
    }
    await fs.rm(this.uploadsDir, { recursive: true, force: true }).catch(() => {});
    await this.onQuit();
  }
}
