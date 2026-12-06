// The Linux bundle, its staging and verification, built with a fake Node.js tarball, and the
// installer run for real against that build in a throwaway home folder (Linux only).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readTar, readTarSafe, writeTarGz, nodePins, LAUNCH_LINE } from '../scripts/build-linux.mjs';
import { checkLinuxArchive } from '../scripts/stage-linux-download.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const VERSION = '9.8.7';
// Runs anywhere /bin/sh does, so the installer's "does the bundled node start" check passes.
const NODE_BIN = Buffer.from('#!/bin/sh\nexit 0\n');
const NODE_LICENSE = 'Node.js is licensed for use as follows: (test fixture)\n';
const linuxOnly = process.platform !== 'linux' && 'the installer runs on Linux';

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-linux-release-'));
  const put = async (rel, data, mode) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), data, mode ? { mode } : {}); };
  for (const name of ['build-linux.mjs', 'build-windows.mjs', 'stage-linux-download.mjs', 'verify-linux-download.mjs', 'companion-version.mjs']) {
    await put(`scripts/${name}`, await fs.readFile(path.join(root, 'scripts', name)));
  }
  await put('desktop/companion.mjs', `json(res, 200, { name: 'BeeDazzle', version: '${VERSION}' });\n`);
  await put('desktop/paths.mjs', 'export {};\n');
  await put('desktop/host/host.mjs', '// shell\n');
  await put('desktop/host/linux.mjs', '// adapter\n');
  await put('desktop/BeeDazzle.swift', 'import SwiftUI\n');
  await put('desktop/node.entitlements.plist', '<plist/>\n');
  await put('desktop/injection/native-host.py', '# kept\n', 0o755);
  await put('desktop/injection/runtime/agent.jar', 'built for the Mac\n');
  await put('desktop/.DS_Store', 'finder\n');
  await put('desktop/assets/BeeDazzle.png', await fs.readFile(path.join(root, 'desktop/assets/BeeDazzle.png')));
  await put('extension/manifest.json', '{"manifest_version":3}\n');
  const tarball = writeTarGz([
    { name: 'node-v22.13.1-linux-x64/LICENSE', data: Buffer.from(NODE_LICENSE), mode: 0o644 },
    { name: 'node-v22.13.1-linux-x64/bin/node', data: NODE_BIN, mode: 0o755 },
  ]);
  await put('node.tar.gz', tarball);
  const env = { ...process.env, BEEDAZZLE_NODE_TARBALL: path.join(dir, 'node.tar.gz'), BEEDAZZLE_TEST_NODE_TARBALL_SHA256: sha(tarball), BEEDAZZLE_TEST_NODE_BIN_SHA256: sha(NODE_BIN) };
  delete env.BEEDAZZLE_RELEASE;
  const run = (name, extraEnv = {}, args = []) => exec(process.execPath, [path.join(dir, 'scripts', name), ...args], { env: { ...env, ...extraEnv }, timeout: 60000 });
  const build = async () => { await run('build-linux.mjs'); return fs.readFile(path.join(dir, 'dist/BeeDazzle-linux-x64.tar.gz')); };
  return { dir, put, env, run, build, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}
const entriesOf = (bytes) => readTar(zlib.gunzipSync(bytes));

test('builds one BeeDazzle folder with node, the launcher, the shell, the extension and no Mac-only files', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const bytes = await f.build();
    const entries = entriesOf(bytes);
    const file = (n) => entries.find((e) => e.name === `BeeDazzle/${n}` && e.type === '0');
    assert.ok(entries.every((e) => e.name.startsWith('BeeDazzle/')));
    for (const n of ['node', 'BeeDazzle', 'VERSION', 'beedazzle.png', 'THIRD_PARTY_LICENSES.txt', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/injection/native-host.py', 'extension/manifest.json']) assert.ok(file(n), n);
    assert.ok(!entries.some((e) => /\.(swift|plist)$/i.test(e.name) || e.name.includes('injection/runtime') || e.name.includes('.DS_Store')));
    assert.equal(file('node').mode, 0o755);
    assert.equal(file('BeeDazzle').mode, 0o755);
    assert.equal(file('desktop/injection/native-host.py').mode, 0o755, 'keeps the checked-out executable bit');
    assert.equal(file('desktop/companion.mjs').mode, 0o644);
    assert.ok(entries.filter((e) => e.type === '5').every((e) => e.mode === 0o755 && e.name.endsWith('/')));
    assert.deepEqual(file('node').data, NODE_BIN);
    assert.equal(file('VERSION').data.toString(), `${VERSION}\n`);
    assert.ok(file('BeeDazzle').data.toString().startsWith('#!/bin/sh\n'));
    assert.ok(file('BeeDazzle').data.toString().split('\n').includes(LAUNCH_LINE));
    assert.ok(file('THIRD_PARTY_LICENSES.txt').data.toString().includes(NODE_LICENSE));
    const png = file('beedazzle.png').data;
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [256, 256]);
    // Directories come before what they hold, and the order is stable.
    const names = entries.map((e) => e.name);
    names.forEach((n, i) => { const parent = n.replace(/[^/]+\/?$/, ''); if (parent) assert.ok(names.indexOf(parent) < i, n); });
    assert.equal(sha(await f.build()), sha(bytes), 'the same inputs give the same archive');
  } finally { await f.cleanup(); }
});

