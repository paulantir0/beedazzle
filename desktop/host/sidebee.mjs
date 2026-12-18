import { isBrowser } from './shell.mjs';

// The side bee on Linux and Windows: Diana's honey tab at the right edge of the app you're in
// (desktop/SideToggle.swift on the Mac), and the box it opens, "What do you want to change?". This file
// decides where the two go and when they show, from the adapter's foreground watch (PLATFORMS.md, "The
// foreground"); sidebee-electron.mjs draws them, and the box is the window's own page in its compact
// view (ui/app.js at /box), so it talks to BeeDazzle only through the window's API.

export const BEE = { width: 42, height: 56 }, BOX = { width: 370, height: 480 };
export const POLL = 250;

// ---- geometry: DesktopGeometry.toggle and .composer, in screen coordinates that grow downwards ----
const inset = (r, d) => ({ x: r.x + d, y: r.y + d, width: r.width - 2 * d, height: r.height - 2 * d });
export function clamp(rect, area) {
  const width = Math.min(rect.width, area.width), height = Math.min(rect.height, area.height);
  return { x: Math.round(Math.max(area.x, Math.min(rect.x, area.x + area.width - width))), y: Math.round(Math.max(area.y, Math.min(rect.y, area.y + area.height - height))), width, height };
}
export function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
// The tab: 8 px inside the window's right edge, centred on its height, kept 6 px inside the screen.
export function beeRect(window, screen) {
  return clamp({ x: window.x + window.width - (BEE.width + 8), y: window.y + window.height / 2 - BEE.height / 2, ...BEE }, inset(screen, 6));
}
// The box: left of the tab and centred on it, inside the window when the window can hold it, else inside the screen.
export function boxRect(bee, window, screen) {
  const seen = intersect(window, screen), inside = seen && inset(seen, 8);
  const area = inside && inside.width >= BOX.width && inside.height >= BOX.height ? inside : inset(screen, 8);
  return clamp({ x: bee.x - (BOX.width + 10), y: bee.y + bee.height / 2 - BOX.height / 2, ...BOX }, area);
}
// The screen a window is mostly on (its work area: without the taskbar and panels), else the first one.
export function screenOf(rect, displays) {
  let best = null, most = 0;
  for (const d of displays) { const i = intersect(rect, d.workArea); const area = i ? i.width * i.height : 0; if (area > most) { most = area; best = d; } }
  return (best || displays.find(d => d.primary) || displays[0])?.workArea || null;
}
// Where both go for a target: at its window, or docked at the right edge of the screen when no
// window position can be read.
export function place(target, displays) {
  if (target.bounds) {
    const screen = screenOf(target.bounds, displays);
    if (!screen) return null;
    const bee = beeRect(target.bounds, screen);
    return { bee, box: boxRect(bee, target.bounds, screen) };
  }
  const screen = (displays.find(d => d.primary) || displays[0])?.workArea;
  if (!screen) return null;
  const bee = beeRect(screen, screen);
  return { bee, box: boxRect(bee, screen, screen) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// view: what draws the two (sidebee-electron.mjs, or a fake in tests):
//   showBee(rect, { open, name }), hideBee(), showBox(rect, { focus }), hideBox(),
//   mainFocused() → whether BeeDazzle's main window has focus, tray({ app, name }) → the tray's items.
// shell: apps() (the window's app list), setBee(state) (published to the window's pages),
//   command(body) (Undo). own(pid): a process of BeeDazzle's. onOpen(): the box opened (usage analytics).
export class SideBee {
  constructor({ adapter, shell, view, displays = () => [], toDip, own = () => false, on = true, log = () => {}, poll = POLL, clock = { setInterval, clearInterval }, onOpen = () => {} }) {
    Object.assign(this, { adapter, shell, view, displays, toDip, own, log, poll, clock, onOpen });
    this.on = on !== false;
    this.fg = null; this.why = 'none';
    this.current = null; // what the bee is at: { app, name, window, bounds } (app null: docked, choose an app)
    this.open = false; this.pinned = null; this.last = null; this.opened = 0; this.raise = false;
    this.running = null; this.stopWatch = null; this.published = undefined; this.trayed = undefined;
  }
  get available() { return typeof this.adapter?.watchForeground === 'function' || typeof this.adapter?.foreground === 'function'; }

  async start() { if (this.on) await this.watch(); this.publish(); }
  async stop() { const stop = this.stopWatch; this.stopWatch = null; try { await stop?.(); } catch {} this.hide(); }
  async setEnabled(on) {
    this.on = !!on;
    if (this.on) await this.watch(); else await this.stop();
    this.publish();
  }
  async watch() {
    if (this.stopWatch || !this.available) return;
    const onChange = (target, why = '') => this.onForeground(target, why);
    if (typeof this.adapter.watchForeground === 'function') {
      this.stopWatch = () => {};
      try {
        const stop = await this.adapter.watchForeground(onChange, { toDip: this.toDip });
        if (this.stopWatch && this.on) this.stopWatch = stop; else await stop?.();
      } catch (e) { this.stopWatch = null; this.log(`side bee: the foreground watch didn’t start: ${e.message}`); }
      return;
    }
    // An adapter that can only look once: asked every POLL ms, and passed on only when the answer changes.
    let busy = false, seen;
    const look = async () => {
      if (busy) return;
      busy = true;
      try { const target = await this.adapter.foreground({ toDip: this.toDip }); if (!same(target, seen)) { seen = target; onChange(target, target ? '' : 'none'); } }
      catch {} finally { busy = false; }
    };
    const timer = this.clock.setInterval(look, this.poll);
    timer?.unref?.();
    this.stopWatch = () => this.clock.clearInterval(timer);
    await look();
  }

  // ---- what decides ----
  row(app) { try { return (this.shell.apps?.() || []).find(a => a.id === app) || null; } catch { return null; } }
  // Discord, Notion and apps with a web engine or Windows' native engine that aren't refused: the
  // window's "Apps you can change". Browsers and refused apps are "Other apps" there. Until the window's
  // list is in (a first scan with icons can take a while) the adapter's word is taken: it reports only
  // listed apps that aren't refused; browsers are still left out.
  changeable(app, name = '') {
    if (!app) return false;
    const r = this.row(app);
    if (r) return r.group === 'ready';
    return this.shell.appsLoaded === false && /^(discord|notion|app:.+)$/.test(app) && !isBrowser(app, name);
  }
  onForeground(target, why) {
    const fg = target && typeof target === 'object' ? target : null;
    // Another window came forward: the two go back on top of it (a window manager that raises the
    // active window may have stacked it over them).
    if (fg?.window !== this.fg?.window || fg?.app !== this.fg?.app || String(why || '') !== this.why) this.raise = true;
    this.fg = fg; this.why = String(why || '');
    this.decide();
  }
  decide() {
    if (!this.on) return this.hide();
    const fg = this.fg;
    // A BeeDazzle window in front: the box (or a file chooser it opened) keeps what it shows; the main window hides both.
    if (this.why === 'self' || (fg && fg.pid && this.own(fg.pid))) return this.open && !this.view.mainFocused?.() ? this.paint() : this.hide();
    // An app chosen in the box (the picker, or the tray) stays until the box closes.
    if (this.open && this.pinned) return this.paint();
    let next = null;
    if (fg && !fg.fullscreen && !fg.minimized) {
      if (!fg.app && !fg.bounds) next = { app: null, name: '', window: '', bounds: null };
      else if (this.changeable(fg.app, fg.name)) next = { app: fg.app, name: this.row(fg.app)?.name || fg.name || '', window: String(fg.window || ''), bounds: fg.bounds || null };
    }
    if (!next) return this.hide();
    // Another app: the box closes, as on the Mac (its draft stays in the box's page). Another window of the
    // same app (a second window, or the app restarted by Enable) keeps it open, beside the new window.
    if (this.current && next.app !== this.current.app) this.open = false;
    this.current = next;
    if (next.app) this.last = next;
    this.paint();
  }
  target() { return this.open && this.pinned ? this.pinned : this.current; }
  paint() {
    const t = this.target();
    if (!t) return this.hide();
    const spot = place(t, this.displays());
    if (!spot) return this.hide();
    const raise = !!this.raise; this.raise = false;
    this.view.showBee(spot.bee, { open: this.open, name: t.app ? t.name : '', raise });
    if (this.open) this.view.showBox(spot.box, { focus: false, raise }); else this.view.hideBox();
    this.publish();
  }
  hide() {
    this.view.hideBee(); this.view.hideBox();
    this.open = false; this.pinned = null; this.current = null;
    this.publish();
  }
  // What the box's page shows (shell.setBee → the state stream's `bee`), and the tray's items.
  publish() {
    const t = this.target();
    const state = { on: this.on, available: this.available, mode: this.mode(), app: t?.app || null, docked: !!t && !t.bounds, open: this.open, opened: this.opened, ...(this.open && t && !t.app ? { running: this.running || null } : {}) };
    if (!same(state, this.published)) { this.published = state; try { this.shell.setBee?.(state); } catch {} }
    const tray = { on: this.on, available: this.available, app: this.last?.app || null, name: this.last?.app ? this.row(this.last.app)?.name || this.last.name : '' };
    if (!same(tray, this.trayed)) { this.trayed = tray; try { this.view.tray?.(tray); } catch {} }
  }
  mode() {
    if (!this.available) return 'unavailable';
    if (this.why === 'unavailable') return 'unavailable';
    return this.fg && !this.fg.bounds && !this.fg.app ? 'docked' : 'follow';
  }

  // ---- what people do ----
  // The window's commands (shell.mjs: `bee`, `side-bee`).
  handle({ op, on, app } = {}) {
    if (op === 'setting') return this.setEnabled(on);
    if (op === 'toggle') return this.toggle();
    if (op === 'close') return this.close();
    if (op === 'pick') return this.pick(app);
    if (op === 'choose') return this.choose();
    if (op === 'apps') return this.decide();
  }
  // The tab: opens the box, or closes it (it shows an X while open).
  toggle() {
    if (this.open) return this.close();
    if (!this.current) return;
    this.expand();
  }
  expand() {
    this.open = true; this.opened++; this.opening();
    const t = this.target();
    if (t && !t.app) this.loadRunning();
    this.paint();
    const spot = t && place(t, this.displays());
    if (spot) this.view.showBox(spot.box, { focus: true });
  }
  close() {
    if (!this.open) return;
    this.open = false; this.pinned = null;
    if (this.on) this.decide(); else this.hide();
  }
  // The box's picker (docked, or "another app"): the box is for that app until it closes.
  pick(app) {
    if (!this.changeable(app)) return;
    const base = this.target();
    this.pinned = { app, name: this.row(app)?.name || '', window: this.fg?.app === app ? String(this.fg.window || '') : '', bounds: (this.fg?.app === app ? this.fg.bounds : base?.bounds) || null };
    this.last = this.pinned;
    if (!this.open) { this.open = true; this.opened++; this.opening(); }
    this.paint();
  }
  opening() { try { this.onOpen(); } catch {} }
  // "Another app" (docked): back to the picker.
  choose() {
    if (!this.open) return;
    this.pinned = { app: null, name: '', window: '', bounds: null };
    this.running = null; this.loadRunning();
    this.paint();
  }
  // The box lists the running apps it can change to choose from (the Mac's "Choose an open app…").
  async loadRunning() {
    try {
      const list = await this.adapter.listApps?.({});
      this.running = (Array.isArray(list) ? list : []).filter(a => a?.running && this.changeable(a.id)).map(a => a.id);
    } catch { this.running = []; }
    this.publish();
  }
  // The tray's "Change the current app…": the box for the app last in front (or the picker), wherever it is.
  openCurrent() {
    if (!this.on || !this.available) return;
    if (this.open) { const spot = this.target() && place(this.target(), this.displays()); if (spot) this.view.showBox(spot.box, { focus: true }); return; }
    const app = this.current?.app ? this.current : this.last;
    this.pinned = app?.app && this.changeable(app.app) ? { ...app } : { app: null, name: '', window: '', bounds: null };
    this.expand();
  }
  // The tray's "Undo in the current app".
  async undoCurrent() {
    const app = this.current?.app || this.last?.app;
    if (!app) return;
    await this.shell.command({ type: 'undo', app });
  }
}
