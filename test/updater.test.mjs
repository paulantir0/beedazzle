// In-app updates (desktop/host/updater.mjs) on fakes: no network, no installer run. The real thing, a
// build updating itself under Xvfb: test/update-linux.e2e.mjs; on Windows: .github/workflows/update-windows.yml.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { Updater, compareVersions, updateBase, checkManifest, installedCopy, isIdle, pruneBackups, archiveName, DEFAULT_BASE } from '../desktop/host/updater.mjs';
import { Shell } from '../desktop/host/shell.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const tmpdir = () => fs.mkdtemp(path.join(os.tmpdir(), 'bd-updater-'));

test('versions compare by number, part by part', () => {
  assert.equal(compareVersions('0.17.10', '0.17.9'), 1);
  assert.equal(compareVersions('0.17.9', '0.17.10'), -1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('0.17.0', '0.17.0'), 0);
  assert.throws(() => compareVersions('0.17', '0.17.0'));
  assert.throws(() => compareVersions('0.17.0-beta', '0.17.0'));
});

test('updates come from beedazzle.app; a test address only over https or http on 127.0.0.1', () => {
  assert.equal(updateBase({}), DEFAULT_BASE);
  assert.equal(updateBase({ BEEDAZZLE_UPDATE_BASE: 'https://example.com/releases' }), 'https://example.com/releases/');
  assert.equal(updateBase({ BEEDAZZLE_UPDATE_BASE: 'http://127.0.0.1:8123/download/' }), 'http://127.0.0.1:8123/download/');
  for (const bad of ['http://example.com/', 'http://localhost:8123/', 'http://192.0.2.1/', 'ftp://127.0.0.1/', 'https://user:pass@example.com/', 'https://example.com/?x=1', 'not a url']) {
    assert.throws(() => updateBase({ BEEDAZZLE_UPDATE_BASE: bad }), /https|address/, bad);
  }
});

test('a manifest must name this version’s archive, x64, a SHA-256, and (Windows) no signature', () => {
  const linux = { version: '0.17.1', file: 'BeeDazzle-linux-0.17.1-x64.tar.gz', architecture: 'x64', sha256: 'a'.repeat(64) };
  assert.deepEqual(checkManifest(linux, 'linux'), { version: '0.17.1', file: linux.file, sha256: 'a'.repeat(64) });
  const windows = { version: '0.17.1', file: 'BeeDazzle-windows-0.17.1-x64.zip', architecture: 'x64', sha256: 'b'.repeat(64), signed: false };
  assert.equal(checkManifest(windows, 'windows').file, windows.file);
  assert.equal(archiveName('windows', '1.2.3'), 'BeeDazzle-windows-1.2.3-x64.zip');
  for (const [m, why] of [[{ ...linux, file: 'BeeDazzle-linux-0.17.2-x64.tar.gz' }, /unexpected file/], [{ ...linux, file: '../../evil.tar.gz' }, /unexpected file/],
    [{ ...linux, file: 'BeeDazzle-windows-0.17.1-x64.zip' }, /unexpected file/], [{ ...linux, architecture: 'arm64' }, /another kind/], [{ ...linux, sha256: 'A'.repeat(64) }, /checksum/],
    [{ ...linux, sha256: 'a'.repeat(63) }, /checksum/], [{ ...linux, version: '0.17' }, /no version/], [null, /could not be read/], [[], /could not be read/]]) {
    assert.throws(() => checkManifest(m, 'linux'), why, JSON.stringify(m));
  }
  assert.throws(() => checkManifest({ ...windows, signed: true }, 'windows'), /signature/);
  assert.throws(() => checkManifest({ ...windows, signed: undefined }, 'windows'), /signature/);
});

