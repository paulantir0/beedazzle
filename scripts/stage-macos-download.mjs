// Publish only a verified, versioned Mac build alongside the website.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const mode = process.env.BEEDAZZLE_RELEASE_MODE || 'preview';
if (!['preview', 'notarized'].includes(mode)) throw Error('Unknown Mac release mode.');
const source = path.join(root, 'dist/BeeDazzle-macOS-arm64.zip');
// Check the actual downloadable archive, not a possibly different local .app.
const unpacked = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-release-'));
try {
execFileSync('ditto', ['-x', '-k', source, unpacked]);
const app = path.join(unpacked, 'BeeDazzle.app');
const version = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
if (version !== '0.15.6' || process.arch !== 'arm64') throw Error('The website download requires the fixed 0.15.6 Apple Silicon build.');
execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
execFileSync(path.join(app, 'Contents/MacOS/node'), ['-e', 'let n=0; for(let i=0;i<100000;i++)n+=i; if(n!==4999950000)process.exit(1)']);
const stapled = spawnSync('xcrun', ['stapler', 'validate', app], { encoding: 'utf8' }).status === 0;
const notarized = stapled && spawnSync('spctl', ['--assess', '--type', 'execute', app], { encoding: 'utf8' }).status === 0;
if (mode === 'notarized' && !notarized) throw Error('The packaged app is not stapled and accepted by Gatekeeper. Publication stopped.');
const bytes = await fs.readFile(source);
const file = `BeeDazzle-macOS-${version}-arm64.zip`;
const out = path.join(root, 'web/public/download');
await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, file), bytes);
await fs.writeFile(path.join(out, 'macos-release.json'), JSON.stringify({ version, file, architecture: 'arm64', sha256: createHash('sha256').update(bytes).digest('hex'), notarized }, null, 2) + '\n');
console.log(`Staged ${file} (${notarized ? 'notarized' : 'unnotarized preview'})`);
} finally { await fs.rm(unpacked, { recursive: true, force: true }); }
