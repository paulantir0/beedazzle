// The floating bee's two windows, drawn for sidebee.mjs (which decides where and for which app):
// - the bee: Diana's pale-honey tile with the cat-bee (an X while the box is open), in a 64x64 window that
//   never takes focus, stays on top, and is in no taskbar or Alt+Tab. Drag it anywhere; point at it for its
//   hide button; right-click it for its menu. Its page is ui/bee.html; ui/bee-preload.cjs passes clicks,
//   drags and the hide on to BeeDazzle.
// - the box: the window's own page in its compact view (/box, ui/app.js), in a small frameless window
//   that stays on top and takes focus when it opens, so you can type.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEE, BOX } from './sidebee.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// Fixed window titles: how tests (and window lists) tell the two apart.
export const TITLE = { bee: 'BeeDazzle floating bee', box: 'BeeDazzle box' };
// How far the pointer goes before a press on the bee is a drag rather than a click.
const DRAG = 4;

// origin(): the window server's address. boxLink(): a fresh one-time link to /box. guard(contents):
// the main window's rules for what a page may open (window.mjs). transparent: whether this desktop
// draws see-through windows (a compositor runs); without one both windows are plain rectangles.
// onToggle(): the bee clicked. onMove(rect, done): the bee dragged to rect (done: dropped there). onHide():
// its hide button or menu. openWindow(): its menu's Open BeeDazzle. onInput(): a key was pressed in the box
// (an update that installs by itself waits for quiet).
export function createSideBeeWindows(electron, { origin, boxLink, guard, transparent = true, onToggle, onMove = () => {}, onHide = () => {}, openWindow = () => {}, tray = () => {}, dark = () => false, onInput = () => {} }) {
  const { BrowserWindow, Menu, ipcMain, screen } = electron;
  const win32 = process.platform === 'win32';
  // Above other apps' windows; on Windows also above the taskbar, so an auto-hiding one never covers the bee.
  const level = win32 ? 'pop-up-menu' : 'floating';
  const solid = transparent ? '' : '?solid';
  let bee = null, box = null, beeState = null, closing = false, beeReady = false, beeWanted = false;
  const displays = new WeakMap();
  // Back on top of a window that came forward. On Windows topmost is set again (SetWindowPos with
  // HWND_TOPMOST, never activating). On X11 Electron's moveTop asks the window manager, which leaves an
  // override-redirect window (the bee) alone, so the X server is asked directly, and the two go back on
  // top by themselves whenever another app's window is stacked over them.
  const xid = win => win.getNativeWindowHandle().readUInt32LE(0);
  const shown = () => [box, bee].filter(w => w && !w.isDestroyed() && w.isVisible()).map(xid);
  let x11 = null;
  const connection = () => x11 ||= import('./linux-x11.mjs').then(async m => {
    const x = await m.connectX11();
    x.onClose = () => { x11 = null; };
    await m.keepOnTop(x, shown);
    return x;
  });
  function lift(win) {
    if (process.platform !== 'linux') return win.setAlwaysOnTop(true, level);
    connection().then(x => x.raise(xid(win))).catch(() => { x11 = null; win.moveTop(); });
  }
  // Shown, and on top: a window made earlier than the app's sits below it in the stack, where it would
  // be covered (and Chromium, seeing it covered, would take it for hidden and ignore its clicks).
  function reveal(win, active = false) {
    if (active) win.show(); else win.showInactive();
    win.setAlwaysOnTop(true, level);
    if (process.platform === 'linux') lift(win);
  }

  // Across monitors of different scale Electron may size a window wrongly on its first move there:
  // moved again when its display changes.
  function move(win, rect) {
    const bounds = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    const now = win.getBounds();
    if (now.x === bounds.x && now.y === bounds.y && now.width === bounds.width && now.height === bounds.height) return;
    win.setBounds(bounds);
    let display = null;
    try { display = screen.getDisplayMatching(bounds).id; } catch {}
    if (displays.get(win) !== display) { displays.set(win, display); win.setBounds(bounds); }
  }

  function makeBee() {
    bee = new BrowserWindow({
      ...BEE, show: false, frame: false, transparent, backgroundColor: transparent ? '#00000000' : '#ffebad', hasShadow: false, title: TITLE.bee,
      // Moved by BeeDazzle as it is dragged (an override-redirect window on X11 can't be moved by the window manager).
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true,
      // WS_EX_TOOLWINDOW: not in Alt+Tab. On Linux a window that can't be focused is left alone by the window manager.
      ...(win32 ? { type: 'toolbar', thickFrame: false } : {}),
      webPreferences: { preload: path.join(here, 'ui', 'bee-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false },
    });
    bee.setAlwaysOnTop(true, level);
    bee.on('page-title-updated', event => event.preventDefault());
    guard(bee.webContents);
    // Shown only once its page (and the cat-bee) has loaded, so it never appears empty.
    bee.webContents.on('did-finish-load', () => {
      beeReady = true;
      if (beeState) bee?.webContents.send('bee:state', beeState);
      if (beeWanted && bee && !bee.isVisible()) reveal(bee);
    });
    bee.on('closed', () => { bee = null; beeReady = false; });
    bee.loadURL(`${origin()}/bee.html${solid}`).catch(() => {});
  }
  function makeBox() {
    box = new BrowserWindow({
      ...BOX, show: false, frame: false, transparent, backgroundColor: transparent ? '#00000000' : dark() ? '#232427' : '#ffffff', hasShadow: !transparent, title: TITLE.box,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      ...(win32 ? { type: 'toolbar', thickFrame: false } : {}),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, safeDialogs: true, spellcheck: win32, devTools: process.env.BEEDAZZLE_DEVTOOLS === '1' },
    });
    box.setAlwaysOnTop(true, level);
    box.on('page-title-updated', event => event.preventDefault());
    box.webContents.on('before-input-event', (event, input) => { if (input.type === 'keyDown') { try { onInput(); } catch {} } });
    guard(box.webContents, box);
    // Closed from the system (Alt+F4): it only hides, like its X.
    box.on('close', event => { if (!closing) { event.preventDefault(); box.hide(); } });
    box.on('closed', () => { box = null; });
    const link = new URL(boxLink());
    if (solid) link.search = solid;
    box.loadURL(link.toString()).catch(() => {});
  }
  // The bee's page (bee-preload.cjs): a press (with where in the bee it was grabbed), the pointer moving with it
  // held, its release, the hide button and the right-click menu. Only from the bee's own page. Where the
  // pointer is comes from the system (screen DIPs), not the page: the page's own idea of where its window is
  // lags while the window moves.
  let press = null;
  const mine = event => !!bee && event.sender === bee.webContents;
  const num = v => Number.isFinite(v) ? Math.round(v) : null;
  const cursor = at => {
    let p = null;
    try { p = screen.getCursorScreenPoint(); } catch {}
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) p = at;
    return num(p?.x) != null && num(p?.y) != null ? { x: num(p.x), y: num(p.y) } : null;
  };
  // Where the bee goes for the pointer at p: grabbed at the same spot.
  const follow = p => ({ ...press.bounds, x: p.x - press.grab.x, y: p.y - press.grab.y });
  const listeners = {
    'bee:press': (event, at) => {
      if (!mine(event) || num(at?.ox) == null || num(at?.oy) == null) return;
      press = { grab: { x: num(at.ox), y: num(at.oy) }, bounds: bee.getBounds(), moved: false };
    },
    'bee:drag': (event, at) => {
      const p = cursor(at);
      if (!mine(event) || !press || !p) return;
      const rect = follow(p);
      if (!press.moved && Math.hypot(rect.x - press.bounds.x, rect.y - press.bounds.y) < DRAG) return;
      press.moved = true;
      move(bee, rect);
      onMove(rect, false);
    },
    'bee:release': (event, at) => {
      if (!mine(event) || !press) return;
      const p = cursor(at), rect = p && follow(p), was = press;
      press = null;
      if (!was.moved) { onToggle(); return; }
      onMove(rect || bee.getBounds(), true);
    },
    'bee:hide': event => { if (mine(event)) { press = null; onHide(); } },
    'bee:menu': event => {
      if (!mine(event)) return;
      press = null;
      Menu.buildFromTemplate([
        { label: 'Hide the bee', click: () => onHide() },
        { label: 'Open BeeDazzle', click: () => openWindow() },
      ]).popup({ window: bee });
    },
  };
  for (const [name, listener] of Object.entries(listeners)) ipcMain.on(name, listener);

  return {
    showBee(rect, { open = false, name = '', raise = false } = {}) {
      if (!bee) makeBee();
      move(bee, rect);
      beeWanted = true;
      if (!bee.isVisible()) { if (beeReady) reveal(bee); }
      else if (raise) lift(bee);
      const state = { open: !!open, name: String(name || '') };
      if (JSON.stringify(state) !== JSON.stringify(beeState)) { beeState = state; if (!bee.webContents.isLoading()) bee.webContents.send('bee:state', state); }
    },
    hideBee() { beeWanted = false; if (bee?.isVisible()) bee.hide(); },
    // Loads the bee ahead of its first showing.
    prepare() { if (!bee) makeBee(); },
    showBox(rect, { focus = false, raise = false } = {}) {
      if (!box) makeBox();
      move(box, rect);
      if (focus) { if (!box.isVisible()) reveal(box, true); box.focus(); box.webContents.focus(); lift(box); }
      else if (!box.isVisible()) reveal(box);
      else if (raise) lift(box);
    },
    hideBox() { if (box?.isVisible()) box.hide(); },
    tray,
    close() {
      closing = true;
      x11?.then(x => x.close()).catch(() => {});
      for (const [name, listener] of Object.entries(listeners)) ipcMain.off(name, listener);
      for (const w of [bee, box]) if (w && !w.isDestroyed()) w.destroy();
      bee = box = null;
    },
  };
}
