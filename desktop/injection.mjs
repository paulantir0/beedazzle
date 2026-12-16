import { NativeInjection } from './native-injection.mjs';
import { antiCheatIn } from './windows-native/engine/policy.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const string = { type: 'string' };
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties: { app: string, ...properties }, required: ['app', ...required], additionalProperties: false } });
const FRIDA = 'Frida 17 JavaScript: Process.getModuleByName(m).getExportByName(f), Module.findGlobalExportByName(f), new NativeFunction/NativeCallback, Interceptor, ptr.readU32() (not Memory.readU32 or Module.findExportByName(null, f), which Frida 17 removed)';
export const INJECTION_TOOLS = [
  tool('list_runtime_modules', 'List native modules (DLLs) in the selected process after attaching.'),
  tool('inspect_runtime_module', 'List up to 500 exported native symbols of an exact module in the selected process.', { module: string }, ['module']),
  tool('run_native_code', `Run a JavaScript function body inside the selected native app’s process through Frida (${FRIDA}). ctx.onCleanup(fn) registers cleanup; register it before changing memory, windows or methods. On Windows, ctx.kit.<name> is the UI kit for the app’s framework (discover_app lists the kits that apply: start from the first): ctx.kit.<name>.tree({depth, limit}), style(spec) and act(id, action, value). UI changes belong on the window’s own thread (the kits do that). This replaces the previous experiment; it is not saved. Return a value; no new windows or overlays. Runs with the app’s privileges: implement only the requested change and never access credentials.`, { code: string }, ['code']),
  tool('attach_runtime', 'Attach BeeDazzle inside the selected running process: Java Attach for JVMs, Frida for native apps. Checks the process ID, start time and program file; does not restart the app. On Windows, apps running as administrator, protected and system processes, browsers and games with anti-cheat are refused: report the refusal as given. Never weaken OS protections. Saved changes are reapplied on attach.'),
  tool('runtime_status', 'Inspect runtime injection availability, the verified connection, the saved changes and their version. For a Windows native app also its framework, the UI kits that apply and whether its saved changes came back when it last started.'),
  tool('list_runtime_classes', 'List up to 500 loaded JVM class names containing a filter. Inspect real classes before writing code. Does not read field values or credentials.', { filter: string }),
  tool('inspect_runtime_class', 'Read method and field signatures of exactly one loaded JVM class. Returns whether its bytecode is modifiable.', { class_name: string }, ['class_name']),
  tool('run_runtime_code', 'Run a Java method body INSIDE the selected JVM. Available variable: BeeRuntime.Context ctx. Return a value. Use ctx.findClass(name), ctx.instrumentation(), ctx.transform(type, transformer) and ctx.onCleanup(Runnable). This replaces the previous experiment and is removed on disconnect. Register cleanup BEFORE modifying app state. UI work must run on the app’s UI/render thread. No new windows or overlays. Code has the app’s privileges: only implement the user’s requested change; never access credentials or unrelated data.', { code: string }, ['code']),
  tool('save_runtime_mod', 'Apply and persist named code inside the selected process: a Java method body (ctx as in run_runtime_code) for JVMs, a Frida JavaScript function body (ctx as in run_native_code) for native apps. It must return a value. Read runtime_status for the version and keep the other named changes. Register cleanup for every hook or change. Saved changes come back when the app starts again (on Windows automatically, while BeeDazzle runs). Running without errors is not proof: check the real app. For Minecraft, use its actual render and input classes, never an external HUD.', { id: string, name: string, code: string, version: { type: 'integer', minimum: 0 } }, ['id', 'name', 'code', 'version']),
  tool('remove_runtime_mod', 'Remove a named injected change, executing its registered cleanup and restoring instrumented bytecode.', { id: string, version: { type: 'integer', minimum: 0 } }, ['id', 'version']),
  tool('undo_runtime_mod', 'Restore the previous set of saved injected changes in the same process.'),
  tool('detach_runtime', 'Remove the active runtime hooks and stop keeping the injection session alive. Saved source remains available for explicit reattachment.'),
];
export const INJECTION_INSTRUCTIONS = 'For every app use discover_app to select an evidenced runtime. For a JVM, attach_runtime injects a real in-process agent without a loader mod or a substitute window. It does not require macOS Accessibility; accessibility=false only describes the separate native-control engine. List and inspect loaded classes, implement the requested change with run_runtime_code, then save_runtime_mod. Use the target Java version’s supported instrumentation/class-file APIs. ctx.transform registers scoped retransformation and automatic bytecode restoration; ctx.onCleanup registers other cleanup. Schedule rendering and UI mutations on the real app thread. Register cleanup before mutation and avoid blocking the app thread. Verify actual input and rendering; an execution receipt alone is not proof of a working feature. Do not read authentication/session data. If process identification fails, say attachment was not attempted; do not describe missing metadata as an OS or JVM policy refusal. Accessibility cannot fix JVM identification or attachment. If attachment, compilation or class transformation is blocked, report the actual error. Do not disable SIP, library validation, hardened runtime or attachment restrictions. For native apps, the optional Frida provider can enumerate modules and run_native_code inside the process if debugger attachment is permitted. Use ctx.onCleanup for state restoration; unload removes Frida hooks. Never disable protections to force attachment. Native Cocoa/SwiftUI apps do not become universally injectable merely because Accessibility is granted. ' + 'On Windows, an app:<slug> app whose discover_app runtime is native (Qt, WPF, Windows Forms, WinUI, classic Win32 and others) is changed inside its running process by the bundled Frida engine: discover_app reports its framework, architecture and the UI kits that apply; attach_runtime, then run_native_code with ctx.kit.<kit> to inspect (tree) and try a change (style, act), then save_runtime_mod. After every change call screenshot_app and check each region of the window (and each other window it has open, through list_windows) before saying it is done. Saved changes return each time the app starts. If an app crashes soon after a change, BeeDazzle turns the newest change off and says so; undo_runtime_mod brings it back.';
const property = value => String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
export const sameProcess = (a, b) => a.pid === b.pid && a.startedAt === b.startedAt && a.executable === b.executable;
const identity = meta => JSON.stringify([meta.bundleID, meta.path, meta.version, meta.build, meta.executable]);
// A Windows app found by the native engine's discovery (host/windows.mjs): attached while it runs.
const windowsNative = meta => meta.runtime === 'native' && typeof meta.framework === 'string';
const samePath = (a, b) => String(a || '').replace(/\//g, '\\').toLowerCase() === String(b || '').replace(/\//g, '\\').toLowerCase();
// How long after a saved change is applied an abnormal exit counts as caused by it.
export const CRASH_WINDOW = 60000;
const WINDOW_WAIT = 20000;
// Frida's own attach errors, in the words people see.
function attachError(message, meta) {
  const name = meta.name || 'This app';
  if (/current user's privileges|access is denied|0x00000005|PermissionDenied/i.test(message)) return `${name} is running as administrator or is protected by Windows, so BeeDazzle can’t change it. Open it normally (not as administrator) to change it.`;
  if (/unable to find process|process not found|no such process/i.test(message)) return `${name} closed before BeeDazzle could connect.`;
  if (/architecture|unsupported .*arch|wow64/i.test(message)) return `BeeDazzle can’t reach ${name}: it is built for another kind of processor.`;
  return message;
}

export class RuntimeInjection {
  constructor({ state, persist, host, dataDir, execute = exec, request = fetch, native = new NativeInjection({ dataDir }), notify = () => {}, now = Date.now }) {
    Object.assign(this, { state, persist, host, dataDir, execute, request, native, notify, now });
    state.runtimeMods ||= {}; this.sessions = new Map(); this.watch = new Map(); this.tail = Promise.resolve();
    this.jar = path.join(path.dirname(fileURLToPath(import.meta.url)), 'injection/runtime/beedazzle-agent.jar');
    this.timer = setInterval(() => { for (const [app, session] of this.sessions) this.call(app, 'status').catch(() => { if (this.sessions.get(app) === session) { session.native?.close(); this.sessions.delete(app); } }); }, 10000);
    this.timer.unref();
  }
  serial(fn) { const result = this.tail.then(fn); this.tail = result.catch(() => {}); return result; }
  async metadata(app, { fresh = false } = {}) { return this.host('engine-discover', { app, ...(fresh ? { fresh: true } : {}) }); }
  async capabilities(meta) {
    if (meta.runtime !== 'jvm') {
      if (meta.runtime !== 'native') return { available: false, provider: 'dom', reason: 'Use this app’s existing DOM engine.' };
      const native = await this.native.available();
      const attached = [...this.sessions.values()].some(s => sameProcess(s.meta, meta));
      if (!windowsNative(meta)) return { available: native.available, provider: 'frida', same_process: true, attached, reason: native.reason || 'Native attachment can be attempted; macOS and target protections may reject it.' };
      const refused = meta.native?.refusal || null;
      const available = !!native.available && !refused && meta.native?.available !== false;
      return { available, provider: 'frida', same_process: true, attached, framework: meta.framework, arch: meta.arch, elevated: meta.elevated ?? null, kits: meta.kits || [],
        ...(refused ? { code: refused.code } : {}),
        reason: refused?.message || (meta.native?.available === false ? meta.native.reason : null) || (native.available ? (meta.pid ? 'BeeDazzle can attach to this app while it runs.' : `Open ${meta.name || 'the app'} first: BeeDazzle attaches to it while it runs.`) : native.reason) };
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
    const watch = this.watch.get(app);
    return { ...capabilities, session, version: record.version, mods: record.mods, ui_mode: 'original_window',
      ...(watch ? { watch: { pid: watch.pid || 0, at: watch.at || 0, reapplied: watch.reapplied || 0, ...(watch.timing ? { timing: watch.timing } : {}), ...(watch.failed?.length ? { failed: watch.failed } : {}), ...(watch.error ? { error: watch.error } : {}), ...(watch.disabled ? { disabled: watch.disabled } : {}) } } : {}) };
  }
  async attach(app, { auto = false } = {}) {
    const started = this.now();
    const meta = await this.metadata(app, { fresh: true });
    const capabilities = await this.capabilities(meta);
    if (!capabilities.available) throw Object.assign(new Error(capabilities.reason || capabilities.status || 'No in-process provider is available for this runtime. Attachment has not been attempted.'), capabilities.code ? { code: capabilities.code } : {});
    const previous = this.sessions.get(app);
    if (previous && sameProcess(previous.meta, meta)) { try { return await this.call(app, 'status'); } catch { previous.native?.close(); this.sessions.delete(app); } }
    else if (previous) { previous.native?.close(); this.sessions.delete(app); }
    if (meta.runtime === 'native') return windowsNative(meta) ? this.attachWindows(app, meta, { auto, started }) : this.attachNative(app, meta);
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
  // macOS (and other non-Windows) native apps through the optional Frida provider.
  async attachNative(app, meta) {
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
  // A Windows app through the bundled Frida: the process is checked from inside (pid, program file,
  // start time, no anti-cheat module) before anything is applied. `auto` (the app just started):
  // wait for its first window, then reapply every saved change that still applies.
  async attachWindows(app, meta, { auto, started = this.now() }) {
    const name = meta.name || 'This app';
    if (!meta.pid) throw new Error(`Open ${name} first: BeeDazzle changes it while it runs.`);
    const session = { meta, native: null, exit: null, appliedAt: 0, experimentAt: 0 };
    // Where the time goes (ms), for runtime_status: looking at the process, Frida's attach, the
    // checks from inside, waiting for the first window, putting the saved changes back.
    const timing = {}, mark = (what, since) => { timing[what] = this.now() - since; return this.now(); };
    let at = mark('discover', started);
    let native;
    try { native = await this.native.attach(meta, { onEvent: event => this.event(app, session, event) }); }
    catch (error) { throw new Error(attachError(error.message.replace(/^Native attachment failed: /, ''), meta)); }
    session.native = native;
    at = mark('attach', at);
    const fail = message => { native.close(); throw new Error(message); };
    const status = native.status;
    if (status.executable && !samePath(status.executable, meta.executable)) fail(`The process BeeDazzle reached is not ${name}. Nothing was changed.`);
    if (Number.isFinite(status.startedAt) && meta.startedAt && Math.abs(status.startedAt - meta.startedAt) > 2000) fail(`${name} restarted while BeeDazzle was connecting. Nothing was changed.`);
    const cheat = antiCheatIn((await native.call('modules').catch(() => [])).map(m => m.name));
    if (cheat) fail(`${name} uses anti-cheat (${cheat.label}). Changing it could get your account banned, so BeeDazzle doesn’t change games with anti-cheat. Nothing was changed.`);
    if (!sameProcess(meta, await this.metadata(app))) fail(`${name} restarted while BeeDazzle was connecting. Nothing was changed.`);
    this.sessions.set(app, session);
    at = mark('verify', at);
    // An app that just started may not have its window yet. A look that does not answer within 3 s
    // ends the wait (the changes go in anyway).
    if (auto) {
      for (const deadline = this.now() + WINDOW_WAIT; this.now() < deadline;) {
        if (await native.call('ready', '', 'experiment', { timeout: 3000 }).catch(() => true)) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    at = mark('window', at);
    // Saved changes come back. An app updated since they were saved gets them too (the crash
    // guard covers a change that no longer fits); one that fails now is skipped and reported.
    const record = this.record(app), failed = [];
    let reapplied = 0;
    for (const mod of record.mods) {
      try { await this.call(app, 'apply', mod.code, mod.id); reapplied++; }
      catch (error) { if (!this.sessions.has(app)) throw new Error(attachError(error.message, meta)); failed.push({ id: mod.id, name: mod.name, error: error.message.slice(0, 500) }); }
    }
    if (reapplied) session.appliedAt = this.now();
    mark('reapply', at);
    if (record.mods.length && record.identity !== identity(meta)) { record.identity = identity(meta); await this.persist().catch(() => {}); }
    const { kits = [], ...rest } = status;
    return { ...rest, kits, framework: meta.framework, verified: true, reapplied, timing, ...(failed.length ? { failed } : {}) };
  }
  // Events from the bundled helper: an exit through ExitProcess is announced (with its code) before
  // the session ends. A process that ends without one (a crash, or ended from Task Manager) or with a
  // code other than 0, less than CRASH_WINDOW after saved changes were applied, turns the newest
  // change off.
  event(app, session, event) {
    if (event.event === 'exit') { session.exit = event.code; return; }
    if (event.event !== 'detached' && event.event !== 'closed') return;
    if (this.sessions.get(app) === session) { this.sessions.delete(app); session.native?.close(); }
    const abnormal = event.reason === 'process-terminated' && session.exit !== 0;
    if (abnormal && session.appliedAt && session.appliedAt >= session.experimentAt && this.now() - session.appliedAt < CRASH_WINDOW) this.serial(() => this.guard(app, session)).catch(() => {});
  }
  async guard(app, session) {
    const record = this.record(app), newest = record.mods.at(-1);
    if (!newest) return;
    this.state.runtimeMods[app] = { ...record, history: [...record.history, record.mods].slice(-20), mods: record.mods.slice(0, -1), version: record.version + 1 };
    await this.persist();
    this.watch.set(app, { ...this.watch.get(app), disabled: newest.id });
    this.notify(app, `${session.meta.name || 'The app'} closed unexpectedly less than a minute after “${newest.name}” was applied, so BeeDazzle turned that change off. Undo brings it back.`);
  }
  async call(app, operation, value = '', id = 'experiment', options) {
    const session = this.sessions.get(app);
    if (!session) throw new Error('Call attach_runtime for this app first.');
    if (!sameProcess(session.meta, await this.metadata(app))) { session.native?.close(); this.sessions.delete(app); throw new Error('The selected process changed. Attach to its new instance.'); }
    if (session.native) return session.native.call(operation, value, id, options);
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
    if (old.mods.length && old.identity !== identity(meta) && !windowsNative(meta)) throw new Error('The app runtime changed. Review saved changes before using them.');
    try {
      await this.call(app, 'reset');
      for (const mod of next.mods) await this.call(app, 'apply', mod.code, mod.id);
      this.state.runtimeMods[app] = { ...next, identity: identity(meta), version: old.version + 1 };
      await this.persist();
      const session = this.sessions.get(app);
      if (session) session.appliedAt = next.mods.length ? this.now() : 0;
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
      this.validateCode(input.code); result = await this.call(app, 'apply', input.code, 'experiment');
      const session = this.sessions.get(app); if (session) session.experimentAt = this.now(); }
    else if (name === 'save_runtime_mod' || name === 'remove_runtime_mod') {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(input.id || '') || input.id === 'experiment') throw new Error('Choose a change ID containing letters, numbers, hyphens or underscores, other than experiment.');
      if (name === 'save_runtime_mod') { this.validateCode(input.code); if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120) throw new Error('Name the change (up to 120 characters).'); }
      result = await this.change(app, record => {
        if (record.version !== input.version) throw new Error('Saved code changed. Read runtime_status again.');
        record.history = [...record.history, record.mods].slice(-20);
        record.mods = record.mods.filter(m => m.id !== input.id);
        if (name === 'save_runtime_mod') record.mods.push({ id: input.id, name: input.name, code: input.code, savedAt: this.now() });
        return record;
      });
    } else if (name === 'undo_runtime_mod') result = await this.undoMods(app);
    else throw new Error('Unknown runtime tool.');
    return { content: JSON.stringify(result) };
  }); }
  // Undo works on a closed app too: the saved set changes and comes back when the app starts.
  async undoMods(app) {
    const record = this.record(app);
    if (!record.history.length) throw new Error('No runtime change to undo.');
    if (this.sessions.has(app)) return this.change(app, r => { r.mods = r.history.pop(); return r; });
    const mods = record.history.at(-1);
    this.state.runtimeMods[app] = { ...record, history: record.history.slice(0, -1), mods, version: record.version + 1 };
    await this.persist();
    return { version: record.version + 1, mods, inProcess: false };
  }
  // Every saved change off at once (the window's "Restore original"); Undo brings them back.
  async clearMods(app) { return this.serial(async () => {
    const record = this.record(app);
    if (!record.mods.length) return { version: record.version, mods: [] };
    if (this.sessions.has(app)) return this.change(app, r => { r.history = [...r.history, r.mods].slice(-20); r.mods = []; return r; });
    this.state.runtimeMods[app] = { ...record, history: [...record.history, record.mods].slice(-20), mods: [], version: record.version + 1 };
    await this.persist();
    return { version: record.version + 1, mods: [] };
  }); }

  // ---- Windows: apps enabled in the window (installed.mjs) ----

  // Enable: refused apps and a missing engine say why at once; nothing is attached yet.
  async enableApp(app, meta) {
    const refused = meta.native?.refusal;
    if (refused) throw Object.assign(new Error(refused.message), { code: refused.code });
    if (meta.native?.available === false) throw new Error(meta.native.reason);
    const native = await this.native.available();
    if (!native.available) throw new Error(native.reason);
    this.watch.delete(app);
  }
  async disableApp(app) { return this.serial(async () => {
    const session = this.sessions.get(app);
    if (session) { await this.call(app, 'reset').catch(() => {}); session.native?.close(); this.sessions.delete(app); }
    this.watch.delete(app);
  }); }
  // Called on every inventory poll (every 2 s) for an enabled native app: attaches in the
  // background when a new process of it appears. Returns its status for the window.
  watchApp(app, item) {
    const watch = this.watch.get(app) || {};
    this.watch.set(app, watch);
    const session = this.sessions.get(app);
    const name = this.state.installed?.[app]?.name || 'the app';
    if (!item.pid) {
      if (watch.attaching) return { status: 'connecting', message: 'Connecting…' };
      return { status: 'closed', message: `Ready. Open ${name} normally: your changes come back while it runs.` };
    }
    if (session?.meta.pid === item.pid) return { status: 'ready', message: watch.failed?.length ? `Connected. ${watch.failed.length === 1 ? `“${watch.failed[0].name}” didn’t` : `${watch.failed.length} changes didn’t`} apply this time.` : 'Connected. Your changes are applied while it runs.' };
    if (watch.failedPid === item.pid) return { status: 'blocked', message: watch.error };
    if (!watch.attaching) {
      watch.attaching = this.serial(() => this.attach(app, { auto: true })).then(result => {
        Object.assign(watch, { pid: item.pid, at: this.now(), reapplied: result.reapplied || 0, failed: result.failed || [], timing: result.timing, error: null, failedPid: 0, attaching: null });
        for (const failure of result.failed || []) this.notify(app, `“${failure.name}” didn’t apply when ${name} started: ${failure.error}`);
      }, error => { Object.assign(watch, { failedPid: item.pid, error: error.message, attaching: null }); });
    }
    return { status: 'connecting', message: 'Connecting inside the app…' };
  }
  // The saved changes, for the window (name and when each was saved; no code).
  modsFor(app) { return this.record(app).mods.map(m => ({ id: m.id, name: m.name, description: '', enabled: true, updatedAt: Number.isFinite(m.savedAt) ? m.savedAt : null })); }

  validateCode(code) { if (typeof code !== 'string' || !code.trim() || code.length > 100000) throw new Error('Provide source code up to 100 KB.'); }
  async close() { clearInterval(this.timer); await Promise.allSettled([...this.sessions.keys()].map(app => this.call(app, 'reset'))); for (const session of this.sessions.values()) session.native?.close(); this.sessions.clear(); }
}
