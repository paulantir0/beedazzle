// A small X11 client: what the floating bee needs to know the window in front and to stay on top, and
// what its tests need to stand in for a window manager. No dependency and no helper process: it speaks the core protocol
// over the display's socket, signed in with the session's MIT-MAGIC-COOKIE-1. Why not xprop/xwininfo
// (x11-utils): xprop can watch _NET_ACTIVE_WINDOW but not a window moving (that is a ConfigureNotify
// event, not a property), so following a window would mean starting xwininfo four times a second for
// as long as BeeDazzle runs. Here moves and focus changes arrive as events, and nothing runs while
// nothing changes.
import net from 'node:net';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Core protocol numbers (X Window System Protocol, X11R7).
const OP = { CreateWindow: 1, ChangeWindowAttributes: 2, GetWindowAttributes: 3, DestroyWindow: 4, MapWindow: 8, ConfigureWindow: 12, GetGeometry: 14, QueryTree: 15, InternAtom: 16, ChangeProperty: 18, GetProperty: 20, GetSelectionOwner: 23, TranslateCoordinates: 40, GetInputFocus: 43, QueryExtension: 98 };
export const EVENT = { DestroyNotify: 17, UnmapNotify: 18, MapNotify: 19, ReparentNotify: 21, ConfigureNotify: 22, PropertyNotify: 28 };
export const MASK = { StructureNotify: 1 << 17, SubstructureNotify: 1 << 19, PropertyChange: 1 << 22 };
export const ATOM = { ATOM: 4, CARDINAL: 6, STRING: 31, WINDOW: 33, WM_NAME: 39, WM_TRANSIENT_FOR: 68 };
const pad = n => (4 - (n % 4)) % 4;

// DISPLAY: [host]:number[.screen]. An empty host (or "unix") is the local socket.
export function parseDisplay(display) {
  const m = /^([^:/]*):(\d+)(?:\.(\d+))?$/.exec(String(display || ''));
  if (!m) return null;
  return { host: m[1] === 'unix' ? '' : m[1], number: m[2], screen: Number(m[3] || 0) };
}

// ~/.Xauthority: records of family, address, display number, auth name and data, each a big-endian
// length and bytes.
export function parseXauthority(buf) {
  const out = [];
  let at = 0;
  const field = () => { const n = buf.readUInt16BE(at); const v = buf.subarray(at + 2, at + 2 + n); at += 2 + n; if (at > buf.length) throw new Error('short'); return v; };
  try {
    while (at + 2 <= buf.length) {
      const family = buf.readUInt16BE(at); at += 2;
      const address = field().toString('latin1'), number = field().toString('latin1'), name = field().toString('latin1'), data = Buffer.from(field());
      out.push({ family, address, number, name, data });
    }
  } catch {}
  return out;
}
// The cookie for this display: a local entry for this host (family 256) or a wildcard (65535).
export function pickCookie(entries, { number, hostname, host = '' }) {
  return entries.find(e => e.name === 'MIT-MAGIC-COOKIE-1' && (e.number === number || e.number === '')
    && (e.family === 65535 || (!host && e.family === 256 && e.address === hostname) || (host && e.address === host))) || null;
}

function setupRequest(cookie) {
  const name = cookie ? Buffer.from(cookie.name, 'latin1') : Buffer.alloc(0), data = cookie ? cookie.data : Buffer.alloc(0);
  const head = Buffer.alloc(12);
  head.write('l', 0, 'latin1'); head.writeUInt16LE(11, 2); head.writeUInt16LE(0, 4); head.writeUInt16LE(name.length, 6); head.writeUInt16LE(data.length, 8);
  return Buffer.concat([head, name, Buffer.alloc(pad(name.length)), data, Buffer.alloc(pad(data.length))]);
}
// The parts of the setup reply BeeDazzle uses: ids for windows it creates (tests) and each screen's root.
export function parseSetup(buf) {
  const vendor = buf.readUInt16LE(24), screens = buf[28], formats = buf[29];
  let at = 40 + vendor + pad(vendor) + formats * 8;
  const roots = [];
  for (let i = 0; i < screens; i++) {
    const s = { root: buf.readUInt32LE(at), visual: buf.readUInt32LE(at + 32), depth: buf[at + 38], width: buf.readUInt16LE(at + 20), height: buf.readUInt16LE(at + 22) };
    const depths = buf[at + 39];
    at += 40;
    for (let d = 0; d < depths; d++) at += 8 + buf.readUInt16LE(at + 2) * 24;
    roots.push(s);
  }
  return { base: buf.readUInt32LE(12), mask: buf.readUInt32LE(16), roots };
}

