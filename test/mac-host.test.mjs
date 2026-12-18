// BeeDazzle.app's window (desktop/host/mac.mjs, mac-host.mjs and the page's mac.js), on any OS: the shell
// between Swift and the companion on fakes, then mac-host.mjs for real with the real companion and a fake
// Claude Code (test/mac-window-agent.mjs), with this test playing BeeDazzle.app's part. Nothing outside temp
// folders is written; the companion runs on a free port (BEEDAZZLE_PORT).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MacShell, createAdapter, cleanMac } from '../desktop/host/mac.mjs';
import { createUiServer } from '../desktop/host/ui-server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'bd-mac-test-'));
const tick = () => new Promise(r => setTimeout(r, 20));

function fakeCompanion() {
  const sent = [];
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.stdin.on('data', b => { for (const line of String(b).split('\n').filter(Boolean)) sent.push(JSON.parse(line)); });
  child.kill = () => child.emit('exit', 0);
  child.stdin.on('finish', () => setImmediate(() => child.emit('exit', 0)));
  return { child, sent, emit: m => child.stdout.write(JSON.stringify(m) + '\n') };
}
// A MacShell on a fake companion, with a stand-in Swift that answers the shell's own calls.
async function macFixture({ start = true, answers = {} } = {}) {
  const dataDir = await tmp(), companion = fakeCompanion(), swift = [], runs = [];
  let shell;
  const toSwift = m => {
    swift.push(m);
    if (m.type === 'host' && m.id.startsWith('shell-')) {
      const answer = answers[m.name] ?? (m.name === 'window-login-item' ? { enabled: true } : { ok: true });
      setImmediate(() => shell.fromSwift(answer instanceof Error ? { type: 'host-result', id: m.id, error: answer.message } : { type: 'host-result', id: m.id, result: answer }));
    }
  };
  shell = new MacShell({ adapter: createAdapter({ host: (n, i, t) => shell.swift(n, i, t), run: async (...a) => { runs.push(a); return { stdout: '', stderr: '' }; }, home: '/Users/a', fs: { readdir: async () => { throw new Error('none'); } } }),
    desktopDir: '/b/desktop', bundleDir: '/b', dataDir, env: { PATH: '/usr/bin' }, toSwift, spawn: () => companion.child, onQuit: async () => {} });
  if (start) await shell.start();
  return { shell, companion, swift, runs, dataDir, done: () => fs.rm(dataDir, { recursive: true, force: true }) };
}

test('the companion’s host requests go to Swift unchanged, and Swift’s answers come back', async () => {
  const f = await macFixture();
  try {
    f.companion.emit({ type: 'host', id: 'h1', name: 'inventory', input: { apps: ['discord'] } });
    f.companion.emit({ type: 'host', id: 'h2', name: 'mac-inspect', input: { app: 'mac:com.example.notes' } });
    f.companion.emit({ type: 'native', id: 'n1', target: 'discord:demo', name: 'x', input: {} });
    f.companion.emit({ type: 'panel-result', id: 'p1', value: {} });
    // Only the shell may ask Swift for window-* operations.
    f.companion.emit({ type: 'host', id: 'h3', name: 'window-mac', input: { op: 'demo' } });
    // Dictation's account is the shell's.
    f.companion.emit({ type: 'host', id: 'h4', name: 'account-share', input: { token: null } });
    await tick();
    assert.deepEqual(f.swift.find(m => m.id === 'h1'), { type: 'host', id: 'h1', name: 'inventory', input: { apps: ['discord'] } });
    assert.equal(f.swift.find(m => m.id === 'h2')?.name, 'mac-inspect');
    assert.ok(f.swift.some(m => m.id === 'n1') && f.swift.some(m => m.id === 'p1'));
    assert.ok(!f.swift.some(m => m.id === 'h3' || m.id === 'h4'));
    assert.match(f.companion.sent.find(m => m.id === 'h3').error, /Unknown app operation/);
    assert.deepEqual(f.companion.sent.find(m => m.id === 'h4'), { type: 'host-result', id: 'h4', result: { token: null } });
    f.shell.fromSwift({ type: 'host-result', id: 'h1', result: { apps: [{ app: 'discord', installed: false, path: '', pid: 0 }] } });
    f.shell.fromSwift({ type: 'native-result', id: 'n1', result: { content: 'Done' } });
    await tick();
    assert.deepEqual(f.companion.sent.find(m => m.id === 'h1').result.apps[0].app, 'discord');
    assert.ok(f.companion.sent.some(m => m.type === 'native-result' && m.id === 'n1'));
    // A shell- answer is the shell's alone, even one nobody is waiting for.
    f.shell.fromSwift({ type: 'host-result', id: 'shell-unknown', result: {} });
    await tick();
    assert.ok(!f.companion.sent.some(m => m.id === 'shell-unknown'));
  } finally { await f.done(); }
});

