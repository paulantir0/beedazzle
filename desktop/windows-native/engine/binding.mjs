// The bundled Frida's binary, unpacked on first use. The download carries frida_binding.node
// brotli-compressed (frida_binding.node.br: about 44 MB in the zip instead of 60), with binding.json
// naming the original's size and pinned SHA-256 (scripts/build-windows.mjs). The first time the
// engine is needed it writes the original next to it, checked byte for byte against that hash, so
// what runs is exactly Frida's published file. An install folder BeeDazzle cannot write to gets a
// copy of the Frida folder in BeeDazzle's data folder instead.
import fsp from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export const BINDING = ['node_modules', 'frida', 'build', 'frida_binding.node'];
const exists = file => fsp.stat(file).then(s => s, () => null);

// Unpacks `source` (.br) to `target`, returning false (and leaving nothing behind) when the result is
// not the pinned file.
async function unpack(source, target, pin) {
  const part = `${target}.${process.pid}.${Date.now()}.part`;
  const hash = createHash('sha256');
  let size = 0;
  const count = new Transform({ transform(chunk, _, done) { hash.update(chunk); size += chunk.length; done(null, chunk); } });
  try {
    await pipeline(createReadStream(source), zlib.createBrotliDecompress(), count, createWriteStream(part, { flags: 'wx', mode: 0o755 }));
    if (size !== pin.size || hash.digest('hex') !== pin.sha256) { await fsp.rm(part, { force: true }); return false; }
    try { await fsp.rename(part, target); }
    catch (error) { await fsp.rm(part, { force: true }); if ((await exists(target))?.size !== pin.size) throw error; } // another process won the race
    return true;
  } catch (error) { await fsp.rm(part, { force: true }).catch(() => {}); throw error; }
}

// The Frida folder to use, with its binary in place: { dir } or { dir: null, reason }.
// dataDir: where to put a copy when fridaDir cannot be written to.
export async function prepareFrida(fridaDir, { dataDir } = {}) {
  const target = path.join(fridaDir, ...BINDING);
  let pin = null;
  try { pin = JSON.parse(await fsp.readFile(path.join(fridaDir, 'binding.json'), 'utf8')); } catch {}
  const have = await exists(target);
  // A layout with the binary unpacked (development, the tests, or an earlier first use).
  if (have && (!pin || have.size === pin.size)) return { dir: fridaDir };
  const missing = { dir: null, reason: 'This copy of BeeDazzle has no native engine. Install the latest BeeDazzle from beedazzle.app.' };
  if (!pin || !/^[a-f0-9]{64}$/.test(pin.sha256 || '') || !Number.isInteger(pin.size) || !await exists(target + '.br')) return missing;
  const damaged = { dir: null, reason: 'BeeDazzle’s native engine is damaged. Install BeeDazzle again from beedazzle.app.' };
  try { return await unpack(target + '.br', target, pin) ? { dir: fridaDir, unpacked: true } : damaged; }
  catch (error) {
    if (!dataDir || !['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw error;
  }
  // Read-only install: the same Frida folder in the data folder, keyed by the binary's hash.
  const copy = path.join(dataDir, 'engine', `frida-${pin.sha256.slice(0, 16)}`);
  const copied = path.join(copy, ...BINDING);
  if ((await exists(copied))?.size === pin.size) return { dir: copy };
  for (const file of await files(fridaDir)) {
    if (file === path.join(...BINDING) + '.br' || file === path.join(...BINDING)) continue;
    await fsp.mkdir(path.dirname(path.join(copy, file)), { recursive: true });
    await fsp.copyFile(path.join(fridaDir, file), path.join(copy, file));
  }
  await fsp.mkdir(path.dirname(copied), { recursive: true });
  return await unpack(target + '.br', copied, pin) ? { dir: copy, unpacked: true } : damaged;
}

async function files(dir, base = '') {
  const out = [];
  for (const entry of await fsp.readdir(path.join(dir, base), { withFileTypes: true })) {
    const rel = path.join(base, entry.name);
    if (entry.isDirectory()) out.push(...await files(dir, rel)); else if (entry.isFile()) out.push(rel);
  }
  return out;
}