export class X11 {
  constructor(socket, setup, screen = 0) {
    this.socket = socket; this.setup = setup; this.screen = setup.roots[screen] || setup.roots[0];
    this.root = this.screen.root;
    this.seq = 0; this.pending = new Map(); this.atoms = new Map(); this.names = new Map(); this.ids = 0;
    this.buffer = Buffer.alloc(0); this.closed = false;
    this.onEvent = () => {}; this.onClose = () => {};
    socket.on('data', chunk => this.read(chunk));
    const end = () => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error('The X connection closed.'));
      this.pending.clear();
      this.onClose();
    };
    socket.on('close', end); socket.on('error', end);
  }
  read(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 32) {
      const kind = this.buffer[0], seq = this.buffer.readUInt16LE(2);
      const size = kind === 1 ? 32 + this.buffer.readUInt32LE(4) * 4 : 32;
      if (this.buffer.length < size) return;
      const message = this.buffer.subarray(0, size);
      this.buffer = this.buffer.subarray(size);
      if (kind === 1 || kind === 0) {
        const p = this.pending.get(seq);
        if (!p) continue; // an error for a request that wanted no reply (a window that went away)
        this.pending.delete(seq);
        if (kind === 1) p.resolve(Buffer.from(message));
        else p.reject(Object.assign(new Error(`X error ${message[1]} (request ${message[10]})`), { code: message[1] }));
      } else {
        try { this.onEvent(decodeEvent(message)); } catch {}
      }
    }
  }
  // One request: its opcode, the byte after it, and the rest. Answers the reply when `reply` is set.
  request(opcode, data, body = Buffer.alloc(0), reply = false) {
    if (this.closed) return Promise.reject(new Error('The X connection closed.'));
    const length = (4 + body.length + pad(body.length)) / 4;
    const head = Buffer.alloc(4); head[0] = opcode; head[1] = data; head.writeUInt16LE(length, 2);
    this.seq = (this.seq + 1) & 0xffff;
    const seq = this.seq;
    this.socket.write(Buffer.concat([head, body, Buffer.alloc(pad(body.length))]));
    if (!reply) return Promise.resolve();
    return new Promise((resolve, reject) => this.pending.set(seq, { resolve, reject }));
  }
  atom(name) {
    if (!this.atoms.has(name)) {
      const bytes = Buffer.from(name, 'latin1'), body = Buffer.alloc(4); body.writeUInt16LE(bytes.length, 0);
      this.atoms.set(name, this.request(OP.InternAtom, 0, Buffer.concat([body, bytes]), true).then(r => { const a = r.readUInt32LE(8); this.names.set(a, name); return a; }));
    }
    return this.atoms.get(name);
  }
  async atomsOf(names) { const out = {}; for (const n of names) out[n] = await this.atom(n); return out; }
  // A property's type, format and bytes, or null when the window doesn't have it.
  async property(window, property, { type = 0, length = 4096 } = {}) {
    const body = Buffer.alloc(20);
    body.writeUInt32LE(window, 0); body.writeUInt32LE(property, 4); body.writeUInt32LE(type, 8); body.writeUInt32LE(0, 12); body.writeUInt32LE(length, 16);
    const r = await this.request(OP.GetProperty, 0, body, true);
    const format = r[1], kind = r.readUInt32LE(8), count = r.readUInt32LE(16);
    if (!kind) return null;
    return { type: kind, format, value: r.subarray(32, 32 + count * (format / 8)) };
  }
  async cardinals(window, property) {
    const p = await this.property(window, property);
    if (!p || p.format !== 32) return [];
    const out = [];
    for (let i = 0; i + 4 <= p.value.length; i += 4) out.push(p.value.readUInt32LE(i));
    return out;
  }
  async text(window, property) { const p = await this.property(window, property, { length: 256 }); return p && p.format === 8 ? p.value.toString('utf8') : ''; }
  async geometry(drawable) {
    const body = Buffer.alloc(4); body.writeUInt32LE(drawable, 0);
    const r = await this.request(OP.GetGeometry, 0, body, true);
    return { root: r.readUInt32LE(8), x: r.readInt16LE(12), y: r.readInt16LE(14), width: r.readUInt16LE(16), height: r.readUInt16LE(18), border: r.readUInt16LE(20) };
  }
  async translate(src, dst, x = 0, y = 0) {
    const body = Buffer.alloc(12); body.writeUInt32LE(src, 0); body.writeUInt32LE(dst, 4); body.writeInt16LE(x, 8); body.writeInt16LE(y, 10);
    const r = await this.request(OP.TranslateCoordinates, 0, body, true);
    return { x: r.readInt16LE(12), y: r.readInt16LE(14), child: r.readUInt32LE(8) };
  }
  async tree(window) {
    const body = Buffer.alloc(4); body.writeUInt32LE(window, 0);
    const r = await this.request(OP.QueryTree, 0, body, true);
    const n = r.readUInt16LE(16), children = [];
    for (let i = 0; i < n; i++) children.push(r.readUInt32LE(32 + i * 4));
    return { root: r.readUInt32LE(8), parent: r.readUInt32LE(12), children };
  }
  async selectionOwner(selection) {
    const body = Buffer.alloc(4); body.writeUInt32LE(selection, 0);
    return (await this.request(OP.GetSelectionOwner, 0, body, true)).readUInt32LE(8);
  }
  // The process behind a window, as the X server sees its socket (X-Resource 1.2): unlike _NET_WM_PID,
  // which an app sets itself, this is the real pid, also for an app in a flatpak's own pid namespace.
  // 0 when the extension is missing or the client isn't local.
  async clientPid(window) {
    const major = await this.extension('X-Resource');
    if (!major) return 0;
    const body = Buffer.alloc(12); body.writeUInt32LE(1, 0); body.writeUInt32LE(window, 4); body.writeUInt32LE(2, 8); // one spec: this client's pid
    try {
      const r = await this.request(major, 4, body, true);
      if (!r.readUInt32LE(8)) return 0;
      const mask = r.readUInt32LE(36), length = r.readUInt32LE(40);
      const pid = mask === 2 && length === 4 ? r.readInt32LE(44) : 0;
      return pid > 0 ? pid : 0;
    } catch { return 0; }
  }
  // An extension's major opcode, or 0 when the server doesn't have it.
  extension(name) {
    this.extensions ??= new Map();
    if (!this.extensions.has(name)) {
      const bytes = Buffer.from(name, 'latin1'), head = Buffer.alloc(4); head.writeUInt16LE(bytes.length, 0);
      this.extensions.set(name, this.request(OP.QueryExtension, 0, Buffer.concat([head, bytes]), true).then(r => r[8] ? r[9] : 0, () => 0));
    }
    return this.extensions.get(name);
  }
  // Whether a window is on screen (mapped and its parents too), and whether the window manager leaves it alone.
  async attributes(window) {
    const body = Buffer.alloc(4); body.writeUInt32LE(window, 0);
    const r = await this.request(OP.GetWindowAttributes, 0, body, true);
    return { viewable: r[26] === 2, override: r[27] === 1 };
  }
  // Which events this connection gets for a window (only its own selection: other clients keep theirs).
  selectInput(window, mask) {
    const body = Buffer.alloc(12); body.writeUInt32LE(window, 0); body.writeUInt32LE(0x800, 4); body.writeUInt32LE(mask >>> 0, 8);
    return this.request(OP.ChangeWindowAttributes, 0, body);
  }
  // A round trip: every request sent before it has been handled.
  async sync() { await this.request(OP.GetInputFocus, 0, Buffer.alloc(0), true); }

  // ---- what tests use to stand in for an app and a window manager ----
  newId() { const id = this.setup.base | (++this.ids & this.setup.mask); return id >>> 0; }
  createWindow({ parent = this.root, x = 0, y = 0, width = 100, height = 100, background = 0xffffff, override = false } = {}) {
    const id = this.newId(), body = Buffer.alloc(36);
    body.writeUInt32LE(id, 0); body.writeUInt32LE(parent, 4); body.writeInt16LE(x, 8); body.writeInt16LE(y, 10);
    body.writeUInt16LE(width, 12); body.writeUInt16LE(height, 14); body.writeUInt16LE(0, 16); body.writeUInt16LE(1, 18); body.writeUInt32LE(0, 20);
    body.writeUInt32LE(0x2 | 0x200, 24); body.writeUInt32LE(background, 28); body.writeUInt32LE(override ? 1 : 0, 32);
    this.request(OP.CreateWindow, 0, body);
    return id;
  }
  changeProperty(window, property, type, format, data) {
    const bytes = Buffer.isBuffer(data) ? data : (() => { const b = Buffer.alloc(data.length * 4); data.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; })();
    const body = Buffer.alloc(20);
    body.writeUInt32LE(window, 0); body.writeUInt32LE(property, 4); body.writeUInt32LE(type, 8); body[12] = format; body.writeUInt32LE(bytes.length / (format / 8), 16);
    return this.request(OP.ChangeProperty, 0, Buffer.concat([body, bytes]));
  }
  map(window) { const b = Buffer.alloc(4); b.writeUInt32LE(window, 0); return this.request(OP.MapWindow, 0, b); }
  // To the top of the stack. An override-redirect window (the floating bee) goes there at once; a
  // managed one asks its window manager.
  raise(window) { const b = Buffer.alloc(12); b.writeUInt32LE(window, 0); b.writeUInt16LE(0x40, 4); b.writeUInt32LE(0, 8); return this.request(OP.ConfigureWindow, 0, b); }
  destroy(window) { const b = Buffer.alloc(4); b.writeUInt32LE(window, 0); return this.request(OP.DestroyWindow, 0, b); }
  configure(window, { x, y, width, height }) {
    const values = [], bits = [[x, 1], [y, 2], [width, 4], [height, 8]].filter(([v]) => v != null);
    let mask = 0;
    for (const [v, bit] of bits) { mask |= bit; values.push(v); }
    const body = Buffer.alloc(8 + values.length * 4);
    body.writeUInt32LE(window, 0); body.writeUInt16LE(mask, 4);
    values.forEach((v, i) => body.writeInt32LE(v, 8 + i * 4));
    return this.request(OP.ConfigureWindow, 0, body);
  }
  // Real pointer input through the XTEST extension (tests only): a click at a point on the screen, its
  // press and its release on their own, and the pointer moved (with a button held: a drag).
  async input(type, detail, x = 0, y = 0) {
    const major = await this.extension('XTEST');
    if (!major) throw new Error('The X server has no XTEST extension.');
    const b = Buffer.alloc(32); b[0] = type; b[1] = detail; b.writeUInt32LE(this.root, 8); b.writeInt16LE(x, 20); b.writeInt16LE(y, 22);
    await this.request(major, 2, b);
  }
  async press(x, y, button = 1) { await this.input(6, 0, x, y); await this.input(4, button); await this.sync(); }
  async release(button = 1) { await this.input(5, button); await this.sync(); }
  async pointer(x, y) { await this.input(6, 0, x, y); await this.sync(); }
  async click(x, y, button = 1) { await this.press(x, y, button); await this.release(button); }
  close() { this.closed = true; try { this.socket.destroy(); } catch {} }
}