test('the scripts run when started through a symlinked folder (macOS temp folders are)', { skip: process.platform === 'win32' && 'symlinks need privileges' }, async () => {
  const f = await fixture();
  try {
    const link = f.dir + '-link';
    await fs.symlink(f.dir, link, 'dir');
    try {
      const { stdout } = await exec(process.execPath, [path.join(link, 'scripts', 'companion-version.mjs')], { env: f.env });
      assert.equal(stdout.trim(), VERSION);
      await exec(process.execPath, [path.join(link, 'scripts', 'build-linux.mjs')], { env: f.env, timeout: 60000 });
      assert.ok((await fs.stat(path.join(f.dir, 'dist/BeeDazzle-linux-x64.tar.gz'))).size > 0, 'the build ran');
    } finally { await fs.rm(link, { force: true }); }
  } finally { await f.cleanup(); }
});

test('the archive opens with the system tar, long names included', { skip: process.platform === 'win32' && 'GNU tar check' }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-linux-tar-'));
  try {
    const long = `BeeDazzle/${'d'.repeat(90)}/${'f'.repeat(60)}.txt`;
    const archive = writeTarGz([{ name: long, data: Buffer.from('x'), mode: 0o644 }, { name: 'BeeDazzle/run', data: Buffer.from('#!/bin/sh\n'), mode: 0o755 }]);
    assert.deepEqual(readTar(zlib.gunzipSync(archive)).filter((e) => e.type === '0').map((e) => e.name), [long, 'BeeDazzle/run']);
    await fs.writeFile(path.join(dir, 'a.tar.gz'), archive);
    const { stdout } = await exec('tar', ['-tzf', path.join(dir, 'a.tar.gz')]);
    assert.deepEqual(stdout.trim().split('\n').filter((n) => !n.endsWith('/')), [long, 'BeeDazzle/run']);
    await exec('tar', ['-xzf', path.join(dir, 'a.tar.gz'), '-C', dir]);
    assert.equal((await fs.stat(path.join(dir, 'BeeDazzle/run'))).mode & 0o111, 0o111);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('staging writes a correct manifest, and verification rejects a tampered archive or a wrong version', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const bytes = await f.build();
    const { stdout } = await f.run('stage-linux-download.mjs');
    assert.match(stdout, /TEST Node\.js binary/);
    const out = path.join(f.dir, 'web/public/download');
    const manifest = JSON.parse(await fs.readFile(path.join(out, 'linux-release.json'), 'utf8'));
    assert.deepEqual(manifest, { version: VERSION, file: `BeeDazzle-linux-${VERSION}-x64.tar.gz`, architecture: 'x64', sha256: sha(bytes) });
    // The installer reads the manifest one "key": "value" line at a time.
    assert.match(await fs.readFile(path.join(out, 'linux-release.json'), 'utf8'), /^\{\n  "version": "9\.8\.7",\n  "file": "[^"]+",\n  "architecture": "x64",\n  "sha256": "[a-f0-9]{64}"\n\}\n$/);
    assert.match((await f.run('verify-linux-download.mjs')).stdout, /Verified/);
    await fs.appendFile(path.join(out, manifest.file), 'x');
    await assert.rejects(f.run('verify-linux-download.mjs'), /does not match/);
    await f.put('desktop/companion.mjs', `json(res, 200, { name: 'BeeDazzle', version: '9.8.8' });\n`);
    await assert.rejects(f.run('verify-linux-download.mjs'), /expects BeeDazzle 9\.8\.8/);
    await assert.rejects(f.run('stage-linux-download.mjs'), /Rebuild it/);
  } finally { await f.cleanup(); }
});

test('staging refuses Mac-only files, another node, extra top folders, links and lost executable bits', () => {
  const pins = { bin: sha(NODE_BIN) };
  const base = [
    ['node', NODE_BIN, 0o755], ['BeeDazzle', `#!/bin/sh\n${LAUNCH_LINE}\n`, 0o755], ['VERSION', `${VERSION}\n`],
    ['beedazzle.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], ['THIRD_PARTY_LICENSES.txt', 'x'], ['desktop/host/host.mjs', ''], ['desktop/host/linux.mjs', ''],
    ['desktop/companion.mjs', ''], ['desktop/paths.mjs', ''], ['extension/manifest.json', '{}'],
  ].map(([n, d, mode = 0o644]) => ({ name: `BeeDazzle/${n}`, data: Buffer.from(d), mode }));
  const check = (files) => checkLinuxArchive(writeTarGz(files), { version: VERSION, pins });
  assert.ok(check(base).files >= 10);
  assert.throws(() => check([...base, { name: 'BeeDazzle/desktop/App.swift', data: Buffer.from(''), mode: 0o644 }]), /Mac-only/);
  assert.throws(() => check([...base, { name: 'Other/x', data: Buffer.from(''), mode: 0o644 }]), /exactly one folder/);
  assert.throws(() => check(base.map((e) => (e.name === 'BeeDazzle/node' ? { ...e, data: Buffer.from('other') } : e))), /pinned official/);
  assert.throws(() => check(base.map((e) => (e.name === 'BeeDazzle/node' ? { ...e, mode: 0o644 } : e))), /not executable/);
  assert.throws(() => check(base.map((e) => (e.name === 'BeeDazzle/VERSION' ? { ...e, mode: 0o666 } : e))), /writable by others/);
  assert.throws(() => check(base.map((e) => (e.name === 'BeeDazzle/BeeDazzle' ? { ...e, data: Buffer.from('#!/bin/sh\nexec node "$@"\n') } : e))), /launcher/);
  assert.throws(() => check(base.filter((e) => e.name !== 'BeeDazzle/desktop/host/linux.mjs')), /missing/);
  // A symbolic link and a traversal, written by hand: our writer cannot make them.
  const raw = (name, type) => {
    const h = Buffer.alloc(512);
    h.write(name, 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116); h.write('00000000000\0', 124); h.write('00000000000\0', 136);
    h.fill(32, 148, 156); h[156] = type.charCodeAt(0); h.write('ustar\0' + '00', 257);
    let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return zlib.gzipSync(Buffer.concat([h, Buffer.alloc(1024)]));
  };
  assert.throws(() => readTarSafe(zlib.gunzipSync(raw('BeeDazzle/link', '2'))), /Only files and folders/);
  assert.throws(() => readTarSafe(zlib.gunzipSync(raw('BeeDazzle/../../evil', '0'))), /Unsafe path/);
  assert.throws(() => readTarSafe(zlib.gunzipSync(raw('/etc/evil', '0'))), /Unsafe path/);
  const corrupt = zlib.gunzipSync(raw('BeeDazzle/x', '0')); corrupt[0] ^= 1;
  assert.throws(() => readTar(corrupt), /checksum/);
});

test('test hashes are refused in a CI release build', () => {
  assert.throws(() => nodePins({ CI: 'true', BEEDAZZLE_RELEASE: '1', BEEDAZZLE_TEST_NODE_BIN_SHA256: 'a'.repeat(64) }), /tests only/);
  assert.throws(() => nodePins({ BEEDAZZLE_TEST_NODE_BIN_SHA256: 'xyz' }), /64 lowercase/);
  assert.equal(nodePins({}).test, false);
});

test('install-linux.sh installs, updates with a backup, refuses a bad download and uninstalls', { skip: linuxOnly, timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.build();
    await f.run('stage-linux-download.mjs');
    const home = path.join(f.dir, 'home'), parent = path.join(home, 'Pro grams & Co');
    const download = path.join(f.dir, 'web/public/download');
    const env = { PATH: process.env.PATH, HOME: home, LANG: 'C' };
    const install = (...args) => exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--archive', path.join(download, `BeeDazzle-linux-${VERSION}-x64.tar.gz`), '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open', ...args], { env });
    await fs.mkdir(home);
    const first = await install();
    assert.match(first.stdout, /Installed BeeDazzle 9\.8\.7/);
    const app = path.join(parent, 'BeeDazzle');
    assert.equal(await fs.readFile(path.join(app, 'VERSION'), 'utf8'), `${VERSION}\n`);
    assert.equal((await fs.stat(path.join(app, 'BeeDazzle'))).mode & 0o777, 0o700, 'private to the user');
    const entry = await fs.readFile(path.join(home, '.local/share/applications/beedazzle.desktop'), 'utf8');
    assert.ok(entry.includes(`\nExec="${app}/BeeDazzle"\n`) && entry.includes('\nIcon=beedazzle\n') && entry.includes('\nTerminal=false\n'));
    assert.equal(await fs.readlink(path.join(home, '.local/bin/beedazzle')), path.join(app, 'BeeDazzle'));
    assert.ok((await fs.stat(path.join(home, '.local/share/icons/hicolor/256x256/apps/beedazzle.png'))).isFile());

    await install();
    const backups = (await fs.readdir(parent)).filter((n) => n.startsWith('BeeDazzle-backup-'));
    assert.equal(backups.length, 1);
    assert.deepEqual((await fs.readdir(parent, { withFileTypes: true })).filter((e) => e.name.startsWith('.beedazzle-install')), []);

    const bad = path.join(f.dir, 'bad.tar.gz');
    await fs.writeFile(bad, 'not the release');
    await assert.rejects(exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--archive', bad, '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open'], { env }), /checksum is wrong/);
    assert.equal(await fs.readFile(path.join(app, 'VERSION'), 'utf8'), `${VERSION}\n`);

    await fs.mkdir(path.join(home, 'elsewhere/BeeDazzle'), { recursive: true });
    await assert.rejects(exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--uninstall', '--destination', path.join(home, 'elsewhere')], { env }), /not a BeeDazzle folder/);
    const gone = await exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--uninstall', '--destination', parent], { env });
    assert.match(gone.stdout, /Removed BeeDazzle/);
    for (const p of [app, path.join(home, '.local/share/applications/beedazzle.desktop'), path.join(home, '.local/bin/beedazzle'), path.join(home, '.local/share/icons/hicolor/256x256/apps/beedazzle.png')]) {
      await assert.rejects(fs.lstat(p), { code: 'ENOENT' }, p);
    }
  } finally { await f.cleanup(); }
});

test('install-linux.sh: an agent app\'s MCP proxy does not block an update, but BeeDazzle itself does', { skip: linuxOnly, timeout: 120000 }, async () => {
  const f = await fixture();
  const children = [];
  try {
    await f.build();
    await f.run('stage-linux-download.mjs');
    const home = path.join(f.dir, 'home'), parent = path.join(home, 'apps');
    const download = path.join(f.dir, 'web/public/download');
    const env = { PATH: process.env.PATH, HOME: home, LANG: 'C' };
    const script = path.join(root, 'web/public/install-linux.sh');
    const install = () => exec('bash', [script, '--archive', path.join(download, `BeeDazzle-linux-${VERSION}-x64.tar.gz`), '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open'], { env });
    await fs.mkdir(home);
    await install();
    const app = path.join(parent, 'BeeDazzle');
    // A real node binary, so /proc/<pid>/exe names the installed copy as it would for real.
    await fs.copyFile(process.execPath, path.join(app, 'node'));
    await fs.writeFile(path.join(app, 'desktop/mcp-stdio.mjs'), 'setInterval(() => {}, 1000);\n');
    const { spawn } = await import('node:child_process');
    const start = (args) => { const c = spawn(path.join(app, 'node'), args, { stdio: 'ignore' }); children.push(c); return c; };
    const proxy = start([path.join(app, 'desktop/mcp-stdio.mjs'), '--connection', 'x']);
    const shell = start(['-e', 'setInterval(() => {}, 1000)']);
    await new Promise((r) => setTimeout(r, 300));
    // running_pids, without running main.
    const pids = await exec('bash', ['-c', 'source <(sed \'/^main "\\$@"$/d\' "$1"); running_pids "$2"', '_', script, app], { env });
    assert.deepEqual(pids.stdout.trim().split('\n'), [String(shell.pid)]);
    shell.kill('SIGTERM');
    await new Promise((r) => shell.once('exit', r));
    await install();
    assert.equal(proxy.exitCode, null, 'the proxy keeps running from the kept copy');
    assert.equal((await fs.readdir(parent)).filter((n) => n.startsWith('BeeDazzle-backup-')).length, 1);
  } finally {
    for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
    await f.cleanup();
  }
});

test('install-linux.sh never needs root and never force-quits', async () => {
  const script = await fs.readFile(path.join(root, 'web/public/install-linux.sh'), 'utf8');
  const code = script.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').replace(/'[^'\n]*'/g, "''");
  assert.ok(!/\bsudo\b/.test(code), 'no sudo');
  assert.ok(!/kill -9|kill -KILL|pkill|killall|SIGKILL/.test(script));
  assert.ok(!/rm -rf -- "\$(HOME|parent)"/.test(script));
  assert.match(script, /--proto '=https' --proto-redir '=https'/);
  assert.match(script, /^main "\$@"$/m, 'runs only once fully downloaded');
  if (process.platform !== 'win32') await exec('bash', ['-n', path.join(root, 'web/public/install-linux.sh')]);
});
