#!/usr/bin/env node
// Builds dist/BeeDazzle-windows-x64.zip: one folder BeeDazzle\ with Electron 45.6.1 for win32-x64
// (its electron.exe as BeeDazzle.exe, carrying BeeDazzle's icon and version information, and its
// other runtime files unchanged), resources\app (the entry that loads desktop\host\host.mjs),
// desktop\ (the shell and companion; no Swift sources or plists), extension\, beedazzle.ico,
// VERSION and THIRD_PARTY_LICENSES.txt.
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

// The tests build with tiny fake Electron zips. The override names say what they are for, and a
// release build in CI refuses them so a real download can never carry a test binary.
// pins: { key: [override variable, pinned SHA-256] }.
export function pinsFrom(env, pins) {
  const over = Object.fromEntries(Object.entries(pins).map(([key, [name]]) => [key, env[name]]));
  const test = Object.values(over).some(Boolean);
  if (test && env.CI === 'true' && env.BEEDAZZLE_RELEASE === '1') {
    throw new Error('BEEDAZZLE_TEST_ELECTRON_*_SHA256 are for tests only; a release build uses the pinned Electron hashes.');
  }
  for (const v of Object.values(over)) if (v && !/^[a-f0-9]{64}$/.test(v)) throw new Error('A test Electron hash must be 64 lowercase hex characters.');
  if (test) console.warn('Warning: using test Electron hashes. Do not publish this build.');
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
  const check = (bytes, where) => {
    if (sha256(bytes) !== pin) throw new Error(`${where} is not the official ${name} (SHA-256 mismatch).`);
    return bytes;
  };
  if (process.env.BEEDAZZLE_ELECTRON_ZIP) return check(fs.readFileSync(process.env.BEEDAZZLE_ELECTRON_ZIP), process.env.BEEDAZZLE_ELECTRON_ZIP);
  const cache = path.join(root, 'dist/cache', name);
  if (fs.existsSync(cache)) {
    const bytes = fs.readFileSync(cache);
    if (sha256(bytes) === pin) return bytes;
    fs.rmSync(cache); // a partial or replaced download: fetch it again
  }
  const url = electronUrl(name);
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download Electron (${res.status}).`);
  const bytes = check(Buffer.from(await res.arrayBuffer()), url);
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache + '.part', bytes);
  fs.renameSync(cache + '.part', cache);
  return bytes;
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

// The Swift shell and its plists are Mac-only; injection/runtime holds built Mac/Java artifacts.
export const skipDesktop = (root) => {
  const runtime = path.join(root, 'desktop/injection/runtime');
  return (p, e) => p === runtime || (!e.isDirectory() && /\.(swift|plist)$/i.test(e.name));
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

export async function bundleFiles(root, zipBytes, pins) {
  const version = companionVersion(root);
  if (!fs.existsSync(path.join(root, 'desktop/host/host.mjs'))) throw new Error('desktop/host/host.mjs is missing; the Windows bundle has no entry point without it.');
  const ico = appIco(root);
  const electron = await electronBundleFiles(zipBytes, pins, { version, ico });
  const repo = (base, skip) => repoFiles(root, base, skip).map(({ name, file }) => ({ name: `${BUNDLE}/${name}`, data: fs.readFileSync(file) }));
  const crlf = (s) => Buffer.from(s.replace(/\r?\n/g, '\r\n'));
  const licenses = `BeeDazzle for Windows includes Electron ${ELECTRON_VERSION} from\n${electronUrl(ELECTRON_ZIP_NAME)}\n`
    + "BeeDazzle.exe is Electron's electron.exe with BeeDazzle's icon and version information; Electron's\n"
    + 'other files are unmodified (its default app and the locales other than en-US are left out).\n'
    + "Electron's MIT license follows. The notices of Chromium and the other libraries built into Electron\n"
    + 'are in LICENSES.chromium.html in this folder.\n\n' + electron.license;
  const files = [
    ...electron.files,
    ...appFiles(version).map((f) => ({ name: `${BUNDLE}/${f.name}`, data: f.data })),
    { name: `${BUNDLE}/THIRD_PARTY_LICENSES.txt`, data: crlf(licenses) },
    { name: `${BUNDLE}/VERSION`, data: Buffer.from(version + '\r\n') },
    { name: `${BUNDLE}/beedazzle.ico`, data: ico },
    ...repo('desktop', skipDesktop(root)),
    ...repo('extension'),
  ];
  return { version, files: checkUnique(files, { ignoreCase: true }) };
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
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
