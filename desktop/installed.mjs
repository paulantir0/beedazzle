import { appFeatureKey } from './featured-files.mjs';
import fs from 'node:fs/promises';
import { APPS, AppEndpoint, freePort, portFree, ownsListener, rendererResources } from './cdp.mjs';
import { isMacApp } from './mac-apps.mjs';
import { isGenericApp, isGenericAppId, displayName, GENERIC_ON_MAC } from './generic-apps.mjs';
import { gameRefusal } from './games.mjs';

const NAMES = { discord: 'Discord', notion: 'Notion' };
const DISABLED = 'Turned off. Saved changes are kept. Quit and reopen the app to close its local connection.';
const PAUSED = 'Open without BeeDazzle. Restart it from BeeDazzle to bring your changes back.';
const DISABLED_NATIVE = 'Turned off. Saved changes are kept and no longer applied.';

// Launch lifecycle is deliberately separate from renderer editing. A normal app
// launch gets one graceful restart with the connection enabled. Quitting an app
// never causes it to reopen; a refused quit is never escalated to a force-quit.
// Apps: discord, notion, enabled mac:<bundleID> apps (macOS) and app:<slug> apps
// (Linux/Windows), which are reconciled while enabled and keep a disabled entry after.
// Linux/Windows: an enabled app keeps one port, and the adapter changes its launchers (where it
// can) to open it with that port, so an app opened from its menu, dock or at login is connected
// without a restart. Disabling puts the launchers back.
// Windows apps with no web frontend (`native`, injection.mjs's RuntimeInjection) are never
// restarted: enabling marks them, and while they run the native engine attaches to them and puts
// their saved changes back each time they start.
// Games, game launchers and apps with anti-cheat (games.mjs) are never restarted with a debugging
// port, attached to or kept: one enabled before is turned off, and its launchers are put back.
export class InstalledApps {
  constructor({ state, persist, host, runtime, patches, emit, reapply, endpoint = (...args) => new AppEndpoint(...args), allocate = freePort, now = Date.now, platform = process.platform, stat = fs.stat,
    free = portFree, owns = (pid, port) => ownsListener(pid, port, platform), native = null }) {
    Object.assign(this, { state, persist, host, runtime, patches, emit, reapply, endpoint, allocate, now, platform, stat, free, owns, native });
    state.installed ||= {};
    this.sessions = new Map(); this.inventory = []; this.failures = new Map(); this.restarts = new Map(); this.lastStatus = ''; this.tail = Promise.resolve();
    this.info = Object.fromEntries(APPS.map(app => [app, { app, enabled: !!state.installed[app]?.enabled, status: 'checking', message: 'Looking for the installed app…' }]));
    for (const app of this.genericApps()) this.info[app] = { app, enabled: !!state.installed[app].enabled, ...(state.installed[app].enabled ? { status: 'checking', message: 'Looking for the installed app…' } : { status: 'disabled', message: DISABLED }) };
    for (const app of Object.keys(this.info)) Object.assign(this.info[app], this.details(app));
  }
  serial(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
  genericApps() { return Object.keys(this.state.installed).filter(app => isGenericApp(app, this.platform)); }
  apps() { return [...APPS, ...Object.keys(this.state.macApps || {}).filter(app => isMacApp(app) && this.state.macApps[app].enabled && this.state.installed[app]), ...this.genericApps().filter(app => this.state.installed[app].enabled)]; }
  // What the shell shows for each app: its name when known, and each saved change without its code.
  details(app) {
    const name = NAMES[app] || (isMacApp(app) ? this.state.macApps?.[app]?.name : this.state.installed[app]?.name);
    if (this.isNative(app)) return { name: typeof name === 'string' && name ? name : null, mods: this.native.modsFor(app), native: true };
    const mods = this.patches(app + ':installed').map(m => {
      const featuredKey = appFeatureKey(m);
      return { id: m.id, name: typeof m.name === 'string' ? m.name : '', description: typeof m.description === 'string' ? m.description : '',
        enabled: m.enabled !== false, updatedAt: Number.isFinite(m.updatedAt) ? m.updatedAt : null, ...(featuredKey ? { featuredKey } : {}) };
    });
    return { name: typeof name === 'string' && name ? name : null, mods };
  }
  isNative(app) { return !!this.native && !!this.state.installed[app]?.native; }
  // Why BeeDazzle refuses an app with a web frontend, or null: the adapter says so in its inventory
  // for app:<slug> (it sees the program and its folder); a Mac app is judged by its bundle here.
  refusalOf(app, item = {}) {
    if (typeof item.refused === 'string' && item.refused) return item.refused;
    if (!isMacApp(app)) return null;
    return gameRefusal({ name: this.details(app).name || 'This app', exe: item.path || '', identity: app.slice(4) })?.message || null;
  }
  status(app, status, message, extra = {}) {
    const details = this.details(app);
    this.info[app] = { app, ...this.info[app], ...extra, enabled: !!this.state.installed[app]?.enabled, status, message, changes: details.mods.length, ...details };
    const value = JSON.stringify(this.info);
    if (value !== this.lastStatus) { this.lastStatus = value; this.emit('installed-status', { apps: Object.values(this.info) }); }
  }
  async refreshInventory(extra = []) {
    const result = await this.host('inventory', { apps: [...new Set([...this.apps(), ...extra])] });
    if (!Array.isArray(result.apps)) throw new Error('Could not find installed apps.');
    this.inventory = result.apps;
  }
  refresh() { return this.serial(async () => {
    await this.refreshInventory();
    for (const app of this.apps()) {
      try { await this.reconcile(app); }
      catch (e) { this.status(app, 'blocked', e.message); }
    }
  }); }
  async drop(app, clear = false) {
    const session = this.sessions.get(app); this.sessions.delete(app);
    if (session) await session.endpoint.close(clear);
  }
  async reconcile(app) {
    const item = this.inventory.find(x => x.app === app) || {};
    const settings = this.state.installed[app];
    this.info[app] = { ...this.info[app], installed: !!item.installed, path: item.path || '', pid: item.pid || 0 };
    if (isGenericApp(app, this.platform)) await this.learnName(app, item.name);
    if (!item.installed) { await this.drop(app); this.status(app, 'missing', 'The app’s web frontend is unavailable. Open the app and reconnect. BeeDazzle will not substitute a popup.'); return; }
    const refused = this.refusalOf(app, item);
    if (refused) {
      await this.drop(app);
      if (settings?.enabled) {
        this.state.installed[app] = { ...settings, enabled: false }; await this.persist();
        if (this.platform !== 'darwin') await this.host('forget-launcher', { app }).catch(() => {});
      }
      this.status(app, 'blocked', refused); return;
    }
    if (!settings?.enabled) { this.status(app, 'disabled', 'Enable once to keep changes when this app reopens.'); return; }
    if (this.isNative(app)) { const watched = this.native.watchApp(app, item); this.status(app, watched.status, watched.message); return; }
    if (!item.pid) { await this.drop(app); this.status(app, 'closed', 'Ready. Open the app normally; saved changes will return.'); return; }
    if (this.failures.get(app)?.pid === item.pid) { this.status(app, 'blocked', this.failures.get(app).message); return; }
    let session = this.sessions.get(app);
    if (session && session.binding.pid !== item.pid) { await this.drop(app); session = null; }
    if (!session) {
      const saved = settings.binding;
      if (saved?.pid === item.pid && saved.path === item.path) { this.attach(app, saved); await this.keep(app, saved.port); }
      else if (this.platform !== 'darwin' && saved?.port && saved.path === item.path && await this.owns(item.pid, saved.port)) {
        // Opened from a kept launcher (or relaunched by itself): it already listens on its port.
        const binding = { ...saved, pid: item.pid };
        this.state.installed[app] = { ...settings, binding };
        await this.persist(); this.attach(app, binding);
        await this.keep(app, binding.port); // an app may have rewritten its login entry
      }
      else if (this.platform !== 'darwin') {
        // Linux/Windows: an app someone has open without its port (from a terminal, or an app
        // whose launcher can't be kept) is never quit to reconnect it. It waits, open and
        // untouched, until they click Restart.
        await this.drop(app);
        this.status(app, 'paused', PAUSED);
        return;
      }
      else {
        try { await this.restart(app, item); }
        catch (e) { this.failures.set(app, { pid: item.pid, message: e.message }); throw e; }
      }
      session = this.sessions.get(app);
    }
    try {
      if (this.reapply) await this.reapply(app + ':installed', session.endpoint);
      else await session.endpoint.sync(this.patches(app + ':installed'));
      session.connected = true; this.status(app, 'ready', 'Connected to your installed app. Changes are saved automatically.');
    } catch (e) {
      const elapsed = this.now() - session.started;
      this.status(app, elapsed < 45000 ? 'connecting' : 'blocked', elapsed < 45000 ? 'Waiting for the app window…' : `${e.message} If the app is open and signed in, click Reconnect. This app version may block connections.`);
      // No restart loop for a version that disables debugging or an app that is
      // still updating. Polling can recover without disturbing the user again.
    }
  }
  // A generic app's display name, as the adapter reports it in its inventory.
  async learnName(app, value) {
    const name = displayName(value), settings = this.state.installed[app];
    if (!name || !settings || settings.name === name) return;
    settings.name = name;
    await this.persist().catch(() => {}); // only a label: the next save writes it
  }
  // Linux/Windows: the adapter's install location must be an absolute path that exists (a file
  // or a folder), and its optional resources folder a real folder. Returns the file: scope prefix.
  async checkInstall(location, resources) {
    const prefix = rendererResources(location, resources, this.platform);
    const found = await this.stat(location).catch(() => null);
    if (!found || !(found.isFile() || found.isDirectory())) throw new Error('BeeDazzle could not find this app where it is installed. Reinstall it, then click Reconnect.');
    if (prefix && !(await this.stat(resources).catch(() => null))?.isDirectory()) throw new Error('Invalid renderer resource path.');
    return prefix;
  }
  attach(app, binding) {
    this.sessions.set(app, { binding, endpoint: this.endpoint(app, binding, this.runtime, { platform: this.platform, onScope: async scope => {
      const before = binding.scope; binding.scope = scope;
      try { await this.persist(); } catch (e) { binding.scope = before; throw e; }
    } }), started: this.now(), connected: false });
  }
  async restart(app, item, manual = false) {
    const generic = isGenericApp(app, this.platform);
    const attempts = (this.restarts.get(app) || []).filter(t => this.now() - t < 60000);
    if (!manual && attempts.length >= 2) throw new Error('The app relaunched repeatedly. BeeDazzle paused reconnecting; click Reconnect when its update has finished.');
    const refused = this.refusalOf(app, item);
    if (refused) throw new Error(refused);
    if (generic) await this.checkInstall(item.path); // before the app is asked to quit
    this.restarts.set(app, [...attempts, this.now()]);
    this.status(app, 'connecting', item.pid ? 'Reopening the app to connect…' : 'Opening your installed app…');
    await this.drop(app);
    const port = await this.portFor(app, item);
    const result = await this.host('launch-installed', { app, expectedPID: item.pid || 0, port });
    if (!Number.isInteger(result.pid) || result.pid <= 0 || !result.path) throw new Error('The app did not start. Open it normally and click Reconnect.');
    const priorScope = manual ? undefined : this.state.installed[app]?.binding?.scope;
    const resources = generic ? await this.checkInstall(result.path, result.resources) : result.resources || result.path + '/Contents/Resources/';
    const binding = { pid: result.pid, port, path: result.path, ...(result.resources ? { resources: result.resources } : {}), ...(priorScope ? { scope: { ...priorScope, resources } } : {}) };
    this.state.installed[app] = { ...this.state.installed[app], enabled: true, binding };
    await this.persist(); this.attach(app, binding);
    await this.keep(app, port);
  }
  // Linux/Windows keep an app's port: the one it had while it is free (or its own open app
  // holds it), else a new one, which its launchers then carry.
  async portFor(app, item) {
    const kept = this.platform === 'darwin' ? 0 : this.state.installed[app]?.binding?.port;
    if (Number.isInteger(kept) && kept > 0 && (await this.free(kept) || item.pid && await this.owns(item.pid, kept))) return kept;
    return this.allocate();
  }
  // The port a closed app should open with (0: none), so opening it connects it.
  keptPort(app) {
    const settings = this.state.installed[app];
    return this.platform !== 'darwin' && settings?.enabled && Number.isInteger(settings.binding?.port) ? settings.binding.port : 0;
  }
  // Best effort: an app whose launcher can't be changed still works, it just needs Restart
  // when it is opened another way.
  async keep(app, port) {
    if (this.platform === 'darwin' || !Number.isInteger(port)) return;
    try { await this.host('keep-launcher', { app, port }); } catch {}
  }
  enable(app, { name } = {}) { return this.serial(async () => {
    this.assert(app);
    const generic = isGenericApp(app, this.platform);
    // A generic app gets a record only once the adapter finds it installed.
    if (!generic) this.state.installed[app] ||= { enabled: false };
    await this.refreshInventory(generic ? [app] : []);
    const item = this.inventory.find(x => x.app === app);
    if (!item?.installed) throw new Error(APPS.includes(app) ? 'Install this app first, then reconnect.' : generic ? 'BeeDazzle could not find this app on this computer. Install it, then try again.' : 'This app does not expose a supported Electron or CEF frontend. Only its own native controls can be changed.');
    const refused = this.refusalOf(app, item);
    if (refused) { if (this.state.installed[app]) this.status(app, 'blocked', refused); throw new Error(refused); }
    const label = generic && (displayName(item.name) || displayName(name) || this.state.installed[app]?.name);
    // No web frontend: the native engine says whether it can change this app (or why not).
    const meta = generic && this.native ? await this.host('engine-discover', { app }) : null;
    if (meta?.runtime === 'native') {
      await this.native.enableApp(app, meta);
      this.state.installed[app] = { ...this.state.installed[app], enabled: true, native: true, ...(label ? { name: label } : {}) }; await this.persist();
      this.failures.delete(app);
      await this.reconcile(app);
      return;
    }
    this.state.installed[app] = { ...this.state.installed[app], enabled: true, ...(label ? { name: label } : {}) }; await this.persist();
    this.failures.delete(app);
    try { await this.restart(app, item, true); }
    catch (e) { this.failures.set(app, { pid: item.pid, message: e.message }); this.status(app, 'blocked', e.message); throw e; }
  }); }
  disable(app) { return this.serial(async () => {
    this.assert(app);
    if (isGenericApp(app, this.platform) && !this.state.installed[app]) return; // never enabled
    const native = this.isNative(app);
    this.state.installed[app] = { ...this.state.installed[app], enabled: false }; await this.persist();
    if (native) { try { await this.native.disableApp(app); } finally { this.status(app, 'disabled', DISABLED_NATIVE); } return; }
    try { await this.drop(app, true); }
    finally {
      if (this.platform !== 'darwin') await this.host('forget-launcher', { app }).catch(() => {});
      this.status(app, 'disabled', DISABLED);
    }
  }); }
  async invoke(target, name, input) {
    const app = target.replace(/:installed$/, ''); this.assert(app);
    const session = this.sessions.get(app);
    if (!this.state.installed[app]?.enabled || !session) throw new Error('Enable the installed app in BeeDazzle and wait for Connected.');
    return session.endpoint.invoke(name, input);
  }
  assert(app) {
    if (APPS.includes(app) || isMacApp(app) && this.state.macApps?.[app]?.enabled || isGenericApp(app, this.platform)) return;
    throw new Error(isGenericAppId(app) ? GENERIC_ON_MAC : 'Enable this app from the side toggle first.');
  }
  close() { return this.serial(async () => { for (const app of [...this.sessions.keys()]) await this.drop(app).catch(() => {}); }); }
}
