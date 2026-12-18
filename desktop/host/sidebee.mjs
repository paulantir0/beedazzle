import { isBrowser } from './shell.mjs';

// The floating bee on Linux and Windows: one small bee (the cat-bee on Diana's pale honey) that floats above
// other windows wherever you put it, and the box it opens, "What do you want to change?", for the app you
// were using just before you clicked it (desktop/SideToggle.swift on the Mac). It never follows, docks on or
// shows beside app windows, and never shows or moves by itself when you switch apps. This file decides where
// the two go and for which app; sidebee-electron.mjs draws them, and the box is the window's own page in its
// compact view (ui/app.js at /box), so it talks to BeeDazzle only through the window's API. The adapter's
// foreground watch (PLATFORMS.md, "The foreground") only says which app was last in front.

// The bee's window: a 48 px tile with an 8 px see-through margin for its shadow and its hide button.
export const BEE = { width: 64, height: 64 }, BOX = { width: 370, height: 480 };
// An adapter that can only look once is asked this often.
export const POLL = 1000;
// The websites row of the window's list (shell.mjs): a browser in front opens the box on websites.
export const WEB = 'web';
// Screen setups whose bee spot is remembered (the newest kept).
const SETUPS = 12;

// ---- geometry, in Electron's screen DIPs (y grows downwards) ----
const inset = (r, d) => ({ x: r.x + d, y: r.y + d, width: r.width - 2 * d, height: r.height - 2 * d });
export function clamp(rect, area) {
  const width = Math.min(rect.width, area.width), height = Math.min(rect.height, area.height);
  return { x: Math.round(Math.max(area.x, Math.min(rect.x, area.x + area.width - width))), y: Math.round(Math.max(area.y, Math.min(rect.y, area.y + area.height - height))), width, height };
}
export function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
const main = displays => displays.find(d => d.primary) || displays[0] || null;
// The screen a rect is mostly on (its work area: without the taskbar and panels); off every screen, the
// nearest one.
export function screenOf(rect, displays) {
  let best = null, most = 0;
  for (const d of displays) { const i = intersect(rect, d.workArea); const area = i ? i.width * i.height : 0; if (area > most) { most = area; best = d; } }
  if (!best) {
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    const away = a => Math.hypot(Math.max(a.x - cx, 0, cx - (a.x + a.width)), Math.max(a.y - cy, 0, cy - (a.y + a.height)));
    for (const d of displays) if (!best || away(d.workArea) < away(best.workArea)) best = d;
  }
  return best?.workArea || null;
}
// A screen setup's name: its screens and their scales, in any order. The bee keeps a spot for each.
export function setupOf(displays) {
  return displays.map(d => `${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}@${d.scaleFactor || 1}`).sort().join(' ');
}
// Where the bee starts: at the right edge of the main screen, half way down.
export function homeOf(displays) {
  const area = main(displays)?.workArea;
  return area ? clamp({ x: area.x + area.width - BEE.width, y: Math.round(area.y + area.height / 2 - BEE.height / 2), ...BEE }, inset(area, 6)) : null;
}
// The bee at `at`, kept 6 px inside the screen it is mostly on (or brought back onto the nearest one).
export function onScreen(at, displays) {
  const area = screenOf({ ...at, ...BEE }, displays);
  return area ? clamp({ x: at.x, y: at.y, ...BEE }, inset(area, 6)) : null;
}
// The box: beside the bee, on its left when there is room there, else on its right, centred on it, and 8 px
// inside the bee's screen.
export function boxBeside(bee, displays) {
  const screen = screenOf(bee, displays);
  if (!screen) return null;
  const area = inset(screen, 8), gap = 2;
  const left = bee.x - BOX.width - gap, right = bee.x + bee.width + gap;
  const x = left >= area.x || right + BOX.width > area.x + area.width ? left : right;
  return clamp({ x, y: bee.y + bee.height / 2 - BOX.height / 2, ...BOX }, area);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Not an app: nothing, the desktop, the taskbar and panels, the lock screen, BeeDazzle itself, a minimized
// window. These leave the last app as it was.
const NOT_AN_APP = new Set(['none', 'system', 'secure', 'self', 'minimized', 'restarting', 'unavailable']);

// view: what draws the two (sidebee-electron.mjs, or a fake in tests):
//   showBee(rect, { open, name, raise }), hideBee(), showBox(rect, { focus, raise }), hideBox(),
//   tray({ on, available, app, name }) → the tray's items.
// shell: apps() (the window's app list), setBee(state) (published to the window's pages), command(body)
//   (Undo, and `side-bee` for the bee's own hide). own(pid): a process of BeeDazzle's. onOpen(): the box opened
//   (usage analytics). store: { load() → { spots }, save({ spots }) }, where the bee is for each screen setup.
// available: this desktop lets BeeDazzle place a small window and keep it above the others.
export class SideBee {
  constructor({ adapter, shell, view, displays = () => [], toDip, own = () => false, on = true, available = true, store = null, log = () => {}, poll = POLL, clock = { setInterval, clearInterval }, onOpen = () => {} }) {
    Object.assign(this, { adapter, shell, view, displays, toDip, own, store, log, poll, clock, onOpen });
    this.on = on !== false; this.available = available !== false;
    this.fg = null; this.why = 'none';
    // The last app in front that isn't BeeDazzle: { app, name } (app null: one BeeDazzle can't name, so the box asks).
    this.last = null;
    this.open = false; this.pinned = null; this.opened = 0; this.raise = false; this.covered = false;
    this.spot = null; this.dragging = false;
    this.running = null; this.stopWatch = null; this.published = undefined; this.trayed = undefined;
    let saved = {};
    try { saved = store?.load?.() || {}; } catch {}
    this.spots = saved.spots && typeof saved.spots === 'object' ? { ...saved.spots } : {};
  }
  get watching() { return typeof this.adapter?.watchForeground === 'function' || typeof this.adapter?.foreground === 'function'; }

  async start() { if (this.on && this.available) await this.watch(); this.paint(); }
  async stop() { await this.unwatch(); this.hide(); }
  async unwatch() { const stop = this.stopWatch; this.stopWatch = null; try { await stop?.(); } catch {} }
  // "Show the floating bee": the setting, the bee's own hide, the tray, a second launch. Hidden, nothing
  // watches the window in front.
  async setEnabled(on) {
    this.on = !!on;
    if (this.on && this.available) await this.watch(); else { await this.unwatch(); this.open = false; this.pinned = null; }
    this.paint();
  }
  async watch() {
    if (this.stopWatch || !this.watching) return;
    const onChange = (target, why = '') => this.onForeground(target, why);
    // Only which app is in front matters: moves and resizes aren't followed (moves: false).
    if (typeof this.adapter.watchForeground === 'function') {
      this.stopWatch = () => {};
      try {
        const stop = await this.adapter.watchForeground(onChange, { toDip: this.toDip, moves: false });
        if (this.stopWatch && this.on) this.stopWatch = stop; else await stop?.();
      } catch (e) { this.stopWatch = null; this.log(`floating bee: the foreground watch didn’t start: ${e.message}`); }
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

  // ---- which app ----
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
  // What the box opens on for an app in front: the app, websites for a browser, or the list (app null).
  boxFor(fg) {
    if (fg?.app && this.changeable(fg.app, fg.name)) return { app: fg.app, name: this.row(fg.app)?.name || fg.name || '' };
    if (fg?.app && isBrowser(fg.app, fg.name)) return { app: WEB, name: 'Websites in Chrome' };
    return { app: null, name: '' };
  }
  onForeground(target, why) {
    const fg = target && typeof target === 'object' ? target : null;
    why = String(why || '');
    // Another window in front: the two go back on top (Windows may have stacked another topmost window over them).
    if (fg?.window !== this.fg?.window || fg?.app !== this.fg?.app || why !== this.why) this.raise = true;
    this.fg = fg; this.why = why;
    // The last app in front, for the box. BeeDazzle's own windows (the box, the main window) and things that
    // aren't apps leave it as it was.
    const self = why === 'self' || (fg?.pid && this.own(fg.pid));
    if (!self && !(!fg && NOT_AN_APP.has(why))) this.last = fg?.app ? { app: fg.app, name: fg.name || '' } : { app: null, name: '' };
    // An app full screen on the bee's screen (a game, a video): the bee steps aside until it isn't.
    const spot = this.spot || this.place(), area = spot && screenOf(spot, this.displays());
    this.covered = !self && (fg ? !!fg.fullscreen && (!fg.bounds || !area || !!intersect(fg.bounds, area)) : why === 'fullscreen');
    this.paint();
  }

  // ---- where ----
  // Where the bee is now: its spot for this screen setup, else where it was (kept on a screen), else home.
  place() {
    const displays = this.displays();
    if (!displays.length) return null;
    const saved = this.spots[setupOf(displays)];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return onScreen(saved, displays);
    return this.spot ? onScreen(this.spot, displays) : homeOf(displays);
  }
  // The screens changed (a monitor plugged in or out, a scale or the taskbar changed): the bee goes to its spot
  // for the new setup, or stays where it is, brought back onto a screen if its own went away.
  screens() { if (!this.dragging) this.paint(); }
  // The bee dragged (sidebee-electron.mjs moves its window as the pointer goes): the box goes along, and where
  // it is dropped is kept on its screen and remembered for this screen setup.
  moved(rect, done = false) {
    const displays = this.displays();
    if (!done) {
      this.dragging = true;
      this.spot = { x: Math.round(rect.x), y: Math.round(rect.y), ...BEE };
      if (this.open) { const box = boxBeside(this.spot, displays); if (box) this.view.showBox(box, { focus: false }); }
      return;
    }
    this.dragging = false;
    const spot = onScreen(rect, displays);
    if (!spot) return;
    this.spot = spot;
    const setup = setupOf(displays);
    delete this.spots[setup];
    this.spots[setup] = { x: spot.x, y: spot.y };
    for (const key of Object.keys(this.spots).slice(0, -SETUPS)) delete this.spots[key];
    try { this.store?.save?.({ spots: this.spots }); } catch (e) { this.log(`floating bee: its place wasn’t saved: ${e.message}`); }
    this.paint();
  }

  // ---- what shows ----
  paint() {
    if (!this.on || !this.available) return this.hide();
    if (!this.dragging) this.spot = this.place();
    const spot = this.spot;
    if (!spot) return this.hide();
    const raise = !!this.raise; this.raise = false;
    if (this.covered && !this.open) this.view.hideBee();
    else this.view.showBee(spot, { open: this.open, name: this.pinned?.app ? this.pinned.name : '', raise });
    const box = this.open && boxBeside(spot, this.displays());
    if (box) this.view.showBox(box, { focus: false, raise }); else this.view.hideBox();
    this.publish();
  }
  hide() {
    this.view.hideBee(); this.view.hideBox();
    this.open = false; this.pinned = null;
    this.publish();
  }
  target() { return this.open ? this.pinned : this.last ? this.boxFor(this.last) : null; }
  // What the box's page shows (shell.setBee → the state stream's `bee`), and the tray's items.
  publish() {
    const t = this.target();
    const state = { on: this.on, available: this.available, mode: this.mode(), app: t?.app || null, open: this.open, opened: this.opened, ...(this.open && t && !t.app ? { running: this.running || null } : {}) };
    if (!same(state, this.published)) { this.published = state; try { this.shell.setBee?.(state); } catch {} }
    const last = this.last && this.boxFor(this.last);
    const tray = { on: this.on, available: this.available, app: last?.app && last.app !== WEB ? last.app : null, name: last?.app && last.app !== WEB ? last.name : '' };
    if (!same(tray, this.trayed)) { this.trayed = tray; try { this.view.tray?.(tray); } catch {} }
  }
  // float: the bee knows the app you were using; ask: this desktop doesn't say (Wayland, or no watch), so the
  // box asks; unavailable: no bee on this desktop.
  mode() {
    if (!this.available) return 'unavailable';
    return !this.watching || this.why === 'unavailable' || this.why === 'docked' ? 'ask' : 'float';
  }

  // ---- what people do ----
  // The window's commands (shell.mjs: `bee`, `side-bee`).
  handle({ op, on, app } = {}) {
    if (op === 'setting') return this.setEnabled(on);
    if (op === 'toggle') return this.toggle();
    if (op === 'close') return this.close();
    if (op === 'pick') return this.pick(app);
    if (op === 'choose') return this.choose();
    if (op === 'apps') return this.paint();
  }
  // The bee's click: opens the box for the app you were using, or closes it (it shows an X while open).
  toggle() {
    if (!this.on || !this.available) return;
    if (this.open) return this.close();
    this.expand(this.last ? this.boxFor(this.last) : { app: null, name: '' });
  }
  expand(pinned) {
    this.pinned = pinned;
    this.open = true; this.opened++;
    try { this.onOpen(); } catch {}
    if (!pinned.app) this.loadRunning();
    this.paint();
    const box = this.spot && boxBeside(this.spot, this.displays());
    if (box) this.view.showBox(box, { focus: true });
  }
  close() {
    if (!this.open) return;
    this.open = false; this.pinned = null;
    this.paint();
  }
  // An app (or websites) chosen in the box: the box is for it until it closes.
  pick(app) {
    if (!this.open || !(app === WEB || this.changeable(app))) return;
    this.pinned = { app, name: app === WEB ? 'Websites in Chrome' : this.row(app)?.name || '' };
    this.paint();
  }
  // The app's name in the box: back to the list to choose from.
  choose() {
    if (!this.open) return;
    this.pinned = { app: null, name: '' };
    this.running = null; this.loadRunning();
    this.paint();
  }
  // The open apps the box can change, to choose from (the Mac's "Choose an open app…").
  async loadRunning() {
    try {
      const list = await this.adapter.listApps?.({});
      this.running = (Array.isArray(list) ? list : []).filter(a => a?.running && this.changeable(a.id)).map(a => a.id);
    } catch { this.running = []; }
    this.publish();
  }
  // Hide the bee (its x and its menu) and show it again (the tray, a second launch): the window's setting,
  // so Settings shows it and it lasts across restarts.
  async setShown(on) { await this.shell.command({ type: 'side-bee', on: !!on }); }
  // The tray's "Change the current app…": the box for the app last in front (or the list), next to the bee.
  openCurrent() {
    if (!this.on || !this.available) return;
    if (this.open) { const box = this.spot && boxBeside(this.spot, this.displays()); if (box) this.view.showBox(box, { focus: true }); return; }
    this.toggle();
  }
  // The tray's "Undo in the current app".
  async undoCurrent() {
    const last = this.last && this.boxFor(this.last);
    if (!last?.app || last.app === WEB) return;
    await this.shell.command({ type: 'undo', app: last.app });
  }
}
