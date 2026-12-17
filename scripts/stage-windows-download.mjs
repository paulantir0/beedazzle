#!/usr/bin/env node
// Publish only a checked, versioned Windows build alongside the website.
//   node scripts/stage-windows-download.mjs [dist/BeeDazzle-windows-x64.zip]
// Reads the real archive (not the build's inputs) and checks its layout and version, that every
// Electron file is byte for byte the one in the hash-checked official zip (from dist/cache,
// BEEDAZZLE_ELECTRON_ZIP or a fresh download), that BeeDazzle.exe is exactly what brandExe
// makes from the pinned official electron.exe: Electron plus only our icon and version
// information, that frida\ is exactly the pinned Frida, and that the UI kits' helpers match their
// pinned hashes. Then it copies the archive to web/public/download with windows-release.json.
// The build is not Authenticode-signed, and the manifest says so.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ARCHIVE_NAME, BUNDLE, ELECTRON_ZIP_NAME, INSTALLER, appFiles, appIco, electronBundleFiles, electronPins, electronZip, fridaBundleFiles, fridaPins, kitHelpers, peCertificate, readZip, sha256 } from './build-windows.mjs';
import { companionVersion, runDirectly } from './companion-version.mjs';

const unpacksTo = (packed, original) => { try { return zlib.brotliDecompressSync(packed, { maxOutputLength: original.length + 1 }).equals(original); } catch { return false; } };

// official: electronBundleFiles() of the verified official zip; ico: the beedazzle.ico the build makes;
// frida: fridaBundleFiles() of the verified Frida tarballs; helpers: kitHelpers() (file, sha256);
// installer: the website's install-windows.ps1, which the bundle must carry unchanged (in-app updates).
export function checkWindowsArchive(bytes, { version, official, ico, frida = [], helpers = [], installer }) {
  const entries = readZip(bytes); // refuses unsafe names, links and names that differ only in case
  if (entries.some((e) => e.name.split('/')[0] !== BUNDLE)) throw new Error(`The archive must hold exactly one folder, ${BUNDLE}\\.`);
  const files = new Map(entries.filter((e) => !e.dir).map((e) => [e.name, e]));
  const required = ['BeeDazzle.exe', 'VERSION', 'beedazzle.ico', 'THIRD_PARTY_LICENSES.txt', 'resources/app/package.json', 'resources/app/main.mjs', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/paths.mjs', 'extension/manifest.json',
    'frida/node_modules/frida/build/frida_binding.node.br', 'frida/binding.json', 'frida/node_modules/frida/build/src/frida.js', INSTALLER.name];
  for (const file of required) if (!files.has(`${BUNDLE}/${file}`)) throw new Error(`The archive is missing ${BUNDLE}/${file}.`);
  const macOnly = [...files.keys()].filter((p) => /\.(swift|plist)$/i.test(p) || p.startsWith(`${BUNDLE}/desktop/injection/runtime/`));
  if (macOnly.length) throw new Error(`The archive contains Mac-only files: ${macOnly.slice(0, 5).join(', ')}`);
  const read = (name) => files.get(`${BUNDLE}/${name}`).read();
  const bundled = read('VERSION').toString('utf8').trim();
  if (bundled !== version) throw new Error(`The archive is BeeDazzle ${bundled}, but desktop/companion.mjs is ${version}. Rebuild it.`);
  const exe = read('BeeDazzle.exe');
  if (peCertificate(exe)[1] !== 0) throw new Error('BeeDazzle.exe carries a signature, but the build is not signed.');
  for (const want of official.files) {
    const have = files.get(want.name);
    if (!have) throw new Error(`The archive is missing ${want.name}.`);
    if (!(want.name === `${BUNDLE}/BeeDazzle.exe` ? exe : have.read()).equals(want.data)) {
      throw new Error(want.name === `${BUNDLE}/BeeDazzle.exe`
        ? "BeeDazzle.exe in the archive is not the pinned official electron.exe with BeeDazzle's icon and version. Publication stopped."
        : `${want.name} in the archive is not the official Electron file. Publication stopped.`);
    }
  }
  for (const want of frida) {
    const have = files.get(want.name);
    // The compressed binary may differ byte for byte between brotli builds; what it unpacks to may not.
    const same = have && (want.name.endsWith('.br') ? unpacksTo(have.read(), zlib.brotliDecompressSync(want.data)) : have.read().equals(want.data));
    if (!same) throw new Error(`${want.name} in the archive is not the pinned Frida ${have ? 'file' : '(missing)'}. Publication stopped.`);
  }
  for (const helper of helpers) {
    const have = files.get(`${BUNDLE}/desktop/windows-native/kits/${helper.file}`);
    if (!have || sha256(have.read()) !== helper.sha256) throw new Error(`The kit helper ${helper.file} in the archive does not match its pinned SHA-256. Publication stopped.`);
  }
  if (!read('beedazzle.ico').equals(ico)) throw new Error('beedazzle.ico is not the icon this build makes.');
  if (installer && !read(INSTALLER.name).equals(installer)) throw new Error(`${BUNDLE}/${INSTALLER.name} is not the website's installer (${INSTALLER.source}). Rebuild it.`);
  for (const want of appFiles(version)) if (!read(want.name).equals(want.data)) throw new Error(`${BUNDLE}/${want.name} is not the entry this build writes.`);
  // Nothing else: no node.exe or BeeDazzle.cmd from the older layout, no Electron default app,
  // version file or other locales.
  const known = new Set([...official.files.map((f) => f.name), ...frida.map((f) => f.name), ...required.map((f) => `${BUNDLE}/${f}`)]);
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
    const ico = appIco(root);
    const official = await electronBundleFiles(await electronZip(root, ELECTRON_ZIP_NAME, pins.zip), pins, { version, ico });
    const frida = fridaPins();
    checkWindowsArchive(bytes, { version, official, ico, frida: await fridaBundleFiles(root, frida), helpers: await kitHelpers(root), installer: fs.readFileSync(path.join(root, INSTALLER.source)) });
    const file = `BeeDazzle-windows-${version}-x64.zip`;
    const out = path.join(root, 'web/public/download');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, file), bytes);
    fs.writeFileSync(path.join(out, 'windows-release.json'), JSON.stringify({ version, file, architecture: 'x64', sha256: sha256(bytes), signed: false }, null, 2) + '\n');
    console.log(`Staged ${file} (unsigned preview${pins.test || frida.test ? ', TEST Electron or Frida binary' : ''})`);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
