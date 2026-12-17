// The bundled Frida, in a process of its own. native-injection.mjs starts it on BeeDazzle's own
// binary (Electron as Node, ELECTRON_RUN_AS_NODE=1) with BEEDAZZLE_FRIDA_DIR pointing at the pinned
// Frida build-windows.mjs bundles, and speaks the protocol of desktop/injection/native-host.py over
// stdin/stdout: one JSON request per line ({ requestID, operation, value, id, pid }), one answer
// per line ({ id, result } or { id, error }). It also writes events without an id: { event: 'exit',
// code } when the app exits normally and { event: 'detached', reason } when the session ends.
// A crash in Frida or in a target takes down only this process, never the companion.
//   frida-host.mjs --probe   prints { available, version } and exits
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { stageHelpers } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fridaDir = process.env.BEEDAZZLE_FRIDA_DIR || '';
const write = value => process.stdout.write(JSON.stringify(value) + '\n');

async function loadFrida() {
  if (!fridaDir || !path.isAbsolute(fridaDir)) throw new Error('BeeDazzle’s native engine is not in this copy of BeeDazzle.');
  const pkg = path.join(fridaDir, 'node_modules', 'frida');
  const { version } = JSON.parse(await fs.readFile(path.join(pkg, 'package.json'), 'utf8'));
  const frida = await import(pathToFileURL(path.join(pkg, 'build', 'src', 'frida.js')).href);
  return { frida: frida.default || frida, version };
}

if (process.argv.includes('--probe')) {
  try { const { frida, version } = await loadFrida(); await frida.getLocalDevice(); write({ available: true, version }); }
  catch (error) { write({ available: false, reason: error.message }); }
  process.exit(0);
}

// The UI kits (desktop/windows-native/kits, built separately): optional. Their prelude goes into
// every script between ctx and the agent's code, so ctx.kit.<name> is there for it.
async function loadKits(arch, moduleNames) {
  let kits;
  try { kits = await import(pathToFileURL(path.join(here, '..', 'kits', 'index.mjs')).href); }
  catch (error) { if (error.code === 'ERR_MODULE_NOT_FOUND') return { prelude: '', names: [] }; return { prelude: '', names: [], error: error.message }; }
  const names = (() => { try { return [...(kits.kitsFor?.(moduleNames) || [])]; } catch { return []; } })();
  // The helper DLLs from a folder every app can read, packaged (AppContainer) ones included
  // (helpers.mjs). If that fails the kits still load, from the install folder, and the reason is
  // reported with the attach and in every status.
  let helpers, error;
  if (process.platform === 'win32' && kits.KIT_HELPERS?.length) {
    try { helpers = (await stageHelpers({ kitsDir: path.join(here, '..', 'kits'), helpers: kits.KIT_HELPERS, arch })).paths; }
    catch (e) { error = `The kits' helper DLLs could not be made loadable for packaged apps: ${e.message}`; process.stderr.write(error + '\n'); }
  }
  try { return { prelude: String(await kits.kitPrelude({ arch, ...(helpers ? { helpers } : {}) }) || ''), names, ...(error ? { error } : {}) }; }
  catch (e) { return { prelude: '', names, error: e.message }; }
}

const { frida } = await loadFrida();
let session = null, probe = null, kits = { prelude: '', names: [] }, detached = null;
// Saved changes in the order they were applied: undone newest first, like a stack, because each
// change restores what was there before it.
const scripts = new Map();

const wrap = code => `const cleanup = [];
const ctx = { onCleanup(fn) { if (typeof fn !== 'function') throw new TypeError('ctx.onCleanup needs a function.'); cleanup.push(fn); } };
${kits.prelude}
let cleaned = false;
function runCleanup() { if (cleaned) return true; cleaned = true; let error; while (cleanup.length) { try { cleanup.pop()(); } catch (e) { error = e; } } if (error) throw error; return true; }
rpc.exports = {
  async start() { return await (async function (ctx) {
${code}
  })(ctx); },
  cleanup() { return runCleanup(); },
  dispose() { try { runCleanup(); } catch {} },
};
`;