function decodeEvent(m) {
  const type = m[0] & 0x7f;
  if (type === EVENT.PropertyNotify) return { type, window: m.readUInt32LE(4), atom: m.readUInt32LE(8), deleted: m[16] === 1 };
  if (type === EVENT.ConfigureNotify) return { type, event: m.readUInt32LE(4), window: m.readUInt32LE(8), above: m.readUInt32LE(12), x: m.readInt16LE(16), y: m.readInt16LE(18), width: m.readUInt16LE(20), height: m.readUInt16LE(22), override: m[26] === 1 };
  if (type === EVENT.MapNotify) return { type, event: m.readUInt32LE(4), window: m.readUInt32LE(8), override: m[12] === 1 };
  if (type === EVENT.DestroyNotify || type === EVENT.UnmapNotify) return { type, event: m.readUInt32LE(4), window: m.readUInt32LE(8) };
  if (type === EVENT.ReparentNotify) return { type, event: m.readUInt32LE(4), window: m.readUInt32LE(8), parent: m.readUInt32LE(12) };
  return { type };
}

// Opens DISPLAY and signs in. Throws a plain message when there is no X server to talk to.
export async function connectX11({ display, env = process.env, home = os.homedir(), readFile = fsp.readFile, hostname = os.hostname(), timeout = 4000, connect = net.createConnection } = {}) {
  const d = parseDisplay(display ?? env.DISPLAY);
  if (!d) throw new Error('No X display (DISPLAY is not set).');
  let cookie = null;
  try { cookie = pickCookie(parseXauthority(await readFile(env.XAUTHORITY || path.join(home, '.Xauthority'))), { number: d.number, hostname, host: d.host }); } catch {}
  const open = target => new Promise((resolve, reject) => {
    const socket = connect(target);
    const fail = e => { socket.destroy(); reject(e); };
    const timer = setTimeout(() => fail(new Error('The X server did not answer.')), timeout);
    socket.once('error', e => { clearTimeout(timer); reject(e); });
    socket.once('connect', () => {
      socket.write(setupRequest(cookie));
      let buf = Buffer.alloc(0);
      const onData = chunk => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length < 8) return;
        const size = 8 + buf.readUInt16LE(6) * 4;
        if (buf.length < size) return;
        socket.off('data', onData); clearTimeout(timer);
        if (buf[0] !== 1) return fail(new Error(`The X server refused the connection: ${buf.subarray(8, 8 + buf[1]).toString('latin1') || 'authentication required'}`));
        socket.removeAllListeners('error');
        const rest = buf.subarray(size);
        const x = new X11(socket, parseSetup(buf.subarray(0, size)), d.screen);
        if (rest.length) x.read(rest);
        resolve(x);
      };
      socket.on('data', onData);
    });
  });
  if (d.host) return open({ host: d.host, port: 6000 + Number(d.number) });
  return open({ path: `/tmp/.X11-unix/X${d.number}` }).catch(() => open({ path: `\0/tmp/.X11-unix/X${d.number}` }));
}