test('Swift’s own lines reach the companion, also those sent while it starts, and their answers come back', async () => {
  const f = await macFixture({ start: false });
  try {
    f.shell.fromSwift({ type: 'ask', target: 'mac:com.example.notes', text: 'Bigger text', agent: 'claude', files: [], requestID: 'r-side-bee' });
    f.shell.fromSwift({ type: 'shell-unknown' }); // the shell's own lines never reach the companion
    await f.shell.start();
    await tick();
    assert.deepEqual(f.companion.sent.map(m => m.type).slice(0, 2), ['mac-apps', 'ask']);
    assert.ok(!f.companion.sent.some(m => m.type === 'shell-unknown'));
    f.companion.emit({ type: 'request-result', id: 'r-side-bee' });
    await tick();
    assert.deepEqual(f.swift.find(m => m.type === 'request-result'), { type: 'request-result', id: 'r-side-bee' });
    // Once the companion has stopped for good, a request that expects an answer gets one at once.
    f.shell.state.companion = 'stopped'; f.shell.child = null;
    f.shell.fromSwift({ type: 'ask', target: 'discord:installed', text: 'x', requestID: 'r-late' });
    assert.match(f.swift.find(m => m.id === 'r-late').error, /not running/);
  } finally { await f.done(); }
});

test('the companion’s news reaches Swift and the window; Mac apps that aren’t turned on, and Safari, stay in the bee’s box', async () => {
  const f = await macFixture();
  try {
    const status = { type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: true, browserConnected: true, runs: [
      { id: 'r1', kind: 'native', target: 'discord:installed', started: 1000, progress: { text: 'Working', steps: [{ what: 'Looked at the saved changes', tool: 'list_mods', ok: true, ms: 40 }] } },
      { id: 'r2', kind: 'native', target: 'mac:com.example.notes', started: 1000, progress: { text: 'Working' } },
      { id: 'r3', kind: 'browser', target: 'mac:com.apple.Safari', started: 1000, progress: { text: 'Working' } },
      { id: 'r5', kind: 'native', target: 'mac:com.example.other', started: 1000, progress: { text: 'Working' } },
      { id: 'r4', kind: 'browser', target: 'mac:com.google.Chrome', tabId: 7, chat: 'c1', origin: 'https://www.example.com', started: 1000, progress: { text: 'Working' } },
    ] };
    f.companion.emit(status);
    f.companion.emit({ type: 'mac-apps', apps: [{ app: 'mac:com.example.notes', name: 'Example\nNotes', status: 'enabled' }, { app: 'discord', name: 'Not a Mac app' }] });
    f.companion.emit({ type: 'reply', target: 'mac:com.example.notes', text: 'Made the text bigger.' });
    f.companion.emit({ type: 'reply', target: 'mac:com.example.other', text: 'Not turned on.' });
    f.companion.emit({ type: 'reply', target: 'mac:com.apple.Safari', text: 'Styled the page.' });
    f.companion.emit({ type: 'reply', target: 'discord:installed', text: 'Undid the last change.' });
    await tick();
    assert.deepEqual(f.swift.find(m => m.type === 'status'), status);
    assert.ok(f.swift.some(m => m.type === 'reply' && m.target === 'mac:com.example.notes'));
    assert.ok(f.swift.some(m => m.type === 'mac-apps'));
    const view = f.shell.view();
    // The status came before the Mac app list: the next one has the Mac app's run.
    f.companion.emit(status); await tick();
    assert.deepEqual(f.shell.view().runs.map(r => [r.app, !!r.panel]), [['discord', false], ['mac:com.example.notes', false], ['web', true]]);
    assert.equal(view.runs[0].steps[0].tool, 'list_mods');
    assert.deepEqual(view.mac.apps, [{ app: 'mac:com.example.notes', name: 'Example Notes' }]);
    assert.equal(view.os, 'macOS');
    assert.deepEqual(Object.keys(view.chats).filter(app => app.startsWith('mac:')), ['mac:com.example.notes']);
    assert.deepEqual(f.shell.newestChat('discord').messages.map(m => [m.role, m.text]), [['note', 'Undid the last change.']]);
  } finally { await f.done(); }
});

