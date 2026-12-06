// The desktop companion's version, read from the /health answer in desktop/companion.mjs, so the
// Linux and Windows builds follow every Mac version bump without a second place to edit.
import fs from 'node:fs';
import path from 'node:path';

export function companionVersion(root = path.resolve(import.meta.dirname, '..')) {
  const source = fs.readFileSync(path.join(root, 'desktop/companion.mjs'), 'utf8');
  const m = /\{ name: 'BeeDazzle', version: '(\d+\.\d+\.\d+)' \}/.exec(source);
  if (!m) throw new Error('Could not find the companion version in desktop/companion.mjs (/health).');
  return m[1];
}

// True when `filename` was started as `node <file>`, also through a symlinked path: Node resolves a
// module's real path but leaves argv[1] as typed (macOS's /var/folders is /private/var/folders).
export function runDirectly(filename) {
  try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(filename); } catch { return false; }
}

if (runDirectly(import.meta.filename)) console.log(companionVersion());
