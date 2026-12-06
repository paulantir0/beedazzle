#!/usr/bin/env node
// Publish only a checked, versioned Linux build alongside the website.
//   node scripts/stage-linux-download.mjs [dist/BeeDazzle-linux-x64.tar.gz]
// Reads the real archive (not the build's inputs), checks its layout, modes, version and that
// `node` is the pinned official binary, then copies it to web/public/download with
// linux-release.json.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ARCHIVE_NAME, BUNDLE, LAUNCH_LINE, nodePins, readTarSafe } from './build-linux.mjs';
import { sha256 } from './build-windows.mjs';
import { companionVersion } from './companion-version.mjs';

export function checkLinuxArchive(bytes, { version, pins }) {
  const entries = readTarSafe(zlib.gunzipSync(bytes));
  const files = new Map(entries.filter((e) => e.type === '0').map((e) => [e.name, e]));
  if (files.size !== entries.filter((e) => e.type === '0').length) throw new Error('The archive repeats a file.');
  if (entries.some((e) => e.name.split('/')[0] !== BUNDLE)) throw new Error(`The archive must hold exactly one folder, ${BUNDLE}/.`);
  const required = ['node', 'BeeDazzle', 'VERSION', 'beedazzle.png', 'THIRD_PARTY_LICENSES.txt', 'desktop/host/host.mjs', 'desktop/host/linux.mjs', 'desktop/companion.mjs', 'desktop/paths.mjs', 'extension/manifest.json'];
  for (const file of required) if (!files.has(`${BUNDLE}/${file}`)) throw new Error(`The archive is missing ${BUNDLE}/${file}.`);
  const macOnly = [...files.keys()].filter((p) => /\.(swift|plist)$/i.test(p) || p.startsWith(`${BUNDLE}/desktop/injection/runtime/`));
  if (macOnly.length) throw new Error(`The archive contains Mac-only files: ${macOnly.slice(0, 5).join(', ')}`);
  const get = (name) => files.get(`${BUNDLE}/${name}`);
  for (const name of ['node', 'BeeDazzle']) if ((get(name).mode & 0o755) !== 0o755) throw new Error(`${BUNDLE}/${name} is not executable.`);
  for (const e of entries) if (e.mode & 0o022) throw new Error(`${e.name} is writable by others.`);
  const bundled = get('VERSION').data.toString('utf8').trim();
  if (bundled !== version) throw new Error(`The archive is BeeDazzle ${bundled}, but desktop/companion.mjs is ${version}. Rebuild it.`);
  if (sha256(get('node').data) !== pins.bin) throw new Error('node in the archive is not the pinned official Node.js binary. Publication stopped.');
  if (!get('beedazzle.png').data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('beedazzle.png is not a PNG.');
  if (!get('BeeDazzle').data.toString('utf8').split('\n').includes(LAUNCH_LINE)) throw new Error('The BeeDazzle launcher does not start the bundled shell.');
  return { files: files.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const root = path.resolve(import.meta.dirname, '..');
    const source = path.resolve(process.argv[2] ?? path.join(root, 'dist', ARCHIVE_NAME));
    const pins = nodePins();
    const version = companionVersion(root);
    const bytes = fs.readFileSync(source);
    checkLinuxArchive(bytes, { version, pins });
    const file = `BeeDazzle-linux-${version}-x64.tar.gz`;
    const out = path.join(root, 'web/public/download');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, file), bytes);
    fs.writeFileSync(path.join(out, 'linux-release.json'), JSON.stringify({ version, file, architecture: 'x64', sha256: sha256(bytes) }, null, 2) + '\n');
    console.log(`Staged ${file}${pins.test ? ' (TEST Node.js binary)' : ''}`);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
