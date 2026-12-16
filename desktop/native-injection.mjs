import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { nodeEnv } from './runtime.mjs';
import { fridaDirOf } from './windows-native/engine/inspect.mjs';
import { prepareFrida } from './windows-native/engine/binding.mjs';
const execute = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'injection/native-host.py');
const helper = path.join(here, 'windows-native/engine/frida-host.mjs');

// Two providers speak the same JSON-lines protocol (operations attach, status, modules,
// inspect-module, apply, remove, reset; each script with cleanup):
// - bundled: Windows, and wherever BEEDAZZLE_FRIDA_DIR names a Frida laid out like the bundle's
//   (scripts/build-windows.mjs --frida). windows-native/engine/frida-host.mjs on this same binary
//   (Electron as Node), so nothing has to be installed.
// - python: elsewhere (the Mac), the optional official frida Python package.
export class NativeInjection {
  constructor({ platform = process.platform, env = process.env, fridaDir, execPath = process.execPath, dataDir } = {}) {
    this.cache = null; this.checked = 0;
    this.bundled = platform === 'win32' || !!env.BEEDAZZLE_FRIDA_DIR;
    Object.assign(this, { env, execPath, dataDir, fridaDir: fridaDir || fridaDirOf({ env }) });
  }
  async available() {
    if (this.cache?.available || Date.now() - this.checked < 30000) return this.cache;
    this.checked = Date.now();
    return this.cache = this.bundled ? await this.probeBundled() : await this.probePython();
  }
  async probeBundled() {
    // The download carries Frida's binary compressed; the first use unpacks it (binding.mjs).
    let ready;
    try { ready = await prepareFrida(this.fridaDir, { dataDir: this.dataDir }); }
    catch (error) { return { available: false, reason: `BeeDazzle’s native engine could not be unpacked: ${error.message}` }; }
    if (!ready.dir) return { available: false, reason: ready.reason };
    this.fridaDir = ready.dir;
    try {
      const { stdout } = await execute(this.execPath, [helper, '--probe'], { env: this.helperEnv(), timeout: 20000, maxBuffer: 10000, windowsHide: true });
      const result = JSON.parse(stdout);
      return result.available ? { available: true, provider: 'bundled', version: result.version } : { available: false, reason: `BeeDazzle’s native engine could not start: ${result.reason}` };
    } catch (error) { return { available: false, reason: `BeeDazzle’s native engine could not start: ${String(error.stderr || error.message).trim().slice(-300)}` }; }
  }
  async probePython() {
    const candidates = [...new Set([process.env.BEEDAZZLE_FRIDA_PYTHON, path.join(os.homedir(), '.local/share/beedazzle/frida/bin/python3'), '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'].filter(Boolean))];
    for (const python of candidates) {
      try { const { stdout } = await execute(python, [script, '--probe'], { timeout: 4000, maxBuffer: 10000 }); const result = JSON.parse(stdout); if (result.available) return { ...result, provider: 'python', python }; } catch {}
    }
    return { available: false, reason: 'The optional Frida runtime is not installed. Native injection also requires the target to permit debugger attachment.' };
  }
  helperEnv() { return { ...this.env, ...nodeEnv(this.execPath), BEEDAZZLE_FRIDA_DIR: this.fridaDir }; }
  // onEvent({ event: 'exit', code } | { event: 'detached', reason }) — bundled provider only.
  async attach(meta, { onEvent = () => {} } = {}) {
    const provider = await this.available();
    if (!provider.available) throw new Error(provider.reason);
    const child = provider.provider === 'bundled'
      ? spawn(this.execPath, [helper], { stdio: ['pipe', 'pipe', 'pipe'], env: this.helperEnv(), windowsHide: true })
      : spawn(provider.python, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map();
    let errors = '', closed = false;
    const rejectAll = error => { closed = true; for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); };
    child.stderr.on('data', bytes => { errors = (errors + bytes).slice(-2000); });
    child.on('error', rejectAll);
    child.on('close', () => { rejectAll(new Error('Native injection disconnected. ' + errors)); onEvent({ event: 'closed' }); });
    child.stdin.on('error', rejectAll);
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', line => {
      let value; try { value = JSON.parse(line); } catch { return; }
      if (value.event) { try { onEvent(value); } catch {} return; }
      const item = pending.get(value.id); if (!item) return;
      pending.delete(value.id); clearTimeout(item.timer);
      if (value.error) item.reject(new Error(value.error)); else item.resolve(value.result);
    });
    const call = (operation, value = '', id = 'experiment', { timeout = 20000 } = {}) => new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Native injection disconnected.'));
      const requestID = randomUUID();
      const timer = setTimeout(() => { pending.delete(requestID); reject(new Error('The native runtime did not answer.')); }, timeout);
      pending.set(requestID, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ requestID, operation, value, id, pid: meta.pid }) + '\n');
    });
    // Ending stdin makes the helper undo every change and detach; a helper that hangs gets SIGTERM
    // (on Windows: ends the helper, which is BeeDazzle's own process, never the app).
    const close = () => { child.stdin.end(); setTimeout(() => { if (!closed) child.kill('SIGTERM'); }, 3000).unref(); };
    try {
      const status = await call('attach', '', 'experiment', { timeout: 30000 });
      if (status.pid !== meta.pid || status.inProcess !== true) throw new Error('The injected process did not match the selected app.');
      return { call, close, status, provider: provider.provider };
    } catch (error) { close(); throw new Error('Native attachment failed: ' + error.message + (provider.provider === 'bundled' ? '' : ' No macOS protections were changed.')); }
  }
}