test('Settings’ Mac sections: Swift’s state is cleaned, and the window’s choices are checked before they reach Swift', async () => {
  const f = await macFixture();
  try {
    f.shell.fromSwift({ type: 'shell-mac', state: { sideBee: true, restoreSites: 'yes', accessibility: { granted: true, path: '/Applications/BeeDazzle.app\u0007' },
      running: [{ id: 'com.example.notes', name: 'Example Notes' }, { id: 'bad id;', name: 'x' }, { id: 'process.42.1700000000', name: 'A game' }], extra: 'dropped' } });
    assert.deepEqual(f.shell.view().mac, { sideBee: true, restoreSites: false, accessibility: { granted: true, path: '/Applications/BeeDazzle.app' },
      running: [{ id: 'com.example.notes', name: 'Example Notes' }, { id: 'process.42.1700000000', name: 'A game' }], icons: {}, apps: [] });
    await f.shell.command({ type: 'mac', op: 'side-bee', on: false });
    await f.shell.command({ type: 'mac', op: 'open-bee', id: 'process.42.1700000000' });
    await f.shell.command({ type: 'mac', op: 'accessibility' });
    const calls = f.swift.filter(m => m.type === 'host' && m.name === 'window-mac').map(m => m.input);
    assert.deepEqual(calls, [{ op: 'side-bee', on: false }, { op: 'open-bee', id: 'process.42.1700000000' }, { op: 'accessibility' }]);
    await assert.rejects(f.shell.command({ type: 'mac', op: 'side-bee', on: 'yes' }), /on or off/);
    await assert.rejects(f.shell.command({ type: 'mac', op: 'open-bee', id: 'com.example.gone' }), /closed/);
    await assert.rejects(f.shell.command({ type: 'mac', op: 'disable-mac-app', app: 'mac:com.example.notes' }), /already off/);
    await assert.rejects(f.shell.command({ type: 'mac', op: 'run-anything' }), /Unknown Mac setting/);
    f.companion.emit({ type: 'mac-apps', apps: [{ app: 'mac:com.example.notes', name: 'Example Notes' }] });
    await tick();
    await f.shell.command({ type: 'mac', op: 'disable-mac-app', app: 'mac:com.example.notes' });
    await tick();
    assert.deepEqual(f.companion.sent.at(-1), { type: 'disable-mac-app', app: 'mac:com.example.notes' });
    // Swift's error comes back as the window's.
    const failing = await macFixture({ answers: { 'window-mac': new Error('This app closed.') } });
    try { await assert.rejects(failing.shell.command({ type: 'mac', op: 'demo' }), /This app closed/); } finally { await failing.done(); }
    // Open at login is Swift's (SMAppService).
    await f.shell.command({ type: 'autostart', on: true });
    assert.deepEqual(f.swift.filter(m => m.name === 'window-login-item').at(-2).input, { on: true });
    assert.equal(f.shell.view().autostart, true);
  } finally { await f.done(); }
});

