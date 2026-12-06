#!/usr/bin/env node
// Publish only a checked, versioned Windows build alongside the website.
//   node scripts/stage-windows-download.mjs [dist/BeeDazzle-windows-x64.zip]
// Unpacks the real archive (not the build's inputs), checks its layout, version and that node.exe
// is the pinned official binary, then copies it to web/public/download with windows-release.json.
// The build is not Authenticode-signed, and the manifest says so.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ARCHIVE_NAME, BUNDLE, extractZip, nodePins, sha256 } from './build-windows.mjs';
import { companionVersion } from './companion-version.mjs';

const root = path.resolve(import.meta.dirname, '..');
const source = path.resolve(process.argv[2] ?? path.join(root, 'dist', ARCHIVE_NAME));
const pins = nodePins();
const version = companionVersion(root);
const bytes = fs.readFileSync(source);
const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'beedazzle-windows-release-'));
try {
  extractZip(bytes, unpacked);
  const top = fs.readdirSync(unpacked);
  if (top.length !== 1 || top[0] !== BUNDLE) throw new Error(`The archive must hold exactly one folder, ${BUNDLE}\\.`);
  const app = path.join(unpacked, BUNDLE);
  const required = ['node.exe', 'BeeDazzle.cmd', 'VERSION', 'beedazzle.ico', 'THIRD_PARTY_LICENSES.txt', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/paths.mjs', 'extension/manifest.json'];
  for (const file of required) if (!fs.statSync(path.join(app, file), { throwIfNoEntry: false })?.isFile()) throw new Error(`The archive is missing ${BUNDLE}/${file}.`);
  const all = fs.readdirSync(app, { recursive: true }).map((p) => p.split(path.sep).join('/'));
  const macOnly = all.filter((p) => /\.(swift|plist)$/i.test(p) || p === 'desktop/injection/runtime' || p.startsWith('desktop/injection/runtime/'));
  if (macOnly.length) throw new Error(`The archive contains Mac-only files: ${macOnly.slice(0, 5).join(', ')}`);
  const bundled = fs.readFileSync(path.join(app, 'VERSION'), 'utf8').trim();
  if (bundled !== version) throw new Error(`The archive is BeeDazzle ${bundled}, but desktop/companion.mjs is ${version}. Rebuild it.`);
  if (sha256(fs.readFileSync(path.join(app, 'node.exe'))) !== pins.exe) throw new Error('node.exe in the archive is not the pinned official Node.js binary. Publication stopped.');
  const ico = fs.readFileSync(path.join(app, 'beedazzle.ico'));
  if (ico.readUInt32LE(0) !== 0x00010000 || ico.readUInt16LE(4) === 0) throw new Error('beedazzle.ico is not an icon.');
  if (!fs.readFileSync(path.join(app, 'BeeDazzle.cmd'), 'utf8').includes('"%~dp0node.exe" "%~dp0desktop\\host\\host.mjs" %*')) throw new Error('BeeDazzle.cmd does not start the bundled shell.');

  const file = `BeeDazzle-windows-${version}-x64.zip`;
  const out = path.join(root, 'web/public/download');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, file), bytes);
  fs.writeFileSync(path.join(out, 'windows-release.json'), JSON.stringify({ version, file, architecture: 'x64', sha256: sha256(bytes), signed: false }, null, 2) + '\n');
  console.log(`Staged ${file} (unsigned preview${pins.test ? ', TEST Node.js binary' : ''})`);
} finally { fs.rmSync(unpacked, { recursive: true, force: true }); }
