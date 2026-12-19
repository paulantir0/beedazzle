import net from 'node:net';
import { appFeatureKey, recordRoomBytes } from './featured-files.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Script } from 'node:vm';
import { procOwnsListener } from './listeners.mjs';
import { windowsOwnsListener } from './listeners-windows.mjs';

const exec = promisify(execFile);
export const APPS = ['notion', 'discord'];

// Also embedded in the isolated renderer world: a navigation must not turn an
// app-scoped request into a request against an OAuth provider or external link.
export function allowedAppURL(app, value) {
  try {
    const u = new URL(value);
    const pathname = decodeURIComponent(u.pathname);
    if (u.username || u.password || /^\/(login|signin|signup|register|oauth2?|api|auth|sso|reset-password)(\/|$)/i.test(pathname)) return false;
    if (app && typeof app === 'object') {
      if (u.protocol === 'file:') {
        if (u.hostname || !app.resources || pathname.split('/').some(p => p === '..')) return false;
        // Windows resources (/C:/…/resources/): paths are case-insensitive, and a decoded
        // backslash would be a separator the check above cannot see.
        if (/^\/[A-Za-z]:\//.test(app.resources)) return !pathname.includes('\\') && pathname.toLowerCase().startsWith(app.resources.toLowerCase());
        return pathname.startsWith(app.resources);
      }
      if (['javascript:', 'data:', 'about:', 'devtools:', 'chrome:', 'chrome-extension:'].includes(u.protocol)) return false;
      const origin = u.origin !== 'null' ? u.origin : u.protocol + '//' + u.host;
      return Array.isArray(app.origins) && app.origins.includes(origin);
    }
    const domains = app === 'notion' ? ['notion.so', 'notion.site', 'notion.com'] : app === 'discord' ? ['discord.com', 'discordapp.com'] : [];
    if (!(u.protocol === 'https:' || app === 'notion' && u.protocol === 'notion:')) return false;
    if (!domains.some(d => u.hostname === d || u.hostname.endsWith('.' + d))) return false;
    return !/^\/(login|signup|register|oauth2?|api|auth|reset-password)(\/|$)/i.test(u.pathname);
  } catch { return false; }
}

// An absolute, normalized install location reported by the Linux/Windows adapter, as path
// segments (Windows: drive first, e.g. ['C:', 'Program Files', 'App']), or null. Windows
// network shares, rootless paths, alternate data streams and '.'/'..' segments are refused.
export function installLocation(value, platform) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return null;
  let parts;
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(value)) return null;
    parts = [value.slice(0, 2).toUpperCase(), ...value.slice(3).split(/[\\/]+/).filter(Boolean)];
    if (parts.slice(1).some(p => /[<>:"|?*]/.test(p) || /[. ]$/.test(p))) return null;
  } else if (platform === 'linux') {
    if (!value.startsWith('/')) return null;
    parts = value.split('/').filter(Boolean);
    if (!parts.length) return null;
  } else return null;
  return parts.some(p => p === '.' || p === '..') ? null : parts;
}

// The file: prefix a renderer may load. mac:<bundleID> keeps its bundle rule. app:<slug> on
// Linux/Windows uses the adapter's optional `resources` folder (a folder named "resources",
// as Electron apps ship it) as a URL path prefix ('/C:/…/resources/' on Windows); without
// one, file: pages are out of scope.
export function rendererResources(installPath, resources, platform = 'darwin') {
  if (platform === 'darwin') {
    if (resources === undefined) resources = installPath + '/Contents/Resources/';
    if (typeof installPath !== 'string' || !installPath.startsWith('/') || !installPath.endsWith('.app') || installPath.split('/').includes('..')) throw new Error('Invalid installed bundle path.');
    if (typeof resources !== 'string' || !resources.startsWith('/') || !/\.(app|bundle)\/Contents\/Resources\/$/.test(resources) || resources.split('/').includes('..')) throw new Error('Invalid renderer resource path.');
    return resources;
  }
  if (!installLocation(installPath, platform)) throw new Error('Invalid installed app path.');
  if (resources === undefined || resources === null || resources === '') return null;
  const parts = installLocation(resources, platform);
  if (!parts || !/^resources$/i.test(parts.at(-1))) throw new Error('Invalid renderer resource path.');
  return '/' + parts.join('/') + '/';
}

// Only the owning app's verified renderer endpoint can provide these URLs.
// Agents cannot submit or widen the scope. Reconnection reuses it by default.
// `platform` selects the path rules: 'darwin' for mac: bundles, 'linux'/'win32' for app: ids.
export function captureRendererScope(bundlePath, targets, resources, platform = 'darwin') {
  const scope = { resources: rendererResources(bundlePath, resources, platform), origins: [] };
  for (const target of targets) {
    if (target.type !== 'page') continue;
    try {
      const u = new URL(target.url);
      if (u.protocol === 'file:') continue;
      if (u.username || u.password || /^\/(login|signin|signup|register|oauth2?|api|auth|sso|reset-password)(\/|$)/i.test(decodeURIComponent(u.pathname))) continue;
      if (['https:'].includes(u.protocol) || u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !['http:', 'https:', 'javascript:', 'data:', 'about:', 'devtools:', 'chrome:', 'chrome-extension:', 'blob:', 'ftp:'].includes(u.protocol) && u.host) {
        const origin = u.origin !== 'null' ? u.origin : u.protocol + '//' + u.host;
        if (!scope.origins.includes(origin)) scope.origins.push(origin);
      }
    } catch {}
  }
  if (scope.origins.length > 8 || !targets.some(t => t.type === 'page' && allowedAppURL(scope, t.url))) throw new Error('Open the app’s main workspace, finish signing in, then reconnect its frontend engine.');
  return scope;
}

export function pageSocket(value, port) {
  const u = new URL(value);
  if (u.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || Number(u.port) !== port || u.username || u.password || !/^\/devtools\/page\/[\w-]+$/.test(u.pathname) || u.search || u.hash) throw new Error('The app returned an unexpected debugging endpoint.');
  u.hostname = '127.0.0.1'; return u.href;
}

export async function freePort() {
  const listener = net.createServer();
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => { const port = listener.address().port; listener.close(e => e ? reject(e) : resolve(port)); });
  });
}

