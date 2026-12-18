// BeeDazzle's window on Linux and Windows, when the shell runs as Electron's main process: an app
// window on the page ui-server.mjs serves on 127.0.0.1 (the same one-time code and session header
// as any other client of that page), and an icon in the tray. Only BeeDazzle's own page loads in
// it; web links open in the default browser. The page may use the microphone (dictation) and
// write to the clipboard (the Copy buttons); every other permission is refused. The floating bee's box
// (sidebee-electron.mjs) is another view of the same page and follows the same rules (guard).
import fs from 'node:fs';
import path from 'node:path';

const MIN = { width: 720, height: 500 };
// The window draws its own top bar (index.html): on Windows the system's caption buttons sit over its
// right end (titleBarOverlay, so snap layouts still work); on Linux BeeDazzle draws its own three.
const OVERLAY = { height: 48, light: { color: '#ffffff', symbolColor: '#1f2124' }, dark: { color: '#232427', symbolColor: '#f2f3f4' } };
const SIZE = { width: 1120, height: 760 };

// origin(): the page's address (http://127.0.0.1:<port>). bee: the tray's floating bee items, { change(), undo(), show(on) }.
// update: the tray's "Update to …" ({ install() }). onOpen(): the window opened. onInput(): a key was pressed in it.
export function createAppWindow(electron, { link, origin: originOf = null, icon, trayIcon = icon, dataDir, quit, tray: withTray = true, bee = null, update = null, onOpen = () => {}, onInput = () => {} }) {
  const { BrowserWindow, Menu, Tray, Notification, nativeImage, nativeTheme, screen, shell, session, clipboard } = electron;
  const boundsFile = path.join(dataDir, 'window-bounds.json');
  let win = null, origin = originOf?.() || '', tray = null, beeTray = null, updateTray = null;

  const ours = url => { try { return !!origin && new URL(url).origin === origin; } catch { return false; } };
  const outside = url => { if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {}); };

  Menu.setApplicationMenu(null);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback, details = {}) => {
    if (!ours(details.requestingUrl || contents?.getURL?.() || '')) return callback(false);
    if (permission === 'media') return callback(Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0 && details.mediaTypes.every(t => t === 'audio'));
    callback(permission === 'clipboard-sanitized-write');
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details = {}) => {
    if (!ours(requestingOrigin || details.requestingUrl || '')) return false;
    if (permission === 'media') return details.mediaType === 'audio';
    return permission === 'clipboard-sanitized-write';
  });
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', event => event.preventDefault());

  function restore() {
    try {
      const b = JSON.parse(fs.readFileSync(boundsFile, 'utf8'));
      const width = Math.max(MIN.width, Math.round(b.width)), height = Math.max(MIN.height, Math.round(b.height));
      if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
      const at = Number.isFinite(b.x) && Number.isFinite(b.y) ? { x: Math.round(b.x), y: Math.round(b.y) } : null;
      // Only where a screen still is: a monitor unplugged since last time would hide the window.
      const visible = at && screen.getAllDisplays().some(({ workArea: a }) => at.x + 80 < a.x + a.width && at.x + width - 80 > a.x && at.y >= a.y - 8 && at.y + 40 < a.y + a.height);
      return { width, height, ...(visible ? at : {}), maximized: !!b.maximized };
    } catch { return null; }
  }
  function remember() {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds();
    try { fs.writeFileSync(boundsFile, JSON.stringify({ ...b, maximized: win.isMaximized() }), { mode: 0o600 }); } catch {}
  }

  // Cut, copy and paste where the page has text, as any app has.
  function contextMenu(contents, p, owner = win) {
    const items = [];
    for (const word of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: word, click: () => contents.replaceMisspelling(word) });
    if (p.misspelledWord) items.push({ label: 'Add to dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    if (p.isEditable) items.push({ role: 'cut', enabled: !!p.editFlags?.canCut }, { role: 'copy', enabled: !!p.editFlags?.canCopy }, { role: 'paste', enabled: !!p.editFlags?.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText?.trim()) items.push({ role: 'copy' });
    if (/^https:\/\//i.test(p.linkURL || '')) items.push(...(items.length ? [{ type: 'separator' }] : []), { label: 'Open link in browser', click: () => outside(p.linkURL) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: owner });
  }
  // What a page of BeeDazzle's may open: only its own pages load; web links go to the default browser.
  function guard(contents, owner) {
    contents.on('will-navigate', (event, to) => { if (!ours(to)) { event.preventDefault(); outside(to); } });
    contents.on('will-redirect', (event, to) => { if (!ours(to)) event.preventDefault(); });
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.setWindowOpenHandler(({ url: to }) => { outside(to); return { action: 'deny' }; });
    if (owner) contents.on('context-menu', (event, params) => contextMenu(contents, params, owner));
  }

  const overlayColors = () => nativeTheme.shouldUseDarkColors ? OVERLAY.dark : OVERLAY.light;
  nativeTheme.on('updated', () => { if (process.platform === 'win32' && win && !win.isDestroyed()) try { win.setTitleBarOverlay({ ...overlayColors(), height: OVERLAY.height }); } catch {} });
  // The page asks for this frame's top bar with ?frame=; a plain browser tab never gets it.
  const framed = url => { const u = new URL(url); u.searchParams.set('frame', process.platform === 'win32' ? 'windows' : 'linux'); return u.toString(); };
  function open() {
    try { onOpen(); } catch {}
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show(); win.focus();
      return;
    }
    const url = link();
    origin = new URL(url).origin;
    const saved = restore();
    // A NativeImage, not a path: from a path Electron left the X11 window without _NET_WM_ICON.
    const image = typeof icon === 'string' ? nativeImage.createFromPath(icon) : icon;
    win = new BrowserWindow({
      width: saved?.width ?? SIZE.width, height: saved?.height ?? SIZE.height, ...(saved?.x != null ? { x: saved.x, y: saved.y } : { center: true }),
      minWidth: MIN.width, minHeight: MIN.height, title: 'BeeDazzle', show: false, autoHideMenuBar: true,
      ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColors(), height: OVERLAY.height } } : { frame: false }),
      ...(image && !image.isEmpty() ? { icon: image } : {}),
      // The page's own background, so nothing flashes white before it paints.
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#18191b' : '#fafafa',
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, safeDialogs: true,
        // Windows checks spelling itself; on Linux Electron would download dictionaries from Google.
        spellcheck: process.platform === 'win32',
        devTools: process.env.BEEDAZZLE_DEVTOOLS === '1',
      },
    });
    if (saved?.maximized) win.maximize();
    const contents = win.webContents;
    guard(contents, win);
    // Zoom, the one browser shortcut worth keeping. Reload is left out: it would end the page's session.
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') { try { onInput(); } catch {} }
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
      const zoom = { '=': 0.5, '+': 0.5, '-': -0.5, '0': null }[input.key];
      if (zoom === undefined) return;
      event.preventDefault();
      contents.setZoomLevel(zoom === null ? 0 : Math.min(3, Math.max(-3, contents.getZoomLevel() + zoom)));
    });
    win.once('ready-to-show', () => { win?.show(); win?.focus(); if (working) win?.setProgressBar(2, { mode: 'indeterminate' }); });
    win.on('focus', () => { if (process.platform === 'win32') win?.flashFrame(false); });
    // Shown anyway if the page is slow, so a click on the app icon never seems to do nothing.
    const fallback = setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);
    win.on('close', remember);
    win.on('closed', () => { clearTimeout(fallback); win = null; });
    win.loadURL(framed(url)).catch(() => {});
  }

  if (withTray) {
    try {
      const image = typeof trayIcon === 'string' ? nativeImage.createFromPath(trayIcon) : trayIcon;
      tray = new Tray(process.platform === 'win32' || !image || image.isEmpty() ? (image || trayIcon) : image.resize({ width: 32, height: 32, quality: 'best' }));
      tray.setToolTip('BeeDazzle');
      trayMenu();
      tray.on('click', () => open());
    } catch { tray = null; } // no tray on this desktop: the app menu entry opens the window again
  }

  // The tray's menu. With the floating bee: show or hide it, and change, or undo in, the app last in front
  // (sidebee.mjs says which).
  function trayMenu() {
    if (!tray) return;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open BeeDazzle', click: () => open() },
      ...(update && updateTray ? [{ type: 'separator' }, { label: `Update to ${updateTray}`, click: () => update.install() }] : []),
      ...(bee && beeTray?.available ? [{ type: 'separator' },
        { label: 'Show the bee', type: 'checkbox', checked: beeTray.on !== false, click: item => bee.show(item.checked) },
        { label: 'Change the current app…', enabled: beeTray.on !== false, click: () => bee.change() },
        { label: 'Undo in the current app', enabled: !!beeTray.app, click: () => bee.undo() }] : []),
      { type: 'separator' },
      { label: 'Quit BeeDazzle', click: () => quit() },
    ]));
  }

  // Work in progress shows on the taskbar button; an answer that lands while BeeDazzle is in the
  // background comes as a notification (and, on Windows, a flashing taskbar button).
  let working = false;
  function activity({ busy, done }) {
    if (typeof busy === 'boolean') {
      working = busy;
      if (win && !win.isDestroyed()) win.setProgressBar(busy ? 2 : -1, { mode: busy ? 'indeterminate' : 'none' });
      tray?.setToolTip(busy ? 'BeeDazzle is working…' : 'BeeDazzle');
    }
    if (!done) return;
    const away = !win || win.isDestroyed() || !win.isVisible() || !win.isFocused();
    if (!away) return;
    if (win && !win.isDestroyed() && process.platform === 'win32') win.flashFrame(true);
    if (!Notification.isSupported()) return;
    const first = String(done.text).split('\n').find(l => l.trim()) || '';
    const note = new Notification({ title: done.error ? `${done.name}: it didn’t work` : `${done.name}: done`, body: first.length > 180 ? first.slice(0, 177) + '…' : first, ...(icon ? { icon } : {}), silent: false });
    note.on('click', () => open());
    note.show();
  }

  // The page's own minimise, maximise and close (Linux); close hides it as the system button would.
  function control(op) {
    if (!win || win.isDestroyed()) return;
    if (op === 'minimize') win.minimize();
    else if (op === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (op === 'close') win.close();
  }
  return {
    open,
    activity,
    control,
    guard,
    isFocused: () => !!win && !win.isDestroyed() && win.isFocused(),
    isOpen: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
    // The tray's "Update to …", while an update is waiting to be installed.
    setUpdate(state) { const next = state?.status === 'available' && state.installable && state.latest ? state.latest : null; if (next !== updateTray) { updateTray = next; trayMenu(); } },
    // The floating bee's tray items: { on, available, app, name } (app: the app they act on, or none yet).
    setBee(state) { const next = state ? { on: state.on !== false, available: state.available === true, app: state.app || null } : null; if (JSON.stringify(next) !== JSON.stringify(beeTray)) { beeTray = next; trayMenu(); } },
    close() {
      remember();
      try { tray?.destroy(); } catch {}
      tray = null;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
