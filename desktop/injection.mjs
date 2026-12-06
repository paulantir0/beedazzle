import { NativeInjection } from './native-injection.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const string = { type: 'string' };
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties: { app: string, ...properties }, required: ['app', ...required], additionalProperties: false } });
export const INJECTION_TOOLS = [
  tool('list_runtime_modules', 'List native modules in the selected process after attaching through Frida.'),
  tool('inspect_runtime_module', 'List up to 500 exported native symbols of an exact module in the selected process.', { module: string }, ['module']),
  tool('run_native_code', 'Run a JavaScript function body inside the selected native process through Frida. Use its actual runtime, Interceptor and NativeFunction APIs. ctx.onCleanup(fn) is available. Register cleanup before changing memory or methods. Return a value; no external windows. This has the target process privileges; implement only the requested change and never access credentials. Requires installed Frida and an app that permits attachment.', { code: string }, ['code']),
  tool('attach_runtime', 'Attach BeeDazzle inside the selected process using Java Attach for JVMs or optional Frida for native apps; verify the process ID. Does not restart the app. If attachment is denied, report the actual restriction; never weaken OS protections. Saved changes are reapplied only to the same runtime identity.'),
  tool('runtime_status', 'Inspect runtime injection availability and the current verified connection. Native apps without a supported injection mechanism remain explicitly unsupported.'),
  tool('list_runtime_classes', 'List up to 500 loaded JVM class names containing a filter. Inspect real classes before writing code. Does not read field values or credentials.', { filter: string }),
  tool('inspect_runtime_class', 'Read method and field signatures of exactly one loaded JVM class. Returns whether its bytecode is modifiable.', { class_name: string }, ['class_name']),
  tool('run_runtime_code', 'Run a Java method body INSIDE the selected JVM. Available variable: BeeRuntime.Context ctx. Return a value. Use ctx.findClass(name), ctx.instrumentation(), ctx.transform(type, transformer) and ctx.onCleanup(Runnable). This replaces the previous experiment and is removed on disconnect. Register cleanup BEFORE modifying app state. UI work must run on the app’s UI/render thread. No new windows or overlays. Code has the app’s privileges: only implement the user’s requested change; never access credentials or unrelated data.', { code: string }, ['code']),
  tool('save_runtime_mod', 'Apply and persist code inside the selected process: Java method body for JVMs; Frida JavaScript function body for native apps. Read runtime_status for version, preserve existing named changes. Code is a Java method body with ctx as above and must return a value. Register cleanup for every hook or mutation. Execution success is not visual verification; inspect the real app. For Minecraft, use its actual render and input classes, never an external HUD.', { id: string, name: string, code: string, version: { type: 'integer', minimum: 0 } }, ['id', 'name', 'code', 'version']),
  tool('remove_runtime_mod', 'Remove a named injected change, executing its registered cleanup and restoring instrumented bytecode.', { id: string, version: { type: 'integer', minimum: 0 } }, ['id', 'version']),
  tool('undo_runtime_mod', 'Restore the previous set of saved injected changes in the same process.'),
  tool('detach_runtime', 'Remove the active runtime hooks and stop keeping the injection session alive. Saved source remains available for explicit reattachment.'),
];
export const INJECTION_INSTRUCTIONS = 'For every app use discover_app to select an evidenced runtime. For a JVM, attach_runtime injects a real in-process agent without a loader mod or a substitute window. It does not require macOS Accessibility; accessibility=false only describes the separate native-control engine. List and inspect loaded classes, implement the requested change with run_runtime_code, then save_runtime_mod. Use the target Java version’s supported instrumentation/class-file APIs. ctx.transform registers scoped retransformation and automatic bytecode restoration; ctx.onCleanup registers other cleanup. Schedule rendering and UI mutations on the real app thread. Register cleanup before mutation and avoid blocking the app thread. Verify actual input and rendering; an execution receipt alone is not proof of a working feature. Do not read authentication/session data. If process identification fails, say attachment was not attempted; do not describe missing metadata as an OS or JVM policy refusal. Accessibility cannot fix JVM identification or attachment. If attachment, compilation or class transformation is blocked, report the actual error. Do not disable SIP, library validation, hardened runtime or attachment restrictions. For native apps, the optional Frida provider can enumerate modules and run_native_code inside the process if debugger attachment is permitted. Use ctx.onCleanup for state restoration; unload removes Frida hooks. Never disable protections to force attachment. Native Cocoa/SwiftUI apps do not become universally injectable merely because Accessibility is granted.';
const property = value => String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
export const sameProcess = (a, b) => a.pid === b.pid && a.startedAt === b.startedAt && a.executable === b.executable;
const identity = meta => JSON.stringify([meta.bundleID, meta.path, meta.version, meta.build, meta.executable]);

