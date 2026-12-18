// BeeDazzle.app's window on macOS: the same Shell (shell.mjs) and window page (ui/) as on Linux and
// Windows, run by Node beside the Swift app. BeeDazzle.swift starts desktop/host/mac-host.mjs with the
// bundled node where it used to start the companion, and stays the companion's host:
//
//   BeeDazzle.app (Swift) ──lines──▶ mac-host.mjs (MacShell, ui-server) ──lines──▶ companion.mjs
//
// - Every host request the companion makes (inventory, launching apps, Accessibility, the bee's mac-*
//   calls, Apple Events to Safari and Chrome, attachment previews) goes to Swift unchanged, and Swift's
//   answers go back. Only account-share is answered here (dictation's account lives in Shell).
// - Everything Swift sends the companion today (the bee's requests, Undo, enable-mac-app…) passes
//   through, and everything the companion says reaches Swift too, so the menu bar and the floating bee
//   work as before.
// - The shell's own lines with Swift start with `shell-` (see MacShell.fromSwift and MAC-WINDOW.md), and
//   its own calls to Swift are host requests whose ids start with `shell-`.
// Importing this module does no I/O.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Shell, IDEAS_ANY } from './shell.mjs';
import { defaultDataDir } from '../paths.mjs';
import { isMacApp } from '../mac-apps.mjs';
import { CHROME_APP } from '../browser.mjs';

const fail = text => Object.assign(new Error(text), { expected: true });
const ANOTHER = '__another';
// Host requests only this shell may make; one from the companion is refused, never passed to Swift.
const SHELL_ONLY = new Set(['window-login-item', 'window-mac', 'window-bee']);
// A running app the bee's box can open for: a bundle id, or process.<pid>.<start> for an app without one.
const RUNNING_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,240}$/;
const text = (v, max) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '';
// An app's icon from Swift: a small PNG for the sidebar.
const ICON = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
const iconFor = id => id === 'discord' || id === 'notion' || isMacApp(id);
// What the bee says of its box's app: an app with a web frontend (Discord, Notion, an Electron Mac app), one
// changed through its own controls (Accessibility), or a Java app.
const KINDS = new Set(['electron', 'native', 'java']);

// The Mac part of the platform adapter (PLATFORMS.md). What only Swift can do goes to it as a host request
// (`host(name, input)`); links open with /usr/bin/open. listApps, inventory, launch, metadata and preview are
// not here: the companion's own host requests for them go to Swift (InstalledApps.swift, Attachments.swift).
export function createAdapter({ host, env = process.env, home = os.homedir(), fs = fsp, run = promisify(execFile) } = {}) {
  const https = url => { if (typeof url !== 'string' || !/^https:\/\/[^\s]+$/i.test(url)) throw fail('Only https links open from BeeDazzle.'); return url; };
  return {
    os: 'macos',
    label: 'macOS',
    dataDir: () => defaultDataDir({ platform: 'darwin', env, home }),
    // An app opened from the Dock or Finder gets launchd's short PATH; Claude Code and Codex are often
    // installed where only a terminal looks.
    async agentPath() {
      const dirs = [path.join(home, '.local/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.bun/bin'), path.join(home, '.volta/bin'), path.join(home, 'Library/pnpm'), '/opt/homebrew/bin', '/usr/local/bin'];
      try {
        const versions = (await fs.readdir(path.join(home, '.nvm/versions/node'))).filter(v => /^v\d+\.\d+\.\d+$/.test(v))
          .sort((a, b) => b.slice(1).localeCompare(a.slice(1), 'en', { numeric: true }));
        if (versions[0]) dirs.push(path.join(home, '.nvm/versions/node', versions[0], 'bin'));
      } catch {}
      return dirs;
    },
    async focus(app) { await host('focus-installed', { app: String(app || '') }); },
    autostart: {
      async enabled() { return (await host('window-login-item', {}, 5000))?.enabled === true; },
      async set(on) { await host('window-login-item', { on: !!on }); },
    },
    async openExternal(url) { await run('/usr/bin/open', [https(url)]); },
    async openInChrome(url) {
      try { await run('/usr/bin/open', ['-b', 'com.google.Chrome', https(url)]); }
      catch (e) { if (e.expected) throw e; throw fail('Install Chrome, then add BeeDazzle from the Chrome Web Store.'); }
    },
    async reveal(dir) { await run('/usr/bin/open', [String(dir)]); },
    downloads: { discord: 'https://discord.com/download', notion: 'https://www.notion.com/desktop' },
  };
}

