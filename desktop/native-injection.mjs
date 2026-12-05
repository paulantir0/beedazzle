import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
const execute = promisify(execFile);
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'injection/native-host.py');
export class NativeInjection {
  constructor() { this.cache = null; this.checked = 0; }
  async available() {
    if (Date.now() - this.checked < 30000) return this.cache;
    const candidates = [...new Set([process.env.BEEDAZZLE_FRIDA_PYTHON, path.join(os.homedir(), '.local/share/beedazzle/frida/bin/python3'), '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'].filter(Boolean))];
    let found;
    for (const python of candidates) {
      try { const { stdout } = await execute(python, [script, '--probe'], { timeout: 4000, maxBuffer: 10000 }); const result = JSON.parse(stdout); if (result.available) { found = { ...result, python }; break; } } catch {}
    }
    this.checked = Date.now();
    return this.cache = found || { available: false, reason: 'The optional Frida runtime is not installed. Native injection also requires the target to permit debugger attachment.' };
  }
  async attach(meta) {
    const provider = await this.available();
    if (!provider.available) throw new Error(provider.reason);
    const child = spawn(provider.python, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map();
    let errors = '', closed = false;
    const rejectAll = error => { closed = true; for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); };
    child.stderr.on('data', bytes => { errors = (errors + bytes).slice(-2000); });
    child.on('error', rejectAll);
    child.on('close', () => rejectAll(new Error('Native injection disconnected. ' + errors)));
    child.stdin.on('error', rejectAll);
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', line => {
      let value; try { value = JSON.parse(line); } catch { return; }
      const item = pending.get(value.id); if (!item) return;
      pending.delete(value.id); clearTimeout(item.timer);
      if (value.error) item.reject(new Error(value.error)); else item.resolve(value.result);
    });
    const call = (operation, value = '', id = 'experiment') => new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Native injection disconnected.'));
      const requestID = randomUUID();
      const timer = setTimeout(() => { pending.delete(requestID); reject(new Error('The native runtime did not answer.')); }, 20000);
      pending.set(requestID, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ requestID, operation, value, id, pid: meta.pid }) + '\n');
    });
    const close = () => { child.stdin.end(); setTimeout(() => { if (!closed) child.kill('SIGTERM'); }, 3000).unref(); };
    try {
      const status = await call('attach');
      if (status.pid !== meta.pid || status.inProcess !== true) throw new Error('The injected process did not match the selected app.');
      return { call, close, status };
    } catch (error) { close(); throw new Error('Native attachment failed: ' + error.message + ' No macOS protections were changed.'); }
  }
}
