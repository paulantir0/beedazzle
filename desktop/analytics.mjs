// Usage analytics for the BeeDazzle app (docs/ANALYTICS.md is the contract): anonymous counts of what
// people use, sent in batches to PostHog through beedazzle.app/ph. Only the events and properties
// listed there leave this computer, never prompts, replies, window titles, file names, keys or emails.
// The companion and the Linux/Windows shell each keep one; they share analytics.json in the data folder
// (the install id, the window's switch, the account once known), read again before each send, so the
// switch stops both. Nothing is sent from tests, CI or a source checkout unless BEEDAZZLE_ANALYTICS_URL
// points somewhere (tests), and never with BEEDAZZLE_NO_ANALYTICS=1.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const API_KEY = 'phc_AVpS3qKN2wW4hbGZG6dvrNxhbPszsH6sme4VkZBpZec3';
export const ENDPOINT = 'https://beedazzle.app/ph';
const MAX = 200, FRESH = 5000;
const EVENTS = new Set(['app_opened', 'window_opened', 'side_bee_opened', 'request_sent', 'request_finished', 'mod_saved', 'mod_toggled',
  'mod_deleted', 'mod_undone', 'update_installed', 'dictation_used', 'setting_changed', 'error',
  'mod_install_offered', 'mod_installed', 'mod_install_cancelled', 'mod_share_started', 'mod_taken_down']);
const KEYS = new Set(['shell', 'via', 'from', 'agent', 'model', 'effort', 'attachments', 'app', 'interrupted', 'ok', 'stopped', 'seconds', 'steps',
  'tokens', 'cost_usd', 'kind', 'new', 'on', 'to', 'by', 'language', 'setting', 'type', 'message', 'update']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ACCOUNT = /^usr_[A-Za-z0-9]{6,80}$/;
const OS = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const HERE = path.dirname(fileURLToPath(import.meta.url));

// An error message as it may be sent: addresses, emails, keys and paths replaced, one line, 200 characters.
export function scrub(text, max = 200) {
  return String(text ?? '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '<url>')
    .replace(/[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}/gi, '<email>')
    .replace(/\b(?:bd|sk|pk|rk|phc|ghp|gho|ghs|github_pat|xox[abprs]|AKIA)[-_][\w-]{4,}/g, '<key>')
    .replace(/[\w-]{24,}/g, '<key>')
    .replace(/(?:\b[A-Za-z]:)?[\\/](?:[^\s\\/]+[\\/])+[^\s\\/]*/g, '<path>')
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,24}\b/gi, '<url>')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
// Only the listed properties, as plain values; strings cut short.
export function clean(props) {
  const out = {};
  for (const [key, value] of Object.entries(props && typeof props === 'object' ? props : {})) {
    if (!KEYS.has(key)) continue;
    if (typeof value === 'string') { const s = key === 'message' ? scrub(value) : value.trim().slice(0, 120); if (s) out[key] = s; }
    else if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean') out[key] = value;
  }
  return out;
}

// Where batches go: beedazzle.app, or (tests) BEEDAZZLE_ANALYTICS_URL, https anywhere or http on this computer only.
export function analyticsEndpoint(env = process.env) {
  const raw = env.BEEDAZZLE_ANALYTICS_URL;
  if (!raw) return ENDPOINT;
  try {
    const url = new URL(raw);
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || local) || url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, '');
  } catch { return null; }
}
// True when this copy must send nothing: turned off, CI, a test run or a source checkout (a .git next to
// desktop/); a test's BEEDAZZLE_ANALYTICS_URL lifts all but BEEDAZZLE_NO_ANALYTICS.
export function analyticsOff({ env = process.env, root = HERE, exists = existsSync } = {}) {
  if (/^(1|true|yes)$/i.test(String(env.BEEDAZZLE_NO_ANALYTICS || '').trim())) return true;
  if (env.BEEDAZZLE_ANALYTICS_URL) return !analyticsEndpoint(env);
  if (env.CI || env.NODE_TEST_CONTEXT || /^test/.test(env.npm_lifecycle_event || '')) return true;
  return exists(path.resolve(root, '..', '.git'));
}

