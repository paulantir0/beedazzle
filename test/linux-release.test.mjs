// The Linux bundle, its staging and verification, built with a fake Electron zip, and the
// installer run for real against that build in a throwaway home folder (Linux only). Nothing here
// starts Electron: the fake `electron` is a shell script.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readTar, readTarSafe, writeTarGz, electronPins, electronBundleFiles, LAUNCH_LINE, LAUNCHER } from '../scripts/build-linux.mjs';
import { appFiles, electronFiles, readZip, writeZip } from '../scripts/build-windows.mjs';
import { checkLinuxArchive } from '../scripts/stage-linux-download.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const VERSION = '9.8.7';
// Runs anywhere /bin/sh does, so the installer's "does the bundled Electron start" check passes.
const ELECTRON_BIN = Buffer.from('#!/bin/sh\nexit 0\n');
const ELECTRON_LICENSE = 'Copyright (c) Electron contributors (test fixture)\n';
const linuxOnly = process.platform !== 'linux' && 'the installer runs on Linux';

// The installer's environment: a throwaway home with its own XDG folders, and a stand-in xdg-mime
// first on PATH that only writes down how it was called (the real one changes mimeapps.list).
async function installEnv(home) {
  const bin = path.join(path.dirname(home), 'stub-bin'), log = path.join(path.dirname(home), 'xdg-mime.log');
  await fs.mkdir(bin, { recursive: true });
  await fs.writeFile(path.join(bin, 'xdg-mime'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`, { mode: 0o755 });
  return { log, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CONFIG_HOME: path.join(home, '.config'), LANG: 'C' } };
}

// A fake official zip: the program, runtime files with their modes, and what the build leaves out.
function electronZip(bin = ELECTRON_BIN) {
  return writeZip([
    { name: 'LICENSE', data: Buffer.from(ELECTRON_LICENSE) },
    { name: 'LICENSES.chromium.html', data: Buffer.from('<p>Chromium notices (test fixture)</p>\n') },
    { name: 'chrome-sandbox', data: Buffer.from('sandbox helper'), mode: 0o755 },
    { name: 'chrome_crashpad_handler', data: Buffer.from('crashpad'), mode: 0o755 },
    { name: 'electron', data: bin, mode: 0o755 },
    { name: 'icudtl.dat', data: Buffer.from('icu') },
    { name: 'libffmpeg.so', data: Buffer.from('ffmpeg'), mode: 0o755 },
    { name: 'locales/de.pak', data: Buffer.from('de') },
    { name: 'locales/en-US.pak', data: Buffer.from('en-US') },
    { name: 'resources.pak', data: Buffer.from('resources') },
    { name: 'resources/default_app.asar', data: Buffer.from('default app') },
    { name: 'v8_context_snapshot.bin', data: Buffer.from('snapshot') },
    { name: 'version', data: Buffer.from('45.6.1') },
  ]);
}

async function fixture({ bin = ELECTRON_BIN } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-linux-release-'));
  const put = async (rel, data, mode) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), data, mode ? { mode } : {}); };
  for (const name of ['build-linux.mjs', 'build-windows.mjs', 'stage-linux-download.mjs', 'verify-linux-download.mjs', 'companion-version.mjs']) {
    await put(`scripts/${name}`, await fs.readFile(path.join(root, 'scripts', name)));
  }
  await put('desktop/companion.mjs', `json(res, 200, { name: 'BeeDazzle', version: '${VERSION}' });\n`);
  await put('web/public/install-linux.sh', await fs.readFile(path.join(root, 'web/public/install-linux.sh')), 0o755);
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
  const zip = electronZip(bin);
  await put('electron.zip', zip);
  const env = { ...process.env, BEEDAZZLE_ELECTRON_ZIP: path.join(dir, 'electron.zip'), BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: sha(zip), BEEDAZZLE_TEST_ELECTRON_BIN_SHA256: sha(bin) };
  delete env.BEEDAZZLE_RELEASE;
  const run = (name, extraEnv = {}, args = []) => exec(process.execPath, [path.join(dir, 'scripts', name), ...args], { env: { ...env, ...extraEnv }, timeout: 60000 });
  const build = async () => { await run('build-linux.mjs'); return fs.readFile(path.join(dir, 'dist/BeeDazzle-linux-x64.tar.gz')); };
  return { dir, put, env, zip, run, build, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}
const entriesOf = (bytes) => readTar(zlib.gunzipSync(bytes));

test('builds one BeeDazzle folder with Electron as beedazzle, its runtime, the entry, the launcher, the shell and the extension', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const bytes = await f.build();
    const entries = entriesOf(bytes);
    const file = (n) => entries.find((e) => e.name === `BeeDazzle/${n}` && e.type === '0');
    assert.ok(entries.every((e) => e.name.startsWith('BeeDazzle/')));
    for (const n of ['beedazzle', 'BeeDazzle', 'VERSION', 'beedazzle.png', 'THIRD_PARTY_LICENSES.txt', 'resources/app/package.json', 'resources/app/main.mjs',
      'chrome-sandbox', 'chrome_crashpad_handler', 'libffmpeg.so', 'icudtl.dat', 'resources.pak', 'v8_context_snapshot.bin', 'locales/en-US.pak', 'LICENSES.chromium.html',
      'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/injection/native-host.py', 'extension/manifest.json']) assert.ok(file(n), n);
    // Left out: Node.js, Electron's default app, its version and bare LICENSE files, other locales.
    for (const n of ['node', 'electron', 'version', 'LICENSE', 'resources/default_app.asar', 'locales/de.pak']) assert.ok(!file(n), n);
    assert.ok(!entries.some((e) => /\.(swift|plist)$/i.test(e.name) || e.name.includes('injection/runtime') || e.name.includes('.DS_Store')));
    for (const n of ['beedazzle', 'BeeDazzle', 'chrome-sandbox', 'chrome_crashpad_handler', 'libffmpeg.so']) assert.equal(file(n).mode, 0o755, n);
    for (const n of ['resources.pak', 'locales/en-US.pak', 'resources/app/main.mjs', 'desktop/companion.mjs']) assert.equal(file(n).mode, 0o644, n);
    assert.equal(file('desktop/injection/native-host.py').mode, 0o755, 'keeps the checked-out executable bit');
    assert.ok(entries.filter((e) => e.type === '5').every((e) => e.mode === 0o755 && e.name.endsWith('/')));
    assert.deepEqual(file('beedazzle').data, ELECTRON_BIN);
    assert.equal(file('resources.pak').data.toString(), 'resources');
    assert.equal(file('VERSION').data.toString(), `${VERSION}\n`);
    assert.deepEqual(JSON.parse(file('resources/app/package.json').data), { name: 'beedazzle', productName: 'BeeDazzle', version: VERSION, private: true, type: 'module', main: 'main.mjs', desktopName: 'beedazzle.desktop' });
    assert.ok(file('resources/app/main.mjs').data.toString().split('\n').includes("import '../../desktop/host/host.mjs';"));
    assert.equal(file('BeeDazzle').data.toString(), LAUNCHER);
    assert.ok(LAUNCHER.startsWith('#!/bin/sh\n') && LAUNCHER.split('\n').includes(LAUNCH_LINE));
    const licenses = file('THIRD_PARTY_LICENSES.txt').data.toString();
    assert.match(licenses, /Electron 45\.6\.1, unmodified[\s\S]*LICENSES\.chromium\.html/);
    assert.ok(licenses.includes(ELECTRON_LICENSE));
    const png = file('beedazzle.png').data;
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [256, 256]);
    // Directories come before what they hold, and the order is stable.
    const names = entries.map((e) => e.name);
    names.forEach((n, i) => { const parent = n.replace(/[^/]+\/?$/, ''); if (parent) assert.ok(names.indexOf(parent) < i, n); });
    assert.equal(sha(await f.build()), sha(bytes), 'the same inputs give the same archive');
  } finally { await f.cleanup(); }
});

test('the build refuses an Electron zip or binary that does not match the pinned hashes', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.run('build-linux.mjs', { BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: '', BEEDAZZLE_TEST_ELECTRON_BIN_SHA256: '' }), /is not the official electron-v45\.6\.1-linux-x64\.zip/);
    await assert.rejects(f.run('build-linux.mjs', { BEEDAZZLE_TEST_ELECTRON_BIN_SHA256: '' }), /electron inside the Electron zip does not match/);
    await assert.rejects(f.run('build-linux.mjs', { CI: 'true', BEEDAZZLE_RELEASE: '1' }), /for tests only/);
    await assert.rejects(f.run('build-linux.mjs', { BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: 'abc' }), /64 lowercase hex/);
    await assert.rejects(fs.stat(path.join(f.dir, 'dist/BeeDazzle-linux-x64.tar.gz')));
    await fs.rm(path.join(f.dir, 'desktop/host/host.mjs'));
    await assert.rejects(f.run('build-linux.mjs'), /host\.mjs is missing/);
  } finally { await f.cleanup(); }
});

test('Electron files keep only their executable bit: a setuid chrome-sandbox in the zip ships as 0755', () => {
  const zip = electronZip();
  const cd = zip.indexOf(Buffer.from('chrome-sandbox'), zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))) - 46;
  assert.equal(zip.readUInt32LE(cd), 0x02014b50);
  zip.writeUInt32LE((0o104777 << 16) >>> 0, cd + 38); // setuid, writable by everyone
  assert.equal(readZip(zip).find((e) => e.name === 'chrome-sandbox').mode, 0o4777);
  assert.equal(electronFiles(zip, 'electron', sha(ELECTRON_BIN)).files.find((e) => e.name === 'chrome-sandbox').mode, 0o755);
});

test('the launcher turns Chromium\'s sandbox off only where it cannot work, and passes arguments through', { skip: linuxOnly, timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    const bytes = await f.build();
    const out = path.join(f.dir, 'out');
    await fs.mkdir(out);
    await fs.writeFile(path.join(f.dir, 'a.tar.gz'), bytes);
    await exec('tar', ['-xzf', path.join(f.dir, 'a.tar.gz'), '-C', out]);
    const app = path.join(out, 'BeeDazzle');
    // A stand-in for Electron that prints its arguments, one per line.
    await fs.writeFile(path.join(app, 'beedazzle'), '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done\n', { mode: 0o755 });
    const read = (p) => fs.readFile(p, 'utf8').then((s) => s.trim(), () => null);
    const restricted = (await read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns')) === '1'
      || (await read('/proc/sys/kernel/unprivileged_userns_clone')) === '0' || (await read('/proc/sys/user/max_user_namespaces')) === '0';
    // The menu entry's %u: a beedazzle:// link reaches Electron as one argument, as it was.
    const args = ['--background', 'two words', '$HOME', 'beedazzle://install?mod=example/dark-mode&version=3&install=ins_1'];
    const linked = path.join(f.dir, 'link');
    await fs.symlink(path.join(app, 'BeeDazzle'), linked); // started through ~/.local/bin/beedazzle
    const { stdout } = await exec(linked, args);
    assert.deepEqual(stdout.split('\n').slice(0, -1), restricted ? ['--no-sandbox', ...args] : args);
    // A setuid chrome-sandbox (set up by the person) keeps the sandbox on.
    await fs.chmod(path.join(app, 'chrome-sandbox'), 0o4755);
    assert.deepEqual((await exec(linked, args)).stdout.split('\n').slice(0, -1), args);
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
    assert.match(stdout, /TEST Electron binary/);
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

test('staging refuses Mac-only files, changed Electron files, leftovers, extra top folders, links and wrong modes', () => {
  const pins = { bin: sha(ELECTRON_BIN) };
  const official = electronBundleFiles(electronZip(), pins);
  const base = [
    ...official.files,
    ...appFiles(VERSION).map((e) => ({ ...e, name: `BeeDazzle/${e.name}`, mode: 0o644 })),
    ...[['BeeDazzle', LAUNCHER, 0o755], ['VERSION', `${VERSION}\n`], ['beedazzle.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], ['THIRD_PARTY_LICENSES.txt', 'x'],
      ['desktop/host/host.mjs', ''], ['desktop/host/linux.mjs', ''], ['desktop/companion.mjs', ''], ['desktop/paths.mjs', ''], ['extension/manifest.json', '{}'],
      ['installer/install-linux.sh', '#!/bin/bash\n# the installer\n', 0o755],
    ].map(([n, d, mode = 0o644]) => ({ name: `BeeDazzle/${n}`, data: Buffer.from(d), mode })),
  ];
  const check = (files) => checkLinuxArchive(writeTarGz(files), { version: VERSION, pins, official, installer: Buffer.from('#!/bin/bash\n# the installer\n') });
  const swap = (name, change) => base.map((e) => (e.name === `BeeDazzle/${name}` ? { ...e, ...change } : e));
  const add = (name, mode = 0o644) => [...base, { name, data: Buffer.from('x'), mode }];
  assert.ok(check(base).files >= 20);
  assert.throws(() => check(add('BeeDazzle/desktop/App.swift')), /Mac-only/);
  assert.throws(() => check(add('Other/x')), /exactly one folder/);
  assert.throws(() => check(swap('beedazzle', { data: Buffer.from('other') })), /pinned official Electron/);
  assert.throws(() => check(swap('resources.pak', { data: Buffer.from('other') })), /resources\.pak in the archive is not the official Electron file/);
  assert.throws(() => check(swap('beedazzle', { mode: 0o644 })), /not executable/);
  assert.throws(() => check(swap('chrome_crashpad_handler', { mode: 0o644 })), /has mode 644, not 755/);
  assert.throws(() => check(swap('chrome-sandbox', { mode: 0o4755 })), /setuid/);
  assert.throws(() => check(swap('VERSION', { mode: 0o666 })), /writable by others/);
  assert.throws(() => check(swap('BeeDazzle', { data: Buffer.from('#!/bin/sh\nexec node "$@"\n') })), /does not start the bundled app/);
  assert.throws(() => check(swap('BeeDazzle', { data: Buffer.from(`#!/bin/sh\nhere=/tmp\n${LAUNCH_LINE}\n`) })), /not the one this build writes/);
  assert.throws(() => check(swap('resources/app/main.mjs', { data: Buffer.from("import './other.mjs';\n") })), /not the entry this build writes/);
  assert.throws(() => check(base.filter((e) => e.name !== 'BeeDazzle/desktop/host/linux.mjs')), /missing/);
  // The installer the app updates itself with: present, executable, and the website's own.
  assert.throws(() => check(base.filter((e) => e.name !== 'BeeDazzle/installer/install-linux.sh')), /missing BeeDazzle\/installer\/install-linux\.sh/);
  assert.throws(() => check(swap('installer/install-linux.sh', { data: Buffer.from('#!/bin/bash\nrm -rf ~\n') })), /not the website's installer/);
  assert.throws(() => check(swap('installer/install-linux.sh', { mode: 0o644 })), /not executable/);
  assert.throws(() => check(base.filter((e) => e.name !== 'BeeDazzle/locales/en-US.pak')), /missing BeeDazzle\/locales\/en-US\.pak/);
  for (const leftover of ['BeeDazzle/node', 'BeeDazzle/version', 'BeeDazzle/LICENSE', 'BeeDazzle/resources/default_app.asar', 'BeeDazzle/locales/de.pak']) {
    assert.throws(() => check(add(leftover)), /files this build does not make/, leftover);
  }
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
  assert.throws(() => electronPins({ CI: 'true', BEEDAZZLE_RELEASE: '1', BEEDAZZLE_TEST_ELECTRON_BIN_SHA256: 'a'.repeat(64) }), /tests only/);
  assert.throws(() => electronPins({ BEEDAZZLE_TEST_ELECTRON_BIN_SHA256: 'xyz' }), /64 lowercase/);
  assert.equal(electronPins({}).test, false);
});

test('install-linux.sh installs, updates with a backup, refuses a bad download and uninstalls', { skip: linuxOnly, timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.build();
    await f.run('stage-linux-download.mjs');
    const home = path.join(f.dir, 'home'), parent = path.join(home, 'Pro grams & Co');
    const download = path.join(f.dir, 'web/public/download');
    const { env, log: xdgLog } = await installEnv(home);
    const install = (...args) => exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--archive', path.join(download, `BeeDazzle-linux-${VERSION}-x64.tar.gz`), '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open', ...args], { env });
    await fs.mkdir(home);
    const first = await install();
    assert.match(first.stdout, /Installed BeeDazzle 9\.8\.7/);
    assert.doesNotMatch(first.stdout, /starting/, '--no-open starts nothing');
    const app = path.join(parent, 'BeeDazzle');
    assert.equal(await fs.readFile(path.join(app, 'VERSION'), 'utf8'), `${VERSION}\n`);
    assert.equal((await fs.stat(path.join(app, 'BeeDazzle'))).mode & 0o777, 0o700, 'private to the user');
    assert.equal((await fs.stat(path.join(app, 'chrome-sandbox'))).mode & 0o7777, 0o700, 'chrome-sandbox is not setuid');
    const entry = await fs.readFile(path.join(home, '.local/share/applications/beedazzle.desktop'), 'utf8');
    // The entry also opens beedazzle:// links (%u passes the link on), the default for this user.
    for (const line of [`Exec="${app}/BeeDazzle" %u`, 'Icon=beedazzle', 'Terminal=false', 'StartupWMClass=beedazzle', 'MimeType=x-scheme-handler/beedazzle;']) assert.ok(entry.includes(`\n${line}\n`), line);
    assert.equal(await fs.readFile(xdgLog, 'utf8'), 'default beedazzle.desktop x-scheme-handler/beedazzle\n');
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
    // What xdg-mime wrote, next to the person's own choices.
    const mimeapps = path.join(home, '.config/mimeapps.list');
    await fs.mkdir(path.dirname(mimeapps), { recursive: true });
    await fs.writeFile(mimeapps, '[Default Applications]\ntext/html=example-browser.desktop\nx-scheme-handler/beedazzle=beedazzle.desktop\n\n[Added Associations]\nx-scheme-handler/beedazzle=beedazzle.desktop;other.desktop;\n');
    const gone = await exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--uninstall', '--destination', parent], { env });
    assert.match(gone.stdout, /Removed BeeDazzle/);
    assert.equal(await fs.readFile(mimeapps, 'utf8'), '[Default Applications]\ntext/html=example-browser.desktop\n\n[Added Associations]\nx-scheme-handler/beedazzle=beedazzle.desktop;other.desktop;\n', 'only the default it set goes');
    for (const p of [app, path.join(home, '.local/share/applications/beedazzle.desktop'), path.join(home, '.local/bin/beedazzle'), path.join(home, '.local/share/icons/hicolor/256x256/apps/beedazzle.png')]) {
      await assert.rejects(fs.lstat(p), { code: 'ENOENT' }, p);
    }
  } finally { await f.cleanup(); }
});

test('install-linux.sh refuses a build whose Electron cannot start here, and says what is missing', { skip: linuxOnly, timeout: 120000 }, async () => {
  const f = await fixture({ bin: Buffer.from('#!/bin/sh\necho "beedazzle: error while loading shared libraries: libgtk-3.so.0: cannot open shared object file" >&2\necho "second line" >&2\nexit 127\n') });
  try {
    await f.build();
    await f.run('stage-linux-download.mjs');
    const home = path.join(f.dir, 'home'), parent = path.join(home, 'apps');
    await fs.mkdir(home);
    const download = path.join(f.dir, 'web/public/download');
    const { env } = await installEnv(home);
    const err = await exec('bash', [path.join(root, 'web/public/install-linux.sh'), '--archive', path.join(download, `BeeDazzle-linux-${VERSION}-x64.tar.gz`), '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open'], { env }).then(() => null, (e) => e);
    assert.ok(err, 'the install fails');
    assert.match(err.stderr, /needs a desktop Linux with GTK 3, NSS and ALSA libraries \(glibc 2\.28 or later\)/);
    assert.match(err.stderr, /libgtk-3\.so\.0: cannot open shared object file/);
    assert.doesNotMatch(err.stderr, /second line/, 'only the first line of the error');
    assert.deepEqual(await fs.readdir(parent), [], 'nothing installed, no stage folder left');
  } finally { await f.cleanup(); }
});

test('install-linux.sh: an agent app\'s MCP proxy does not block an update, but BeeDazzle itself (or an older Node copy) does', { skip: linuxOnly, timeout: 120000 }, async () => {
  const f = await fixture();
  const children = [];
  try {
    await f.build();
    await f.run('stage-linux-download.mjs');
    const home = path.join(f.dir, 'home'), parent = path.join(home, 'apps');
    const download = path.join(f.dir, 'web/public/download');
    const { env } = await installEnv(home);
    const script = path.join(root, 'web/public/install-linux.sh');
    const install = () => exec('bash', [script, '--archive', path.join(download, `BeeDazzle-linux-${VERSION}-x64.tar.gz`), '--manifest', path.join(download, 'linux-release.json'), '--destination', parent, '--no-open'], { env });
    await fs.mkdir(home);
    await install();
    const app = path.join(parent, 'BeeDazzle');
    // Real node binaries as beedazzle (run as Node, like ELECTRON_RUN_AS_NODE) and as an older
    // install's node, so /proc/<pid>/exe names the installed copy as it would for real.
    await fs.copyFile(process.execPath, path.join(app, 'beedazzle'));
    await fs.copyFile(process.execPath, path.join(app, 'node'));
    await fs.writeFile(path.join(app, 'desktop/mcp-stdio.mjs'), 'setInterval(() => {}, 1000);\n');
    const { spawn } = await import('node:child_process');
    const start = (exe, args) => { const c = spawn(path.join(app, exe), args, { stdio: 'ignore' }); children.push(c); return c; };
    const proxy = start('beedazzle', [path.join(app, 'desktop/mcp-stdio.mjs'), '--connection', 'x']);
    const oldProxy = start('node', [path.join(app, 'desktop/mcp-stdio.mjs'), '--connection', 'y']);
    const shell = start('beedazzle', ['-e', 'setInterval(() => {}, 1000)']);
    const oldShell = start('node', ['-e', 'setInterval(() => {}, 1000)']);
    await new Promise((r) => setTimeout(r, 300));
    // running_pids, without running main.
    const pids = await exec('bash', ['-c', 'source <(sed \'/^main "\\$@"$/d\' "$1"); running_pids "$2"', '_', script, app], { env });
    assert.deepEqual(pids.stdout.trim().split('\n').sort(), [String(shell.pid), String(oldShell.pid)].sort());
    for (const c of [shell, oldShell]) { c.kill('SIGTERM'); await new Promise((r) => c.once('exit', r)); }
    await install();
    assert.equal(proxy.exitCode, null, 'the proxy keeps running from the kept copy');
    assert.equal(oldProxy.exitCode, null);
    assert.equal((await fs.readdir(parent)).filter((n) => n.startsWith('BeeDazzle-backup-')).length, 1);
  } finally {
    for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
    await f.cleanup();
  }
});

test('install-linux.sh: uninstall knows its menu entries old and new, and forgets only its own link default', { skip: linuxOnly }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-linux-links-'));
  try {
    const script = path.join(root, 'web/public/install-linux.sh');
    const dest = path.join(dir, 'Pro grams & Co/BeeDazzle');
    const entries = {
      new: `[Desktop Entry]\nExec="${dest}/BeeDazzle" %u\nMimeType=x-scheme-handler/beedazzle;\n`,
      old: `[Desktop Entry]\nExec="${dest}/BeeDazzle"\n`, // before links
      login: `[Desktop Entry]\nExec="${dest}/BeeDazzle" "--background"\n`, // the autostart entry linux.mjs writes
      other: `[Desktop Entry]\nExec="${dest}-2/BeeDazzle" %u\nMimeType=x-scheme-handler/beedazzle;\n`, // another copy's
    };
    for (const [name, text] of Object.entries(entries)) await fs.writeFile(path.join(dir, `${name}.desktop`), text);
    // mimeapps.list kept in a dotfiles folder and linked into ~/.config.
    const config = path.join(dir, 'config'), dotfiles = path.join(dir, 'dotfiles'), list = path.join(dotfiles, 'mimeapps.list');
    await fs.mkdir(config); await fs.mkdir(dotfiles);
    const mine = '[Default Applications]\ntext/html=example-browser.desktop\n\n[Added Associations]\nx-scheme-handler/beedazzle=beedazzle.desktop;other.desktop;\n';
    await fs.writeFile(list, mine.replace('\n\n', '\nx-scheme-handler/beedazzle=beedazzle.desktop;\n\n'));
    await fs.symlink(list, path.join(config, 'mimeapps.list'));
    const run = (body) => exec('bash', ['-c', `source <(sed '/^main "\\$@"$/d' "$1"); ${body}`, '_', script, dest, dir], { env: { PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: config, LANG: 'C' } });
    await run('for f in new old login other; do remove_ours "$3/$f.desktop" "$2/BeeDazzle"; done; forget_links');
    assert.deepEqual((await fs.readdir(dir)).filter((n) => n.endsWith('.desktop')), ['other.desktop']);
    assert.equal(await fs.readFile(list, 'utf8'), mine);
    assert.ok((await fs.lstat(path.join(config, 'mimeapps.list'))).isSymbolicLink(), 'still a link');
    await run('forget_links');
    assert.equal(await fs.readFile(list, 'utf8'), mine, 'nothing else is ever taken out');
    await fs.rm(path.join(config, 'mimeapps.list'));
    await run('forget_links');
    await assert.rejects(fs.lstat(path.join(config, 'mimeapps.list')), { code: 'ENOENT' }, 'no file, none made');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('install-linux.sh never needs root and never force-quits', async () => {
  const script = await fs.readFile(path.join(root, 'web/public/install-linux.sh'), 'utf8');
  const code = script.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').replace(/'[^'\n]*'/g, "''");
  assert.ok(!/\bsudo\b/.test(code), 'no sudo');
  assert.ok(!/kill -9|kill -KILL|pkill|killall|SIGKILL/.test(script));
  assert.ok(!/rm -rf -- "\$(HOME|parent)"/.test(script));
  assert.match(script, /--proto '=https' --proto-redir '=https'/);
  assert.match(script, /^main "\$@"$/m, 'runs only once fully downloaded');
  assert.match(script, /ELECTRON_RUN_AS_NODE=1 "\$app\/beedazzle" -e 'process\.exit\(0\)'/, 'checks that the bundled Electron starts, without a window');
  if (process.platform !== 'win32') await exec('bash', ['-n', path.join(root, 'web/public/install-linux.sh')]);
});
