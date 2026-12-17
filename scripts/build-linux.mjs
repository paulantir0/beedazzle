#!/usr/bin/env node
// Builds dist/BeeDazzle-linux-x64.tar.gz: one folder BeeDazzle/ with Electron 45.6.1 for
// linux-x64 (its `electron` program as `beedazzle`, and its runtime files, all unmodified),
// resources/app (the entry that loads desktop/host/host.mjs), desktop/ (the shell and companion;
// no Swift sources or plists), extension/, beedazzle.png, VERSION, THIRD_PARTY_LICENSES.txt, the
// BeeDazzle launcher and installer/install-linux.sh (the website's installer, which the app runs to
// update itself: desktop/host/updater.mjs).
//   node scripts/build-linux.mjs [outDir]
// Node itself reads the official zip and writes our tarball, so the build needs no unzip, tar or
// image tools and gives the same bytes for the same inputs.
// BEEDAZZLE_ELECTRON_ZIP=<path> uses a local copy of the official zip; it is verified the same.
// The zip's SHA-256 was copied from
// https://github.com/electron/electron/releases/download/v45.6.1/SHASUMS256.txt; the binary's was
// taken from inside that verified zip.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { companionVersion, runDirectly } from './companion-version.mjs';
import { ELECTRON_VERSION, appFiles, checkUnique, electronFiles, electronUrl, electronZip, pinsFrom, pngIcon, repoFiles, sha256, skipDesktop } from './build-windows.mjs';

export const ELECTRON_ZIP_NAME = `electron-v${ELECTRON_VERSION}-linux-x64.zip`;
const ELECTRON_ZIP_SHA256 = 'c0970f342bf3d1483195437015f1bb0d319478f6c3d210d538ed21e4222f6a3c';
// `electron` inside that zip; the bundle's `beedazzle` must be exactly this file.
const ELECTRON_BIN_SHA256 = '22c9a270398df8c10980cf5607c41f3f6fccb52d943cd29b3f415c7535681d09';
export const BUNDLE = 'BeeDazzle';
export const ARCHIVE_NAME = 'BeeDazzle-linux-x64.tar.gz';
// The installer the bundle carries for in-app updates: the website's, byte for byte.
export const INSTALLER = { name: 'installer/install-linux.sh', source: 'web/public/install-linux.sh' };
// What the launcher runs; staging looks for exactly this line.
export const LAUNCH_LINE = 'exec "$here/beedazzle" "$@"';
// readlink -f follows the ~/.local/bin/beedazzle link back to the install folder. Chromium's
// sandbox needs unprivileged user namespaces or a setuid-root chrome-sandbox; Electron aborts at
// startup with neither (Ubuntu 23.10 and later allow user namespaces only to programs with an
// AppArmor profile), so the decision is made here, before it starts.
export const LAUNCHER = `#!/bin/sh
# Starts BeeDazzle from this folder (--background: no window, --quit: stop it). It keeps running in the background.
here=$(dirname -- "$(readlink -f -- "$0")") || exit 1
# Chromium's sandbox needs unprivileged user namespaces or a setuid-root chrome-sandbox. Where
# neither is available it can't start at all, so the window runs without it. It only ever shows
# BeeDazzle's own page from 127.0.0.1.
set --  "$@"
if [ ! -u "$here/chrome-sandbox" ] && { [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] || [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = 0 ] || [ "$(cat /proc/sys/user/max_user_namespaces 2>/dev/null)" = 0 ]; }; then set -- --no-sandbox "$@"; fi
${LAUNCH_LINE}
`;

// Tests build with a tiny fake Electron zip. A release build in CI refuses the overrides, so a
// real download can never carry a test binary.
export const electronPins = (env = process.env) => pinsFrom(env, {
  zip: ['BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256', ELECTRON_ZIP_SHA256],
  bin: ['BEEDAZZLE_TEST_ELECTRON_BIN_SHA256', ELECTRON_BIN_SHA256],
});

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

// The Electron files the bundle carries, as staging expects them: `beedazzle` (the official
// `electron`) and the runtime files next to it, with their bundle names and modes.
export function electronBundleFiles(zipBytes, pins) {
  const electron = electronFiles(zipBytes, 'electron', pins.bin);
  return {
    license: electron.license,
    files: [
      { name: `${BUNDLE}/beedazzle`, data: electron.binary, mode: 0o755 },
      ...electron.files.map((f) => ({ name: `${BUNDLE}/${f.name}`, data: f.data, mode: f.mode })),
    ],
  };
}

export function bundleFiles(root, zipBytes, pins) {
  const electron = electronBundleFiles(zipBytes, pins);
  const version = companionVersion(root);
  if (!fs.existsSync(path.join(root, 'desktop/host/host.mjs'))) throw new Error('desktop/host/host.mjs is missing; the Linux bundle has no entry point without it.');
  // Keep the executable bit that git checked out.
  const repo = (base, skip) => repoFiles(root, base, skip).map(({ name, file }) => ({ name: `${BUNDLE}/${name}`, data: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o111 ? 0o755 : 0o644 }));
  const licenses = `BeeDazzle for Linux includes Electron ${ELECTRON_VERSION}, unmodified, from\n${electronUrl(ELECTRON_ZIP_NAME)}\n`
    + "Its program `electron` is named beedazzle here; its default app and the locales other than\n"
    + "en-US are left out. Electron's MIT license follows. The notices of Chromium and the other\n"
    + 'libraries built into Electron are in LICENSES.chromium.html in this folder.\n\n' + electron.license;
  const files = [
    { name: `${BUNDLE}/BeeDazzle`, data: Buffer.from(LAUNCHER), mode: 0o755 },
    ...electron.files,
    ...appFiles(version).map((f) => ({ name: `${BUNDLE}/${f.name}`, data: f.data, mode: 0o644 })),
    { name: `${BUNDLE}/THIRD_PARTY_LICENSES.txt`, data: Buffer.from(licenses), mode: 0o644 },
    { name: `${BUNDLE}/VERSION`, data: Buffer.from(version + '\n'), mode: 0o644 },
    { name: `${BUNDLE}/beedazzle.png`, data: pngIcon(fs.readFileSync(path.join(root, 'desktop/assets/BeeDazzle.png')), 256), mode: 0o644 },
    { name: `${BUNDLE}/${INSTALLER.name}`, data: fs.readFileSync(path.join(root, INSTALLER.source)), mode: 0o755 },
    ...repo('desktop', skipDesktop(root)),
    ...repo('extension'),
  ];
  return { version, files: checkUnique(files) };
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const out = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
  const pins = electronPins();
  const { version, files } = bundleFiles(root, await electronZip(root, ELECTRON_ZIP_NAME, pins.zip), pins);
  const archive = writeTarGz(files);
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, ARCHIVE_NAME);
  fs.writeFileSync(target + '.part', archive);
  fs.renameSync(target + '.part', target);
  console.log(`Built ${target}: BeeDazzle ${version}, ${files.length} files, ${(archive.length / 1048576).toFixed(1)} MB, SHA-256 ${sha256(archive)}`);
}

if (runDirectly(import.meta.filename)) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