// What Swift reports for Settings' Mac sections (BeeDazzle.swift, HarnessModel.macState), kept to plain fields.
export function cleanMac(state) {
  const s = state && typeof state === 'object' ? state : {};
  const running = (Array.isArray(s.running) ? s.running : []).filter(a => a && RUNNING_ID.test(a.id || '')).slice(0, 80).map(a => ({ id: a.id, name: text(a.name, 120) || a.id }));
  const icons = Object.fromEntries(Object.entries(s.icons && typeof s.icons === 'object' ? s.icons : {}).filter(([id, url]) => iconFor(id) && typeof url === 'string' && url.length <= 60000 && ICON.test(url)).slice(0, 100));
  return {
    sideBee: s.sideBee === true, restoreSites: s.restoreSites === true,
    accessibility: { granted: s.accessibility?.granted === true, path: text(s.accessibility?.path, 600) },
    running, icons,
  };
}

export class MacShell extends Shell {
  // toSwift(message): one line to BeeDazzle.app.
  constructor({ toSwift, ...options }) {
    super(options);
    this.toSwift = toSwift;
    this.calls = new Map(); this.early = [];
    this.mac = cleanMac({}); this.macApps = [];
    // The floating bee is Swift's (SideToggle.swift, FloatingBee.swift). Its box is the shared /box page, which
    // follows the state's bee; the box's X and Escape close it in Swift. `available: false`: Settings' Mac section
    // has the bee's switch. The box's switch button (`choose`) shows its list of open apps (mac.js) without asking
    // Swift, until Swift next says which app the box is for.
    this.beeOpened = 0; this.beeSaid = null; this.picking = false;
    this.onBee = async ({ op, on }) => {
      if (op === 'close') await this.swift('window-bee', { op: 'close' });
      else if (op === 'setting') await this.swift('window-mac', { op: 'side-bee', on: !!on });
      else if (op === 'choose') { this.picking = true; this.publishBee(); }
    };
  }

