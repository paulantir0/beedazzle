#!/usr/bin/env node
// Builds dist/BeeDazzle-windows-x64.zip: one folder BeeDazzle\ with Electron 45.6.1 for win32-x64
// (its electron.exe as BeeDazzle.exe, carrying BeeDazzle's icon and version information, and its
// other runtime files unchanged), resources\app (the entry that loads desktop\host\host.mjs),
// desktop\ (the shell and companion; no Swift sources or plists), frida\ (the native engine's
// pinned Frida, its binary brotli-compressed: about 44 MB of the zip, 170 MB once unpacked on first
// use), extension\, beedazzle.ico, VERSION and THIRD_PARTY_LICENSES.txt.
//   node scripts/build-windows.mjs [outDir]
// Runs on Linux and Windows alike: Node itself reads the official zip, edits the exe's resources
// (with resedit, plain JavaScript) and writes ours, so the build needs no unzip, rcedit, Wine or
// image tools, and the same inputs give the same bytes.
// BEEDAZZLE_ELECTRON_ZIP=<path> uses a local copy of the official zip; it is verified just the same.
// The zips' SHA-256 values are the trust anchor: they were copied from
// https://github.com/electron/electron/releases/download/v45.6.1/SHASUMS256.txt, so a changed
// download (or mirror) is refused. The binaries' values were taken from inside those verified zips.
// This file also holds what the Linux build (scripts/build-linux.mjs) shares.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { companionVersion, runDirectly } from './companion-version.mjs';

export const ELECTRON_VERSION = '45.6.1';
export const electronUrl = (name) => `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${name}`;
export const ELECTRON_ZIP_NAME = `electron-v${ELECTRON_VERSION}-win32-x64.zip`;
const ELECTRON_ZIP_SHA256 = 'e7677a96d51a3c6f4eb6b3d9fc68600f50720e31b9d9ce2f5afab1bbe091348d';
// electron.exe inside that zip, before BeeDazzle's icon and version information go in.
const ELECTRON_EXE_SHA256 = '31ad458e4d8d04164652574f4cbf9cf05e3e661975110e58585bbdcd1b035f32';
export const BUNDLE = 'BeeDazzle';
export const ARCHIVE_NAME = 'BeeDazzle-windows-x64.zip';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The tests build with tiny fake Electron zips and Frida tarballs. The override names say what they
// are for, and a release build in CI refuses them so a real download can never carry a test binary.
// pins: { key: [override variable, pinned SHA-256] }.
export function pinsFrom(env, pins) {
  const over = Object.fromEntries(Object.entries(pins).map(([key, [name]]) => [key, env[name]]));
  const test = Object.values(over).some(Boolean);
  if (test && env.CI === 'true' && env.BEEDAZZLE_RELEASE === '1') {
    throw new Error('BEEDAZZLE_TEST_*_SHA256 are for tests only; a release build uses the pinned Electron and Frida hashes.');
  }
  for (const v of Object.values(over)) if (v && !/^[a-f0-9]{64}$/.test(v)) throw new Error('A test hash must be 64 lowercase hex characters.');
  if (test) console.warn('Warning: using test hashes. Do not publish this build.');
  return { ...Object.fromEntries(Object.entries(pins).map(([key, [, pin]]) => [key, over[key] || pin])), test };
}
export const electronPins = (env = process.env) => pinsFrom(env, {
  zip: ['BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256', ELECTRON_ZIP_SHA256],
  exe: ['BEEDAZZLE_TEST_ELECTRON_EXE_SHA256', ELECTRON_EXE_SHA256],
});

// ---- zip reading -------------------------------------------------------------------------------

// A zip entry name we are willing to write to disk: relative, forward or back slashes as
// separators, no "." or ".." segments, no drive letters, no NUL, no ":" (NTFS alternate streams).
export function safeEntryName(raw) {
  const name = raw.replaceAll('\\', '/');
  const dir = name.endsWith('/');
  const parts = (dir ? name.slice(0, -1) : name).split('/');
  if (!name || name.startsWith('/') || /[\0:]/.test(name) || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`Unsafe path in zip: ${JSON.stringify(raw)}`);
  }
  return { name: parts.join('/') + (dir ? '/' : ''), dir };
}

