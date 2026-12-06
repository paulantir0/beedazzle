#!/usr/bin/env node
// Publish only a checked, versioned Windows build alongside the website.
//   node scripts/stage-windows-download.mjs [dist/BeeDazzle-windows-x64.zip]
// Reads the real archive (not the build's inputs) and checks its layout and version, that every
// Electron file is byte for byte the one in the hash-checked official zip (from dist/cache,
// BEEDAZZLE_ELECTRON_ZIP or a fresh download), and that BeeDazzle.exe is exactly what brandExe
// makes from the pinned official electron.exe: Electron plus only our icon and version
// information. Then it copies the archive to web/public/download with windows-release.json.
// The build is not Authenticode-signed, and the manifest says so.
import fs from 'node:fs';
import path from 'node:path';
import { ARCHIVE_NAME, BUNDLE, ELECTRON_ZIP_NAME, appFiles, appIco, electronBundleFiles, electronPins, electronZip, peCertificate, readZip, sha256 } from './build-windows.mjs';
import { companionVersion, runDirectly } from './companion-version.mjs';

// official: electronBundleFiles() of the verified official zip; ico: the beedazzle.ico the build makes.
export function checkWindowsArchive(bytes, { version, official, ico }) {
  const entries = readZip(bytes); // refuses unsafe names, links and names that differ only in case
  if (entries.some((e) => e.name.split('/')[0] !== BUNDLE)) throw new Error(`The archive must hold exactly one folder, ${BUNDLE}\\.`);
  const files = new Map(entries.filter((e) => !e.dir).map((e) => [e.name, e]));
  const required = ['BeeDazzle.exe', 'VERSION', 'beedazzle.ico', 'THIRD_PARTY_LICENSES.txt', 'resources/app/package.json', 'resources/app/main.mjs', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/paths.mjs', 'extension/manifest.json'];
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
  if (!read('beedazzle.ico').equals(ico)) throw new Error('beedazzle.ico is not the icon this build makes.');
  for (const want of appFiles(version)) if (!read(want.name).equals(want.data)) throw new Error(`${BUNDLE}/${want.name} is not the entry this build writes.`);
  // Nothing else: no node.exe or BeeDazzle.cmd from the older layout, no Electron default app,
  // version file or other locales.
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
    const ico = appIco(root);
    const official = await electronBundleFiles(await electronZip(root, ELECTRON_ZIP_NAME, pins.zip), pins, { version, ico });
    checkWindowsArchive(bytes, { version, official, ico });
    const file = `BeeDazzle-windows-${version}-x64.zip`;
    const out = path.join(root, 'web/public/download');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, file), bytes);
    fs.writeFileSync(path.join(out, 'windows-release.json'), JSON.stringify({ version, file, architecture: 'x64', sha256: sha256(bytes), signed: false }, null, 2) + '\n');
    console.log(`Staged ${file} (unsigned preview${pins.test ? ', TEST Electron binary' : ''})`);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