// Whether nothing on this computer listens on 127.0.0.1:`port` right now.
export function portFree(port) {
  return new Promise(resolve => {
    const listener = net.createServer();
    listener.once('error', () => resolve(false));
    listener.listen(port, '127.0.0.1', () => listener.close(() => resolve(true)));
  });
}

export function verifyListener(output, pid, port) {
  const lines = output.trim().split('\n');
  if (!lines.includes(`p${pid}`)) return false;
  const addresses = lines.filter(l => l.startsWith('n')).map(l => l.slice(1));
  return addresses.length > 0 && addresses.every(a => a === `127.0.0.1:${port}` || a === `[::1]:${port}`);
}

export async function ownsListener(pid, port, platform = process.platform) {
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  if (platform === 'linux') return procOwnsListener(pid, port);
  if (platform === 'win32') return windowsOwnsListener(pid, port);
  try {
    const { stdout } = await exec('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-iTCP:' + port, '-sTCP:LISTEN', '-FpFn'], { timeout: 2500, maxBuffer: 20000 });
    return verifyListener(stdout, pid, port);
  } catch { return false; }
}

export class CDP {
  constructor(socket, timeout = 12000) {
    this.socket = socket; this.timeout = timeout; this.next = 0; this.pending = new Map(); this.handlers = new Map(); this.closed = false;
    socket.addEventListener('message', event => {
      let message; try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.id) {
        const p = this.pending.get(message.id); if (!p) return;
        clearTimeout(p.timer); this.pending.delete(message.id);
        if (message.error) p.reject(new Error(message.error.message)); else p.resolve(message.result || {});
      } else for (const fn of this.handlers.get(message.method) || []) fn(message.params || {});
    });
    socket.addEventListener('close', () => this.fail(new Error('The app window closed.')));
    socket.addEventListener('error', () => this.fail(new Error('Lost the connection to the app.')));
  }
  static async connect(url, Socket = WebSocket) {
    const socket = new Socket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new Error('The app connection timed out.')); }, 4000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Could not connect to the app window.')); }, { once: true });
    });
    return new CDP(socket);
  }
  on(name, fn) { const listeners = this.handlers.get(name) || []; listeners.push(fn); this.handlers.set(name, listeners); }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('The app connection is closed.'));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out.`)); }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  fail(error) { this.closed = true; for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); }
  close() { this.fail(new Error('App disconnected.')); this.socket.close(); }
}

const guard = app => `(${allowedAppURL.toString()})(${JSON.stringify(app)},location.href)`;
function application(mods) {
  // Compile reconstruction as a function literal through CDP, not eval() in the
  // website. This works with an app's CSP without turning its CSP off.
  const scripts = mods.filter(m => m.enabled !== false && m.js?.trim()).map(m => `scripts[${JSON.stringify(m.id)}]=async function(onCleanup,storage){\n${m.js}\n};`).join('\n');
  const source = `const scripts=Object.create(null);${scripts}\nreturn await globalThis.BeeDazzleHarness.invoke('apply_mods',${JSON.stringify({ mods })},scripts);`;
  new Script(`(async()=>{${source}})()`); return source;
}
export function bootSource(app, runtime, mods) {
  const apply = application(mods);
  return `if(window===window.top && ${guard(app)}) { ${runtime}\nconst restore=async()=>{try { ${apply} } catch(e) {globalThis.BeeDazzleRestoreError=String(e.message||e);} }; if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',restore,{once:true}); else void restore(); }`;
}