test('Mac apps turned on with the bee are in the sidebar with their icons, chats, changes and switches', async () => {
  const f = await macFixture();
  try {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    f.shell.fromSwift({ type: 'shell-mac', state: { running: [{ id: 'com.example.notes', name: 'Example Notes' }], icons: { 'mac:com.example.notes': png, discord: png, 'app:x': png, notion: 'javascript:alert(1)' } } });
    f.companion.emit({ type: 'mac-apps', apps: [{ app: 'mac:com.example.notes', name: 'Example Notes' }, { app: 'mac:com.example.paint', name: 'Example Paint' }, { app: 'mac:com.example.editor', name: 'Example Editor' }] });
    // Example Editor is connected through its web frontend: installed-status, with a saved change.
    f.companion.emit({ type: 'installed-status', apps: [{ app: 'discord', installed: true, enabled: false, status: 'disabled' },
      { app: 'mac:com.example.editor', name: 'Example Editor', installed: true, enabled: true, status: 'ready', changes: 1, mods: [{ id: 'm1', name: 'Quieter tabs', enabled: true, updatedAt: 5 }] },
      { app: 'mac:com.example.gone', name: 'Turned off', installed: true, enabled: false, status: 'disabled', changes: 1, mods: [{ id: 'm2', name: 'Old', updatedAt: 5 }] }] });
    await tick();
    const view = f.shell.view(), row = id => view.apps.find(a => a.id === id);
    assert.deepEqual(view.apps.filter(a => a.group === 'ready').map(a => [a.id, a.state]),
      [['mac:com.example.editor', 'ready'], ['mac:com.example.notes', 'ready'], ['mac:com.example.paint', 'closed'], ['discord', 'enable']]);
    assert.equal(row('mac:com.example.notes').icon, png); assert.equal(row('discord').icon, png);
    assert.equal(row('mac:com.example.paint').note, 'Not open');
    assert.ok(!row('mac:com.example.gone'), 'a Mac app no longer turned on is not listed');
    assert.deepEqual(view.mods['mac:com.example.editor'].map(m => m.name), ['Quieter tabs']);
    assert.ok(!('notion' in view.mac.icons) && !('app:x' in view.mac.icons));
    // Asking, switching, undoing and turning off.
    f.companion.emit({ type: 'status', agents: [{ name: 'claude', installed: true, ready: true }], selectedAgent: 'claude', busy: false });
    await tick();
    const asking = f.shell.command({ type: 'ask', app: 'mac:com.example.notes', text: 'Bigger text', page: randomUUID() });
    await tick();
    const ask = f.companion.sent.find(m => m.type === 'ask');
    assert.equal(ask.target, 'mac:com.example.notes');
    f.companion.emit({ type: 'request-result', id: ask.requestID });
    await asking;
    f.companion.emit({ type: 'reply', target: 'mac:com.example.notes', text: 'Turned on larger text in its settings.' });
    await tick();
    assert.deepEqual(f.shell.newestChat('mac:com.example.notes').messages.map(m => m.role), ['you', 'work', 'bee']);
    const switching = f.shell.command({ type: 'toggle-mod', app: 'mac:com.example.editor', id: 'm1', on: false });
    await tick();
    const mod = f.companion.sent.find(m => m.type === 'mod');
    assert.deepEqual([mod.target, mod.name, mod.enabled], ['mac:com.example.editor', 'toggle_mod', false]);
    f.companion.emit({ type: 'request-result', id: mod.requestID }); await switching;
    await f.shell.command({ type: 'undo', app: 'mac:com.example.editor' });
    await f.shell.command({ type: 'undo', app: 'mac:com.example.notes' });
    await f.shell.command({ type: 'disable-app', app: 'mac:com.example.paint' });
    assert.deepEqual(f.companion.sent.slice(-3), [{ type: 'undo-engine', app: 'mac:com.example.editor' }, { type: 'undo-runtime', app: 'mac:com.example.notes' }, { type: 'disable-mac-app', app: 'mac:com.example.paint' }]);
    await assert.rejects(f.shell.command({ type: 'undo', app: 'mac:com.example.unknown' }), /Choose an app/);
    await assert.rejects(f.shell.command({ type: 'open-app', app: 'mac:com.example.unknown' }), /Choose an app/);
    await f.shell.command({ type: 'open-app', app: 'mac:com.example.paint' });
    assert.ok(f.swift.some(m => m.name === 'focus-installed' && m.input.app === 'mac:com.example.paint'));
  } finally { await f.done(); }
});