test('only a copy an installer put in place can replace itself', async () => {
  const dir = await tmpdir();
  try {
    const app = path.join(dir, 'opt', 'BeeDazzle');
    for (const f of ['VERSION', 'desktop/companion.mjs', 'installer/install-linux.sh', 'BeeDazzle', 'beedazzle']) { await fs.mkdir(path.dirname(path.join(app, f)), { recursive: true }); await fs.writeFile(path.join(app, f), 'x'); }
    const real = await fs.realpath(app);
    assert.deepEqual(installedCopy(app, { system: 'linux', packaged: true }), { dir: real, parent: path.dirname(real), installer: path.join(real, 'installer/install-linux.sh') });
    // Given by a short or linked name, the folder is passed on in its real, long form.
    assert.equal(installedCopy(app, { system: 'linux', packaged: true, real: p => p.replace('opt', 'OPT~1') }).parent, path.join(dir, 'OPT~1'));
    assert.equal(installedCopy(app, { system: 'linux', packaged: false }), null, 'electron host.mjs, or plain Node: a source checkout');
    assert.equal(installedCopy(app, { system: 'windows', packaged: true }), null, 'no BeeDazzle.exe or Windows installer');
    await fs.rm(path.join(app, 'installer'), { recursive: true });
    assert.equal(installedCopy(app, { system: 'linux', packaged: true }), null, 'an older copy without its installer');
    await fs.cp(app, path.join(dir, 'Elsewhere'), { recursive: true });
    assert.equal(installedCopy(path.join(dir, 'Elsewhere'), { system: 'linux', packaged: true }), null, 'not the folder the installers make');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('it updates by itself only when no agent works, nobody typed for a while, and nothing of BeeDazzle has the focus', () => {
  const base = { busy: false, lastInput: 0, now: 700000, idleMs: 600000, windowFocused: false, boxOpen: false };
  assert.equal(isIdle(base), true);
  assert.equal(isIdle({ ...base, busy: true }), false, 'an agent is working');
  assert.equal(isIdle({ ...base, lastInput: 200000 }), false, 'typed 8 minutes ago');
  assert.equal(isIdle({ ...base, windowFocused: true }), false, 'the window has the focus');
  assert.equal(isIdle({ ...base, boxOpen: true }), false, 'a side bee box is open');
});

test('after an update only the newest backup stays, and only folders the installers made go', async () => {
  const dir = await tmpdir();
  try {
    const copy = async (name, files = ['VERSION', 'desktop/companion.mjs']) => { for (const f of files) { await fs.mkdir(path.dirname(path.join(dir, name, f)), { recursive: true }); await fs.writeFile(path.join(dir, name, f), 'x'); } };
    await copy('BeeDazzle');
    await copy('BeeDazzle-backup-20261201-090000-11');
    await copy('BeeDazzle-backup-20261210-090000-22');
    await copy('BeeDazzle-backup-20261217-090000-33');
    await copy('BeeDazzle-backup-20261205-090000-44', ['notes.txt']); // not one of ours
    await fs.mkdir(path.join(dir, 'Other')); await fs.writeFile(path.join(dir, 'BeeDazzle-backup-file'), 'a file');
    await fs.symlink(path.join(dir, 'BeeDazzle-backup-20261201-090000-11'), path.join(dir, 'BeeDazzle-backup-20261218-000000-55'));
    const { kept, removed } = await pruneBackups(dir);
    assert.deepEqual(kept, ['BeeDazzle-backup-20261217-090000-33']);
    assert.deepEqual(removed.sort(), ['BeeDazzle-backup-20261201-090000-11', 'BeeDazzle-backup-20261210-090000-22']);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['BeeDazzle', 'BeeDazzle-backup-20261205-090000-44', 'BeeDazzle-backup-20261217-090000-33', 'BeeDazzle-backup-20261218-000000-55', 'BeeDazzle-backup-file', 'Other']);
    assert.deepEqual(await pruneBackups(path.join(dir, 'missing')), { kept: [], removed: [] });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// An installed copy on disk, a fake server and a fake installer start.
async function setup({ served = '0.17.1', archive = Buffer.from('the new BeeDazzle'), system = 'linux', busy = false, env = {}, marker = null, log = '' } = {}) {
  const dir = await tmpdir();
  const app = path.join(dir, 'opt', 'BeeDazzle'), data = path.join(dir, 'data');
  const installer = system === 'windows' ? 'installer/install-windows.ps1' : 'installer/install-linux.sh';
  for (const f of ['VERSION', 'desktop/companion.mjs', installer, ...(system === 'windows' ? ['BeeDazzle.exe'] : ['BeeDazzle', 'beedazzle'])]) { await fs.mkdir(path.dirname(path.join(app, f)), { recursive: true }); await fs.writeFile(path.join(app, f), f === installer ? '# installer' : 'x'); }
  await fs.mkdir(data, { recursive: true });
  if (marker) await fs.writeFile(path.join(data, 'update.json'), JSON.stringify(marker));
  if (log) await fs.writeFile(path.join(data, 'update.log'), log);
  const manifest = () => ({ version: served, file: archiveName(system, served), architecture: 'x64', sha256: sha(archive), ...(system === 'windows' ? { signed: false } : {}) });
  const requests = [];
  const fetch = async url => {
    requests.push(url);
    if (url.endsWith('-release.json')) return new Response(JSON.stringify(manifest(), null, 2) + '\n', { status: 200 });
    if (url.endsWith(manifest().file)) return new Response(archive, { status: 200, headers: { 'content-length': String(archive.length) } });
    return new Response('nope', { status: 404 });
  };
  const spawned = [], states = [];
  const spawn = (file, args, opts) => { const child = new EventEmitter(); child.unref = () => {}; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); spawned.push({ file, args, opts, child }); return child; };
  const host = { busy: () => busy, windowOpen: () => false, windowFocused: () => false, boxOpen: () => false };
  const updater = new Updater({ system, version: '0.17.0', bundleDir: app, dataDir: data, packaged: true, env: { PATH: '/usr/bin', ...env }, fetch, spawn, tmp: dir, host, onChange: s => states.push(s),
    timers: { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} } });
  return { dir, app, data, updater, requests, spawned, states, host, set: v => { served = v; }, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('a check says whether this is the latest, and a newer version is offered', async () => {
  const t = await setup();
  try {
    assert.equal((await t.updater.check()).status, 'available');
    assert.equal(t.updater.state.latest, '0.17.1');
    assert.equal(t.requests[0], 'https://beedazzle.app/download/linux-release.json');
    t.set('0.17.0');
    assert.equal((await t.updater.check()).status, 'current');
    t.set('0.16.9');
    assert.equal((await t.updater.check()).status, 'current', 'an older release is not an update');
    assert.deepEqual(t.states.slice(0, 2).map(s => s.status), ['checking', 'available']);
  } finally { await t.cleanup(); }
  // A test address that isn't https or loopback: refused, and said so quietly.
  const bad = await setup({ env: { BEEDAZZLE_UPDATE_BASE: 'http://example.com/' } });
  try {
    const state = await bad.updater.check();
    assert.equal(state.status, 'check-failed');
    assert.match(state.error, /https/);
    assert.deepEqual(bad.requests, []);
  } finally { await bad.cleanup(); }
});

test('an update downloads, checks the SHA-256, and starts the bundled installer on its own with the verified files', async () => {
  const t = await setup();
  try {
    await t.updater.check();
    await t.updater.install({ background: true });
    const { file, args, opts } = t.spawned[0];
    assert.match(file, /bash$/);
    const tmp = path.dirname(args[0]);
    assert.equal(path.basename(args[0]), 'install-linux.sh', 'a copy of the installer the bundle carries');
    assert.equal(await fs.readFile(args[0], 'utf8'), '# installer');
    assert.ok(tmp.startsWith(path.join(t.dir, 'beedazzle-update-')), 'in a temp folder, not in the folder about to move');
    assert.deepEqual(args.slice(1), ['--archive', path.join(tmp, 'BeeDazzle-linux-0.17.1-x64.tar.gz'), '--manifest', path.join(tmp, 'linux-release.json'), '--destination', await fs.realpath(path.join(t.dir, 'opt')), '--background']);
    assert.equal(await fs.readFile(args[2], 'utf8'), 'the new BeeDazzle');
    assert.equal(opts.detached, true, 'its own session: it outlives BeeDazzle');
    assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.ok(t.states.some(s => s.status === 'downloading'));
    assert.equal(t.updater.state.status, 'installing');
    const marker = JSON.parse(await fs.readFile(path.join(t.data, 'update.json'), 'utf8'));
    assert.deepEqual([marker.from, marker.to, marker.tmp, marker.background, marker.by], ['0.17.0', '0.17.1', tmp, true, 'button']);
    // The installer refuses before it asks BeeDazzle to quit: the window says why, from its log.
    await fs.writeFile(path.join(t.data, 'update.log'), 'Asking nothing yet\nThe download checksum is wrong. Your installed app was not changed.\n');
    t.spawned[0].child.emit('exit', 1);
    await tick();
    assert.equal(t.updater.state.status, 'failed');
    assert.match(t.updater.state.error, /checksum is wrong/);
  } finally { await t.cleanup(); }
});

test('a download whose SHA-256 doesn’t match is refused and nothing starts; Windows runs a hidden PowerShell -File', async () => {
  const t = await setup();
  try {
    // The server's manifest says one thing, the archive is another.
    const real = t.updater.fetch;
    t.updater.fetch = async (url, o) => url.endsWith('.tar.gz') ? new Response('tampered', { status: 200 }) : real(url, o);
    await t.updater.install();
    assert.equal(t.spawned.length, 0);
    assert.equal(t.updater.state.status, 'failed');
    assert.match(t.updater.state.error, /checksum is wrong/);
    await assert.rejects(fs.readFile(path.join(t.data, 'update.json')), 'no marker');
  } finally { await t.cleanup(); }
  const w = await setup({ system: 'windows', env: { SystemRoot: 'C:\\Windows' } });
  try {
    await w.updater.install({ background: false });
    // A short PowerShell starts the installer's, hidden (Start-Process -WindowStyle Hidden), so it has
    // its own console and is outside the job Node kills its children with; it says the installer's pid.
    const { file, args, opts } = w.spawned[0];
    const ps = path.join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    assert.equal(file, ps);
    assert.deepEqual(args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']);
    assert.match(Buffer.from(args[5], 'base64').toString('utf16le'), /Start-Process -FilePath \$env:BEEDAZZLE_PS -ArgumentList \$env:BEEDAZZLE_PS_ARGS .*-WindowStyle Hidden -PassThru/);
    assert.equal(opts.env.BEEDAZZLE_PS, ps);
    const line = opts.env.BEEDAZZLE_PS_ARGS;
    assert.match(line, /^-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "[^"]+install-windows\.ps1" -Archive "[^"]+\.zip" -Manifest "[^"]+windows-release\.json" -Destination "[^"]+" -LogFile "[^"]+update\.log"$/);
    assert.ok(!line.includes('-Background'), 'the window was open: the new copy opens it again');
    assert.equal(opts.detached, undefined, 'the starter itself is an ordinary child');
    // PowerShell may add CLIXML progress records on stderr: the pid comes from stdout alone.
    w.spawned[0].child.stderr.emit('data', '#< CLIXML\n<Objs Version="1.1.0.1"><Obj S="progress"/></Objs>'); w.spawned[0].child.stdout.emit('data', '4242'); w.spawned[0].child.emit('exit', 0);
    assert.equal(w.updater.state.status, 'installing');
    const nope = await setup({ system: 'windows', env: { SystemRoot: 'C:\\Windows' } });
    try {
      await nope.updater.install({ background: true });
      assert.match(nope.spawned[0].opts.env.BEEDAZZLE_PS_ARGS, / -Background$/);
      nope.spawned[0].child.stderr.emit('data', 'Start-Process : This command cannot be run.'); nope.spawned[0].child.emit('exit', 1);
      await tick();
      assert.equal(nope.updater.state.status, 'failed');
      assert.match(nope.updater.state.error, /didn’t start/);
    } finally { await nope.cleanup(); }
  } finally { await w.cleanup(); }
});

test('an update waits for the agent working now, and installs by itself only when idle', async () => {
  const t = await setup({ busy: true });
  try {
    await t.updater.check();
    await t.updater.install();
    assert.equal(t.updater.state.status, 'waiting');
    assert.equal(t.spawned.length, 0, 'never quits under an agent');
    await t.updater.check();
    assert.equal(t.updater.state.status, 'waiting', 'a check keeps it waiting');
    t.updater.tick(); assert.equal(t.spawned.length, 0);
    t.host.busy = () => false;
    t.updater.tick(); await t.updater.running;
    assert.equal(t.spawned.length, 1, 'the agent is done: it goes ahead');
    assert.equal(JSON.parse(await fs.readFile(path.join(t.data, 'update.json'), 'utf8')).by, 'button', 'still the button’s update');
  } finally { await t.cleanup(); }
  // By itself: idle for the test's few milliseconds, not focused, nothing typed.
  const a = await setup({ env: { BEEDAZZLE_UPDATE_IDLE_MS: '0' } });
  try {
    a.host.windowFocused = () => true;
    await a.updater.check(); await tick();
    assert.equal(a.spawned.length, 0, 'the window has the focus');
    a.host.windowFocused = () => false; a.host.windowOpen = () => true;
    a.updater.setAuto(false); a.updater.tick();
    assert.equal(a.spawned.length, 0, 'switched off');
    a.updater.setAuto(true); await a.updater.running;
    assert.equal(a.spawned.length, 1);
    assert.ok(!a.spawned[0].args.includes('--background'), 'the window was open: it opens again');
    assert.equal(JSON.parse(await fs.readFile(path.join(a.data, 'update.json'), 'utf8')).by, 'automatic');
  } finally { await a.cleanup(); }
  const typed = await setup({ env: { BEEDAZZLE_UPDATE_IDLE_MS: '600000' } });
  try {
    await typed.updater.check(); typed.updater.noteInput(); typed.updater.tick();
    assert.equal(typed.spawned.length, 0, 'typed a moment ago');
  } finally { await typed.cleanup(); }
});

test('a source checkout explains instead of updating', async () => {
  const dir = await tmpdir();
  try {
    const u = new Updater({ system: 'linux', version: '0.17.0', bundleDir: dir, dataDir: dir, packaged: false, fetch: async () => new Response('{}'), timers: { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} } });
    assert.equal(u.view().installable, false);
    await assert.rejects(u.install(), /source folder, so it can’t update itself/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the new copy says what it updated to once and keeps one backup; a copy whose update didn’t finish says why', async () => {
  const t = await setup({ marker: { from: '0.16.9', to: '0.17.0', at: Date.now(), tmp: '/nope/beedazzle-update-x', by: 'automatic' } });
  const updated = []; t.updater.onUpdated = u => updated.push(u);
  try {
    for (const name of ['BeeDazzle-backup-20261201-000000-1', 'BeeDazzle-backup-20261217-000000-2']) for (const f of ['VERSION', 'desktop/companion.mjs']) { await fs.mkdir(path.dirname(path.join(t.dir, 'opt', name, f)), { recursive: true }); await fs.writeFile(path.join(t.dir, 'opt', name, f), 'x'); }
    await t.updater.settle();
    assert.equal(t.updater.state.updated, '0.17.0');
    assert.deepEqual(updated, [{ from: '0.16.9', to: '0.17.0', by: 'automatic' }], 'for usage analytics');
    assert.deepEqual((await fs.readdir(path.join(t.dir, 'opt'))).sort(), ['BeeDazzle', 'BeeDazzle-backup-20261217-000000-2']);
    await assert.rejects(fs.readFile(path.join(t.data, 'update.json')), 'the marker is used up');
    t.updater.seen();
    assert.equal(t.updater.state.updated, null);
  } finally { await t.cleanup(); }
  const back = await setup({ marker: { from: '0.17.0', to: '0.17.1', at: Date.now() }, log: 'Asking the running BeeDazzle to quit…\nBeeDazzle was not installed: Could not move the folder.\n' });
  try {
    await back.updater.settle();
    assert.equal(back.updater.state.status, 'failed');
    assert.match(back.updater.state.error, /update to 0\.17\.1 didn’t finish: Could not move the folder\. This copy is still 0\.17\.0/);
  } finally { await back.cleanup(); }
});

test('the shell keeps “Update BeeDazzle by itself”, on by default, and passes the window’s update commands on', async () => {
  const dataDir = await tmpdir();
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => child.emit('exit', 0); child.stdin.on('finish', () => setImmediate(() => child.emit('exit', 0)));
  const adapter = { os: 'linux', label: 'Linux', agentPath: async () => [], listApps: async () => [], inventory: async () => [], autostart: { enabled: async () => false } };
  const shell = new Shell({ adapter, desktopDir: '/b/desktop', bundleDir: '/b', dataDir, env: { PATH: '/usr/bin' }, spawn: () => child });
  try {
    await shell.start();
    assert.equal(shell.prefs.autoUpdate, true);
    await assert.rejects(shell.command({ type: 'update-check' }), /aren’t available/);
    const seen = [];
    shell.onUpdate = body => { seen.push(body); };
    for (const type of ['update-check', 'update-install', 'update-cancel', 'update-seen']) await shell.command({ type });
    await shell.command({ type: 'update-auto', on: false });
    assert.deepEqual(seen, [{ op: 'check' }, { op: 'install' }, { op: 'cancel' }, { op: 'seen' }, { op: 'auto', on: false }]);
    assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'window.json'), 'utf8')).autoUpdate, false);
    shell.setUpdate({ version: '0.17.0', status: 'current' });
    assert.equal(shell.view().update.status, 'current');
    assert.equal(shell.busy(), false);
  } finally { await shell.quit().catch(() => {}); await fs.rm(dataDir, { recursive: true, force: true }); }
});