export class RuntimeInjection {
  constructor({ state, persist, host, dataDir, execute = exec, request = fetch }) {
    Object.assign(this, { state, persist, host, dataDir, execute, request });
    state.runtimeMods ||= {}; this.sessions = new Map(); this.native = new NativeInjection(); this.tail = Promise.resolve();
    this.jar = path.join(path.dirname(fileURLToPath(import.meta.url)), 'injection/runtime/beedazzle-agent.jar');
    this.timer = setInterval(() => { for (const [app, session] of this.sessions) this.call(app, 'status').catch(() => { if (this.sessions.get(app) === session) { session.native?.close(); this.sessions.delete(app); } }); }, 10000);
    this.timer.unref();
  }
  serial(fn) { const result = this.tail.then(fn); this.tail = result.catch(() => {}); return result; }
  async metadata(app) { return this.host('engine-discover', { app }); }
  async capabilities(meta) {
    if (meta.runtime !== 'jvm') {
      if (meta.runtime !== 'native') return { available: false, provider: 'dom', reason: 'Use this app’s existing DOM engine.' };
      const native = await this.native.available();
      return { available: native.available, provider: 'frida', same_process: true, attached: [...this.sessions.values()].some(s => sameProcess(s.meta, meta)), reason: native.reason || 'Native attachment can be attempted; macOS and target protections may reject it.' };
    }
    const missing = [];
    if (!meta.executable) missing.push('executable path');
    if (!Number.isInteger(meta.pid) || meta.pid <= 0) missing.push('process ID');
    if (!Number.isFinite(meta.startedAt) || meta.startedAt <= 0) missing.push('process start time');
    const available = missing.length === 0;
    return { available, attached: [...this.sessions.values()].some(s => sameProcess(s.meta, meta)), provider: 'jvm-attach', same_process: true, accessibility_required: false,
      ...(available ? {} : { code: 'process_identity_unavailable', missing, attach_attempted: false }),
      status: available ? 'Java Attach is available to attempt. Target policy is checked by attach_runtime; attachment is not yet guaranteed.' : `BeeDazzle is missing the selected Java process ${missing.join(', ')}. Attachment has not been attempted. This is process identification, not a JVM policy refusal; Accessibility does not resolve it.` };
  }
  record(app) { return this.state.runtimeMods[app] || { version: 0, mods: [], history: [] }; }
  async status(app) {
    const meta = await this.metadata(app), capabilities = await this.capabilities(meta), record = this.record(app);
    let session = null;
    if (this.sessions.has(app)) { try { session = await this.call(app, 'status'); } catch (error) { this.sessions.get(app)?.native?.close(); this.sessions.delete(app); capabilities.attached = false; capabilities.error = error.message; } }
    return { ...capabilities, session, version: record.version, mods: record.mods, ui_mode: 'original_window' };
  }
  async attach(app) {
    const meta = await this.metadata(app);
    const capabilities = await this.capabilities(meta);
    if (!capabilities.available) throw new Error(capabilities.reason || capabilities.status || 'No in-process provider is available for this runtime. Attachment has not been attempted.');
    const previous = this.sessions.get(app);
    if (previous && sameProcess(previous.meta, meta)) { try { return await this.call(app, 'status'); } catch { previous.native?.close(); this.sessions.delete(app); } }
    else if (previous) { previous.native?.close(); this.sessions.delete(app); }
    if (meta.runtime === 'native') {
      const native = await this.native.attach(meta);
      if (!sameProcess(meta, await this.metadata(app))) { native.close(); throw new Error('The selected process restarted.'); }
      this.sessions.set(app, { meta, native });
      try {
        const record = this.record(app);
        if (record.mods.length && record.identity !== identity(meta)) throw new Error('The app runtime changed. Review saved source first.');
        for (const mod of record.mods) await this.call(app, 'apply', mod.code, mod.id);
        return { ...native.status, verified: true, reapplied: record.mods.length };
      } catch (error) { native.close(); this.sessions.delete(app); throw error; }
    }
    await fs.access(this.jar);
    await fs.mkdir(path.join(this.dataDir, 'runtime'), { recursive: true, mode: 0o700 });
    const directory = await fs.mkdtemp(path.join(this.dataDir, 'runtime/attach-')); await fs.chmod(directory, 0o700);
    const token = randomBytes(32).toString('hex'), config = path.join(directory, 'attach.properties'), connection = path.join(directory, 'connection.json');
    const settings = { token, pid: meta.pid, startedAt: meta.startedAt, executable: meta.executable, agent: this.jar, connection };
    try {
      await fs.writeFile(config, Object.entries(settings).map(([key, value]) => `${key}=${property(value)}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
      await this.execute(meta.executable, ['--add-modules', 'jdk.attach', '-cp', this.jar, 'beedazzle.BeeAttach', String(meta.pid), config], { timeout: 20000, maxBuffer: 65536 });
      const result = JSON.parse(await fs.readFile(connection, 'utf8'));
      if (result.pid !== meta.pid || Math.abs(result.startedAt - meta.startedAt) > 2000 || result.token !== token || !Number.isInteger(result.port) || result.port < 1024 || result.port > 65535) throw new Error('The injected runtime did not identify the selected process.');
      if (!sameProcess(meta, await this.metadata(app))) throw new Error('The target restarted during attachment.');
      this.sessions.set(app, { meta, port: result.port, token });
      const status = await this.call(app, 'status');
      if (status.pid !== meta.pid || status.inProcess !== true) throw new Error('In-process verification failed.');
      const record = this.record(app);
      if (record.mods.length && record.identity !== identity(meta)) throw new Error('The app runtime changed. Review saved source before reapplying; no saved code was run.');
      for (const mod of record.mods) await this.call(app, 'apply', mod.code, mod.id);
      return { ...status, verified: true, reapplied: record.mods.length };
    } catch (error) {
      if (this.sessions.has(app)) await this.call(app, 'reset').catch(() => {});
      this.sessions.delete(app);
      const reason = (error.stderr || error.message || String(error)).replaceAll(token, '[redacted]').slice(-3000);
      throw new Error('Runtime attachment failed: ' + reason + ' BeeDazzle did not restart the app or bypass its runtime policy.');
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  }
  async call(app, operation, value = '', id = 'experiment') {
    const session = this.sessions.get(app);
    if (!session) throw new Error('Call attach_runtime for this app first.');
    if (!sameProcess(session.meta, await this.metadata(app))) { session.native?.close(); this.sessions.delete(app); throw new Error('The selected process changed. Attach to its new instance.'); }
    if (session.native) return session.native.call(operation, value, id);
    const response = await this.request(`http://127.0.0.1:${session.port}/`, { method: 'POST', headers: { authorization: `Bearer ${session.token}`, 'content-type': 'text/plain' },
      body: `operation=${operation}\nid=${id}\nvalue=${Buffer.from(value).toString('base64')}\n`, signal: AbortSignal.timeout(20000) });
    const result = await response.json();
    if (!response.ok || result.error) throw new Error(result.error || 'The runtime rejected this operation.');
    return result;
  }
  async change(app, mutate) {
    const old = structuredClone(this.record(app));
    const next = mutate(structuredClone(old));
    const meta = await this.metadata(app);
    if (old.mods.length && old.identity !== identity(meta)) throw new Error('The app runtime changed. Review saved changes before using them.');
    try {
      await this.call(app, 'reset');
      for (const mod of next.mods) await this.call(app, 'apply', mod.code, mod.id);
      this.state.runtimeMods[app] = { ...next, identity: identity(meta), version: old.version + 1 };
      await this.persist();
    } catch (error) {
      this.state.runtimeMods[app] = old;
      await this.call(app, 'reset').catch(() => {});
      let restored = true;
      for (const mod of old.mods) { try { await this.call(app, 'apply', mod.code, mod.id); } catch { restored = false; } }
      throw new Error(error.message + (restored ? ' Previous saved changes restored.' : ' Restoring previous runtime changes failed; inspect the app before continuing.'));
    }
    return { version: this.record(app).version, mods: this.record(app).mods, inProcess: true, pid: meta.pid };
  }
  async invoke(name, input) { return this.serial(async () => {
    const { app } = input; let result;
    if (name === 'runtime_status') result = await this.status(app);
    else if (name === 'attach_runtime') result = await this.attach(app);
    else if (name === 'detach_runtime') { if (this.sessions.has(app)) await this.call(app, 'reset'); this.sessions.get(app)?.native?.close(); this.sessions.delete(app); result = { detached: true }; }
    else if (name === 'list_runtime_modules') result = await this.call(app, 'modules');
    else if (name === 'inspect_runtime_module') result = await this.call(app, 'inspect-module', input.module);
    else if (name === 'list_runtime_classes') result = await this.call(app, 'classes', input.filter || '');
    else if (name === 'inspect_runtime_class') result = await this.call(app, 'inspect', input.class_name);
    else if (name === 'run_runtime_code' || name === 'run_native_code') {
      const native = this.sessions.get(app)?.meta.runtime === 'native';
      if (native !== (name === 'run_native_code')) throw new Error('Use the code tool for this app’s runtime.');
      this.validateCode(input.code); result = await this.call(app, 'apply', input.code, 'experiment'); }
    else if (name === 'save_runtime_mod' || name === 'remove_runtime_mod') {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(input.id || '') || input.id === 'experiment') throw new Error('Choose a change ID containing letters, numbers, hyphens or underscores, other than experiment.');
      if (name === 'save_runtime_mod') { this.validateCode(input.code); if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120) throw new Error('Name the change (up to 120 characters).'); }
      result = await this.change(app, record => {
        if (record.version !== input.version) throw new Error('Saved code changed. Read runtime_status again.');
        record.history = [...record.history, record.mods].slice(-20);
        record.mods = record.mods.filter(m => m.id !== input.id);
        if (name === 'save_runtime_mod') record.mods.push({ id: input.id, name: input.name, code: input.code });
        return record;
      });
    } else if (name === 'undo_runtime_mod') result = await this.change(app, record => { if (!record.history.length) throw new Error('No runtime change to undo.'); record.mods = record.history.pop(); return record; });
    else throw new Error('Unknown runtime tool.');
    return { content: JSON.stringify(result) };
  }); }
  validateCode(code) { if (typeof code !== 'string' || !code.trim() || code.length > 100000) throw new Error('Provide source code up to 100 KB.'); }
  async close() { clearInterval(this.timer); await Promise.allSettled([...this.sessions.keys()].map(app => this.call(app, 'reset'))); for (const session of this.sessions.values()) session.native?.close(); this.sessions.clear(); }
}
