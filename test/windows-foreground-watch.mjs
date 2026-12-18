// The foreground watch on its own, for test/windows-foreground.windows.test.mjs: started (at a
// person's medium integrity when the test is elevated) with the adapter of the BeeDazzle under test,
// it prints one JSON line per onChange, { target, why, at }, and writes the helper's own lines to
// <raw>. The end of its input ends the watch and it. BEEDAZZLE_WATCH_MOVES=0 watches as the floating bee
// does (moves: false: which app is in front, not where its window goes).
//   node windows-foreground-watch.mjs <BeeDazzle folder> <raw log>
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [app, raw] = process.argv.slice(2);
const { createAdapter } = await import(pathToFileURL(path.join(app, 'desktop', 'host', 'windows.mjs')).href);
const log = fs.createWriteStream(raw, { flags: 'a' });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // the helper is PowerShell; nothing else inherits it
const adapter = createAdapter({
  env,
  // The helper's lines, as they come, for the test's artifacts.
  spawn: (file, args, opts) => { const child = spawn(file, args, opts); child.stdout.on('data', chunk => log.write(chunk)); return child; },
});
const stop = adapter.watchForeground((target, why) => process.stdout.write(JSON.stringify({ target, why, at: Date.now() }) + '\n'), { moves: process.env.BEEDAZZLE_WATCH_MOVES !== '0' });
process.stdin.resume();
process.stdin.on('end', () => { stop(); log.end(); setTimeout(() => process.exit(0), 500); });
