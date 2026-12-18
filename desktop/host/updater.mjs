// In-app updates on Linux and Windows. BeeDazzle checks beedazzle.app's release manifest (at start,
// every 6 hours, and when its window opens), says by its version whether it is the latest, and
// updates itself with the installer it carries (installer/install-<os>, the website's own,
// byte for byte): it downloads the manifest and the archive, checks the archive's name, architecture
// and SHA-256 against the manifest, then starts the installer on its own, outside BeeDazzle, on those
// files. The installer asks BeeDazzle to quit (never forcing it), keeps the old copy as
// BeeDazzle-backup-*, puts it back if anything fails, and starts the new copy the way this one ran.
// With "Update BeeDazzle by itself" on, a waiting update installs once BeeDazzle is idle. The new copy
// says "Updated to …" once and keeps only the newest backup. See PLATFORMS.md, "Updates".
import fsp from 'node:fs/promises';
import { existsSync, openSync, closeSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn as spawnChild } from 'node:child_process';

export const DEFAULT_BASE = 'https://beedazzle.app/download/';
const HOUR = 3600e3, MINUTE = 60e3;
const MAX_ARCHIVE = 600 * 1024 * 1024, MAX_MANIFEST = 64 * 1024;
const fail = text => Object.assign(new Error(text), { expected: true });
const VERSION = /^\d+\.\d+\.\d+$/;

// Numeric, part by part: 0.17.10 is newer than 0.17.9.
export function compareVersions(a, b) {
  if (!VERSION.test(String(a)) || !VERSION.test(String(b))) throw new Error(`Not a version: ${!VERSION.test(String(a)) ? a : b}`);
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// Where releases are: beedazzle.app, or (tests) BEEDAZZLE_UPDATE_BASE, https anywhere or http on 127.0.0.1 only.
export function updateBase(env = process.env) {
  const raw = env.BEEDAZZLE_UPDATE_BASE;
  if (!raw) return DEFAULT_BASE;
  let url;
  try { url = new URL(raw); } catch { throw fail('BEEDAZZLE_UPDATE_BASE is not an address.'); }
  const loopback = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (!(url.protocol === 'https:' || loopback) || url.username || url.password || url.search || url.hash) throw fail('BEEDAZZLE_UPDATE_BASE must be an https address, or http on 127.0.0.1.');
  return url.href.endsWith('/') ? url.href : url.href + '/';
}

export const archiveName = (system, version) => system === 'windows' ? `BeeDazzle-windows-${version}-x64.zip` : `BeeDazzle-linux-${version}-x64.tar.gz`;
// The manifest the stage scripts write: { version, file, architecture, sha256 } (+ signed: false on Windows).
// The installers check it the same way; anything else is not one BeeDazzle published.
export function checkManifest(m, system) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw fail('The update information could not be read.');
  if (typeof m.version !== 'string' || !VERSION.test(m.version)) throw fail('The update information names no version.');
  if (m.file !== archiveName(system, m.version)) throw fail('The update information names an unexpected file.');
  if (m.architecture !== 'x64') throw fail('This update is for another kind of computer.');
  if (typeof m.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(m.sha256)) throw fail('The update information has no valid checksum.');
  // Nothing signs the Windows build yet; the installer refuses a manifest that says it is signed.
  if (system === 'windows' && m.signed !== false) throw fail('The update information claims a signature this copy cannot check.');
  return { version: m.version, file: m.file, sha256: m.sha256 };
}

// The copy that is running, when an installer put it there: a folder named BeeDazzle with VERSION, the
// companion, its launcher and the installer it carries. Anything else (a source checkout, a copy run
// from another folder) can't replace itself. `packaged`: Electron's packaged app (not `electron host.mjs`).
export const INSTALLER = { linux: 'installer/install-linux.sh', windows: 'installer/install-windows.ps1' };
// The folder is given in its long form: Windows reports the running copy's program by its long path,
// and the installer recognises (and asks to quit) only the copy in the folder it was given, so a
// short 8.3 name (C:\Users\RUNNER~1\…) would leave it running and its folder locked.
export function installedCopy(bundleDir, { system, packaged, exists = existsSync, real = p => { try { return realpathSync.native(p); } catch { return p; } } }) {
  if (!packaged || path.basename(bundleDir) !== 'BeeDazzle') return null;
  const need = ['VERSION', 'desktop/companion.mjs', INSTALLER[system], ...(system === 'windows' ? ['BeeDazzle.exe'] : ['BeeDazzle', 'beedazzle'])];
  if (!need.every(f => exists(path.join(bundleDir, f)))) return null;
  const dir = real(bundleDir);
  return { dir, parent: path.dirname(dir), installer: path.join(dir, INSTALLER[system]) };
}

