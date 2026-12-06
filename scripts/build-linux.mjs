#!/usr/bin/env node
// Builds dist/BeeDazzle-linux-x64.tar.gz: one folder BeeDazzle/ with the official Node.js 22.13.1
// linux-x64 `node`, desktop/ (the Node shell and companion; no Swift sources or plists),
// extension/, beedazzle.png, VERSION, THIRD_PARTY_LICENSES.txt and the BeeDazzle launcher.
//   node scripts/build-linux.mjs [outDir]
// Node itself reads the official tarball and writes ours, so the build needs no tar or image
// tools and gives the same bytes for the same inputs.
// BEEDAZZLE_NODE_TARBALL=<path> uses a local copy of the official tarball; it is verified the same.
// The tarball's SHA-256 was copied from https://nodejs.org/dist/v22.13.1/SHASUMS256.txt; the
// binary's was taken from inside that verified tarball (SHASUMS256.txt lists no Linux binary).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { companionVersion } from './companion-version.mjs';
import { pngIcon, repoFiles, sha256, skipDesktop } from './build-windows.mjs';

export const NODE_VERSION = '22.13.1';
export const NODE_TARBALL_NAME = `node-v${NODE_VERSION}-linux-x64.tar.gz`;
export const NODE_TARBALL_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL_NAME}`;
const NODE_TARBALL_SHA256 = '666148b9fe0c7e1301cc1b029e33a45e9e4a893f68d2d2bb1cc88a931a88a004';
const NODE_BIN_SHA256 = 'a3627568bc920247f5edecc025a040bfa3c3f76bf3456ac424f6ac76aa5e6a47';
export const BUNDLE = 'BeeDazzle';
export const ARCHIVE_NAME = 'BeeDazzle-linux-x64.tar.gz';
// What the launcher runs; staging and the installer look for exactly this line.
export const LAUNCH_LINE = 'exec "$here/node" "$here/desktop/host/host.mjs" "$@"';

// Tests build with a tiny fake tarball. A release build in CI refuses the overrides, so a real
// download can never carry a test binary.
export function nodePins(env = process.env) {
  const tarball = env.BEEDAZZLE_TEST_NODE_TARBALL_SHA256;
  const bin = env.BEEDAZZLE_TEST_NODE_BIN_SHA256;
  if ((tarball || bin) && env.CI === 'true' && env.BEEDAZZLE_RELEASE === '1') {
    throw new Error('BEEDAZZLE_TEST_NODE_*_SHA256 are for tests only; a release build uses the pinned Node.js hashes.');
  }
  for (const v of [tarball, bin]) if (v && !/^[a-f0-9]{64}$/.test(v)) throw new Error('A test Node.js hash must be 64 lowercase hex characters.');
  if (tarball || bin) console.warn('Warning: using test Node.js hashes. Do not publish this build.');
  return { tarball: tarball || NODE_TARBALL_SHA256, bin: bin || NODE_BIN_SHA256, test: Boolean(tarball || bin) };
}

// ---- tar ---------------------------------------------------------------------------------------

const octal = (buf, at, len) => {
  const text = buf.toString('latin1', at, at + len).replace(/\0.*$/s, '').trim();
  if (!/^[0-7]*$/.test(text)) throw new Error('Corrupt tar header.');
  return text ? parseInt(text, 8) : 0;
};
const cString = (buf, at, len) => buf.toString('utf8', at, at + len).replace(/\0.*$/s, '');

// Reads a plain (already gunzipped) tar: ustar names with their prefix, GNU long names and pax
// "path" records. Returns { name, type, mode, data } for every entry; names are not checked here,
// readTarSafe does that.
export function readTar(buf) {
  const out = [];
  let p = 0, longName = null;
  while (p + 512 <= buf.length) {
    const head = buf.subarray(p, p + 512);
    if (head.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : head[i];
    if (sum !== octal(head, 148, 8)) throw new Error('Corrupt tar header (checksum).');
    const size = octal(head, 124, 12);
    const type = String.fromCharCode(head[156] || 48);
    const data = buf.subarray(p + 512, p + 512 + size);
    if (data.length !== size) throw new Error('Truncated tar archive.');
    p += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = cString(data, 0, data.length); continue; }
    if (type === 'x') {
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    if (type === 'g') continue;
    const prefix = head.toString('latin1', 257, 263) === 'ustar\0' ? cString(head, 345, 155) : '';
    const name = longName ?? (prefix ? prefix + '/' : '') + cString(head, 0, 100);
    longName = null;
    out.push({ name, type, mode: octal(head, 100, 8), data });
  }
  return out;
}

// Every entry must be a regular file or a folder with a relative name inside the archive.
export function readTarSafe(buf) {
  const entries = readTar(buf);
  for (const e of entries) {
    const parts = e.name.replace(/\/$/, '').split('/');
    if (!e.name || e.name.startsWith('/') || e.name.includes('\0') || e.name.includes('\\') || parts.some((s) => s === '' || s === '.' || s === '..')) {
      throw new Error(`Unsafe path in tar: ${JSON.stringify(e.name)}`);
    }
    if (e.type !== '0' && e.type !== '5') throw new Error(`Only files and folders are allowed in the archive: ${e.name}`);
  }
  return entries;
}

// ustar, sorted and with fixed owner and time, so the same files give the same archive.
const MTIME = Date.UTC(2026, 0, 1) / 1000;
function header(name, mode, size, type) {
  const head = Buffer.alloc(512);
  let base = name, prefix = '';
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', name.length - 2);
    prefix = name.slice(0, cut); base = name.slice(cut + 1);
    if (cut <= 0 || Buffer.byteLength(prefix) > 155 || Buffer.byteLength(base) > 100) throw new Error(`Path too long for the archive: ${name}`);
  }
  const put = (text, at, len) => { if (Buffer.byteLength(text) > len) throw new Error(`Tar field too long: ${text}`); head.write(text, at, len, 'utf8'); };
  const num = (value, at, len) => put(value.toString(8).padStart(len - 1, '0'), at, len - 1);
  put(base, 0, 100);
  num(mode, 100, 8); num(0, 108, 8); num(0, 116, 8); num(size, 124, 12); num(MTIME, 136, 12);
  head.fill(32, 148, 156);
  head[156] = type.charCodeAt(0);
  put('ustar\0', 257, 6); put('00', 263, 2);
  put(prefix, 345, 155);
  let sum = 0;
  for (const b of head) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return head;
}

export function writeTarGz(files) {
  const blocks = [], dirs = new Set();
  for (const { name, data, mode } of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/') + '/';
      if (!dirs.has(dir)) { dirs.add(dir); blocks.push(header(dir, 0o755, 0, '5')); }
    }
    blocks.push(header(name, mode, data.length, '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  const gz = zlib.gzipSync(Buffer.concat(blocks), { level: 9 });
  gz[9] = 3; // OS: Unix, whichever system built it
  return gz;
}

// ---- bundle ------------------------------------------------------------------------------------

async function nodeTarball(root, pins) {
  const check = (bytes, where) => {
    if (sha256(bytes) !== pins.tarball) throw new Error(`${where} is not the official ${NODE_TARBALL_NAME} (SHA-256 mismatch).`);
    return bytes;
  };
  if (process.env.BEEDAZZLE_NODE_TARBALL) return check(fs.readFileSync(process.env.BEEDAZZLE_NODE_TARBALL), process.env.BEEDAZZLE_NODE_TARBALL);
  const cache = path.join(root, 'dist/cache', NODE_TARBALL_NAME);
  if (fs.existsSync(cache)) {
    const bytes = fs.readFileSync(cache);
    if (sha256(bytes) === pins.tarball) return bytes;
    fs.rmSync(cache);
  }
  console.log(`Downloading ${NODE_TARBALL_URL}`);
  const res = await fetch(NODE_TARBALL_URL);
  if (!res.ok) throw new Error(`Could not download Node.js (${res.status}).`);
  const bytes = check(Buffer.from(await res.arrayBuffer()), NODE_TARBALL_URL);
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache + '.part', bytes);
  fs.renameSync(cache + '.part', cache);
  return bytes;
}

export function bundleFiles(root, tarballBytes, pins) {
  const top = `node-v${NODE_VERSION}-linux-x64/`;
  const entries = new Map(readTar(zlib.gunzipSync(tarballBytes)).map((e) => [e.name, e]));
  const pick = (name) => {
    const e = entries.get(top + name);
    if (!e || e.type !== '0') throw new Error(`${NODE_TARBALL_NAME} has no ${name}.`);
    return e.data;
  };
  const node = pick('bin/node');
  if (sha256(node) !== pins.bin) throw new Error('bin/node inside the Node.js tarball does not match its pinned SHA-256.');
  const version = companionVersion(root);
  if (!fs.existsSync(path.join(root, 'desktop/host/host.mjs'))) throw new Error('desktop/host/host.mjs is missing; the Linux bundle has no entry point without it.');
  // Keep the executable bit that git checked out (none of these need it today).
  const repo = (base, skip) => repoFiles(root, base, skip).map(({ name, file }) => ({ name: `${BUNDLE}/${name}`, data: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o111 ? 0o755 : 0o644 }));
  const licenses = `BeeDazzle for Linux includes Node.js ${NODE_VERSION} (node), unmodified, from\n${NODE_TARBALL_URL}\nIts license and the notices of the libraries built into it follow.\n\n` + pick('LICENSE').toString('utf8');
  // readlink -f follows the ~/.local/bin/beedazzle link back to the install folder.
  const launcher = `#!/bin/sh\n# Starts BeeDazzle from this folder (--background: no window, --quit: stop it). It keeps running in the background.\nhere=$(dirname -- "$(readlink -f -- "$0")") || exit 1\n${LAUNCH_LINE}\n`;
  const files = [
    { name: `${BUNDLE}/BeeDazzle`, data: Buffer.from(launcher), mode: 0o755 },
    { name: `${BUNDLE}/THIRD_PARTY_LICENSES.txt`, data: Buffer.from(licenses), mode: 0o644 },
    { name: `${BUNDLE}/VERSION`, data: Buffer.from(version + '\n'), mode: 0o644 },
    { name: `${BUNDLE}/beedazzle.png`, data: pngIcon(fs.readFileSync(path.join(root, 'desktop/assets/BeeDazzle.png')), 256), mode: 0o644 },
    ...repo('desktop', skipDesktop(root)),
    ...repo('extension'),
    { name: `${BUNDLE}/node`, data: node, mode: 0o755 },
  ];
  return { version, files };
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const out = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
  const pins = nodePins();
  const { version, files } = bundleFiles(root, await nodeTarball(root, pins), pins);
  const archive = writeTarGz(files);
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, ARCHIVE_NAME);
  fs.writeFileSync(target + '.part', archive);
  fs.renameSync(target + '.part', target);
  console.log(`Built ${target}: BeeDazzle ${version}, ${files.length} files, ${(archive.length / 1048576).toFixed(1)} MB, SHA-256 ${sha256(archive)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
