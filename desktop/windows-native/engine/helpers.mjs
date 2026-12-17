// The UI kits' helper DLLs (desktop/windows-native/kits, KIT_HELPERS), put where any app can load
// them. A UWP app such as Calculator runs in an AppContainer, which cannot read BeeDazzle's install
// folder, so LoadLibrary of a helper there fails with access denied. Frida solves the same problem
// for its own agent with a folder of its own that ALL APPLICATION PACKAGES may read; the engine does
// the same: it copies the helpers this architecture needs into %LOCALAPPDATA%\BeeDazzle\helpers\<hash>,
// a folder that gets read-and-run rights for ALL APPLICATION PACKAGES (and the restricted ones) before
// anything is written into it, so every file inherits them, then checks each copy against its pinned
// SHA-256. The folder is named by the helpers' hashes: a new kit build gets a new folder, and a copy
// that an app still has loaded is never overwritten. Windows only; errors are thrown, not hidden.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// ALL APPLICATION PACKAGES and ALL RESTRICTED APPLICATION PACKAGES: read and execute, inherited.
const GRANTS = ['*S-1-15-2-1:(OI)(CI)(RX)', '*S-1-15-2-2:(OI)(CI)(RX)'];

// helpers: KIT_HELPERS ({ name, file, sha256, arch? }, file relative to kitsDir); arch: Frida's
// Process.arch. Returns { dir, paths: { name: file } } for kitPrelude({ helpers: paths }).
export async function stageHelpers({ kitsDir, helpers = [], arch, base, env = process.env, run = promisify(execFile), fs = fsp } = {}) {
  const wanted = helpers.filter(h => !h.arch || h.arch === arch);
  if (!wanted.length) return { dir: null, paths: {} };
  const names = new Set();
  for (const h of wanted) {
    const name = path.win32.basename(h.file);
    if (names.has(name.toLowerCase())) throw new Error(`Two kit helpers are both called ${name}.`);
    names.add(name.toLowerCase());
    if (!/^[a-f0-9]{64}$/.test(h.sha256 || '')) throw new Error(`The kit helper ${h.file} has no pinned SHA-256.`);
  }
  const root = base || path.join(env.LOCALAPPDATA || path.join(env.USERPROFILE || '', 'AppData', 'Local'), 'BeeDazzle', 'helpers');
  const key = sha256(wanted.map(h => `${path.win32.basename(h.file)}:${h.sha256}`).sort().join('\n')).slice(0, 16);
  const paths = dir => Object.fromEntries(wanted.map(h => [h.name, path.join(dir, path.win32.basename(h.file))]));
  const intact = async dir => {
    for (const h of wanted) { try { if (sha256(await fs.readFile(path.join(dir, path.win32.basename(h.file)))) !== h.sha256) return false; } catch { return false; } }
    return true;
  };
  const ready = path.join(root, key);
  if (await intact(ready)) return { dir: ready, paths: paths(ready) };
  // The sources must be the pinned files before anything is copied.
  const sources = [];
  for (const h of wanted) {
    const bytes = await fs.readFile(path.join(kitsDir, ...h.file.split('/')));
    if (sha256(bytes) !== h.sha256) throw new Error(`The kit helper ${h.file} does not match its pinned SHA-256. Install BeeDazzle again from beedazzle.app.`);
    sources.push({ name: path.win32.basename(h.file), bytes });
  }
  await fs.mkdir(root, { recursive: true });
  const staging = path.join(root, `${key}.${process.pid}.${randomBytes(4).toString('hex')}.part`);
  await fs.mkdir(staging);
  try {
    const icacls = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
    try { await run(icacls, [staging, '/grant', ...GRANTS, '/Q'], { windowsHide: true, timeout: 30000 }); }
    catch (error) { throw new Error(`Windows did not let BeeDazzle open its helper folder to packaged apps (icacls: ${String(error.stderr || error.stdout || error.message).trim().slice(0, 300)}).`); }
    for (const { name, bytes } of sources) await fs.writeFile(path.join(staging, name), bytes, { flag: 'wx' });
    if (!await intact(staging)) throw new Error('A copied kit helper does not match its pinned SHA-256.');
    // The finished folder appears at once; one left damaged (or in use) gets a fresh name instead.
    let dir = ready;
    try { await fs.rename(staging, dir); }
    catch { if (await intact(ready)) { await fs.rm(staging, { recursive: true, force: true }); dir = ready; } else { dir = `${ready}-${randomBytes(4).toString('hex')}`; await fs.rename(staging, dir); } }
    return { dir, paths: paths(dir) };
  } catch (error) { await fs.rm(staging, { recursive: true, force: true }).catch(() => {}); throw error; }
}