test('Diana’s floating bee drives the shared box: its app or its list of open apps, open or closed; the box’s close and Turn on go back to Swift', async () => {
  const f = await macFixture();
  try {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    f.shell.fromSwift({ type: 'shell-bee', app: 'mac:com.example.paint', name: 'Example\tPaint', kind: 'native', icon: png, open: true });
    let bee = f.shell.view().bee;
    assert.deepEqual(bee, { on: false, available: false, mode: 'float', app: 'mac:com.example.paint', open: true, opened: 1, picking: false, mac: { name: 'Example Paint', kind: 'native', icon: png } });
    f.shell.fromSwift({ type: 'shell-bee', app: 'mac:com.example.paint', name: 'Example Paint', kind: 'native', open: true });
    assert.equal(f.shell.view().bee.opened, 1, 'still open: the page doesn’t take the focus again');
    // The box's switch button: its list of open apps, without asking Swift; Swift's next word (an app) ends it.
    const asked = f.swift.length;
    await f.shell.command({ type: 'bee', op: 'choose' });
    bee = f.shell.view().bee;
    assert.deepEqual([bee.app, bee.open, bee.picking, bee.opened, bee.mac], [null, true, true, 1, {}]);
    assert.equal(f.swift.length, asked, 'the list needs nothing from Swift');
    f.shell.fromSwift({ type: 'shell-mac', state: { sideBee: true } });
    assert.deepEqual([f.shell.view().bee.app, f.shell.view().bee.picking, f.shell.view().bee.on], [null, true, true], 'the Mac state doesn’t end the list');
    f.shell.fromSwift({ type: 'shell-bee', app: 'mac:com.example.paint', name: 'Example Paint', kind: 'native', open: true });
    assert.deepEqual([f.shell.view().bee.app, f.shell.view().bee.picking], ['mac:com.example.paint', false]);
    f.shell.fromSwift({ type: 'shell-bee', open: false, picking: true });
    assert.deepEqual([f.shell.view().bee.app, f.shell.view().bee.open, f.shell.view().bee.picking], [null, false, false]);
    // No app yet (or Choose an open app… in the menu bar): the box opens on its list.
    f.shell.fromSwift({ type: 'shell-bee', open: true, picking: true });
    bee = f.shell.view().bee;
    assert.deepEqual([bee.app, bee.open, bee.picking, bee.opened], [null, true, true, 2]);
    f.shell.fromSwift({ type: 'shell-bee', open: false });
    f.shell.fromSwift({ type: 'shell-bee', app: 'discord', name: 'Discord', kind: 'unknown', icon: 'javascript:x', open: true });
    bee = f.shell.view().bee;
    assert.deepEqual([bee.app, bee.open, bee.opened, bee.mac], ['discord', true, 3, { name: 'Discord', kind: '' }]);
    f.shell.fromSwift({ type: 'shell-bee', app: 'app:slack', open: true });
    assert.deepEqual([f.shell.view().bee.app, f.shell.view().bee.open], [null, false], 'only Discord, Notion and Mac apps');
    assert.ok(!('docked' in f.shell.view().bee));
    // A second launch's /api/open?bee=1 shows the bee, as the Dock icon does in Swift.
    await f.shell.showBee();
    assert.deepEqual(f.swift.filter(m => m.type === 'host' && m.name === 'window-mac').at(-1).input, { op: 'side-bee', on: true });
    // The box's X and Escape, and Turn on.
    await f.shell.command({ type: 'bee', op: 'close' });
    await f.shell.command({ type: 'mac', op: 'enable-bee' });
    assert.deepEqual(f.swift.filter(m => m.type === 'host' && m.id.startsWith('shell-')).slice(-2).map(m => [m.name, m.input]), [['window-bee', { op: 'close' }], ['window-mac', { op: 'enable-bee' }]]);
    // Only the shell asks Swift for these.
    f.companion.emit({ type: 'host', id: 'h9', name: 'window-bee', input: { op: 'close' } });
    await tick();
    assert.match(f.companion.sent.find(m => m.id === 'h9').error, /Unknown app operation/);
    // Links: the window's page, or the box.
    f.shell.link = view => `http://127.0.0.1:1${view === '/box' ? '/box' : '/'}#${'a'.repeat(64)}`;
    f.shell.fromSwift({ type: 'shell-link', view: '/box' });
    f.shell.fromSwift({ type: 'shell-link' });
    assert.deepEqual(f.swift.filter(m => m.type === 'shell-link').map(m => [m.view, new URL(m.link).pathname]), [['/box', '/box'], [undefined, '/']]);
  } finally { await f.done(); }
});

test('Another app, on a Mac, points to the floating bee', async () => {
  const f = await macFixture();
  try {
    const { app, chat } = await f.shell.command({ type: 'ask', app: '__another', text: 'Make Example Notes calmer', page: randomUUID() });
    assert.equal(app, '__another');
    const messages = f.shell.chatIn('__another', chat).messages;
    assert.deepEqual(messages.map(m => m.role), ['you', 'bee']);
    assert.match(messages[1].text, /click the floating bee/);
    assert.match(messages[1].text, /under The floating bee/);
    assert.ok(!f.companion.sent.some(m => m.type === 'ask'));
  } finally { await f.done(); }
});

