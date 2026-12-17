// The side bee's two windows, drawn for sidebee.mjs (which decides where and when):
// - the tab: Diana's 42x56 pale-honey tab with the cat-bee (an X while the box is open), a window that
//   never takes focus, stays on top, and is in no taskbar or Alt+Tab. Its page is ui/bee.html; a click
//   reaches BeeDazzle through ui/bee-preload.cjs.
// - the box: the window's own page in its compact view (/box, ui/app.js), in a small frameless window
//   that stays on top and takes focus when it opens, so you can type.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEE, BOX } from './sidebee.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// Fixed window titles: how tests (and window lists) tell the two apart.
export const TITLE = { bee: 'BeeDazzle side bee', box: 'BeeDazzle box' };

// origin(): the window server's address. boxLink(): a fresh one-time link to /box. guard(contents):
// the main window's rules for what a page may open (window.mjs). transparent: whether this desktop
// draws see-through windows (a compositor runs); without one both windows are plain rectangles.
export function createSideBeeWindows(electron, { origin, boxLink, guard, transparent = true, onToggle, mainFocused = () => false, tray = () => {}, dark = () => false }) {
  const { BrowserWindow, ipcMain, screen } = electron;
  const win32 = process.platform === 'win32';
  // Above other apps' windows; on Windows also above the taskbar, so an auto-hiding one never cuts the tab.
  const level = win32 ? 'pop-up-menu' : 'floating';
  const solid = transparent ? '' : '?solid';
  let bee = null, box = null, beeState = null, closing = false;
  const displays = new WeakMap();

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
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true,
      // WS_EX_TOOLWINDOW: not in Alt+Tab. On Linux a window that can't be focused is left alone by the window manager.
      ...(win32 ? { type: 'toolbar', thickFrame: false } : {}),
      webPreferences: { preload: path.join(here, 'ui', 'bee-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false },
    });
    bee.setAlwaysOnTop(true, level);
    bee.on('page-title-updated', event => event.preventDefault());
    guard(bee.webContents);
    bee.webContents.on('did-finish-load', () => { if (beeState) bee?.webContents.send('bee:state', beeState); });
    bee.on('closed', () => { bee = null; });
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
    guard(box.webContents, box);
    // Closed from the system (Alt+F4): it only hides, like its X.
    box.on('close', event => { if (!closing) { event.preventDefault(); box.hide(); } });
    box.on('closed', () => { box = null; });
    const link = new URL(boxLink());
    if (solid) link.search = solid;
    box.loadURL(link.toString()).catch(() => {});
  }
  // The tab's click (bee-preload.cjs), from the tab's own page only.
  const clicked = event => { if (bee && event.sender === bee.webContents) onToggle(); };
  ipcMain.on('bee:toggle', clicked);

  return {
    showBee(rect, { open = false, name = '' } = {}) {
      if (!bee) makeBee();
      move(bee, rect);
      if (!bee.isVisible()) { bee.showInactive(); bee.setAlwaysOnTop(true, level); }
      const state = { open: !!open, name: String(name || '') };
      if (JSON.stringify(state) !== JSON.stringify(beeState)) { beeState = state; if (!bee.webContents.isLoading()) bee.webContents.send('bee:state', state); }
    },
    hideBee() { if (bee?.isVisible()) bee.hide(); },
    showBox(rect, { focus = false } = {}) {
      if (!box) makeBox();
      move(box, rect);
      if (focus) { box.show(); box.setAlwaysOnTop(true, level); box.focus(); box.webContents.focus(); }
      else if (!box.isVisible()) { box.showInactive(); box.setAlwaysOnTop(true, level); }
    },
    hideBox() { if (box?.isVisible()) box.hide(); },
    mainFocused,
    tray,
    // For tests: where the two windows are.
    bounds() { return { bee: bee?.isVisible() ? bee.getBounds() : null, box: box?.isVisible() ? box.getBounds() : null }; },
    close() {
      closing = true;
      ipcMain.off('bee:toggle', clicked);
      for (const w of [bee, box]) if (w && !w.isDestroyed()) w.destroy();
      bee = box = null;
    },
  };
}