async function remove(name) {
  const script = scripts.get(name);
  if (!script) return;
  scripts.delete(name);
  let failure = null;
  try { await script.exports.cleanup(); } catch (error) { failure = error; }
  try { await script.unload(); } catch {}
  if (failure) throw failure;
}

async function reset() {
  const errors = [];
  for (const name of [...scripts.keys()].reverse()) { try { await remove(name); } catch (error) { errors.push(error.message); } }
  if (errors.length) throw new Error(errors.join('; '));
}

async function dispatch(request) {
  const { operation } = request;
  if (operation === 'attach') {
    if (session) throw new Error('Already attached.');
    const device = await frida.getLocalDevice();
    session = await device.attach(Number(request.pid));
    session.detached.connect(reason => { detached = String(reason); write({ event: 'detached', reason: detached }); });
    probe = await session.createScript(await fs.readFile(path.join(here, 'probe-agent.js'), 'utf8'));
    probe.message.connect(message => { if (message.type === 'send' && message.payload?.type === 'exit') write({ event: 'exit', code: Number(message.payload.code) >>> 0 }); });
    probe.logHandler = () => {};
    await probe.load();
    const status = await probe.exports.status();
    kits = await loadKits(status.architecture, (await probe.exports.modules()).map(m => m.name));
    return { ...status, kits: kits.names, ...(kits.error ? { kitsError: kits.error } : {}) };
  }
  if (!session) throw new Error('Attach first.');
  if (detached) throw new Error(`The app’s process ended (${detached}).`);
  if (operation === 'status') return { ...(await probe.exports.status()), changes: [...scripts.keys()], kits: kits.names, ...(kits.error ? { kitsError: kits.error } : {}) };
  if (operation === 'modules') return probe.exports.modules();
  if (operation === 'inspect-module') return probe.exports.inspect(String(request.value));
  if (operation === 'ready') return probe.exports.ready();
  if (operation === 'remove') { await remove(String(request.id)); return { removed: request.id }; }
  if (operation === 'reset') { await reset(); return { reset: true }; }
  if (operation !== 'apply') throw new Error('This operation needs a different runtime provider.');
  const name = String(request.id), code = String(request.value);
  if (code.length > 100000) throw new Error('Source exceeds 100 KB.');
  const errors = [], log = [];
  const script = await session.createScript(wrap(code));
  script.message.connect(message => { if (message.type === 'error') errors.push([message.description, message.stack].filter(Boolean).join('\n')); });
  script.logHandler = (level, text) => { if (log.join('\n').length < 4000) log.push(`${level}: ${text}`); };
  await remove(name);
  try {
    await script.load();
    const result = await script.exports.start();
    if (errors.length) throw new Error(errors.join('; '));
    scripts.set(name, script);
    return { id: name, pid: Number(request.pid) || session.pid, inProcess: true, result, ...(log.length ? { log: log.join('\n').slice(0, 4000) } : {}) };
  } catch (error) {
    try { await script.exports.cleanup(); } catch {}
    try { await script.unload(); } catch {}
    const message = error?.message || String(error);
    throw new Error(errors.length && !errors.includes(message) ? `${message}; ${errors.join('; ')}` : message);
  }
}

// One request at a time, in order, as native-host.py does.
let tail = Promise.resolve();
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', line => {
  tail = tail.then(async () => {
    let request = null;
    try {
      if (line.length > 262144) throw new Error('Request too large.');
      request = JSON.parse(line);
      write({ id: request.requestID, result: await dispatch(request) });
    } catch (error) { write({ id: request?.requestID ?? null, error: error?.message || String(error) }); }
  });
});
lines.on('close', () => {
  tail.then(async () => {
    try { if (!detached) await reset(); } catch {}
    try { if (session && !detached) await session.detach(); } catch {}
    process.exit(0);
  });
});