test('the Mac adapter opens only https links, Chrome’s store page in Chrome, and asks Swift for the rest', async () => {
  const runs = [], hosts = [];
  const a = createAdapter({ host: async (name, input, timeout) => { hosts.push([name, input, timeout]); return { enabled: true }; }, run: async (...args) => { runs.push(args); if (args[1][0] === '-b') throw new Error('Unable to find application'); return {}; },
    home: '/Users/a', fs: { readdir: async () => ['v18.20.0', 'v22.13.1', 'v20.1.0', 'notes'] } });
  assert.equal(a.label, 'macOS'); assert.equal(a.dataDir(), '/Users/a/Library/Application Support/BeeDazzle');
  await a.openExternal('https://beedazzle.app/docs');
  assert.deepEqual(runs[0], ['/usr/bin/open', ['https://beedazzle.app/docs']]);
  for (const bad of ['http://example.com', 'file:///etc/passwd', '-a Calculator', 'javascript:alert(1)']) await assert.rejects(a.openExternal(bad), /Only https/);
  await assert.rejects(a.openInChrome('https://chromewebstore.google.com/detail/x'), /Install Chrome/);
  assert.deepEqual(runs.at(-1), ['/usr/bin/open', ['-b', 'com.google.Chrome', 'https://chromewebstore.google.com/detail/x']]);
  assert.equal(await a.autostart.enabled(), true);
  await a.autostart.set(true);
  await a.focus('discord');
  assert.deepEqual(hosts, [['window-login-item', {}, 5000], ['window-login-item', { on: true }, undefined], ['focus-installed', { app: 'discord' }, undefined]]);
  const dirs = await a.agentPath();
  assert.ok(dirs.includes('/opt/homebrew/bin') && dirs.includes('/Users/a/.local/bin'));
  assert.equal(dirs.at(-1), '/Users/a/.nvm/versions/node/v22.13.1/bin');
  assert.deepEqual(cleanMac(null), { sideBee: false, restoreSites: false, accessibility: { granted: false, path: '' }, running: [], icons: {} });
});

