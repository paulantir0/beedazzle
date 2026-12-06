#!/usr/bin/env node
// Builds dist/BeeDazzle-windows-x64.zip: one folder BeeDazzle\ with the official Node.js
// 22.13.1 win-x64 node.exe, desktop\ (the Node shell and companion; no Swift sources or plists),
// extension\, beedazzle.ico, VERSION, THIRD_PARTY_LICENSES.txt and BeeDazzle.cmd.
//   node scripts/build-windows.mjs [outDir]
// Runs on Linux and Windows alike: Node itself reads the official zip and writes ours, so the
// build needs no unzip, 7-Zip or image tools.
// BEEDAZZLE_NODE_ZIP=<path> uses a local copy of the official zip; it is verified just the same.
// The SHA-256 values below are the trust anchor: they were copied from
// https://nodejs.org/dist/v22.13.1/SHASUMS256.txt, so a changed download (or mirror) is refused
// without needing to check the release key's signature on that file at build time.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { companionVersion } from './companion-version.mjs';

export const NODE_VERSION = '22.13.1';
export const NODE_ZIP_NAME = `node-v${NODE_VERSION}-win-x64.zip`;
export const NODE_ZIP_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ZIP_NAME}`;
const NODE_ZIP_SHA256 = '398a61e250a5584a62a5959e2f69f5d597fc83f1a5ebe3ed8fff29ba39d55f14';
// win-x64/node.exe in the same SHASUMS256.txt; the staging step checks the bundled binary with it.
const NODE_EXE_SHA256 = '8f6945c55a51c893691534e7163372e4cedb62c8ad80a2a975df3f14a19fba16';
export const BUNDLE = 'BeeDazzle';
export const ARCHIVE_NAME = 'BeeDazzle-windows-x64.zip';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The tests build with a tiny fake Node zip. The override names say what they are for, and a
// release build in CI refuses them so a real download can never carry a test binary.
export function nodePins(env = process.env) {
  const zip = env.BEEDAZZLE_TEST_NODE_ZIP_SHA256;
  const exe = env.BEEDAZZLE_TEST_NODE_EXE_SHA256;
  if ((zip || exe) && env.CI === 'true' && env.BEEDAZZLE_RELEASE === '1') {
    throw new Error('BEEDAZZLE_TEST_NODE_*_SHA256 are for tests only; a release build uses the pinned Node.js hashes.');
  }
  for (const v of [zip, exe]) if (v && !/^[a-f0-9]{64}$/.test(v)) throw new Error('A test Node.js hash must be 64 lowercase hex characters.');
  if (zip || exe) console.warn('Warning: using test Node.js hashes. Do not publish this build.');
  return { zip: zip || NODE_ZIP_SHA256, exe: exe || NODE_EXE_SHA256, test: Boolean(zip || exe) };
}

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

export function writeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name: entryName, data } of files) {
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
    dir.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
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

// ---- bundle ------------------------------------------------------------------------------------

async function nodeZip(root, pins) {
  const check = (bytes, where) => {
    if (sha256(bytes) !== pins.zip) throw new Error(`${where} is not the official ${NODE_ZIP_NAME} (SHA-256 mismatch).`);
    return bytes;
  };
  if (process.env.BEEDAZZLE_NODE_ZIP) return check(fs.readFileSync(process.env.BEEDAZZLE_NODE_ZIP), process.env.BEEDAZZLE_NODE_ZIP);
  const cache = path.join(root, 'dist/cache', NODE_ZIP_NAME);
  if (fs.existsSync(cache)) {
    const bytes = fs.readFileSync(cache);
    if (sha256(bytes) === pins.zip) return bytes;
    fs.rmSync(cache); // a partial or replaced download: fetch it again
  }
  console.log(`Downloading ${NODE_ZIP_URL}`);
  const res = await fetch(NODE_ZIP_URL);
  if (!res.ok) throw new Error(`Could not download Node.js (${res.status}).`);
  const bytes = check(Buffer.from(await res.arrayBuffer()), NODE_ZIP_URL);
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache + '.part', bytes);
  fs.renameSync(cache + '.part', cache);
  return bytes;
}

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

// The Swift shell and its plists are Mac-only; injection/runtime holds built Mac/Java artifacts.
export const skipDesktop = (root) => {
  const runtime = path.join(root, 'desktop/injection/runtime');
  return (p, e) => p === runtime || (!e.isDirectory() && /\.(swift|plist)$/i.test(e.name));
};
// desktop/ and extension/ as bundle-relative names ("desktop/host/host.mjs") and source paths.
export function repoFiles(root, base, skip) {
  return walk(path.join(root, base), skip).map((file) => ({ name: `${base}/${path.relative(path.join(root, base), file).split(path.sep).join('/')}`, file }));
}

export function bundleFiles(root, nodeZipBytes, pins) {
  const top = `node-v${NODE_VERSION}-win-x64/`;
  const entries = new Map(readZip(nodeZipBytes).map((e) => [e.name, e]));
  const pick = (name) => {
    const e = entries.get(top + name);
    if (!e) throw new Error(`${NODE_ZIP_NAME} has no ${name}.`);
    return e.read();
  };
  const nodeExe = pick('node.exe');
  if (sha256(nodeExe) !== pins.exe) throw new Error('node.exe inside the Node.js zip does not match its pinned SHA-256.');
  const version = companionVersion(root);
  if (!fs.existsSync(path.join(root, 'desktop/host/host.mjs'))) throw new Error('desktop/host/host.mjs is missing; the Windows bundle has no entry point without it.');
  const desktop = path.join(root, 'desktop');
  const repo = (base, skip) => repoFiles(root, base, skip).map(({ name, file }) => ({ name: `${BUNDLE}/${name}`, data: fs.readFileSync(file) }));
  const crlf = (s) => Buffer.from(s.replace(/\r?\n/g, '\r\n'));
  const licenses = `BeeDazzle for Windows includes Node.js ${NODE_VERSION} (node.exe), unmodified, from\n${NODE_ZIP_URL}\nIts license and the notices of the libraries built into it follow.\n\n` + pick('LICENSE').toString('utf8');
  // %~dp0 is this file's folder with a trailing backslash; quoting it keeps spaces and & safe.
  const cmd = '@echo off\nrem Starts BeeDazzle from this folder (--background: no window, --quit: stop it). It keeps running in the background.\n"%~dp0node.exe" "%~dp0desktop\\host\\host.mjs" %*\nexit /b %ERRORLEVEL%\n';
  const files = [
    { name: `${BUNDLE}/BeeDazzle.cmd`, data: crlf(cmd) },
    { name: `${BUNDLE}/THIRD_PARTY_LICENSES.txt`, data: crlf(licenses) },
    { name: `${BUNDLE}/VERSION`, data: Buffer.from(version + '\r\n') },
    { name: `${BUNDLE}/beedazzle.ico`, data: makeIco(fs.readFileSync(path.join(desktop, 'assets/BeeDazzle.png'))) },
    ...repo('desktop', skipDesktop(root)),
    ...repo('extension'),
    { name: `${BUNDLE}/node.exe`, data: nodeExe },
  ];
  return { version, files };
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const out = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
  const pins = nodePins();
  const { version, files } = bundleFiles(root, await nodeZip(root, pins), pins);
  const zip = writeZip(files);
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, ARCHIVE_NAME);
  fs.writeFileSync(target + '.part', zip);
  fs.renameSync(target + '.part', target);
  console.log(`Built ${target}: BeeDazzle ${version}, ${files.length} files, ${(zip.length / 1048576).toFixed(1)} MB, SHA-256 ${sha256(zip)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