export class Renderer {
  constructor(cdp, app, runtime, mode = 'isolated') {
    this.cdp = cdp; this.app = app; this.runtime = runtime; this.mode = mode; this.world = 'BeeDazzle'; this.context = null; this.script = null; this.signature = null;
    cdp.on('Runtime.executionContextsCleared', () => { this.context = this.sceneContext = null; });
    cdp.on('Runtime.executionContextDestroyed', e => { if (e.executionContextId === this.context) this.context = this.sceneContext = null; });
  }
  async contextID() {
    if (this.context !== null) return this.context;
    await this.cdp.send('Runtime.enable'); await this.cdp.send('Page.enable');
    const { frameTree } = await this.cdp.send('Page.getFrameTree');
    if (!allowedAppURL(this.app, frameTree.frame.url)) throw new Error('Finish signing in inside the app, then try again.');
    const executionContextId = this.mode === 'main' ? 0 : (await this.cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: this.world, grantUniveralAccess: false })).executionContextId;
    this.context = executionContextId;
    await this.evaluate(`if(!${guard(this.app)}) throw Error('This window left the selected app.'); ${this.runtime}`); return executionContextId;
  }
  async evaluate(expression) {
    const contextId = this.context !== null ? this.context : await this.contextID();
    const result = await this.cdp.send('Runtime.evaluate', { expression, ...(contextId ? { contextId } : {}), awaitPromise: true, returnByValue: true, timeout: 10000, allowUnsafeEvalBlockedByCSP: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'App script failed.');
    return result.result?.value;
  }
  // Only a matching, bundled change gets this fixed asset, once per isolated
  // Spotify document. The page never receives a filesystem or network bridge.
  async prepareRecordRoom(mods) {
    if (this.mode !== 'isolated' || !this.app?.origins?.includes('https://xpui.app.spotify.com')) return;
    const enabled = mods.some(m => m.enabled !== false && m.name === 'Record room' && appFeatureKey(m) === 'needle');
    if (!enabled && !this.sceneContext) return;
    const context = await this.contextID();
    if (enabled && this.sceneContext === context) return;
    if (!enabled) {
      if (this.sceneContext === context) await this.evaluate('delete globalThis.__bdRecordRoomSet');
      this.sceneContext = null;
      return;
    }
    const allowed = guard(this.app) + ' && location.origin === "https://xpui.app.spotify.com"';
    if (!await this.evaluate(allowed)) return;
    const sent = await this.evaluate(`(()=>{ if (!(${allowed})) return false; globalThis.__bdRecordRoomSet=${JSON.stringify(recordRoomBytes())}; return true; })()`);
    if (sent) this.sceneContext = context;
  }
  async invoke(name, input) {
    if (name === 'apply_mods') await this.prepareRecordRoom(input.mods);
    if (name === 'run_js') {
      const source = `(async()=>{if(!${guard(this.app)}) throw Error('This window left the selected app.'); ${input.code}\n})()`;
      new Script(source);
      const value = await this.evaluate(source);
      return { content: JSON.stringify({ result: value ?? null }) };
    }
    if (name === 'screenshot_app') return this.screenshot(input);
    if (name === 'act') return this.act(input);
    return this.evaluate(`(async()=>{if(!${guard(this.app)}) throw Error('This window left the selected app.'); ${name === 'apply_mods' ? application(input.mods) : `return await globalThis.BeeDazzleHarness.invoke(${JSON.stringify(name)},${JSON.stringify(input)});`} })()`);
  }
  async restore(mods) {
    const signature = JSON.stringify(mods);
    if (signature !== this.signature) {
      const source = bootSource(this.app, this.runtime, mods);
      // Add first so failure leaves the old startup script intact.
      const { identifier } = await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source, ...(this.mode === 'main' ? {} : { worldName: this.world }) });
      if (this.script) await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.script });
      this.script = identifier; this.signature = signature;
    }
    return this.invoke('apply_mods', { mods });
  }
  async focused() { return this.evaluate('document.hasFocus() && document.visibilityState === "visible"'); }
  async checkOrigin() { if (!await this.evaluate(guard(this.app))) throw new Error('This window left the selected app.'); }
  async screenshot(input) {
    await this.checkOrigin();
    const options = { format: 'png', captureBeyondViewport: !!input.full_page };
    if (input.full_page) {
      const metrics = await this.cdp.send('Page.getLayoutMetrics'); const size = metrics.cssContentSize || metrics.contentSize;
      if (size.width * size.height > 24_000_000 || size.height > 20000 || size.width > 8000) throw new Error('This document is too large for one screenshot. Capture the visible window instead.');
      options.clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
    }
    const { data } = await this.cdp.send('Page.captureScreenshot', options);
    await this.checkOrigin();
    return { content: [{ type: 'image', mimeType: 'image/png', data }] };
  }
  async act(input) {
    await this.checkOrigin();
    const { operation } = input;
    if (['click', 'type'].includes(operation) && !input.selector) throw new Error('Provide a unique selector.');
    if (operation === 'type' && typeof input.text !== 'string') throw new Error('Provide text to type.');
    if (operation === 'press' && !input.key) throw new Error('Provide a key, such as Enter, Escape, or Meta+a.');
    let point = { x: 100, y: 100 };
    if (input.selector) {
      point = await this.evaluate(`(()=>{if(!${guard(this.app)}) throw Error('This window left the selected app.'); const nodes=document.querySelectorAll(${JSON.stringify(input.selector)});if(nodes.length!==1)throw Error('Selector must match exactly one element.');const el=nodes[0];el.scrollIntoView({block:'center',inline:'center'});${operation === 'type' ? "if(!el.matches('input,textarea,[contenteditable]'))throw Error('Select an editable element.');el.focus();" : ''}const r=el.getBoundingClientRect();if(!r.width||!r.height)throw Error('Element is hidden.');return {x:Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),y:Math.max(0,Math.min(innerHeight-1,r.y+r.height/2))};})()`);
    }
    await this.checkOrigin();
    if (operation === 'click') {
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    } else if (operation === 'type') await this.cdp.send('Input.insertText', { text: input.text });
    else if (operation === 'press') {
      const event = keyEvent(input.key);
      await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
      await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    } else if (operation === 'scroll') await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: input.delta_x || 0, deltaY: input.delta_y || 0 });
    else throw new Error('Unknown interaction.');
    return { content: 'Completed ' + operation + '. Use query_page or screenshot_app to verify.' };
  }
  async detach(clear = false, close = true) {
    try { if (this.script) await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.script }); if (clear) await this.invoke('apply_mods', { mods: [] }); }
    finally { if (close) this.cdp.close(); }
  }
}

