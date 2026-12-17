#!/usr/bin/env node
// Publish only a checked, versioned Linux build alongside the website.
//   node scripts/stage-linux-download.mjs [dist/BeeDazzle-linux-x64.tar.gz]
// Reads the real archive (not the build's inputs) and checks its layout, modes and version, that
// `beedazzle` is the pinned official Electron binary and every other Electron file is byte for
// byte the one in the hash-checked official zip (from dist/cache, BEEDAZZLE_ELECTRON_ZIP or a fresh
// download), then copies it to web/public/download with linux-release.json.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ARCHIVE_NAME, BUNDLE, ELECTRON_ZIP_NAME, INSTALLER, LAUNCHER, LAUNCH_LINE, electronBundleFiles, electronPins, readTarSafe } from './build-linux.mjs';
import { appFiles, electronZip, sha256 } from './build-windows.mjs';
import { companionVersion, runDirectly } from './companion-version.mjs';

// official: electronBundleFiles() of the verified official zip. installer: the website's
// install-linux.sh, which the bundle must carry unchanged (the app updates itself with it).
export function checkLinuxArchive(bytes, { version, pins, official, installer }) {
  const entries = readTarSafe(zlib.gunzipSync(bytes));
  const files = new Map(entries.filter((e) => e.type === '0').map((e) => [e.name, e]));
  if (files.size !== entries.filter((e) => e.type === '0').length) throw new Error('The archive repeats a file.');
  if (entries.some((e) => e.name.split('/')[0] !== BUNDLE)) throw new Error(`The archive must hold exactly one folder, ${BUNDLE}/.`);
  const required = ['beedazzle', 'BeeDazzle', 'VERSION', 'beedazzle.png', 'THIRD_PARTY_LICENSES.txt', 'resources/app/package.json', 'resources/app/main.mjs', 'desktop/host/host.mjs', 'desktop/host/linux.mjs', 'desktop/companion.mjs', 'desktop/paths.mjs', 'extension/manifest.json', INSTALLER.name];
  for (const file of required) if (!files.has(`${BUNDLE}/${file}`)) throw new Error(`The archive is missing ${BUNDLE}/${file}.`);
  const macOnly = [...files.keys()].filter((p) => /\.(swift|plist)$/i.test(p) || p.startsWith(`${BUNDLE}/desktop/injection/runtime/`));
  if (macOnly.length) throw new Error(`The archive contains Mac-only files: ${macOnly.slice(0, 5).join(', ')}`);
  const get = (name) => files.get(`${BUNDLE}/${name}`);
  for (const name of ['beedazzle', 'BeeDazzle', INSTALLER.name]) if ((get(name).mode & 0o755) !== 0o755) throw new Error(`${BUNDLE}/${name} is not executable.`);
  if (installer && !get(INSTALLER.name).data.equals(installer)) throw new Error(`${BUNDLE}/${INSTALLER.name} is not the website's installer (${INSTALLER.source}). Rebuild it.`);
  for (const e of entries) {
    if (e.mode & 0o022) throw new Error(`${e.name} is writable by others.`);
    if (e.mode & 0o7000) throw new Error(`${e.name} has a setuid, setgid or sticky bit.`);
  }
  const bundled = get('VERSION').data.toString('utf8').trim();
  if (bundled !== version) throw new Error(`The archive is BeeDazzle ${bundled}, but desktop/companion.mjs is ${version}. Rebuild it.`);
  if (sha256(get('beedazzle').data) !== pins.bin) throw new Error('beedazzle in the archive is not the pinned official Electron binary. Publication stopped.');
  // Electron's files: each one present, unchanged and with its mode.
  for (const want of official.files) {
    const have = files.get(want.name);
    if (!have) throw new Error(`The archive is missing ${want.name}.`);
    if (!have.data.equals(want.data)) throw new Error(`${want.name} in the archive is not the official Electron file. Publication stopped.`);
    if (have.mode !== want.mode) throw new Error(`${want.name} has mode ${have.mode.toString(8)}, not ${want.mode.toString(8)}.`);
  }
  for (const want of appFiles(version)) {
    if (!get(want.name).data.equals(want.data)) throw new Error(`${BUNDLE}/${want.name} is not the entry this build writes.`);
  }
  if (!get('beedazzle.png').data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('beedazzle.png is not a PNG.');
  const launcher = get('BeeDazzle').data.toString('utf8');
  if (!launcher.split('\n').includes(LAUNCH_LINE)) throw new Error('The BeeDazzle launcher does not start the bundled app.');
  if (launcher !== LAUNCHER) throw new Error('The BeeDazzle launcher is not the one this build writes.');
  // Nothing else: no Node.js left from an older layout, no Electron default app, version file or other locales.
  const known = new Set([...official.files.map((f) => f.name), ...required.map((f) => `${BUNDLE}/${f}`)]);
  const extra = [...files.keys()].filter((p) => !known.has(p) && !p.startsWith(`${BUNDLE}/desktop/`) && !p.startsWith(`${BUNDLE}/extension/`));
  if (extra.length) throw new Error(`The archive holds files this build does not make: ${extra.slice(0, 5).join(', ')}`);
  return { files: files.size };
}

if (runDirectly(import.meta.filename)) {
  try {
    const root = path.resolve(import.meta.dirname, '..');
    const source = path.resolve(process.argv[2] ?? path.join(root, 'dist', ARCHIVE_NAME));
    const pins = electronPins();
    const version = companionVersion(root);
    const bytes = fs.readFileSync(source);
    const official = electronBundleFiles(await electronZip(root, ELECTRON_ZIP_NAME, pins.zip), pins);
    checkLinuxArchive(bytes, { version, pins, official, installer: fs.readFileSync(path.join(root, INSTALLER.source)) });
    const file = `BeeDazzle-linux-${version}-x64.tar.gz`;
    const out = path.join(root, 'web/public/download');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, file), bytes);
    fs.writeFileSync(path.join(out, 'linux-release.json'), JSON.stringify({ version, file, architecture: 'x64', sha256: sha256(bytes) }, null, 2) + '\n');
    console.log(`Staged ${file}${pins.test ? ' (TEST Electron binary)' : ''}`);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
