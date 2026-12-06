#!/usr/bin/env node
// The Linux/Windows window on demo data, for designing it in a browser: no companion, no agent,
// nothing on this computer is read or changed. `npm run dev:window`, then open http://127.0.0.1:8797/start.
//   --port N     listen on N (default 8797)
//   --pair       start with a Chrome pairing request showing
//   --empty      a first run: no agent signed in, no changes yet
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUiServer } from '../ui-server.mjs';
import { MockShell } from './mock-shell.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 8797;

const shell = new MockShell({ pairing: args.includes('--pair'), empty: args.includes('--empty') });
const ui = createUiServer({
  shell, uiDir: path.join(here, '..', 'ui'),
  assets: { icon: path.join(repo, 'desktop/assets/BeeDazzle.png'), beeCat: path.join(repo, 'extension/icons/bee-cat.webp') },
  entry: '/start',
});
await ui.listen(port);
console.log(`BeeDazzle window preview: http://127.0.0.1:${ui.port}/start (demo data; use 127.0.0.1, not localhost)`);