// Idle, for an update that installs by itself: no agent working, nobody typing in BeeDazzle's window
// or a side bee box for idleMs, and neither has the focus.
export function isIdle({ busy, lastInput, now, idleMs, windowFocused, boxOpen }) {
  return !busy && now - lastInput >= idleMs && !windowFocused && !boxOpen;
}

// After an update: every BeeDazzle-backup-* folder next to the install but the newest one goes. Only
// real folders the installers made (they hold VERSION and desktop/companion.mjs, as the installers' own
// is_ours check); links, files and anything else are left alone.
export async function pruneBackups(parent, { fs = fsp, keep = 1 } = {}) {
  let entries = [];
  try { entries = await fs.readdir(parent, { withFileTypes: true }); } catch { return { kept: [], removed: [] }; }
  const ours = [];
  for (const e of entries) {
    if (!e.isDirectory() || !/^BeeDazzle-backup-[\w.-]+$/.test(e.name)) continue;
    const dir = path.join(parent, e.name);
    const isFile = async rel => { try { return (await fs.lstat(path.join(dir, rel))).isFile(); } catch { return false; } };
    if (await isFile('VERSION') && await isFile('desktop/companion.mjs')) ours.push(e.name);
  }
  // Their names start with when they were made (BeeDazzle-backup-yyyymmdd-hhmmss-…): newest first.
  ours.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const removed = [];
  for (const name of ours.slice(keep)) {
    try { await fs.rm(path.join(parent, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); removed.push(name); } catch {}
  }
  return { kept: ours.slice(0, keep), removed };
}

const ms = (value, fallback, min = 50) => { const n = Number(value); return Number.isFinite(n) && n >= min ? n : fallback; };
// Windows: one argument of a command line, quoted (paths can't hold a quote; a trailing backslash is doubled).
export const winArg = a => `"${String(a).replace(/(\\+)$/, '$1$1')}"`;
// Windows: what starts the installer. A process Node starts is in the job Node kills with it, but the
// processes that one starts are not (libuv lets them break away), and a PowerShell started detached has
// no console and doesn't run its script. So a short PowerShell starts the installer's, hidden, with
// its own console, and says its process id.
const START_HIDDEN = '$ProgressPreference = \'SilentlyContinue\'; Start-Process -FilePath $env:BEEDAZZLE_PS -ArgumentList $env:BEEDAZZLE_PS_ARGS -WorkingDirectory $env:BEEDAZZLE_PS_DIR -WindowStyle Hidden -PassThru | ForEach-Object { [Console]::Out.Write($_.Id) }';

export class Updater {
  // system: 'linux' | 'windows'. bundleDir: the folder this copy runs from. host: what the app says
  // about itself: busy() (an agent working), windowOpen(), windowFocused(), boxOpen(), quit().
  // onUpdated({ from, to, by }): this copy is the one an update installed (usage analytics).
  constructor({ system, version, bundleDir, dataDir, packaged = false, auto = true, env = process.env, fetch = globalThis.fetch, fs = fsp, spawn = spawnChild,
    now = Date.now, timers = { setTimeout, clearTimeout, setInterval, clearInterval }, tmp = os.tmpdir(), host = {}, onChange = () => {}, onUpdated = () => {}, log = () => {}, exists = existsSync }) {
    Object.assign(this, { system, version, bundleDir, dataDir, env, fetch, fs, spawn, now, timers, tmp, host, onChange, onUpdated, log });
    this.copy = installedCopy(bundleDir, { system, packaged, exists });
    this.marker = path.join(dataDir, 'update.json');
    this.logFile = path.join(dataDir, 'update.log');
    this.every = ms(env.BEEDAZZLE_UPDATE_EVERY_MS, 6 * HOUR);
    this.first = ms(env.BEEDAZZLE_UPDATE_FIRST_MS, 15000, 0);
    this.idleMs = ms(env.BEEDAZZLE_UPDATE_IDLE_MS, 10 * MINUTE, 0);
    this.pollMs = ms(env.BEEDAZZLE_UPDATE_POLL_MS, MINUTE);
    this.throttle = ms(env.BEEDAZZLE_UPDATE_THROTTLE_MS, 10 * MINUTE, 0);
    this.lastInput = now();
    this.state = { version, status: 'idle', latest: null, progress: 0, error: '', auto: auto !== false, installable: !!this.copy, checkedAt: 0, updated: null };
    this.running = null; this.waiting = null; this.handles = [];
  }
  view() { return { ...this.state }; }
  set(patch) { Object.assign(this.state, patch); try { this.onChange(this.view()); } catch {} }

  async start() {
    await this.settle();
    const later = (fn, delay) => { const t = this.timers.setTimeout(fn, delay); t?.unref?.(); this.handles.push(['t', t]); };
    const every = (fn, delay) => { const t = this.timers.setInterval(fn, delay); t?.unref?.(); this.handles.push(['i', t]); };
    later(() => this.check().catch(() => {}), this.first);
    every(() => this.check().catch(() => {}), this.every);
    every(() => this.tick(), this.pollMs);
  }
  stop() { for (const [kind, t] of this.handles) kind === 't' ? this.timers.clearTimeout(t) : this.timers.clearInterval(t); this.handles = []; }

  // What the last update left behind: this copy is the new one (say so once, tidy up), or the old one
  // came back because it didn't finish.
  async settle() {
    let marker = null;
    try { marker = JSON.parse(await this.fs.readFile(this.marker, 'utf8')); } catch { return; }
    await this.fs.rm(this.marker, { force: true }).catch(() => {});
    if (marker?.tmp && typeof marker.tmp === 'string' && path.basename(marker.tmp).startsWith('beedazzle-update-')) await this.fs.rm(marker.tmp, { recursive: true, force: true }).catch(() => {});
    if (marker?.to === this.version) {
      this.set({ updated: this.version });
      try { this.onUpdated({ from: String(marker.from || ''), to: this.version, by: marker.by === 'automatic' ? 'automatic' : 'button' }); } catch {}
      if (this.copy) {
        const { removed } = await pruneBackups(this.copy.parent, { fs: this.fs });
        if (removed.length) this.log(`update: removed older copies kept by earlier updates: ${removed.join(', ')}`);
      }
    } else if (marker?.from === this.version && typeof marker.to === 'string' && this.now() - Number(marker.at) < 2 * HOUR) {
      const said = await this.logTail();
      this.set({ status: 'failed', latest: marker.to, error: `The update to ${marker.to} didn’t finish${said ? `: ${said}` : '.'} This copy is still ${this.version}.` });
    }
  }
  async logTail() {
    try {
      const lines = (await this.fs.readFile(this.logFile, 'utf8')).split(/\r?\n/).map(l => l.replace(/^\*+.*$/, '').trim()).filter(Boolean);
      const said = lines.reverse().find(l => /not installed|wrong|refused|still running|Unexpected|does not|Close it|did not finish|^[A-Z][^:]*:/.test(l)) || lines[0] || '';
      return said.replace(/^BeeDazzle was not installed:\s*/, '').slice(0, 300);
    } catch { return ''; }
  }
  seen() { if (this.state.updated) this.set({ updated: null }); }
  setAuto(on) { this.set({ auto: !!on }); this.tick(); }
  noteInput() { this.lastInput = this.now(); }
  // The window opened: look again unless it did recently.
  windowOpened() { if (this.now() - this.state.checkedAt >= this.throttle) this.check().catch(() => {}); }

  get base() { return updateBase(this.env); }
  async fetchManifest() {
    const response = await this.fetch(`${this.base}${this.system}-release.json`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw fail(`beedazzle.app answered ${response.status}.`);
    const text = await response.text();
    if (text.length > MAX_MANIFEST) throw fail('The update information is too large.');
    let json;
    try { json = JSON.parse(text); } catch { throw fail('The update information could not be read.'); }
    return { manifest: checkManifest(json, this.system), text };
  }
  // Whether a newer version is out. A check that fails says so quietly. An update waiting for an
  // agent keeps waiting; one that failed is offered again once there is something to offer (so one
  // that keeps failing is tried by itself at most once per check, not every minute).
  async check() {
    if (['downloading', 'installing'].includes(this.state.status)) return this.view();
    if (this.checking) return this.checking;
    const before = this.state.status;
    if (before !== 'waiting' && before !== 'failed') this.set({ status: 'checking' });
    this.checking = (async () => {
      try {
        const { manifest } = await this.fetchManifest();
        const newer = compareVersions(manifest.version, this.version) > 0, latest = newer ? manifest.version : null;
        if (before === 'waiting') this.set({ latest: latest || this.state.latest, checkedAt: this.now() });
        else if (before === 'failed') this.set({ checkedAt: this.now(), ...(newer ? { status: 'available', latest } : {}) });
        else this.set({ status: newer ? 'available' : 'current', latest, error: '', checkedAt: this.now() });
      } catch (e) {
        const error = `Couldn’t check for updates: ${e.expected ? e.message : 'no connection to beedazzle.app.'}`;
        this.set(before === 'waiting' || before === 'failed' ? { checkedAt: this.now() } : { status: 'check-failed', error, checkedAt: this.now() });
      } finally { this.checking = null; }
      this.tick();
      return this.view();
    })();
    return this.checking;
  }

  // With "Update BeeDazzle by itself" on, a waiting update installs once BeeDazzle is idle; one that
  // waits for an agent starts as soon as the agent is done.
  tick() {
    if (this.running) return;
    const busy = !!this.host.busy?.();
    if (this.waiting && !busy) { const { background, by } = this.waiting; this.waiting = null; this.install({ background, by }).catch(() => {}); return; }
    if (!this.state.auto || this.state.status !== 'available' || !this.copy) return;
    if (!isIdle({ busy, lastInput: this.lastInput, now: this.now(), idleMs: this.idleMs, windowFocused: !!this.host.windowFocused?.(), boxOpen: !!this.host.boxOpen?.() })) return;
    this.log(`update: installing ${this.state.latest} by itself while BeeDazzle is idle`);
    this.install({ background: !this.host.windowOpen?.(), by: 'automatic' }).catch(() => {});
  }
  cancel() { if (this.waiting) { this.waiting = null; this.set({ status: this.state.latest ? 'available' : 'current' }); } }

  // Updates now (the button, the tray), or as soon as the agent working now is done.
  // background: start the new copy without its window, as at login. by: 'button' or 'automatic' (tick).
  async install({ background = false, by = 'button' } = {}) {
    if (!this.copy) throw fail('This copy of BeeDazzle runs from its source folder, so it can’t update itself. Pull the latest code, or install BeeDazzle from beedazzle.app.');
    if (this.running) return this.running;
    if (this.host.busy?.()) { this.waiting = { background, by }; this.set({ status: 'waiting', error: '' }); return; }
    this.running = this.run({ background, by }).catch(e => {
      this.set({ status: 'failed', progress: 0, error: `Couldn’t update: ${e.expected ? e.message : e.message || 'something went wrong.'}` });
      this.log(`update: ${e.message}`);
    }).finally(() => { this.running = null; });
    return this.running;
  }
  async run({ background, by }) {
    this.set({ status: 'downloading', progress: 0, error: '' });
    const { manifest, text } = await this.fetchManifest();
    if (compareVersions(manifest.version, this.version) <= 0) { this.set({ status: 'current', latest: null, progress: 0 }); return; }
    this.set({ latest: manifest.version });
    const tmp = await this.fs.mkdtemp(path.join(this.tmp, 'beedazzle-update-'));
    const manifestFile = path.join(tmp, `${this.system}-release.json`), archive = path.join(tmp, manifest.file);
    await this.fs.writeFile(manifestFile, text, { mode: 0o600 });
    await this.download(`${this.base}${manifest.file}`, archive, manifest.sha256);
    // The installer this copy carries, run from the temp folder (the install folder is about to move).
    const installer = path.join(tmp, path.basename(this.copy.installer));
    await this.fs.copyFile(this.copy.installer, installer);
    await this.fs.chmod(installer, 0o700).catch(() => {});
    await this.fs.writeFile(this.marker, JSON.stringify({ from: this.version, to: manifest.version, at: this.now(), tmp, background, by }), { mode: 0o600 });
    this.set({ status: 'installing', progress: 100 });
    this.launch({ installer, archive, manifestFile, background, tmp });
  }
  // The archive, with progress, checked against the manifest's SHA-256 before anything uses it.
  async download(url, file, sha256) {
    const response = await this.fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30 * MINUTE) });
    if (!response.ok || !response.body) throw fail(`the download failed (beedazzle.app answered ${response.status}).`);
    const total = Number(response.headers.get('content-length')) || 0;
    if (total > MAX_ARCHIVE) throw fail('the download is too large.');
    const hash = createHash('sha256'), out = await this.fs.open(file, 'w', 0o600);
    let got = 0, shown = -1;
    try {
      for await (const chunk of response.body) {
        got += chunk.length;
        if (got > MAX_ARCHIVE) throw fail('the download is too large.');
        hash.update(chunk); await out.write(chunk);
        const percent = total ? Math.min(99, Math.floor(got * 100 / total)) : 0;
        if (percent !== shown) { shown = percent; this.set({ progress: percent }); }
      }
    } finally { await out.close(); }
    if (hash.digest('hex') !== sha256) throw fail('the download’s checksum is wrong. Nothing was changed.');
  }
  // The installer, on its own: it outlives this copy, which it asks to quit. Linux: its own session
  // (setsid). Windows: a hidden powershell -File, outside the job Node keeps its children in (START_HIDDEN).
  launch({ installer, archive, manifestFile, background, tmp }) {
    const env = { ...this.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (this.system === 'windows') return this.launchWindows({ installer, archive, manifestFile, background, tmp, env });
    let child;
    const fd = openSync(this.logFile, 'w', 0o600);
    try {
      child = this.spawn(existsSync('/bin/bash') ? '/bin/bash' : 'bash', [installer, '--archive', archive, '--manifest', manifestFile, '--destination', this.copy.parent, ...(background ? ['--background'] : [])],
        { detached: true, stdio: ['ignore', fd, fd], env, cwd: tmp });
    } finally { closeSync(fd); }
    this.log(`update: the installer started (pid ${child.pid})`);
    child.on?.('error', e => { this.log(`update: the installer didn’t start: ${e.message}`); this.set({ status: 'failed', error: `Couldn’t start the installer: ${e.message}` }); });
    // Still running when it ends: it refused (a download it didn't like, an agent app holding BeeDazzle
    // open) before asking this copy to quit, and says why in its log.
    child.on?.('exit', async code => {
      this.log(`update: the installer ended (${code})`);
      if (code === 0) return;
      const said = await this.logTail();
      await this.fs.rm(this.marker, { force: true }).catch(() => {});
      this.set({ status: 'failed', progress: 0, error: `Couldn’t update: ${said || 'the installer stopped.'}` });
    });
    child.unref?.();
    return child;
  }
  launchWindows({ installer, archive, manifestFile, background, tmp, env }) {
    const ps = path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', winArg(installer), '-Archive', winArg(archive), '-Manifest', winArg(manifestFile),
      '-Destination', winArg(this.copy.parent), '-LogFile', winArg(this.logFile), ...(background ? ['-Background'] : [])].join(' ');
    try { rmSync(this.logFile, { force: true }); } catch {}
    const encoded = Buffer.from(START_HIDDEN, 'utf16le').toString('base64');
    const starter = this.spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, BEEDAZZLE_PS: ps, BEEDAZZLE_PS_ARGS: args, BEEDAZZLE_PS_DIR: tmp }, cwd: tmp });
    let said = '', errors = '';
    starter.stdout?.on('data', b => { said += b; });
    starter.stderr?.on('data', b => { errors = (errors + b).slice(-2000); });
    const failed = async text => {
      await this.fs.rm(this.marker, { force: true }).catch(() => {});
      this.set({ status: 'failed', progress: 0, error: `Couldn’t update: ${text}` });
    };
    starter.on?.('error', e => { this.log(`update: the installer didn’t start: ${e.message}`); failed(`the installer didn’t start (${e.message}).`); });
    starter.on?.('exit', code => {
      const pid = Number(/(\d+)\s*$/.exec(said)?.[1]);
      if (code !== 0 || !pid) { this.log(`update: the installer didn’t start: ${(said + ' ' + errors.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 300)}`); failed('the installer didn’t start.'); return; }
      this.log(`update: the installer started (pid ${pid})`);
      // It ends while this copy still runs: it stopped before asking it to quit, and its log says why.
      const watch = this.timers.setInterval(async () => {
        try { process.kill(pid, 0); return; } catch {}
        this.timers.clearInterval(watch);
        this.log('update: the installer ended while BeeDazzle still runs');
        failed(await this.logTail() || 'the installer stopped.');
      }, 2000);
      watch?.unref?.();
    });
    return starter;
  }
}
