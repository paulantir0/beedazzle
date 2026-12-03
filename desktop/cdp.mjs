import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Script } from 'node:vm';

const exec = promisify(execFile);
export const APPS = ['notion', 'discord'];

// Also embedded in the isolated renderer world: a navigation must not turn an
// app-scoped request into a request against an OAuth provider or external link.
export function allowedAppURL(app, value) {
  try {
    const u = new URL(value);
    const domains = app === 'notion' ? ['notion.so', 'notion.site', 'notion.com'] : app === 'discord' ? ['discord.com', 'discordapp.com'] : [];
    if (!(u.protocol === 'https:' || app === 'notion' && u.protocol === 'notion:')) return false;
    if (!domains.some(d => u.hostname === d || u.hostname.endsWith('.' + d))) return false;
    return !/^\/(login|signup|register|oauth2?|api|auth|reset-password)(\/|$)/i.test(u.pathname);
  } catch { return false; }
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

export function verifyListener(output, pid, port) {
  const lines = output.trim().split('\n');
  if (!lines.includes(`p${pid}`)) return false;
  const addresses = lines.filter(l => l.startsWith('n')).map(l => l.slice(1));
  return addresses.length > 0 && addresses.every(a => a === `127.0.0.1:${port}` || a === `[::1]:${port}`);
}

export async function ownsListener(pid, port) {
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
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
  const scripts = mods.filter(m => m.enabled !== false && m.js?.trim()).map(m => `scripts[${JSON.stringify(m.id)}]=async function(onCleanup){\n${m.js}\n};`).join('\n');
  const source = `const scripts=Object.create(null);${scripts}\nreturn await globalThis.BeeDazzleHarness.invoke('apply_mods',${JSON.stringify({ mods })},scripts);`;
  new Script(`(async()=>{${source}})()`); return source;
}
export function bootSource(app, runtime, mods) {
  const apply = application(mods);
  return `if(window===window.top && ${guard(app)}) { ${runtime}\nconst restore=async()=>{try { ${apply} } catch(e) {globalThis.BeeDazzleRestoreError=String(e.message||e);} }; if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',restore,{once:true}); else void restore(); }`;
}

export class Renderer {
  constructor(cdp, app, runtime) {
    this.cdp = cdp; this.app = app; this.runtime = runtime; this.world = 'BeeDazzle'; this.context = null; this.script = null; this.signature = null;
    cdp.on('Runtime.executionContextsCleared', () => { this.context = null; });
    cdp.on('Runtime.executionContextDestroyed', e => { if (e.executionContextId === this.context) this.context = null; });
  }
  async contextID() {
    if (this.context) return this.context;
    await this.cdp.send('Runtime.enable'); await this.cdp.send('Page.enable');
    const { frameTree } = await this.cdp.send('Page.getFrameTree');
    if (!allowedAppURL(this.app, frameTree.frame.url)) throw new Error('Finish signing in inside the app, then try again.');
    const { executionContextId } = await this.cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: this.world, grantUniveralAccess: false });
    this.context = executionContextId;
    await this.evaluate(this.runtime); return executionContextId;
  }
  async evaluate(expression) {
    const contextId = this.context || await this.contextID();
    const result = await this.cdp.send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true, timeout: 10000, allowUnsafeEvalBlockedByCSP: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'App script failed.');
    return result.result?.value;
  }
  async invoke(name, input) {
    return this.evaluate(`(async()=>{if(!${guard(this.app)}) throw Error('This window left the selected app.'); ${name === 'apply_mods' ? application(input.mods) : `return await globalThis.BeeDazzleHarness.invoke(${JSON.stringify(name)},${JSON.stringify(input)});`} })()`);
  }
  async restore(mods) {
    const signature = JSON.stringify(mods);
    if (signature !== this.signature) {
      const source = bootSource(this.app, this.runtime, mods);
      // Add first so failure leaves the old startup script intact.
      const { identifier } = await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source, worldName: this.world });
      if (this.script) await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.script });
      this.script = identifier; this.signature = signature;
    }
    return this.invoke('apply_mods', { mods });
  }
  async focused() { return this.evaluate('document.hasFocus() && document.visibilityState === "visible"'); }
  async detach(clear = false) {
    try { if (this.script) await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.script }); if (clear) await this.invoke('apply_mods', { mods: [] }); }
    finally { this.cdp.close(); }
  }
}

export class AppEndpoint {
  constructor(app, binding, runtime, { fetcher = fetch, connect = CDP.connect, verify = ownsListener } = {}) {
    this.app = app; this.binding = binding; this.runtime = runtime; this.fetcher = fetcher; this.connect = connect; this.verify = verify; this.windows = new Map(); this.closed = false; this.tail = Promise.resolve();
  }
  serial(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
  async discover() {
    if (this.closed) throw new Error('App disconnected.');
    if (!await this.verify(this.binding.pid, this.binding.port)) throw new Error('Waiting for the app’s local connection.');
    const response = await this.fetcher(`http://127.0.0.1:${this.binding.port}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error('The app has not exposed its windows yet.');
    const targets = await response.json(); if (!Array.isArray(targets) || targets.length > 100) throw new Error('Unexpected app window list.');
    const selected = targets.filter(t => t.type === 'page' && allowedAppURL(this.app, t.url));
    const live = new Set(selected.map(t => t.id));
    for (const [id, window] of this.windows) if (!live.has(id) || window.cdp.closed) { this.windows.delete(id); await window.detach().catch(() => {}); }
    for (const target of selected) if (!this.windows.has(target.id)) {
      const socket = pageSocket(target.webSocketDebuggerUrl, this.binding.port);
      const window = new Renderer(await this.connect(socket), this.app, this.runtime); this.windows.set(target.id, window);
    }
    if (!this.windows.size) throw new Error('Open a workspace in the app and finish signing in.');
  }
  sync(mods) { return this.serial(async () => {
    await this.discover();
    for (const window of this.windows.values()) { const result = await window.restore(mods); if (result?.isError) throw new Error(result.content); }
    return { content: JSON.stringify({ applied: mods.filter(m => m.enabled !== false).map(m => m.id), windows: this.windows.size }) };
  }); }
  invoke(name, input) {
    if (name === 'apply_mods') return this.sync(input.mods);
    return this.serial(async () => {
      await this.discover(); let selected = [...this.windows.values()][0];
      if (this.windows.size > 1) {
        selected = null;
        for (const window of this.windows.values()) if (await window.focused()) { selected = window; break; }
        if (!selected) throw new Error('Several app windows are open. Bring the window you want to change to the front, then retry.');
      }
      return selected.invoke(name, input);
    });
  }
  close(clear = false) { return this.serial(async () => { this.closed = true; const windows = [...this.windows.values()]; this.windows.clear(); const results = await Promise.allSettled(windows.map(w => w.detach(clear))); if (clear && results.some(r => r.status === 'rejected')) throw new Error('Reopen the app to finish restoring its original appearance.'); }); }
}