export class Analytics {
  // root: the desktop folder this copy runs from (a source checkout has .git beside it).
  constructor({ dataDir, version = '', surface = 'app', env = process.env, fetch = globalThis.fetch, platform = process.platform, arch = process.arch, root = HERE, now = Date.now, flushDelay = 5000, retryDelay = 60000 }) {
    Object.assign(this, { version, surface, fetch, platform, arch, now, flushDelay, retryDelay });
    this.file = path.join(dataDir, 'analytics.json');
    this.blocked = analyticsOff({ env, root });
    this.endpoint = analyticsEndpoint(env);
    this.queue = []; this.timer = null; this.sending = null; this.cache = null; this.closed = false;
    if (!this.blocked) this.settings(true); // the install id exists before the companion starts
  }
  read() {
    try {
      const d = JSON.parse(readFileSync(this.file, 'utf8'));
      return { installId: UUID.test(d.installId || '') ? d.installId : null, enabled: d.enabled !== false, accountId: ACCOUNT.test(d.accountId || '') ? d.accountId : null };
    } catch { return { installId: null, enabled: true, accountId: null }; }
  }
  // Written whole, merged with what the other process may have written since.
  save(patch) {
    const s = { ...this.read(), ...patch };
    try {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(s), { mode: 0o600 });
      renameSync(temp, this.file);
    } catch {}
    this.cache = { ...s, at: this.now() };
    return s;
  }
  settings(fresh = false) {
    if (fresh || !this.cache || this.now() - this.cache.at > FRESH) {
      const s = this.read();
      if (!this.blocked && !s.installId) return this.save({ installId: randomUUID() });
      this.cache = { ...s, at: this.now() };
    }
    return this.cache;
  }
  // The window's switch, on by default; active(): it is on and this copy may send.
  enabled() { return this.settings().enabled; }
  active() { return !this.blocked && !this.closed && this.enabled(); }
  installId() { return this.settings().installId; }
  accountId() { return this.settings().accountId; }
  // Off empties the queue at once; the switch itself sends nothing either way.
  setEnabled(on) {
    this.save({ enabled: !!on });
    if (!on) { this.queue = []; clearTimeout(this.timer); this.timer = null; }
  }
  common() {
    return { surface: this.surface, version: this.version, os: OS[this.platform] || this.platform, arch: this.arch, $lib: 'beedazzle-app', $lib_version: this.version };
  }
  track(event, props) {
    if (!EVENTS.has(event) || !this.active()) return;
    this.push({ event, properties: { ...clean(props), ...this.common() } });
  }
  push(entry) {
    this.queue.push({ ...entry, timestamp: new Date(this.now()).toISOString(), uuid: randomUUID() });
    if (this.queue.length > MAX) this.queue.splice(0, this.queue.length - MAX);
    if (!this.timer && !this.sending) this.later(this.flushDelay);
  }
  later(ms) {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.flush().catch(() => {}); }, ms);
    this.timer.unref?.();
  }
  // The account BeeDazzle is signed in to: one $identify joins this install's events to it, and the
  // account id is used from then on (also by the other process, through analytics.json).
  identify(accountId) {
    if (!ACCOUNT.test(String(accountId)) || !this.active()) return false;
    const s = this.settings(true);
    if (s.accountId === accountId) return false;
    this.push({ event: '$identify', distinct_id: accountId, properties: { $anon_distinct_id: s.installId, $set: { has_app: true }, ...this.common() } });
    this.save({ accountId });
    return true;
  }
  // Signed out: back to the install id.
  forget() { if (this.settings(true).accountId) this.save({ accountId: null }); }

  flush() {
    if (this.sending) return this.sending;
    clearTimeout(this.timer); this.timer = null;
    if (!this.queue.length) return Promise.resolve();
    this.sending = (async () => {
      const s = this.settings(true);
      if (this.blocked || !s.enabled || !s.installId || !this.endpoint) { this.queue = []; return; }
      const batch = this.queue.splice(0, MAX);
      const body = { api_key: API_KEY, batch: batch.map(e => ({ event: e.event, distinct_id: e.distinct_id || s.accountId || s.installId, properties: e.properties, timestamp: e.timestamp, uuid: e.uuid })) };
      try {
        const response = await this.fetch(`${this.endpoint}/batch/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
        // A batch refused as malformed would be refused again; anything else is tried later.
        if (!response.ok && (response.status >= 500 || response.status === 429 || response.status === 408)) throw new Error(String(response.status));
      } catch {
        this.queue = [...batch, ...this.queue].slice(-MAX);
        this.later(this.retryDelay);
      }
    })().finally(() => { this.sending = null; if (this.queue.length && !this.timer) this.later(this.flushDelay); });
    return this.sending;
  }
  // Quitting: what is queued goes now (after a send under way), waiting at most `wait` ms; nothing after.
  async close(wait = 2000) {
    clearTimeout(this.timer); this.timer = null; this.closed = true;
    if (!this.queue.length && !this.sending) return;
    const last = (async () => { await this.sending?.catch(() => {}); if (this.queue.length) await this.flush(); })();
    await Promise.race([last.catch(() => {}), new Promise(resolve => { const t = setTimeout(resolve, wait); t.unref?.(); })]);
  }
}