// Whether a compositor runs on this display (it owns _NET_WM_CM_S<screen>): only then are see-through
// windows see-through, rather than black where they are clear.
export async function compositing(options = {}) {
  const x = await connectX11(options);
  try { return !!await x.selectionOwner(await x.atom(`_NET_WM_CM_S${parseDisplay(options.display ?? (options.env || process.env).DISPLAY)?.screen || 0}`)); }
  finally { x.close(); }
}

// Keeps some windows (the floating bee and its box) above every other app's: when a normal window is
// mapped or restacked over one of them, they go back on top. Menus and tooltips (override-redirect) are left
// above them. ours() lists the windows, in the order to raise them (the last ends on top).
export async function keepOnTop(x, ours) {
  let timer = null;
  const lift = () => { timer = null; for (const w of ours()) x.raise(w).catch(() => {}); };
  x.onEvent = e => {
    const mine = ours();
    if (!mine.length || mine.includes(e.window) || e.override) return;
    const covered = (e.type === EVENT.ConfigureNotify && e.event === x.root && mine.includes(e.above)) || (e.type === EVENT.MapNotify && e.event === x.root);
    if (covered && !timer) timer = setTimeout(lift, 30);
  };
  await x.selectInput(x.root, MASK.SubstructureNotify);
  return () => { clearTimeout(timer); x.onEvent = () => {}; };
}