test('the window page loads the Mac pieces from its own server, and app.js keeps the hooks they use', async () => {
  const big = JSON.stringify({ icon: 'data:image/png;base64,' + 'A'.repeat(40000) }) + '\n';
  const ui = createUiServer({ shell: { subscribe: write => { write(big); return () => {}; } }, uiDir: path.join(root, 'desktop/host/ui'), assets: {} });
  await ui.listen();
  try {
    const get = route => fetch(`http://127.0.0.1:${ui.port}${route}`);
    // WebKit keeps a stream's last chunk from the page until more data comes: every line is followed by an empty one.
    const { session } = await (await fetch(`http://127.0.0.1:${ui.port}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(ui.link()).hash.slice(1) }) })).json();
    const controller = new AbortController(), events = await fetch(`http://127.0.0.1:${ui.port}/api/events`, { headers: { 'x-beedazzle-session': session }, signal: controller.signal });
    let text = '';
    for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) { text += chunk; if (text.length > big.length) break; }
    controller.abort();
    assert.equal(text, big + '\n');
    const html = await (await get('/')).text();
    assert.match(html, /<link rel="stylesheet" href="\/mac.css">/);
    assert.ok(html.indexOf('src="/app.js"') < html.indexOf('src="/mac.js"'), 'mac.js runs after app.js');
    for (const [route, type] of [['/mac.js', /javascript/], ['/mac.css', /text\/css/]]) {
      const r = await get(route);
      assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), type);
    }
  } finally { await ui.close(); }
  const app = await fs.readFile(path.join(root, 'desktop/host/ui/app.js'), 'utf8');
  assert.match(app, /\/\^\(linux\|windows\|mac\)\$\//);
  assert.match(app, /dispatchEvent\(new CustomEvent\('beedazzle:render'/);
  assert.match(app, /window\.beeDazzleWindow = \{ open\(where\)/);
});

test('older WebKit (macOS 13) gets the same colours without light-dark(), kept in step with style.css', async () => {
  const { pick, fallback, updated } = await import('../scripts/webkit-colors.mjs');
  assert.equal(pick('0 0 0 1px light-dark(oklch(.9 0 0), oklch(1 0 0 / .1)), 0 1px light-dark(#000, rgb(0 0 0 / .3))', false), '0 0 0 1px oklch(.9 0 0), 0 1px #000');
  assert.equal(pick('0 0 0 1px light-dark(oklch(.9 0 0), oklch(1 0 0 / .1)), 0 1px light-dark(#000, rgb(0 0 0 / .3))', true), '0 0 0 1px oklch(1 0 0 / .1), 0 1px rgb(0 0 0 / .3)');
  const style = await fs.readFile(path.join(root, 'desktop/host/ui/style.css'), 'utf8'), mac = await fs.readFile(path.join(root, 'desktop/host/ui/mac.css'), 'utf8');
  assert.equal(updated(mac, style), mac, 'mac.css’s colours for older WebKit are out of date: run node scripts/webkit-colors.mjs');
  const block = fallback(style);
  assert.ok(!block.slice(block.indexOf('{')).includes('light-dark('), 'no light-dark() inside the block');
  assert.equal((block.match(/--page:/g) || []).length, 2);
  // Only where light-dark() is missing: Chromium (Linux, Windows) never applies it.
  assert.match(block, /@supports not \(color: light-dark\(#000, #fff\)\)/);
});

// ---- mac-host.mjs for real ----
const freePort = () => new Promise((resolve, reject) => { const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

test('mac-host.mjs runs the companion behind Swift: a request from the window shows its steps live and keeps them', { timeout: 90000, skip: process.platform === 'win32' && 'the fake agent is a shell script' }, async () => {
  const dir = await tmp(), bin = path.join(dir, 'bin'), home = path.join(dir, 'home'), data = path.join(dir, 'data'), hold = path.join(dir, 'hold');
  await fs.mkdir(bin); await fs.mkdir(home); await fs.mkdir(data);
  await fs.writeFile(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path.join(root, 'test/mac-window-agent.mjs')}' "$@"\n`, { mode: 0o755 });
  // Discord turned on earlier, not installed here: the agent's tools answer for it without the app.
  // A Mac app connected through its web frontend, with a saved change: its switch goes to mac:…:installed.
  await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({ installed: { discord: { enabled: true }, 'mac:com.example.editor': { enabled: true } },
    macApps: { 'mac:com.example.editor': { name: 'Example Editor', enabled: true } },
    mods: { 'mac:com.example.editor:installed': [{ id: 'm1', name: 'Quieter tabs', css: 'a { color: gray; }', js: '', enabled: true, updatedAt: 5 }] } }));
  await fs.writeFile(hold, '');
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: home, BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(await freePort()), FAKE_AGENT_HOLD: hold };
  for (const k of ['CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'BEEDAZZLE_LAUNCH']) delete env[k];
  const child = spawn(process.execPath, [path.join(root, 'desktop/host/mac-host.mjs'), '--print-link'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = ''; child.stderr.on('data', d => { errors += d; });
  const lines = [], waiters = [];
  const wait = (predicate, what, ms = 30000) => {
    const seen = lines.find(predicate); if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No ${what}. ${errors.slice(-1500)}`)), ms);
      waiters.push({ predicate, resolve: m => { clearTimeout(timer); resolve(m); } });
    });
  };
  // The test plays BeeDazzle.app: it answers host requests as InstalledApps.swift would with nothing installed.
  const toShell = m => child.stdin.write(JSON.stringify(m) + '\n');
  readline.createInterface({ input: child.stdout }).on('line', raw => {
    const m = JSON.parse(raw); lines.push(m);
    if (m.type === 'host') {
      const result = { inventory: { apps: (m.input.apps || []).map(app => ({ app, installed: false, path: '', pid: 0 })) }, 'window-login-item': { enabled: false }, 'accessibility-status': { granted: false } }[m.name];
      const error = { 'focus-installed': 'Install the app first.', 'engine-discover': 'This app closed.' }[m.name];
      toShell(error ? { type: 'host-result', id: m.id, error } : { type: 'host-result', id: m.id, result: result ?? { ok: true } });
    }
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) waiters.splice(i, 1)[0].resolve(m);
  });
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  try {
    const ready = await wait(m => m.type === 'shell-ready', 'shell-ready');
    assert.match(ready.link, /^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/);
    assert.match(ready.box, /^http:\/\/127\.0\.0\.1:\d+\/box#[0-9a-f]{64}$/);
    const base = `http://127.0.0.1:${ready.port}`;
    const ui = JSON.parse(await fs.readFile(path.join(data, 'ui.json'), 'utf8'));
    assert.equal(ui.port, ready.port);
    // The printed link is a window like any other: a one-time code for a session.
    const { session } = await (await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(ready.print).hash.slice(1) }) })).json();
    assert.ok(session);
    const page = randomUUID(), views = [];
    const stream = await fetch(`${base}/api/events?page=${page}`, { headers: { 'x-beedazzle-session': session } });
    (async () => { let buffer = ''; for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) { buffer += chunk; let end; while ((end = buffer.indexOf('\n')) >= 0) { const l = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1); if (l) views.push(JSON.parse(l)); } } })().catch(() => {});
    const view = async (predicate, what, ms = 30000) => { for (const until = Date.now() + ms; Date.now() < until; await new Promise(r => setTimeout(r, 50))) { const v = views.findLast(x => x.os); if (v && predicate(v)) return v; } throw new Error(`The window never showed ${what}. ${errors.slice(-1500)}`); };
    const command = async body => { const r = await fetch(`${base}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle-session': session }, body: JSON.stringify(body) }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d.value; };

    const first = await view(v => v.agents.some(a => a.name === 'claude' && a.ready) && v.apps.some(a => a.id === 'discord'), 'Claude Code signed in and Discord listed');
    assert.equal(first.os, 'macOS'); assert.ok(first.mac); assert.match(first.version, /^\d+\.\d+\.\d+$/);
    // Swift hears what the side bee needs: the companion's status, and the Mac apps it may change.
    await wait(m => m.type === 'status', 'status for Swift');
    await wait(m => m.type === 'mac-apps', 'mac-apps for Swift');
    // Swift's state for Settings' Mac sections.
    toShell({ type: 'shell-mac', state: { sideBee: true, restoreSites: true, accessibility: { granted: false, path: '/Applications/BeeDazzle.app' }, running: [{ id: 'com.example.notes', name: 'Example Notes' }] } });
    await view(v => v.mac.sideBee && v.mac.running.length === 1, 'the Mac state');

    const listed = await view(v => v.apps.some(a => a.id === 'mac:com.example.editor') && v.mods['mac:com.example.editor']?.length === 1, 'the Mac app and its change');
    assert.equal(listed.apps.find(a => a.id === 'mac:com.example.editor').mac, true);
    await command({ type: 'toggle-mod', app: 'mac:com.example.editor', id: 'm1', on: false });
    await view(v => v.mods['mac:com.example.editor'][0].enabled === false, 'the Mac app’s change switched off');
    const asked = await command({ type: 'ask', app: 'discord', text: 'A calmer sidebar', page });
    assert.equal(asked.app, 'discord');
    const live = await view(v => v.runs.some(r => r.app === 'discord' && r.steps.some(s => s.tool === 'list_mods' && s.ok === true)), 'the first step while the agent works');
    const run = live.runs.find(r => r.app === 'discord');
    assert.equal(run.handoff.agent, 'Claude Code');
    assert.ok(run.steps.some(s => s.note === 'say'), 'what the agent said shows between steps');
    await fs.rm(hold);
    const done = await view(v => (v.messages[asked.chat] || []).some(m => m.role === 'bee'), 'the answer');
    const messages = done.messages[asked.chat];
    assert.deepEqual(messages.map(m => m.role), ['you', 'work', 'bee']);
    const work = messages[1];
    assert.deepEqual(work.steps.filter(s => s.tool).map(s => [s.tool, s.ok]), [['list_mods', true], ['save_mod', false]]);
    assert.ok(work.steps.some(s => s.note === 'think'));
    assert.equal(work.usage.usd, 0.0421);
    assert.match(messages[2].text, /calmer sidebar/);
    assert.equal(done.spend.today.usd, 0.0421);
    assert.ok(lines.some(m => m.type === 'reply' && m.target === 'discord:installed'), 'Swift hears the reply too');
    assert.ok(lines.some(m => m.type === 'shell-activity' && m.done?.name === 'Discord'));
    // The window's Mac settings reach Swift as its own calls.
    await command({ type: 'mac', op: 'restore-sites', on: false });
    assert.ok(lines.some(m => m.type === 'host' && m.name === 'window-mac' && m.id.startsWith('shell-') && m.input.op === 'restore-sites'));
    // Quit: Swift ends stdin; the companion shuts down, ui.json goes, and the shell says so and exits 0.
    child.stdin.end();
    assert.equal(await exited, 0);
    assert.ok(lines.some(m => m.type === 'shell-quit'));
    await assert.rejects(fs.access(path.join(data, 'ui.json')));
    const chats = JSON.parse(await fs.readFile(path.join(data, 'chats.json'), 'utf8'));
    assert.equal(chats.discord[0].messages.length, 3);
  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await exited; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