// Parses the central directory of a zip held in memory. Every name is checked before anything is
// returned, so a single bad entry rejects the whole archive. Symbolic links (Unix mode in the
// external attributes), encryption and ZIP64 are refused: none of our inputs use them.
// mode is the entry's Unix permission bits when a Unix zip tool wrote it, otherwise null.
export function readZip(buf) {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip file (no end of central directory).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error('ZIP64 archives are not supported.');
  const entries = [];
  const seen = new Set();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip central directory.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const madeBy = buf.readUInt16LE(p + 4) >> 8;
    const attrs = buf.readUInt32LE(p + 38);
    const local = buf.readUInt32LE(p + 42);
    const raw = buf.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    p += 46 + nameLen + extraLen + commentLen;
    const { name, dir } = safeEntryName(raw);
    if (flags & 1) throw new Error(`Encrypted zip entry: ${name}`);
    if (csize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error('ZIP64 archives are not supported.');
    if (madeBy === 3 && ((attrs >>> 16) & 0o170000) === 0o120000) throw new Error(`Symbolic link in zip: ${name}`);
    if (method !== 0 && method !== 8) throw new Error(`Unsupported compression in zip entry: ${name}`);
    const key = name.toLowerCase(); // Windows file names ignore case: two such entries would collide.
    if (seen.has(key)) throw new Error(`Duplicate zip entry: ${name}`);
    seen.add(key);
    entries.push({
      name, dir, size,
      mode: madeBy === 3 ? (attrs >>> 16) & 0o7777 : null,
      read() {
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`Corrupt zip entry: ${name}`);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const packed = buf.subarray(start, start + csize);
        const data = method === 8 ? zlib.inflateRawSync(packed, { maxOutputLength: Math.max(size, 1) }) : Buffer.from(packed);
        if (data.length !== size || zlib.crc32(data) !== crc) throw new Error(`Zip entry failed its check: ${name}`);
        return data;
      },
    });
  }
  return entries;
}

// Writes every file entry under dir, refusing anything that would land outside it.
export function extractZip(buf, dir) {
  const base = path.resolve(dir);
  for (const e of readZip(buf)) {
    const target = path.resolve(base, ...e.name.split('/').filter(Boolean));
    if (target !== base && !target.startsWith(base + path.sep)) throw new Error(`Unsafe path in zip: ${e.name}`);
    if (e.dir) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.read());
  }
}

// ---- zip writing (same approach as scripts/pack-extension.mjs) ----------------------------------

// 2026-01-01 00:00 in DOS time, so the same files give the same archive.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

// files: [{ name, data, mode? }]; mode (Unix permission bits, default 0o644) matters only to
// unzip tools that keep it. Entries up to 4 GiB each and in total: no ZIP64.
export function writeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name: entryName, data, mode = 0o644 } of files) {
    const name = Buffer.from(entryName);
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt16LE(DOS_TIME, 10);
    head.writeUInt16LE(DOS_DATE, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    locals.push(head, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(0x031e, 4); // made by: Unix, 3.0
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(DOS_TIME, 12);
    dir.writeUInt16LE(DOS_DATE, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(((0o100000 | (mode & 0o777)) << 16) >>> 0, 38); // a regular file, -rw-r--r-- by default
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += head.length + name.length + packed.length;
    if (offset > 0xffffffff) throw new Error('The bundle is too large for a plain zip.');
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBuf, end]);
}

// ---- icon --------------------------------------------------------------------------------------

// Decodes an 8-bit RGBA, non-interlaced PNG (what desktop/assets/BeeDazzle.png is).
function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Not a PNG.');
  let width = 0, height = 0;
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error('The icon artwork must be an 8-bit RGBA, non-interlaced PNG.');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[y * stride + x - 4] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? out[(y - 1) * stride + x - 4] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (filter !== 0) throw new Error('Corrupt PNG filter.');
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, data: out };
}

function encodePng(width, height, data) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(Buffer.from([0]), data.subarray(y * width * 4, (y + 1) * width * 4));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Box-filter downscale with premultiplied alpha, so transparent edges don't turn dark.
function resize({ width, height, data }, size) {
  const out = Buffer.alloc(size * size * 4);
  for (let oy = 0; oy < size; oy++) {
    const y0 = (oy * height) / size, y1 = ((oy + 1) * height) / size;
    for (let ox = 0; ox < size; ox++) {
      const x0 = (ox * width) / size, x1 = ((ox + 1) * width) / size;
      let r = 0, g = 0, b = 0, a = 0, w = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const wt = wy * (Math.min(x + 1, x1) - Math.max(x, x0));
          const i = (y * width + x) * 4;
          const al = data[i + 3] * wt;
          r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; a += al; w += wt;
        }
      }
      const o = (oy * size + ox) * 4;
      if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
      out[o + 3] = Math.round(a / w);
    }
  }
  return out;
}