  // ---- Swift ----
  // A line from BeeDazzle.app:
  //   host-result with a shell- id   the answer to one of this shell's calls (swift())
  //   shell-mac { state }            what Settings' Mac sections show (cleanMac)
  //   shell-link { view? }           asks for a fresh one-time link to the window page, or its box (/box)
  //   shell-bee { app?, name, kind, icon?, open, picking? }   the bee's box: its app, whether it is open, and
  //                                  whether it shows its list of open apps
  //   anything else                  for the companion, unchanged
  fromSwift(m) {
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'host-result' && typeof m.id === 'string' && m.id.startsWith('shell-')) {
      const call = this.calls.get(m.id); if (!call) return;
      this.calls.delete(m.id); clearTimeout(call.timer);
      if (m.error) call.reject(fail(String(m.error))); else call.resolve(m.result ?? {});
      return;
    }
    if (m.type === 'shell-mac') { this.mac = cleanMac(m.state); if (this.beeSaid) this.publishBee(); else this.publish(); return; }
    if (m.type === 'shell-link') { if (this.link) this.toSwift({ type: 'shell-link', ...(m.view === '/box' ? { view: '/box' } : {}), link: this.link(m.view === '/box' ? '/box' : '/') }); return; }
    if (m.type === 'shell-bee') return this.beeFromSwift(m);
    if (m.type.startsWith('shell-')) return;
    this.forward(m);
  }
  // Swift's lines for the companion wait while it starts or restarts; once it has stopped for good, a request
  // that expects an answer gets one at once.
  forward(m) {
    if (this.child?.stdin?.writable) { try { this.send(m); return; } catch {} }
    if (this.state.companion === 'stopped') {
      if (typeof m.requestID === 'string') this.toSwift({ type: 'request-result', id: m.requestID, error: 'The companion is not running. Quit BeeDazzle and open it again.' });
      return;
    }
    if (this.early.length < 200) this.early.push(m);
  }
  // The floating bee in Swift: its box's app (Discord, Notion, a Mac app), or none (its list of open apps), and
  // whether the box is open. Any word from Swift ends the list the box's switch button asked for.
  beeFromSwift(m) {
    const app = m.app === 'discord' || m.app === 'notion' || isMacApp(m.app) ? m.app : null;
    // An app the box can't show keeps it closed; no app at all is the list of open apps.
    const open = m.open === true && (m.app == null || !!app);
    if (open && !this.bee?.open) this.beeOpened++;
    this.picking = open && (m.picking === true || !app);
    this.beeSaid = { app, open, mac: app ? { name: text(m.name, 120), kind: KINDS.has(m.kind) ? m.kind : '', ...(typeof m.icon === 'string' && m.icon.length <= 60000 && ICON.test(m.icon) ? { icon: m.icon } : {}) } : {} };
    this.publishBee();
  }
  // The state's bee, for the box's page: { on, available: false, mode: 'float', app, open, opened, picking, mac }.
  publishBee() {
    const said = this.beeSaid || { app: null, open: false, mac: {} }, app = this.picking ? null : said.app;
    this.setBee({ on: this.mac.sideBee, available: false, mode: 'float', app, open: said.open, opened: this.beeOpened, picking: this.picking, mac: app ? said.mac : {} });
  }
  // `/api/open?bee=1` (a second launch on Linux and Windows) also shows the bee; on a Mac the Dock icon does that in
  // Swift (applicationShouldHandleReopen), and this keeps the two the same.
  async showBee() { await this.swift('window-mac', { op: 'side-bee', on: true }); }
  // A call to Swift, as a host request: window-login-item, window-mac, window-bee, focus-installed.
  swift(name, input = {}, timeout = 25000) {
    const id = `shell-${randomUUID()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.calls.delete(id); reject(fail('BeeDazzle didn’t answer. Quit it and open it again.')); }, timeout);
      timer.unref?.();
      this.calls.set(id, { resolve, reject, timer });
      try { this.toSwift({ type: 'host', id, name, input }); } catch (e) { clearTimeout(timer); this.calls.delete(id); reject(e); }
    });
  }
  async startCompanion() {
    await super.startCompanion();
    // The bee learns the Mac apps it may change from mac-sync, which the companion sends when asked.
    try { this.send({ type: 'mac-apps' }); for (const m of this.early.splice(0)) this.send(m); } catch {}
  }

  // ---- the companion ----
  async receive(m) {
    if (m.type === 'host' && m.name !== 'account-share') {
      if (SHELL_ONLY.has(m.name)) { try { this.send({ type: 'host-result', id: m.id, error: 'Unknown app operation.' }); } catch {} return; }
      return this.toSwift(m);
    }
    // Swift's own requests (the bee's) get their answers; the shell's are its own.
    if (m.type === 'request-result' && !this.pending.has(m.id)) return this.toSwift(m);
    // The local WebKit demo and the bee's panels are Swift's alone.
    if (m.type === 'native' || m.type === 'panel-result') return this.toSwift(m);
    if (m.type === 'mac-apps') {
      this.macApps = (Array.isArray(m.apps) ? m.apps : []).filter(a => isMacApp(a?.app)).slice(0, 200).map(a => ({ app: a.app, name: text(a.name, 120) || a.app.slice(4) }));
      this.toSwift(m); this.publish(); return;
    }
    if (m.type !== 'host') this.toSwift(m);
    return super.receive(m);
  }
  // ---- Mac apps: mac:<bundle id>, turned on with the bee ----
  // They are listed under "Apps you can change" with their chats like the others. One connected through its web
  // frontend (enable-engine) has installed-status like Discord, with its changes and their switches; one changed
  // through its own controls (Accessibility, a Java runtime) is ready while it runs.
  isAppId(id) { return super.isAppId(id) || isMacApp(id); }
  macApp(id) { return this.macApps.find(a => a.app === id) || null; }
  knownApp(id) { return isMacApp(id) ? !!this.macApp(id) : super.knownApp(id); }
  apps() {
    const icon = id => this.mac.icons[id] || null, running = new Set(this.mac.running.map(r => `mac:${r.id}`));
    const rows = super.apps().filter(r => !isMacApp(r.id) || this.macApp(r.id)).map(r => {
      const mac = isMacApp(r.id) ? this.macApp(r.id) : null;
      return { ...r, icon: r.icon || icon(r.id), ...(mac ? { name: mac.name, mac: true } : {}) };
    });
    for (const a of this.macApps) {
      if (rows.some(r => r.id === a.app)) continue;
      rows.push({ id: a.app, name: a.name, icon: icon(a.app), group: 'ready', changes: 0, mac: true,
        ...(running.has(a.app) ? { state: 'ready', note: 'Changed through its own controls' } : { state: 'closed', note: 'Not open' }) });
    }
    // As Shell sorts them: what can be changed now first, then by name; then Websites, then the rest.
    const rank = a => ['ready', 'connecting', 'closed'].includes(a.state) || a.changes ? 0 : a.state === 'missing' ? 2 : 1;
    const ready = rows.filter(r => r.group === 'ready').sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    return [...ready, ...rows.filter(r => r.group === 'web'), ...rows.filter(r => r.group !== 'ready' && r.group !== 'web')];
  }
  ideas() { return { ...super.ideas(), ...Object.fromEntries(this.macApps.filter(a => this.installed.has(a.app)).map(a => [a.app, IDEAS_ANY])) }; }
  // The bee's requests to Safari, and to Mac apps that aren't turned on, stay in its own box.
  runsFrom(list) {
    const shown = r => r?.kind === 'browser' ? 'tabId' in r || r.target === CHROME_APP : !isMacApp(r?.target) || !!this.macApp(r.target);
    return super.runsFrom((Array.isArray(list) ? list : []).filter(shown));
  }
  reply(app, ...rest) {
    if (isMacApp(app) && !this.macApp(app)) return;
    return super.reply(app, ...rest);
  }

  // ---- the window ----
  view() { return { ...super.view(), mac: { ...this.mac, apps: this.macApps } }; }
  async command(body) {
    // A Mac app's Undo and Turn off are the bee's: its web frontend's undo or its runtime's, and turning it off.
    if ((body?.type === 'undo' || body?.type === 'disable-app') && isMacApp(body.app)) {
      if (!this.macApp(body.app)) throw fail('Choose an app from the list.');
      if (body.type === 'disable-app') { this.send({ type: 'disable-mac-app', app: body.app }); return; }
      this.undoing.set(body.app, Date.now());
      this.send({ type: this.installed.has(body.app) ? 'undo-engine' : 'undo-runtime', app: body.app }); return;
    }
    if (body?.type !== 'mac') return super.command(body);
    switch (body.op) {
      case 'side-bee': case 'restore-sites':
        if (typeof body.on !== 'boolean') throw fail('Choose on or off.');
        await this.swift('window-mac', { op: body.op, on: body.on }); return;
      // enable-bee: the box's Turn on (or Restart) for its app. open-bee: the box for a running app (its list of open
      // apps, Settings' Change an app that won't come to the front); Swift brings the app forward.
      case 'accessibility': case 'accessibility-check': case 'reveal-app': case 'demo': case 'running': case 'enable-bee':
        await this.swift('window-mac', { op: body.op }); return;
      case 'open-bee': {
        if (typeof body.id !== 'string' || !RUNNING_ID.test(body.id) || !this.mac.running.some(a => a.id === body.id)) throw fail('This app closed. Choose it again.');
        await this.swift('window-mac', { op: 'open-bee', id: body.id }); return;
      }
      case 'disable-mac-app': {
        if (!this.macApps.some(a => a.app === body.app)) throw fail('This app is already off.');
        this.send({ type: 'disable-mac-app', app: body.app }); return;
      }
      default: throw fail('Unknown Mac setting.');
    }
  }
  // Another app, on a Mac: any app is changed with the floating bee, so a name BeeDazzle doesn't list gets
  // that answer instead of Linux's "couldn't find that app".
  async ask(appId, text, uploads = [], chatId = null, page = null) {
    if (appId !== ANOTHER || typeof text !== 'string' || !text.trim() || text.length > 8000 || this.findApp(text)) return super.ask(appId, text, uploads, chatId, page);
    const chat = chatId == null ? this.chatFor(ANOTHER) : this.chatIn(ANOTHER, chatId);
    await this.releaseIds(Array.isArray(uploads) ? uploads : []);
    if (!chat) throw fail('This chat was deleted. Start a new one.');
    this.look(ANOTHER, chat.id, page);
    this.push(ANOTHER, chat.id, { role: 'you', text: text.trim() }, { role: 'bee', text: 'On a Mac, change any other app with the floating bee: open the app, click the floating bee and say what should change. Show the bee in Settings, under The floating bee.' });
    return { app: ANOTHER, chat: chat.id };
  }
}
