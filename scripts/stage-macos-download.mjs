// Publish only a verified, versioned Mac build alongside the website.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const app = path.join(root, 'dist/BeeDazzle.app');
const version = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
if (version !== '0.15.0' || process.arch !== 'arm64') throw Error('The website download requires the fixed 0.15.0 Apple Silicon build.');
execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
const source = path.join(root, 'dist/BeeDazzle-macOS-arm64.zip');
const bytes = await fs.readFile(source);
const file = `BeeDazzle-macOS-${version}-arm64.zip`;
const out = path.join(root, 'web/public/download');
await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, file), bytes);
await fs.writeFile(path.join(out, 'macos-release.json'), JSON.stringify({ version, file, architecture: 'arm64', sha256: createHash('sha256').update(bytes).digest('hex'), notarized: false }, null, 2) + '\n');
console.log(`Staged ${file}`);