export function keyEvent(combo) {
  const parts = combo.split('+'), key = parts.pop(); let modifiers = 0;
  for (const part of parts) {
    const bit = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 }[part.toLowerCase()];
    if (!bit) throw new Error('Unknown key modifier.'); modifiers |= bit;
  }
  const codes = { Enter: 13, Escape: 27, Backspace: 8, Tab: 9, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Space: 32 };
  const code = codes[key] || (/^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0);
  if (!code) throw new Error('Unsupported key. Use a named navigation key or a letter/number.');
  return { key: key === 'Space' ? ' ' : key, windowsVirtualKeyCode: code, modifiers, ...(!modifiers && (key === 'Enter' || key === 'Space' || key.length === 1) ? { text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : key } : {}) };
}

export class AppEndpoint {
  constructor(app, binding, runtime, { fetcher = fetch, connect = CDP.connect, verify = ownsListener, onScope = async () => {}, platform = process.platform } = {}) {
    // mac:<bundleID> and app:<slug> (Linux/Windows) apps have no domain adapter: their scope is
    // captured from the verified endpoint, with the path rules of the system they run on.
    const generic = app.startsWith('mac:') || app.startsWith('app:');
    this.app = generic ? binding.scope || null : app; this.generic = generic; this.platform = app.startsWith('app:') ? platform : 'darwin'; this.onScope = onScope;
    this.binding = binding; this.runtime = runtime; this.fetcher = fetcher; this.connect = connect; this.verify = verify; this.windows = new Map(); this.closed = false; this.tail = Promise.resolve();
  }
  serial(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
  async discover() {
    if (this.closed) throw new Error('App disconnected.');
    if (!await this.verify(this.binding.pid, this.binding.port)) throw new Error('Waiting for the app’s local connection.');
    const response = await this.fetcher(`http://127.0.0.1:${this.binding.port}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error('The app has not exposed its windows yet.');
    const targets = await response.json(); if (!Array.isArray(targets) || targets.length > 100) throw new Error('Unexpected app window list.');
    if (this.generic && !this.app) {
      const scope = captureRendererScope(this.binding.path, targets, this.binding.resources, this.platform);
      await this.onScope(scope); this.binding.scope = scope; this.app = scope;
    }
    const selected = targets.filter(t => t.type === 'page' && allowedAppURL(this.app, t.url));
    const live = new Set(selected.map(t => t.id));
    for (const [id, window] of this.windows) if (!live.has(id) || window.cdp.closed) { this.windows.delete(id); await window.main?.detach(false, false).catch(() => {}); await window.detach().catch(() => {}); }
    for (const target of selected) if (!this.windows.has(target.id)) {
      const socket = pageSocket(target.webSocketDebuggerUrl, this.binding.port);
      const window = new Renderer(await this.connect(socket), this.app, this.runtime); this.windows.set(target.id, window);
    }
    for (const target of selected) { const window = this.windows.get(target.id); window.title = target.title; window.url = target.url; }
    if (!this.windows.size) throw new Error('Open a workspace in the app and finish signing in.');
  }
  sync(mods) { return this.serial(async () => {
    await this.discover();
    for (const window of this.windows.values()) {
      const result = await window.restore(mods.filter(m => m.world !== 'main')); if (result?.isError) throw new Error(result.content);
      const main = mods.filter(m => m.world === 'main');
      if (main.length || window.main) { window.main ||= new Renderer(window.cdp, this.app, this.runtime, 'main'); const r = await window.main.restore(main); if (r?.isError) throw new Error(r.content); }
    }
    return { content: JSON.stringify({ applied: mods.filter(m => m.enabled !== false).map(m => m.id), windows: this.windows.size }) };
  }); }
  invoke(name, input) {
    if (name === 'apply_mods') return this.sync(input.mods);
    return this.serial(async () => {
      await this.discover(); let selected = [...this.windows.values()][0];
      if (name === 'list_windows') {
        const windows = await Promise.all([...this.windows].map(async ([id, w]) => ({ id, title: w.title, url: w.url, focused: await w.focused() })));
        return { content: JSON.stringify(windows) };
      }
      if (input.window_id) {
        selected = this.windows.get(input.window_id); if (!selected) throw new Error('Unknown app window. Use list_windows.');
      } else if (this.windows.size > 1) {
        selected = null;
        for (const window of this.windows.values()) if (await window.focused()) { selected = window; break; }
        if (!selected) throw new Error('Several app windows are open. Bring the window you want to change to the front, then retry.');
      }
      if (name === 'run_js' && input.world === 'main') { selected.main ||= new Renderer(selected.cdp, this.app, this.runtime, 'main'); return selected.main.invoke(name, input); }
      return selected.invoke(name, input);
    });
  }
  close(clear = false) { return this.serial(async () => { this.closed = true; const windows = [...this.windows.values()]; this.windows.clear(); const results = await Promise.allSettled(windows.map(async w => { try { await w.main?.detach(clear, false); } finally { await w.detach(clear); } })); if (clear && results.some(r => r.status === 'rejected')) throw new Error('Reopen the app to finish restoring its original appearance.'); }); }
}
