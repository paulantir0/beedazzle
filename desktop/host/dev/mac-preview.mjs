#!/usr/bin/env node
// The Mac window (MAC-WINDOW.md) on demo data, for reviewing it in a browser: preview.mjs's demo with the
// Mac's own Settings sections and title bar. Open it in Safari to see it in WebKit, as BeeDazzle.app shows it.
// Nothing on this computer is read or changed. `node desktop/host/dev/mac-preview.mjs`, then open
// http://127.0.0.1:8796/start?frame=mac (the traffic lights are BeeDazzle.app's, so a browser has none).
// The side bee's box: http://127.0.0.1:8796/start?box (as the Mac's bee shows it).
//   --port N   listen on N (default 8796)
//   --bee X    the app the bee is at: notes (a Mac app changed through Accessibility, turned on), paint (one not
//              turned on yet), game (a Java app, not turned on), or discord (default: notes)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUiServer } from '../ui-server.mjs';
import { MockShell } from './mock-shell.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 8796;

const BEES = {
  notes: { app: 'mac:com.example.notes', name: 'Example Notes', kind: 'native' },
  paint: { app: 'mac:com.example.paint', name: 'Example Paint', kind: 'native' },
  game: { app: 'mac:process.4242.1700000000', name: 'Example Game', kind: 'java' },
  discord: { app: 'discord', name: 'Discord', kind: 'electron' },
};
class MacMock extends MockShell {
  constructor(options) {
    super(options);
    this.state.os = 'macOS';
    // A Mac app turned on with the bee, listed with the others (mac.mjs).
    this.state.apps = [...this.state.apps.slice(0, 1), { id: 'mac:com.example.notes', name: 'Example Notes', group: 'ready', state: 'ready', changes: 0, note: 'Changed through its own controls', mac: true }, ...this.state.apps.slice(1)];
    const bee = BEES[options.bee] || BEES.notes;
    this.state.bee = { on: true, available: false, mode: 'follow', app: bee.app, docked: false, open: true, opened: 1, mac: { name: bee.name, kind: bee.kind } };
    this.mac = {
      sideBee: true, restoreSites: false, accessibility: { granted: false, path: '/Applications/BeeDazzle.app' },
      running: [{ id: 'com.example.notes', name: 'Example Notes' }, { id: 'com.example.game', name: 'Example Game' }],
      apps: [{ app: 'mac:com.example.notes', name: 'Example Notes' }],
    };
  }
  view() { return { ...super.view(), mac: this.mac }; }
  async command(body) {
    if (body?.type !== 'mac') return super.command(body);
    const m = this.mac;
    if (body.op === 'side-bee') m.sideBee = !!body.on;
    else if (body.op === 'restore-sites') m.restoreSites = !!body.on;
    else if (body.op === 'accessibility') setTimeout(() => { m.accessibility = { ...m.accessibility, granted: true }; this.publish(); }, 800);
    else if (body.op === 'disable-mac-app') m.apps = m.apps.filter(a => a.app !== body.app);
    else if (body.op === 'enable-bee') throw Object.assign(new Error('The preview can’t turn apps on.'), { expected: true });
    else if (!['accessibility-check', 'reveal-app', 'demo', 'running', 'open-bee'].includes(body.op)) throw Object.assign(new Error('Unknown Mac setting.'), { expected: true });
    this.publish();
  }
}

const shell = new MacMock({ pairing: args.includes('--pair'), empty: args.includes('--empty'), bee: args.includes('--bee') ? args[args.indexOf('--bee') + 1] : 'notes' });
const ui = createUiServer({
  shell, uiDir: path.join(here, '..', 'ui'),
  assets: { icon: path.join(repo, 'desktop/assets/BeeDazzle.png'), beeCat: path.join(repo, 'extension/icons/cat-bee.png') },
  entry: '/start',
});
await ui.listen(port);
console.log(`BeeDazzle Mac window preview: http://127.0.0.1:${ui.port}/start?frame=mac (demo data; use 127.0.0.1, not localhost)`);
