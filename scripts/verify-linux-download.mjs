import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { companionVersion } from './companion-version.mjs';

const directory = path.resolve(import.meta.dirname, '../web/public/download');
const version = companionVersion();
const manifest = JSON.parse(await fs.readFile(path.join(directory, 'linux-release.json'), 'utf8').catch(() => {
  throw Error('Stage the Linux download before deploying: npm run build:linux, then node scripts/stage-linux-download.mjs.');
}));
if (manifest.version !== version || manifest.architecture !== 'x64' || manifest.file !== `BeeDazzle-linux-${version}-x64.tar.gz` || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
  throw Error(`Unexpected Linux release manifest; the website expects BeeDazzle ${version} for x64. Stage it again.`);
}
const bytes = await fs.readFile(path.join(directory, manifest.file));
if (createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw Error('The Linux download does not match its SHA-256 manifest.');
console.log(`Verified ${manifest.file} (${bytes.length} bytes).`);