// The app's artwork as one square PNG (the Linux bundle's beedazzle.png).
export const pngIcon = (png, size) => encodePng(size, size, resize(decodePng(png), size));

// An .ico whose entries are PNG images (valid on Windows Vista and later). Sizes are the ones
// Explorer, the Start menu and the taskbar ask for at 100-200% scaling; 256 is stored as 0.
export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];
export function makeIco(png) {
  const source = decodePng(png);
  const images = ICON_SIZES.map((s) => encodePng(s, s, resize(source, s)));
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i, s = ICON_SIZES[i] % 256;
    head[e] = s; head[e + 1] = s;
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(img.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([head, ...images]);
}

// ---- Electron ----------------------------------------------------------------------------------

// The official zip `name`, checked against its pinned SHA-256: BEEDAZZLE_ELECTRON_ZIP if set, else
// the copy in dist/cache, else a fresh download (kept there for the next build and for staging).
export async function electronZip(root, name, pin) {
  return pinnedDownload(root, { name, url: electronUrl(name), pin, local: process.env.BEEDAZZLE_ELECTRON_ZIP, what: 'Electron' });
}

// A pinned input: the file at `local` if given, else dist/cache/<name>, else `url` (then kept in
// dist/cache). Whatever the source, its SHA-256 must be `pin`.
export async function pinnedDownload(root, { name, url, pin, local, what }) {
  const check = (bytes, where) => {
    if (sha256(bytes) !== pin) throw new Error(`${where} is not the official ${name} (SHA-256 mismatch).`);
    return bytes;
  };
  if (local) return check(fs.readFileSync(local), local);
  const cache = path.join(root, 'dist/cache', name);
  if (fs.existsSync(cache)) {
    const bytes = fs.readFileSync(cache);
    if (sha256(bytes) === pin) return bytes;
    fs.rmSync(cache); // a partial or replaced download: fetch it again
  }
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${what} (${res.status}).`);
  const bytes = check(Buffer.from(await res.arrayBuffer()), url);
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache + '.part', bytes);
  fs.renameSync(cache + '.part', cache);
  return bytes;
}

// ---- Frida (the native engine, desktop/windows-native/engine) -----------------------------------

// Frida's official Node-API build: the npm package (its JavaScript API, build/src/frida.js) and the
// prebuilt binary from https://github.com/frida/frida/releases/tag/<version>, both pinned like
// Electron. The x64 binary also carries Frida's 32-bit helper and agent, so it reaches 32-bit apps.
// They go into the bundle unchanged as frida/node_modules/frida, beside two small stand-ins for
// frida.js's own dependencies (FRIDA_SHIMS). linux-x64 is only for the engine's tests on Linux.
// The npm tarball's SHA-256 was checked against the registry's sha512 integrity value; the
// binaries' values were taken from inside the verified tarballs.
export const FRIDA_VERSION = '17.32.1';
const FRIDA_PACKAGE = { name: `frida-${FRIDA_VERSION}.tgz`, url: `https://registry.npmjs.org/frida/-/frida-${FRIDA_VERSION}.tgz`, sha256: 'e11364eaa87faf43b90dc1daf669f08fd2a82f035c3afb792113e91167678190' };
const FRIDA_BINARIES = {
  'win32-x64': { sha256: '35167101d538ef70c4fa2658ef0ab93599b28154f1f5faaecf80a67779ce288d', binding: 'c75dcf35d39c810a81a98256e76e64b1bbfa4b378a5a35beb797610b88229332' },
  'linux-x64': { sha256: '51ad87914a9efaf14bdcd9fd9d01c7079f97a49e5b3fde3c923e7e5f590c7c60', binding: '8128480a389f8b7f194cc7d921fe16310c68f641c4a162181597e654a60b44aa' },
};
const fridaBinaryName = (platform) => `frida-v${FRIDA_VERSION}-napi-v8-${platform}.tar.gz`;
export const fridaUrl = (name) => `https://github.com/frida/frida/releases/download/${FRIDA_VERSION}/${name}`;
// What frida.js imports. A new Frida that needs more fails the build instead of failing at run time.
const FRIDA_IMPORTS = ['bindings', 'util', 'minimatch', 'stream'];
// frida.js loads its binary through `bindings` and uses Minimatch only to find a process by name
// (Device.getProcess, which BeeDazzle never calls). These replace both packages.
export const FRIDA_SHIMS = [
  { name: 'node_modules/bindings/package.json', data: '{ "name": "bindings", "version": "0.0.0-beedazzle", "private": true, "type": "module", "exports": "./index.js" }\n' },
  { name: 'node_modules/bindings/index.js', data: "// BeeDazzle's stand-in for the bindings package: the bundled Frida's binary is always in one place.\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport default function bindings() { return require('../frida/build/frida_binding.node'); }\n" },
  { name: 'node_modules/minimatch/package.json', data: '{ "name": "minimatch", "version": "0.0.0-beedazzle", "private": true, "type": "module", "exports": "./index.js" }\n' },
  { name: 'node_modules/minimatch/index.js', data: "// BeeDazzle's stand-in for minimatch: `*` matches anything, everything else is literal.\nexport class Minimatch {\n  constructor(pattern) { this.re = new RegExp('^' + String(pattern).split('*').map((s) => s.replace(/[.+?^${}()|[\\]\\\\]/g, '\\\\$&')).join('.*') + '$'); }\n  match(name) { return this.re.test(name); }\n}\n" },
].map((f) => ({ ...f, data: Buffer.from(f.data) }));

// The tests build with small fake Frida tarballs, as with Electron.
export const fridaPins = (env = process.env, platform = 'win32-x64') => pinsFrom(env, {
  package: ['BEEDAZZLE_TEST_FRIDA_PACKAGE_SHA256', FRIDA_PACKAGE.sha256],
  binary: ['BEEDAZZLE_TEST_FRIDA_BINARY_SHA256', FRIDA_BINARIES[platform].sha256],
  binding: ['BEEDAZZLE_TEST_FRIDA_BINDING_SHA256', FRIDA_BINARIES[platform].binding],
});

// The two verified tarballs (BEEDAZZLE_FRIDA_PACKAGE / BEEDAZZLE_FRIDA_BINARY are local copies).
export async function fridaInputs(root, pins, platform = 'win32-x64') {
  if (!FRIDA_BINARIES[platform]) throw new Error(`No pinned Frida build for ${platform}.`);
  const binary = fridaBinaryName(platform);
  return {
    package: await pinnedDownload(root, { name: FRIDA_PACKAGE.name, url: FRIDA_PACKAGE.url, pin: pins.package, local: process.env.BEEDAZZLE_FRIDA_PACKAGE, what: 'Frida' }),
    binary: await pinnedDownload(root, { name: binary, url: fridaUrl(binary), pin: pins.binary, local: process.env.BEEDAZZLE_FRIDA_BINARY, what: 'Frida' }),
  };
}

// The regular files of a .tar.gz, by name. Links, devices and unsafe names are refused.
export function readTarGz(bytes) {
  const tar = zlib.gunzipSync(bytes, { maxOutputLength: 1 << 30 });
  const files = new Map();
  const text = (b) => b.toString('utf8').replace(/\0.*$/s, '');
  let longName = null;
  for (let p = 0; p + 512 <= tar.length;) {
    const head = tar.subarray(p, p + 512);
    if (head.every((b) => b === 0)) break;
    const size = parseInt(text(head.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 48);
    const body = tar.subarray(p + 512, p + 512 + size);
    p += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = text(body); continue; }
    if (type === 'x' || type === 'g') { const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8')); if (m && type === 'x') longName = m[1]; continue; }
    const prefix = text(head.subarray(345, 500));
    const raw = longName ?? (prefix ? `${prefix}/${text(head.subarray(0, 100))}` : text(head.subarray(0, 100)));
    longName = null;
    if (type === '5') continue;
    if (type !== '0' && type !== '7') throw new Error(`Unexpected entry in a Frida tarball: ${raw}`);
    files.set(safeEntryName(raw).name, Buffer.from(body));
  }
  return files;
}

// Frida's files as the bundle carries them, relative to its frida\ folder.
// The bundle carries frida_binding.node brotli-compressed (quality 10: about 44 MB in the zip instead
// of 60) with binding.json naming the original's size and SHA-256; the engine unpacks and checks it on
// first use (desktop/windows-native/engine/binding.mjs). Compressing takes minutes, so the result is
// kept in dist/cache next to the downloads, per binary.
export const FRIDA_BROTLI_QUALITY = 10;
export function compressBinding(binding, { root, quality = FRIDA_BROTLI_QUALITY } = {}) {
  const cache = root && path.join(root, 'dist/cache', `frida_binding-${sha256(binding).slice(0, 16)}-q${quality}.br`);
  if (cache && fs.existsSync(cache)) {
    const kept = fs.readFileSync(cache);
    try { if (zlib.brotliDecompressSync(kept, { maxOutputLength: binding.length + 1 }).equals(binding)) return kept; } catch {}
    fs.rmSync(cache);
  }
  const packed = zlib.brotliCompressSync(binding, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: binding.length } });
  if (cache) { fs.mkdirSync(path.dirname(cache), { recursive: true }); fs.writeFileSync(cache + '.part', packed); fs.renameSync(cache + '.part', cache); }
  return packed;
}
export const BINDING_FILE = 'node_modules/frida/build/frida_binding.node';

// compressed: { root?, quality? } to carry the binary as BINDING_FILE.br plus binding.json.
export function fridaFiles(inputs, pins, { compressed = null } = {}) {
  const pkg = readTarGz(inputs.package), bin = readTarGz(inputs.binary);
  const need = (files, name, where) => { const data = files.get(name); if (!data) throw new Error(`The Frida ${where} has no ${name}.`); return data; };
  const manifest = need(pkg, 'package/package.json', 'package');
  const api = need(pkg, 'package/build/src/frida.js', 'package');
  const binding = need(bin, 'build/frida_binding.node', 'binary');
  if (sha256(binding) !== pins.binding) throw new Error('frida_binding.node inside the Frida binary tarball does not match its pinned SHA-256.');
  const imports = [...api.toString('utf8').matchAll(/^import\s[^'"]*["']([^"']+)["']/gm)].map((m) => m[1]);
  if (imports.join() !== FRIDA_IMPORTS.join()) throw new Error(`frida.js imports ${imports.join(', ')}; the bundle provides ${FRIDA_IMPORTS.join(', ')}.`);
  const files = [
    { name: 'node_modules/frida/package.json', data: manifest },
    { name: 'node_modules/frida/build/src/frida.js', data: api },
    ...FRIDA_SHIMS,
  ];
  if (!compressed) return [...files, { name: BINDING_FILE, data: binding, mode: 0o755 }];
  return [...files, { name: BINDING_FILE + '.br', data: compressBinding(binding, compressed) },
    { name: 'binding.json', data: Buffer.from(JSON.stringify({ file: BINDING_FILE, size: binding.length, sha256: pins.binding }) + '\n') }];
}

// The UI kits' prebuilt helpers (desktop/windows-native/kits/index.mjs, KIT_HELPERS): the bundle
// carries desktop/ already, so a helper in git only has to match its hash; one with a `url` is
// downloaded (pinned the same way) and added. No kits folder yet: nothing to check.
// KIT_HELPERS as [{ file, sha256, url? }], each file a safe name relative to the kits folder.
export async function kitHelpers(root) {
  const index = path.join(root, 'desktop/windows-native/kits/index.mjs');
  if (!fs.existsSync(index)) return [];
  const { KIT_HELPERS = [] } = await import(pathToFileURL(index).href);
  return KIT_HELPERS.map((helper) => {
    const { name } = safeEntryName(String(helper?.file || ''));
    if (!/^[a-f0-9]{64}$/.test(helper?.sha256 || '')) throw new Error(`The kit helper ${name} has no pinned SHA-256.`);
    return { file: name, sha256: helper.sha256, ...(typeof helper.url === 'string' ? { url: helper.url } : {}) };
  });
}
export async function kitHelperFiles(root) {
  const out = [];
  for (const helper of await kitHelpers(root)) {
    const name = helper.file;
    const file = path.join(root, 'desktop/windows-native/kits', ...name.split('/'));
    if (fs.existsSync(file)) {
      if (sha256(fs.readFileSync(file)) !== helper.sha256) throw new Error(`desktop/windows-native/kits/${name} does not match its pinned SHA-256.`);
    } else if (helper.url) {
      out.push({ name: `desktop/windows-native/kits/${name}`, data: await pinnedDownload(root, { name: `kit-${helper.sha256.slice(0, 16)}-${path.posix.basename(name)}`, url: helper.url, pin: helper.sha256, what: `the kit helper ${name}` }) });
    } else throw new Error(`The kit helper desktop/windows-native/kits/${name} is missing.`);
  }
  return out;
}

// What BeeDazzle takes from a verified Electron zip: the program (`binaryName`, checked against its
// own pin), Electron's LICENSE (its text goes into THIRD_PARTY_LICENSES.txt) and the runtime files
// that must sit next to the program, unchanged and sorted by name. Left out: the default app
// (resources/default_app.asar), the `version` file (it would collide with our VERSION on Windows,
// whose file names ignore case) and every locale but en-US. A file the zip marks executable gets
// 0o755, any other 0o644: never setuid (chrome-sandbox included), never writable by others.
export function electronFiles(zipBytes, binaryName, binPin) {
  let binary = null, license = null;
  const files = [];
  for (const e of readZip(zipBytes)) {
    if (e.dir) continue;
    if (e.name === binaryName) binary = e.read();
    else if (e.name === 'LICENSE') license = e.read();
    else if (e.name === 'version' || e.name === 'resources/default_app.asar' || (e.name.startsWith('locales/') && e.name !== 'locales/en-US.pak')) continue;
    else files.push({ name: e.name, data: e.read(), mode: e.mode & 0o111 ? 0o755 : 0o644 });
  }
  if (!binary) throw new Error(`The Electron zip has no ${binaryName}.`);
  if (sha256(binary) !== binPin) throw new Error(`${binaryName} inside the Electron zip does not match its pinned SHA-256.`);
  for (const [what, ok] of [['LICENSE', license], ['locales/en-US.pak', files.some((f) => f.name === 'locales/en-US.pak')], ['LICENSES.chromium.html', files.some((f) => f.name === 'LICENSES.chromium.html')]]) {
    if (!ok) throw new Error(`The Electron zip has no ${what}.`);
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { binary, license: license.toString('utf8'), files };
}

// resources/app, which Electron runs in place of its default app. main.mjs only loads the shell;
// desktopName names the menu entry install-linux.sh writes.
export function appFiles(version) {
  const pkg = { name: 'beedazzle', productName: 'BeeDazzle', version, private: true, type: 'module', main: 'main.mjs', desktopName: 'beedazzle.desktop' };
  return [
    { name: 'resources/app/package.json', data: Buffer.from(JSON.stringify(pkg, null, 2) + '\n') },
    { name: 'resources/app/main.mjs', data: Buffer.from("// BeeDazzle's Electron entry: the window and the companion start in desktop/host/host.mjs.\nimport '../../desktop/host/host.mjs';\n") },
  ];
}

// No two bundle files with one name. On Windows, whose file names ignore case, names that differ
// only in case would overwrite each other too (on Linux BeeDazzle and beedazzle are two files).
export function checkUnique(files, { ignoreCase = false } = {}) {
  const seen = new Set();
  for (const { name } of files) {
    const key = ignoreCase ? name.toLowerCase() : name;
    if (seen.has(key)) throw new Error(`Two bundle files share the name ${name}.`);
    seen.add(key);
  }
  return files;
}

// What BeeDazzle.exe says about itself. Task Manager and Windows' microphone privacy list show
// FileDescription, so it reads BeeDazzle rather than Electron.
export const exeStrings = (version) => ({
  CompanyName: 'BeeDazzle',
  FileDescription: 'BeeDazzle',
  FileVersion: version,
  InternalName: 'BeeDazzle',
  LegalCopyright: `BeeDazzle. Built on Electron ${ELECTRON_VERSION}, Copyright (c) Electron contributors and GitHub Inc. (MIT license).`,
  OriginalFilename: 'BeeDazzle.exe',
  ProductName: 'BeeDazzle',
  ProductVersion: version,
});

// The PE optional header's certificate table (Authenticode): [file offset, size].
export function peCertificate(exe) {
  const pe = exe.readUInt32LE(0x3c);
  if (exe.readUInt32LE(pe) !== 0x4550) throw new Error('Not a Windows executable.');
  const optional = pe + 24;
  const dirs = optional + (exe.readUInt16LE(optional) === 0x20b ? 112 : 96);
  return [exe.readUInt32LE(dirs + 4 * 8), exe.readUInt32LE(dirs + 4 * 8 + 4)];
}

// BeeDazzle.exe: the official electron.exe with BeeDazzle's icon (all sizes of beedazzle.ico) in
// place of Electron's and the version information above. The code and every other resource stay
// as they are. An Authenticode signature, which the edit would break, is dropped (electron.exe has
// none today); the build stays unsigned. Same inputs, same bytes: staging re-derives the exe from
// the verified zip with this function and compares.
export async function brandExe(exe, { version, ico }) {
  let resedit;
  try { resedit = await import('resedit'); }
  catch (err) { throw new Error(`The Windows build needs the resedit package: run npm ci in the repository root. (${err.message})`); }
  const { NtExecutable, NtExecutableResource, Data, Resource } = resedit;
  const pe = NtExecutable.from(exe, { ignoreCert: true });
  const res = NtExecutableResource.from(pe);
  const groups = Resource.IconGroupEntry.fromEntries(res.entries);
  if (groups.length !== 1) throw new Error(`Expected one icon in electron.exe, found ${groups.length}.`);
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups[0].id, groups[0].lang, Data.IconFile.from(ico).icons.map((icon) => icon.data));
  const infos = Resource.VersionInfo.fromEntries(res.entries);
  if (infos.length !== 1) throw new Error(`Expected one version resource in electron.exe, found ${infos.length}.`);
  const [info] = infos;
  const [major, minor, patch] = version.split('.').map(Number);
  const languages = info.getAvailableLanguages();
  if (!languages.length) throw new Error('The version resource of electron.exe has no strings.');
  info.setFileVersion(major, minor, patch, 0, languages[0].lang);
  info.setProductVersion(major, minor, patch, 0, languages[0].lang);
  for (const language of languages) info.setStringValues(language, exeStrings(version));
  info.outputToResourceEntries(res.entries);
  res.outputResource(pe);
  const out = Buffer.from(pe.generate());
  if (peCertificate(out)[1] !== 0) throw new Error('BeeDazzle.exe still carries a signature.');
  return out;
}

// ---- bundle ------------------------------------------------------------------------------------

// Repo files under dir, sorted by code unit so the archive does not depend on the locale.
export function walk(dir, skip = () => false) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.name.startsWith('.') || skip(p, e)) return [];
    if (e.isDirectory()) return walk(p, skip);
    if (!e.isFile()) throw new Error(`Not a regular file: ${p}`); // a symlink would be copied as its target on one OS and not another
    return [p];
  });
}

// The Swift shell and its plists are Mac-only; injection/runtime holds built Mac/Java artifacts;
// the UI kits' src folders hold the sources of their helper DLLs (the built ones are in bin).
export const skipDesktop = (root) => {
  const runtime = path.join(root, 'desktop/injection/runtime'), kits = path.join(root, 'desktop/windows-native/kits');
  return (p, e) => p === runtime || (e.isDirectory() && e.name === 'src' && path.dirname(path.dirname(p)) === kits) || (!e.isDirectory() && /\.(swift|plist)$/i.test(e.name));
};
// desktop/ and extension/ as bundle-relative names ("desktop/host/host.mjs") and source paths.
export function repoFiles(root, base, skip) {
  return walk(path.join(root, base), skip).map((file) => ({ name: `${base}/${path.relative(path.join(root, base), file).split(path.sep).join('/')}`, file }));
}

// The app's artwork as beedazzle.ico, the icon of the shortcut and of BeeDazzle.exe.
export const appIco = (root) => makeIco(fs.readFileSync(path.join(root, 'desktop/assets/BeeDazzle.png')));

// The Electron files the bundle carries, as staging expects them: BeeDazzle.exe (made by
// brandExe from the verified electron.exe) and the unchanged runtime files, with bundle names.
export async function electronBundleFiles(zipBytes, pins, { version, ico }) {
  const electron = electronFiles(zipBytes, 'electron.exe', pins.exe);
  return {
    license: electron.license,
    files: [
      { name: `${BUNDLE}/BeeDazzle.exe`, data: await brandExe(electron.binary, { version, ico }) },
      ...electron.files.map((f) => ({ name: `${BUNDLE}/${f.name}`, data: f.data })),
    ],
  };
}

// Frida's files with bundle names (BeeDazzle/frida/…), from the verified tarballs.
export async function fridaBundleFiles(root, pins = fridaPins()) {
  return fridaFiles(await fridaInputs(root, pins), pins, { compressed: { root } }).map((f) => ({ ...f, name: `${BUNDLE}/frida/${f.name}` }));
}

// Where Frida's licence comes from (the npm package carries none): the wxWindows Library Licence
// 3.1 and the LGPL 2.0 it refers to, as published in Frida's source tree.
export const FRIDA_LICENSE = 'desktop/windows-native/engine/LICENSE-frida.txt';

// The installer the bundle carries for in-app updates: the website's, byte for byte.
export const INSTALLER = { name: 'installer/install-windows.ps1', source: 'web/public/install-windows.ps1' };

export async function bundleFiles(root, zipBytes, pins, frida = fridaPins()) {
  const version = companionVersion(root);
  if (!fs.existsSync(path.join(root, 'desktop/host/host.mjs'))) throw new Error('desktop/host/host.mjs is missing; the Windows bundle has no entry point without it.');
  if (!fs.existsSync(path.join(root, FRIDA_LICENSE))) throw new Error(`${FRIDA_LICENSE} is missing; the bundle carries Frida and must carry its licence.`);
  const ico = appIco(root);
  const electron = await electronBundleFiles(zipBytes, pins, { version, ico });
  const repo = (base, skip) => repoFiles(root, base, skip).map(({ name, file }) => ({ name: `${BUNDLE}/${name}`, data: fs.readFileSync(file) }));
  const crlf = (s) => Buffer.from(s.replace(/\r?\n/g, '\r\n'));
  const licenses = `BeeDazzle for Windows includes Electron ${ELECTRON_VERSION} from\n${electronUrl(ELECTRON_ZIP_NAME)}\n`
    + "BeeDazzle.exe is Electron's electron.exe with BeeDazzle's icon and version information; Electron's\n"
    + 'other files are unmodified (its default app and the locales other than en-US are left out).\n'
    + "Electron's MIT license follows. The notices of Chromium and the other libraries built into Electron\n"
    + 'are in LICENSES.chromium.html in this folder.\n\n' + electron.license
    + `\n\n${'-'.repeat(78)}\n\nBeeDazzle for Windows includes Frida ${FRIDA_VERSION} in the frida folder: its npm package's\n`
    + `build/src/frida.js and package.json from ${FRIDA_PACKAGE.url}\n`
    + `and frida_binding.node from ${fridaUrl(fridaBinaryName('win32-x64'))},\n`
    + "all unmodified. frida/node_modules/bindings and frida/node_modules/minimatch are BeeDazzle's own\n"
    + "small stand-ins for those packages. Frida's licence follows.\n\n" + fs.readFileSync(path.join(root, FRIDA_LICENSE), 'utf8');
  const files = [
    ...electron.files,
    ...appFiles(version).map((f) => ({ name: `${BUNDLE}/${f.name}`, data: f.data })),
    { name: `${BUNDLE}/THIRD_PARTY_LICENSES.txt`, data: crlf(licenses) },
    { name: `${BUNDLE}/VERSION`, data: Buffer.from(version + '\r\n') },
    { name: `${BUNDLE}/beedazzle.ico`, data: ico },
    { name: `${BUNDLE}/${INSTALLER.name}`, data: fs.readFileSync(path.join(root, INSTALLER.source)) },
    ...await fridaBundleFiles(root, frida),
    ...repo('desktop', skipDesktop(root)),
    ...(await kitHelperFiles(root)).map((f) => ({ ...f, name: `${BUNDLE}/${f.name}` })),
    ...repo('extension'),
  ];
  return { version, files: checkUnique(files, { ignoreCase: true }) };
}

// Development: Frida laid out as the bundle has it, for BEEDAZZLE_FRIDA_DIR (the engine's tests
// use linux-x64).   node scripts/build-windows.mjs --frida <dir> [win32-x64|linux-x64]
// compressed: { quality } lays it out as the bundle does (packed binary), to test the first-use unpacking.
export async function layoutFrida(root, dir, platform = 'win32-x64', { compressed = null } = {}) {
  const pins = fridaPins(process.env, platform);
  for (const f of fridaFiles(await fridaInputs(root, pins, platform), pins, { compressed: compressed && { root, ...compressed } })) {
    const target = path.join(dir, ...f.name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.data, { mode: f.mode || 0o644 });
  }
  return dir;
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  if (process.argv[2] === '--frida') {
    if (!process.argv[3]) throw new Error('Name the folder: --frida <dir> [win32-x64|linux-x64]');
    console.log(`Frida ${FRIDA_VERSION} laid out in ${await layoutFrida(root, path.resolve(process.argv[3]), process.argv[4])}`);
    return;
  }
  const out = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
  const pins = electronPins();
  const { version, files } = await bundleFiles(root, await electronZip(root, ELECTRON_ZIP_NAME, pins.zip), pins);
  const zip = writeZip(files);
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, ARCHIVE_NAME);
  fs.writeFileSync(target + '.part', zip);
  fs.renameSync(target + '.part', target);
  console.log(`Built ${target}: BeeDazzle ${version}, ${files.length} files, ${(zip.length / 1048576).toFixed(1)} MB, SHA-256 ${sha256(zip)}`);
}

if (runDirectly(import.meta.filename)) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
