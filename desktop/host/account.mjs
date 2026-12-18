// Signing this computer in to a BeeDazzle account, for dictation. The device flow from docs/API.md: the
// app asks the server for a code, opens beedazzle.app/link in the browser, and polls until the person
// approves; the server then hands out a desktop token (bd_desktop_…) that can only dictate. The token
// lives in account.json in the data folder (0600); the window never sees it. The paired extension shares it
// (share below), so whichever of the two signs in first signs in both.
import fs from 'node:fs/promises';
import path from 'node:path';

export const API = 'https://api.beedazzle.app';
const fail = text => Object.assign(new Error(text), { expected: true });
const TOKEN = /^bd_desktop_[A-Za-z0-9]{20,80}$/;

export class Account {
  constructor({ dataDir, api = API, fetch = globalThis.fetch, openUrl = async () => {}, name = 'BeeDazzle app', onChange = () => {}, now = Date.now, minInterval = 2 }) {
    Object.assign(this, { api, fetch, openUrl, name: String(name).slice(0, 60), onChange, now, minInterval });
    this.file = path.join(dataDir, 'account.json');
    this.saved = null; this.linking = null; this.message = '';
  }
  async load() {
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (TOKEN.test(data.token || '')) this.saved = { token: data.token, desktopId: String(data.desktopId || ''), linkedAt: Number(data.linkedAt) || 0 };
    } catch {}
    return this;
  }
  view() { return { signedIn: !!this.saved, linking: this.linking ? { code: this.linking.code } : null, message: this.message }; }
  token() { return this.saved?.token || null; }
  changed() { try { this.onChange(this.view()); } catch {} }

  // Starts the device flow and opens the approval page; resolves once the code is showing.
  async link() {
    if (this.linking) { await this.open(); return; }
    let data;
    try {
      const response = await this.fetch(`${this.api}/v1/device/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: 'desktop', name: this.name }), signal: AbortSignal.timeout(15000) });
      data = await response.json().catch(() => ({}));
      if (!response.ok) throw fail(data.code === 'rate_limited' ? 'Too many sign-in attempts. Try again in a little while.' : data.error || `BeeDazzle’s server refused (${response.status}).`);
    } catch (e) { throw e.expected ? e : fail('BeeDazzle’s server can’t be reached. Check your connection and try again.'); }
    if (typeof data.device_code !== 'string' || typeof data.user_code !== 'string' || !/^https:\/\//.test(data.verification_uri || '')) throw fail('BeeDazzle’s server sent an unexpected answer.');
    const run = { device: data.device_code, code: data.user_code, url: data.verification_uri, interval: Math.max(this.minInterval, Number(data.interval ?? 3) || 0), until: this.now() + (Number(data.expires_in) || 900) * 1000 };
    this.linking = run; this.message = '';
    this.changed();
    this.openUrl(run.url).catch(() => {});
    this.poll(run);
  }
  async open() { if (this.linking) await this.openUrl(this.linking.url); }
  // The paired extension's side of the one sign-in (companion /ext/account): keep its token if this app has
  // none, then hand back what this app uses.
  async share(token) {
    if (!this.saved && TOKEN.test(token || '')) {
      await this.save({ token, desktopId: '', linkedAt: this.now() });
      this.linking = null; this.message = '';
      this.changed();
    }
    return this.token();
  }
  cancel() { if (!this.linking) return; this.linking = null; this.changed(); }
  async poll(run) {
    while (this.linking === run) {
      await new Promise(r => { const t = setTimeout(r, run.interval * 1000); t.unref?.(); });
      if (this.linking !== run) return;
      if (this.now() > run.until) return this.end(run, 'The sign-in code expired. Click Sign in to get a new one.');
      let response, data;
      try {
        response = await this.fetch(`${this.api}/v1/device/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: run.device }), signal: AbortSignal.timeout(15000) });
        data = await response.json().catch(() => ({}));
      } catch { continue; } // offline for a moment: keep trying until the code expires
      if (this.linking !== run) return;
      if (response.status === 429) { run.interval += 2; continue; }
      if (!response.ok) return this.end(run, data.error || 'Sign-in stopped. Click Sign in to try again.');
      if (data.status === 'pending') continue;
      if (data.status === 'denied') return this.end(run, 'Sign-in was declined on the website.');
      if (data.status === 'expired') return this.end(run, 'The sign-in code expired. Click Sign in to get a new one.');
      if (data.status === 'approved' && TOKEN.test(data.token || '')) {
        await this.save({ token: data.token, desktopId: String(data.desktop_id || ''), linkedAt: this.now() });
        this.linking = null; this.message = '';
        return this.changed();
      }
      return this.end(run, 'BeeDazzle’s server sent an unexpected answer.');
    }
  }
  end(run, message) { if (this.linking !== run) return; this.linking = null; this.message = message; this.changed(); }
  async save(saved) {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(saved), { mode: 0o600 });
    await fs.rename(temp, this.file);
    this.saved = saved;
  }
  // Who this computer is signed in as, for usage analytics (docs/ANALYTICS.md): GET /v1/me's { user_id,
  // share_analytics } as { userId, share }; null when the server no longer takes this token, undefined
  // when it can't say now (offline, or a server without /v1/me yet).
  async me() {
    const token = this.token();
    if (!token) return null;
    try {
      const response = await this.fetch(`${this.api}/v1/me`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
      if (response.status === 401) return null;
      const data = response.ok ? await response.json().catch(() => null) : null;
      if (!data || typeof data !== 'object') return undefined;
      return { userId: typeof data.user_id === 'string' && /^usr_[A-Za-z0-9]{6,80}$/.test(data.user_id) ? data.user_id : null, share: data.share_analytics !== false };
    } catch { return undefined; }
  }
  // Forgets the token here. Unlinking it on the server is in the dashboard (Security, Computers).
  async signOut(message = '') {
    this.linking = null; this.saved = null; this.message = message;
    await fs.rm(this.file, { force: true });
    this.changed();
  }
}
