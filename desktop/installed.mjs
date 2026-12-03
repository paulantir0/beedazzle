import { APPS, AppEndpoint, freePort } from './cdp.mjs';

// Launch lifecycle is deliberately separate from renderer editing. A normal app
// launch gets one graceful restart with the connection enabled. Quitting an app
// never causes it to reopen; a refused quit is never escalated to a force-quit.
export class InstalledApps {
  constructor({ state, persist, host, runtime, patches, emit, reapply, endpoint = (...args) => new AppEndpoint(...args), allocate = freePort, now = Date.now }) {
    Object.assign(this, { state, persist, host, runtime, patches, emit, reapply, endpoint, allocate, now });
    state.installed ||= {};
    this.sessions = new Map(); this.inventory = []; this.failures = new Map(); this.restarts = new Map(); this.lastStatus = ''; this.tail = Promise.resolve();
    this.info = Object.fromEntries(APPS.map(app => [app, { app, enabled: !!state.installed[app]?.enabled, status: 'checking', message: 'Looking for the installed app…' }]));
  }
  serial(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
  status(app, status, message, extra = {}) {
    this.info[app] = { ...this.info[app], ...extra, enabled: !!this.state.installed[app]?.enabled, status, message, changes: this.patches(app + ':installed').length };
    const value = JSON.stringify(this.info);
    if (value !== this.lastStatus) { this.lastStatus = value; this.emit('installed-status', { apps: Object.values(this.info) }); }
  }
  async refreshInventory() {
    const result = await this.host('inventory', {});
    if (!Array.isArray(result.apps)) throw new Error('Could not find installed apps.');
    this.inventory = result.apps;
  }
  refresh() { return this.serial(async () => {
    await this.refreshInventory();
    for (const app of APPS) {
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
    if (!item.installed) { await this.drop(app); this.status(app, 'missing', `Install ${app === 'notion' ? 'Notion' : 'Discord'}, then click Refresh apps.`); return; }
    if (!settings?.enabled) { this.status(app, 'disabled', 'Enable once to keep changes when this app reopens.'); return; }
    if (!item.pid) { await this.drop(app); this.status(app, 'closed', 'Ready. Open the app normally; saved changes will return.'); return; }
    if (this.failures.get(app)?.pid === item.pid) { this.status(app, 'blocked', this.failures.get(app).message); return; }
    let session = this.sessions.get(app);
    if (session && session.binding.pid !== item.pid) { await this.drop(app); session = null; }
    if (!session) {
      const saved = settings.binding;
      if (saved?.pid === item.pid && saved.path === item.path) this.attach(app, saved);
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
  attach(app, binding) {
    this.sessions.set(app, { binding, endpoint: this.endpoint(app, binding, this.runtime), started: this.now(), connected: false });
  }
  async restart(app, item, manual = false) {
    const attempts = (this.restarts.get(app) || []).filter(t => this.now() - t < 60000);
    if (!manual && attempts.length >= 2) throw new Error('The app relaunched repeatedly. BeeDazzle paused reconnecting; click Reconnect when its update has finished.');
    this.restarts.set(app, [...attempts, this.now()]);
    this.status(app, 'connecting', item.pid ? 'Reopening the app to connect…' : 'Opening your installed app…');
    await this.drop(app);
    const port = await this.allocate();
    const result = await this.host('launch-installed', { app, expectedPID: item.pid || 0, port });
    if (!Number.isInteger(result.pid) || result.pid <= 0 || !result.path) throw new Error('The app did not start. Open it normally and click Reconnect.');
    const binding = { pid: result.pid, port, path: result.path };
    this.state.installed[app] = { ...this.state.installed[app], enabled: true, binding };
    await this.persist(); this.attach(app, binding);
  }
  enable(app) { return this.serial(async () => {
    this.assert(app); await this.refreshInventory();
    const item = this.inventory.find(x => x.app === app);
    if (!item?.installed) throw new Error(`Install ${app === 'notion' ? 'Notion' : 'Discord'} first.`);
    this.state.installed[app] = { ...this.state.installed[app], enabled: true }; await this.persist();
    this.failures.delete(app);
    try { await this.restart(app, item, true); }
    catch (e) { this.failures.set(app, { pid: item.pid, message: e.message }); this.status(app, 'blocked', e.message); throw e; }
  }); }
  disable(app) { return this.serial(async () => {
    this.assert(app); this.state.installed[app] = { ...this.state.installed[app], enabled: false }; await this.persist();
    try { await this.drop(app, true); }
    finally { this.status(app, 'disabled', 'Disabled. Saved changes are kept. Quit and reopen the app to close its local connection.'); }
  }); }
  async invoke(target, name, input) {
    const app = target.split(':')[0]; this.assert(app);
    const session = this.sessions.get(app);
    if (!this.state.installed[app]?.enabled || !session) throw new Error('Enable the installed app in BeeDazzle and wait for Connected.');
    return session.endpoint.invoke(name, input);
  }
  assert(app) { if (!APPS.includes(app)) throw new Error('Unknown installed app.'); }
  close() { return this.serial(async () => { for (const app of APPS) await this.drop(app).catch(() => {}); }); }
}
