import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const directory = path.resolve(import.meta.dirname, '../web/public/download');
const manifest = JSON.parse(await fs.readFile(path.join(directory, 'macos-release.json'), 'utf8').catch(() => {
  throw Error('Stage the tested Mac download before deploying. See docs/WEBSITE-DEPLOYMENT.md.');
}));
if (manifest.version !== '0.15.0' || manifest.architecture !== 'arm64' || manifest.file !== 'BeeDazzle-macOS-0.15.0-arm64.zip' || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
  throw Error('Unexpected Mac release manifest; the website expects the tested 0.15.0 Apple Silicon preview.');
}
const bytes = await fs.readFile(path.join(directory, manifest.file));
if (createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw Error('The Mac download does not match its SHA-256 manifest.');
console.log(`Verified ${manifest.file} (${bytes.length} bytes).`);