// ---- following the window in front (PLATFORMS.md, "The foreground") ----
const SYSTEM_TYPES = ['DESKTOP', 'DOCK', 'TOOLBAR', 'MENU', 'UTILITY', 'SPLASH', 'DROPDOWN_MENU', 'POPUP_MENU', 'TOOLTIP', 'NOTIFICATION', 'COMBO', 'DND'];
const NAMES = ['_NET_ACTIVE_WINDOW', '_NET_WM_PID', '_NET_FRAME_EXTENTS', '_GTK_FRAME_EXTENTS', '_NET_WM_STATE', '_NET_WM_STATE_FULLSCREEN', '_NET_WM_STATE_HIDDEN',
  '_NET_WM_WINDOW_TYPE', '_NET_WM_NAME', ...SYSTEM_TYPES.map(t => `_NET_WM_WINDOW_TYPE_${t}`)];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Calls onChange(target | null, why) with the window in front, then whenever it changes, moves,
// resizes, goes full screen or closes; at most one call per `frame` ms, and none when nothing changed.
// appOf(pid) → { app, name } | { self: true } | null says whose window it is. `docked`: on a Wayland
// desktop, where only XWayland's windows can be seen, anything else in front is reported as docked.
// moves: false leaves out moves and resizes (the floating bee only needs which app is in front).
export async function followForeground(x, { appOf, onChange, toDip = r => r, docked = false, moves = true, frame = 16, log = () => {} }) {
  const A = await x.atomsOf(NAMES);
  const system = new Set(SYSTEM_TYPES.map(t => A[`_NET_WM_WINDOW_TYPE_${t}`]));
  const watched = new Set([A._NET_WM_STATE, A._NET_FRAME_EXTENTS, A._GTK_FRAME_EXTENTS, A._NET_WM_WINDOW_TYPE]);
  let active = 0, target = 0, top = 0, last, timer = null, retry = null, running = false, again = false, stopped = false, quiet = false;
  // Whose window it is, kept while the same process is in front (a move asks again 60 times a second).
  let who = { pid: 0, value: null, at: 0 };
  const whose = async pid => {
    if (who.pid !== pid || (!who.value?.app && Date.now() - who.at > 3000)) who = { pid, value: await appOf(pid), at: Date.now() };
    return who.value;
  };
  const emit = (value, why) => {
    if (quiet) return;
    const next = [value, value ? '' : why];
    if (same(next, last)) return;
    last = next;
    try { onChange(value, why); } catch (e) { log(`floating bee: ${e.message}`); }
  };
  const nothing = why => docked ? emit({ app: null, name: '', pid: 0, window: '', title: '', bounds: null, fullscreen: false, minimized: false }, 'docked') : emit(null, why);
  // The window's top-level ancestor (the window manager's frame, or itself): it is what moves.
  async function topOf(window) {
    let w = window;
    for (let i = 0; i < 8; i++) { const t = await x.tree(w); if (!t.parent || t.parent === t.root) return w; w = t.parent; }
    return w;
  }
  async function look() {
    const id = (await x.cardinals(x.root, A._NET_ACTIVE_WINDOW))[0] || 0;
    if (id !== active) {
      if (target && target !== x.root) x.selectInput(target, 0).catch(() => {});
      active = id; target = 0; top = 0;
    }
    if (!id) return nothing('none');
    // A dialog stands for the window it belongs to, so the bee stays on the app's main window.
    let window = id;
    const parent = (await x.cardinals(id, ATOM.WM_TRANSIENT_FOR))[0];
    if (parent && parent !== x.root) window = parent;
    if (window !== target) {
      target = window;
      await x.selectInput(window, MASK.StructureNotify | MASK.PropertyChange);
      top = await topOf(window);
    }
    // Sent together: the replies come back in order, so this is one round trip, not eight.
    const [types, pids, states, at, size, frameExt, gtkExt, name] = await Promise.all([
      x.cardinals(window, A._NET_WM_WINDOW_TYPE), x.cardinals(window, A._NET_WM_PID), x.cardinals(window, A._NET_WM_STATE),
      x.translate(window, x.root, 0, 0), x.geometry(window), x.cardinals(window, A._NET_FRAME_EXTENTS), x.cardinals(window, A._GTK_FRAME_EXTENTS), x.text(window, A._NET_WM_NAME)]);
    if (types.some(t => system.has(t))) return emit(null, 'system');
    const pid = await x.clientPid(window) || pids[0] || (window !== id ? (await x.cardinals(id, A._NET_WM_PID))[0] : 0) || 0;
    if (!pid) return nothing('unknown');
    const owner = await whose(pid);
    if (owner?.self) return emit(null, 'self');
    if (!owner?.app) return nothing(owner?.refused ? 'refused' : 'unknown');
    const fullscreen = states.includes(A._NET_WM_STATE_FULLSCREEN);
    if (states.includes(A._NET_WM_STATE_HIDDEN)) return emit(null, 'minimized');
    // Borders the window manager draws around the window are part of what you see; the invisible
    // margin a client-side-decorated window keeps for its shadow is not.
    const [l = 0, r = 0, t = 0, b = 0] = frameExt, [gl = 0, gr = 0, gt = 0, gb = 0] = gtkExt;
    let rect = { x: at.x - l + gl, y: at.y - t + gt, width: Math.max(1, size.width + l + r - gl - gr), height: Math.max(1, size.height + t + b - gt - gb) };
    try { rect = toDip(rect) || rect; } catch {}
    const title = (name || await x.text(window, ATOM.WM_NAME)).slice(0, 200);
    emit({ app: owner.app, name: owner.name || '', pid, window: '0x' + window.toString(16), title,
      bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }, fullscreen, minimized: false }, fullscreen ? 'fullscreen' : 'focus');
  }
  function gone() {
    if (stopped) return;
    stopped = true; clearTimeout(timer); clearTimeout(retry);
    log('floating bee: the X server went away; the bee no longer knows which app is in front.');
    emit(null, 'unavailable');
  }
  async function run() {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        // A window that closed while it was being read: look again once the window manager has caught up.
        try { await look(); }
        catch (e) {
          if (x.closed) throw e;
          // BadWindow: the active window is gone and the window manager hasn't named another yet (or a
          // restarted app's window will get the same id: X servers reuse a client's ids). Look again soon.
          if (e.code === 3) nothing('none');
          active = 0; target = 0; clearTimeout(retry); retry = setTimeout(soon, e.code === 3 ? 500 : 250);
        }
      } while (again && !stopped);
    } catch { gone(); } finally { running = false; }
  }
  const soon = () => { if (stopped || timer) return; timer = setTimeout(() => { timer = null; run(); }, frame); };
  x.onEvent = e => {
    if (e.type === EVENT.PropertyNotify) { if ((e.window === x.root && e.atom === A._NET_ACTIVE_WINDOW) || (e.window === target && watched.has(e.atom))) soon(); }
    else if (e.type === EVENT.ConfigureNotify) { if (moves && target && (e.window === top || e.window === target)) soon(); }
    else if (e.type === EVENT.ReparentNotify) { if (e.window === target) { top = 0; target = 0; soon(); } }
    else if (e.type === EVENT.DestroyNotify || e.type === EVENT.UnmapNotify) { if (e.window === target || e.window === top || e.window === active) { target = 0; soon(); } }
  };
  x.onClose = gone;
  await x.selectInput(x.root, MASK.PropertyChange | MASK.SubstructureNotify);
  await run();
  return () => { stopped = true; quiet = true; clearTimeout(timer); clearTimeout(retry); x.onEvent = () => {}; x.onClose = () => {}; x.close(); };
}
