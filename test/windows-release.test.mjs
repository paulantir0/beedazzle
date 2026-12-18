// The Windows bundle, its staging and verification, built on any OS with a fake Electron zip whose
// electron.exe is a tiny real PE (made here with resedit, so the icon and version edit runs for
// real) and fake Frida tarballs, plus static checks of the PowerShell installer (it runs for real
// on the windows-2022 CI runner). Needs the root devDependencies (npm ci) for resedit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import * as ResEdit from 'resedit';
import { readZip, extractZip, writeZip, safeEntryName, electronPins, brandExe, peCertificate, makeIco, ICON_SIZES, readTarGz, fridaFiles, FRIDA_SHIMS } from '../scripts/build-windows.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const VERSION = '9.8.7';
const ELECTRON_LICENSE = 'Copyright (c) Electron contributors (test fixture)\n';

// A .tar.gz of regular files (ustar), like the npm and Frida release tarballs.
function tarGz(files) {
  const blocks = [];
  for (const { name, data } of files) {
    const head = Buffer.alloc(512);
    head.write(name, 0, 100, 'utf8');
    head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116);
    head.write(data.length.toString(8).padStart(11, '0') + '\0', 124); head.write('00000000000\0', 136);
    head.write('0', 156); head.write('ustar\0' + '00', 257);
    head.fill(' ', 148, 156);
    let sum = 0; for (const b of head) sum += b;
    head.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
const FRIDA_JS = Buffer.from('import bindings from "bindings";\nimport util from "util";\nimport { Minimatch } from "minimatch";\nimport { Duplex } from "stream";\nexport default {}; // test fixture\n');
const FRIDA_BINDING = Buffer.from('MZ fake frida binding (test fixture)');
const FRIDA_PACKAGE = tarGz([{ name: 'package/package.json', data: Buffer.from('{"name":"frida","version":"17.32.1"}\n') }, { name: 'package/build/src/frida.js', data: FRIDA_JS }, { name: 'package/README.md', data: Buffer.from('readme') }]);
const FRIDA_BINARY = tarGz([{ name: 'build/frida_binding.node', data: FRIDA_BINDING }]);

// A minimal 64-bit Windows program with what electron.exe has: one icon and a version resource.
function fakeElectronExe() {
  const pe = ResEdit.NtExecutable.createEmpty(false, false);
  const res = ResEdit.NtExecutableResource.from(pe);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, [ResEdit.Data.RawIconItem.from(Buffer.from('not really a png'), 16, 16, 32)]);
  const info = ResEdit.Resource.VersionInfo.createEmpty();
  info.lang = 1033;
  info.setFileVersion(45, 6, 1, 0, 1033);
  info.setStringValues({ lang: 1033, codepage: 1200 }, { CompanyName: 'GitHub, Inc.', FileDescription: 'Electron', OriginalFilename: 'electron.exe', ProductName: 'Electron' });
  info.outputToResourceEntries(res.entries);
  res.outputResource(pe);
  return Buffer.from(pe.generate());
}
const ELECTRON_EXE = fakeElectronExe();
const versionOf = (exe) => {
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(ResEdit.NtExecutableResource.from(ResEdit.NtExecutable.from(exe)).entries);
  return { fixed: info.fixedInfo, strings: info.getStringValues({ lang: 1033, codepage: 1200 }) };
};
const iconsOf = (exe) => ResEdit.Resource.IconGroupEntry.fromEntries(ResEdit.NtExecutableResource.from(ResEdit.NtExecutable.from(exe)).entries);

// A throwaway checkout: the real scripts and icon artwork, a fixture desktop/ and extension/, and
// the repository's node_modules (for resedit).
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-windows-release-'));
  const put = async (rel, data) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), data); };
  for (const name of ['build-windows.mjs', 'stage-windows-download.mjs', 'verify-windows-download.mjs', 'companion-version.mjs']) {
    await put(`scripts/${name}`, await fs.readFile(path.join(root, 'scripts', name)));
  }
  await fs.symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  await put('desktop/companion.mjs', `json(res, 200, { name: 'BeeDazzle', version: '${VERSION}' });\n`);
  await put('web/public/install-windows.ps1', await fs.readFile(path.join(root, 'web/public/install-windows.ps1')));
  await put('desktop/paths.mjs', 'export {};\n');
  await put('desktop/host/host.mjs', '// shell\n');
  await put('desktop/BeeDazzle.swift', 'import SwiftUI\n');
  await put('desktop/node.entitlements.plist', '<plist/>\n');
  await put('desktop/web/Thing.SWIFT', 'mac only\n');
  await put('desktop/injection/native-host.py', '# kept\n');
  await put('desktop/injection/runtime/agent.jar', 'built for the Mac\n');
  await put('desktop/.DS_Store', 'finder\n');
  await put('desktop/assets/BeeDazzle.png', await fs.readFile(path.join(root, 'desktop/assets/BeeDazzle.png')));
  await put('desktop/windows-native/engine/LICENSE-frida.txt', 'wxWindows Library Licence (test fixture)\n');
  await put('desktop/windows-native/kits/xaml/kit.js', '(function () {})\n');
  await put('desktop/windows-native/kits/xaml/src/helper.cpp', '// source only\n');
  await put('extension/manifest.json', '{"manifest_version":3}\n');
  await put('extension/icons/icon-16.png', 'png\n');
  const electronZip = writeZip([
    { name: 'LICENSE', data: Buffer.from(ELECTRON_LICENSE) },
    { name: 'LICENSES.chromium.html', data: Buffer.from('<p>Chromium notices (test fixture)</p>\n') },
    { name: 'electron.exe', data: ELECTRON_EXE },
    { name: 'ffmpeg.dll', data: Buffer.from('MZ ffmpeg') },
    { name: 'icudtl.dat', data: Buffer.from('icu') },
    { name: 'locales/de.pak', data: Buffer.from('de') },
    { name: 'locales/en-US.pak', data: Buffer.from('en-US') },
    { name: 'resources.pak', data: Buffer.from('resources') },
    { name: 'resources/default_app.asar', data: Buffer.from('default app') },
    { name: 'version', data: Buffer.from('45.6.1') },
  ]);
  await put('electron.zip', electronZip);
  await put('frida.tgz', FRIDA_PACKAGE);
  await put('frida-binary.tar.gz', FRIDA_BINARY);
  const env = { ...process.env, BEEDAZZLE_ELECTRON_ZIP: path.join(dir, 'electron.zip'), BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: sha(electronZip), BEEDAZZLE_TEST_ELECTRON_EXE_SHA256: sha(ELECTRON_EXE),
    BEEDAZZLE_FRIDA_PACKAGE: path.join(dir, 'frida.tgz'), BEEDAZZLE_FRIDA_BINARY: path.join(dir, 'frida-binary.tar.gz'),
    BEEDAZZLE_TEST_FRIDA_PACKAGE_SHA256: sha(FRIDA_PACKAGE), BEEDAZZLE_TEST_FRIDA_BINARY_SHA256: sha(FRIDA_BINARY), BEEDAZZLE_TEST_FRIDA_BINDING_SHA256: sha(FRIDA_BINDING) };
  delete env.BEEDAZZLE_RELEASE;
  const run = (name, extraEnv = {}, args = []) => exec(process.execPath, [path.join(dir, 'scripts', name), ...args], { env: { ...env, ...extraEnv }, timeout: 60000 });
  return { dir, put, env, run, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('builds one BeeDazzle folder with BeeDazzle.exe, Electron\'s runtime, the entry, the shell, the extension and no Mac-only files', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const zipPath = path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip');
    const bytes = await fs.readFile(zipPath);
    const entries = readZip(bytes);
    const names = entries.map((e) => e.name);
    const file = (n) => entries.find((e) => e.name === `BeeDazzle/${n}`).read();
    assert.ok(names.every((n) => n.startsWith('BeeDazzle/') && !n.includes('\\')));
    for (const n of ['BeeDazzle.exe', 'ffmpeg.dll', 'icudtl.dat', 'resources.pak', 'locales/en-US.pak', 'LICENSES.chromium.html', 'resources/app/package.json', 'resources/app/main.mjs',
      'VERSION', 'beedazzle.ico', 'THIRD_PARTY_LICENSES.txt', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/injection/native-host.py', 'extension/manifest.json', 'extension/icons/icon-16.png',
      'frida/node_modules/frida/package.json', 'frida/node_modules/frida/build/src/frida.js', 'frida/node_modules/frida/build/frida_binding.node.br', 'frida/binding.json',
      'frida/node_modules/bindings/index.js', 'frida/node_modules/minimatch/index.js']) {
      assert.ok(names.includes(`BeeDazzle/${n}`), n);
    }
    // Left out: Node.js and BeeDazzle.cmd, electron.exe under its own name, the default app, Electron's version and bare LICENSE files, other locales.
    for (const n of ['node.exe', 'BeeDazzle.cmd', 'electron.exe', 'version', 'LICENSE', 'resources/default_app.asar', 'locales/de.pak']) assert.ok(!names.includes(`BeeDazzle/${n}`), n);
    assert.deepEqual(names.filter((n) => /\.(swift|plist)$/i.test(n) || n.includes('/injection/runtime/') || n.includes('.DS_Store')), []);
    assert.ok(names.includes('BeeDazzle/desktop/windows-native/kits/xaml/kit.js'));
    assert.deepEqual(names.filter((n) => n.includes('/kits/xaml/src/')), [], 'kit sources stay out');
    assert.equal(file('ffmpeg.dll').toString(), 'MZ ffmpeg');
    // Frida exactly as published, nothing else of its package.
    // The binary compressed, unpacking to exactly the published bytes, with its size and hash beside it.
    assert.deepEqual(zlib.brotliDecompressSync(file('frida/node_modules/frida/build/frida_binding.node.br')), FRIDA_BINDING);
    assert.deepEqual(JSON.parse(file('frida/binding.json')), { file: 'node_modules/frida/build/frida_binding.node', size: FRIDA_BINDING.length, sha256: sha(FRIDA_BINDING) });
    assert.ok(!names.includes('BeeDazzle/frida/node_modules/frida/build/frida_binding.node'));
    assert.deepEqual(file('frida/node_modules/frida/build/src/frida.js'), FRIDA_JS);
    assert.deepEqual(names.filter((n) => n.startsWith('BeeDazzle/frida/')).sort(), ['build/frida_binding.node.br', 'build/src/frida.js', 'package.json'].map((n) => `BeeDazzle/frida/node_modules/frida/${n}`).concat(['BeeDazzle/frida/binding.json']).concat(FRIDA_SHIMS.map((f) => `BeeDazzle/frida/${f.name}`)).sort());
    assert.equal(file('VERSION').toString(), `${VERSION}\r\n`);
    assert.deepEqual(JSON.parse(file('resources/app/package.json')), { name: 'beedazzle', productName: 'BeeDazzle', version: VERSION, private: true, type: 'module', main: 'main.mjs', desktopName: 'beedazzle.desktop' });
    assert.ok(file('resources/app/main.mjs').toString().split('\n').includes("import '../../desktop/host/host.mjs';"));
    const licenses = file('THIRD_PARTY_LICENSES.txt').toString();
    assert.match(licenses, /Electron 45\.6\.1[\s\S]*BeeDazzle\.exe is Electron's electron\.exe[\s\S]*LICENSES\.chromium\.html[\s\S]*\(test fixture\)/);
    assert.match(licenses, /includes Frida 17\.32\.1 in the frida folder[\s\S]*registry\.npmjs\.org\/frida\/-\/frida-17\.32\.1\.tgz[\s\S]*napi-v8-win32-x64\.tar\.gz[\s\S]*wxWindows Library Licence \(test fixture\)/);
    assert.ok(!/[^\r]\n/.test(licenses), 'CRLF line endings');
    // BeeDazzle.exe: Electron's program with our version information and icon, unsigned.
    const exe = file('BeeDazzle.exe');
    assert.notDeepEqual(exe, ELECTRON_EXE);
    const { fixed, strings } = versionOf(exe);
    assert.deepEqual(strings, {
      CompanyName: 'BeeDazzle', FileDescription: 'BeeDazzle', FileVersion: VERSION, InternalName: 'BeeDazzle', OriginalFilename: 'BeeDazzle.exe', ProductName: 'BeeDazzle', ProductVersion: VERSION,
      LegalCopyright: 'BeeDazzle. Built on Electron 45.6.1, Copyright (c) Electron contributors and GitHub Inc. (MIT license).',
    });
    assert.deepEqual([fixed.fileVersionMS, fixed.fileVersionLS, fixed.productVersionMS, fixed.productVersionLS], [(9 << 16) | 8, 7 << 16, (9 << 16) | 8, 7 << 16]);
    const [group] = iconsOf(exe);
    assert.deepEqual(group.icons.map((i) => i.width || 256), ICON_SIZES);
    assert.deepEqual(peCertificate(exe), [0, 0]);
    // A PNG-compressed icon: header, 7 sizes up to 256 (stored as 0), each entry a real PNG.
    const ico = file('beedazzle.ico');
    assert.equal(ico.readUInt32LE(0), 0x00010000);
    const sizes = [];
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
      const e = 6 + 16 * i, png = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
      assert.equal(png.toString('latin1', 1, 4), 'PNG');
      assert.equal(png.readUInt32BE(16), ico[e] || 256);
      sizes.push(ico[e] || 256);
    }
    assert.deepEqual(sizes, [16, 24, 32, 48, 64, 128, 256]);
    // The same inputs give the same archive.
    await f.run('build-windows.mjs');
    assert.equal(sha(await fs.readFile(zipPath)), sha(bytes));
  } finally { await f.cleanup(); }
});

test('the build refuses an Electron zip or electron.exe that does not match the pinned hashes', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: '', BEEDAZZLE_TEST_ELECTRON_EXE_SHA256: '' }), /is not the official electron-v45\.6\.1-win32-x64\.zip/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_ELECTRON_EXE_SHA256: '' }), /electron\.exe inside the Electron zip does not match/);
    await assert.rejects(f.run('build-windows.mjs', { CI: 'true', BEEDAZZLE_RELEASE: '1' }), /for tests only/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_ELECTRON_ZIP_SHA256: 'abc' }), /64 lowercase hex/);
    await assert.rejects(fs.stat(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip')));
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_FRIDA_PACKAGE_SHA256: '' }), /is not the official frida-17\.32\.1\.tgz/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_FRIDA_BINARY_SHA256: '' }), /is not the official frida-v17\.32\.1-napi-v8-win32-x64\.tar\.gz/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_FRIDA_BINDING_SHA256: '' }), /frida_binding\.node inside the Frida binary tarball does not match/);
    await fs.rm(path.join(f.dir, 'desktop/windows-native/engine/LICENSE-frida.txt'));
    await assert.rejects(f.run('build-windows.mjs'), /LICENSE-frida\.txt is missing/);
    await fs.rm(path.join(f.dir, 'desktop/host/host.mjs'));
    await assert.rejects(f.run('build-windows.mjs'), /host\.mjs is missing/);
  } finally { await f.cleanup(); }
  assert.throws(() => electronPins({ BEEDAZZLE_TEST_ELECTRON_EXE_SHA256: 'a'.repeat(64), CI: 'true', BEEDAZZLE_RELEASE: '1' }), /for tests only/);
  assert.equal(electronPins({}).test, false);
});

test('the exe edit is deterministic and drops an Authenticode signature it would break', async () => {
  const ico = makeIco(await fs.readFile(path.join(root, 'desktop/assets/BeeDazzle.png')));
  const a = await brandExe(ELECTRON_EXE, { version: VERSION, ico });
  assert.deepEqual(await brandExe(ELECTRON_EXE, { version: VERSION, ico }), a);
  assert.notDeepEqual(await brandExe(ELECTRON_EXE, { version: '9.8.8', ico }), a);
  // The same program with a (fake) certificate table appended, as a signed electron.exe would have.
  const cert = Buffer.alloc(16, 0xab);
  const signed = Buffer.concat([ELECTRON_EXE, cert]);
  const dirs = signed.readUInt32LE(0x3c) + 24 + 112;
  signed.writeUInt32LE(ELECTRON_EXE.length, dirs + 32);
  signed.writeUInt32LE(cert.length, dirs + 36);
  assert.deepEqual(peCertificate(signed), [ELECTRON_EXE.length, cert.length]);
  const out = await brandExe(signed, { version: VERSION, ico });
  assert.deepEqual(peCertificate(out), [0, 0]);
  assert.equal(out.indexOf(cert), -1, 'the certificate bytes are gone');
  assert.deepEqual(out, a);
  await assert.rejects(brandExe(Buffer.from('MZ not a program'), { version: VERSION, ico }));
});

test('staging writes a correct manifest, and verification rejects a tampered zip, a wrong version or a signature claim', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const built = await fs.readFile(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip'));
    const { stdout } = await f.run('stage-windows-download.mjs');
    assert.match(stdout, /Staged BeeDazzle-windows-9\.8\.7-x64\.zip \(unsigned preview, TEST Electron or Frida binary\)/);
    const download = path.join(f.dir, 'web/public/download');
    const manifestPath = path.join(download, 'windows-release.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    assert.deepEqual(manifest, { version: VERSION, file: 'BeeDazzle-windows-9.8.7-x64.zip', architecture: 'x64', sha256: sha(built), signed: false });
    assert.deepEqual(await fs.readFile(path.join(download, manifest.file)), built);
    assert.match((await f.run('verify-windows-download.mjs')).stdout, /Verified BeeDazzle-windows-9\.8\.7-x64\.zip/);

    await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, signed: true }));
    await assert.rejects(f.run('verify-windows-download.mjs'), /claims an Authenticode signature/);
    await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, signed: 'false' }));
    await assert.rejects(f.run('verify-windows-download.mjs'), /Unexpected Windows release manifest/);
    await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, file: '../BeeDazzle-windows-9.8.7-x64.zip' }));
    await assert.rejects(f.run('verify-windows-download.mjs'), /Unexpected Windows release manifest/);
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    const tampered = Buffer.from(built); tampered[tampered.length >> 1] ^= 1;
    await fs.writeFile(path.join(download, manifest.file), tampered);
    await assert.rejects(f.run('verify-windows-download.mjs'), /does not match its SHA-256/);
    await fs.writeFile(path.join(download, manifest.file), built);
    // The companion moved on to a new version: the staged download is stale.
    await f.put('desktop/companion.mjs', "json(res, 200, { name: 'BeeDazzle', version: '9.8.8' });\n");
    await assert.rejects(f.run('verify-windows-download.mjs'), /expects BeeDazzle 9\.8\.8/);
    await assert.rejects(f.run('stage-windows-download.mjs'), /is BeeDazzle 9\.8\.7, but desktop\/companion\.mjs is 9\.8\.8/);
    assert.deepEqual(JSON.parse(await fs.readFile(manifestPath, 'utf8')), manifest);
  } finally { await f.cleanup(); }
});

test('staging refuses a changed BeeDazzle.exe or Electron file, leftovers, Mac-only files, extra top folders or traversal', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const good = readZip(await fs.readFile(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip'))).map((e) => ({ name: e.name, data: e.read() }));
    const swap = (name, data) => good.map((e) => (e.name === `BeeDazzle/${name}` ? { ...e, data } : e));
    const stage = async (files, pattern) => {
      const zip = path.join(f.dir, 'bad.zip');
      await fs.writeFile(zip, writeZip(files));
      await assert.rejects(f.run('stage-windows-download.mjs', {}, [zip]), pattern);
    };
    const exe = good.find((e) => e.name === 'BeeDazzle/BeeDazzle.exe').data;
    const flipped = Buffer.from(exe); flipped[flipped.length - 1] ^= 1;
    await stage(swap('BeeDazzle.exe', ELECTRON_EXE), /BeeDazzle\.exe in the archive is not the pinned official electron\.exe with BeeDazzle's icon and version/);
    await stage(swap('BeeDazzle.exe', flipped), /not the pinned official electron\.exe/);
    await stage(swap('ffmpeg.dll', Buffer.from('MZ other')), /ffmpeg\.dll in the archive is not the official Electron file/);
    await stage(swap('frida/node_modules/frida/build/frida_binding.node.br', zlib.brotliCompressSync(Buffer.from('MZ other'))), /frida_binding\.node\.br in the archive is not the pinned Frida/);
    await stage(swap('frida/node_modules/frida/build/frida_binding.node.br', Buffer.from('not brotli')), /frida_binding\.node\.br in the archive is not the pinned Frida/);
    await stage(swap('frida/binding.json', Buffer.from('{"sha256":"0"}')), /binding\.json in the archive is not the pinned Frida/);
    await stage(swap('frida/node_modules/bindings/index.js', Buffer.from('export default () => process;\n')), /bindings\/index\.js in the archive is not the pinned Frida/);
    await stage(good.filter((e) => !e.name.endsWith('/minimatch/index.js')), /minimatch\/index\.js in the archive is not the pinned Frida \(missing\)/);
    await stage([...good, { name: 'BeeDazzle/frida/node_modules/extra/index.js', data: Buffer.from('x') }], /files this build does not make/);
    await stage(swap('beedazzle.ico', Buffer.from([0, 0, 1, 0, 0, 0])), /beedazzle\.ico is not the icon/);
    await stage(swap('resources/app/main.mjs', Buffer.from("import './other.mjs';\n")), /not the entry this build writes/);
    await stage(good.filter((e) => e.name !== 'BeeDazzle/locales/en-US.pak'), /missing BeeDazzle\/locales\/en-US\.pak/);
    for (const leftover of ['node.exe', 'BeeDazzle.cmd', 'locales/de.pak', 'resources/default_app.asar']) {
      await stage([...good, { name: `BeeDazzle/${leftover}`, data: Buffer.from('x') }], /files this build does not make/);
    }
    // Electron's `version` next to our VERSION: one file on Windows.
    await stage([...good, { name: 'BeeDazzle/version', data: Buffer.from('45.6.1') }], /Duplicate zip entry: BeeDazzle\/version/);
    await stage([...good, { name: 'BeeDazzle/desktop/Leftover.swift', data: Buffer.from('x') }], /Mac-only files/);
    await stage([...good, { name: 'BeeDazzle/desktop/injection/runtime/a.jar', data: Buffer.from('x') }], /Mac-only files/);
    await stage([...good, { name: 'Other/readme.txt', data: Buffer.from('x') }], /exactly one folder/);
    await stage(good.filter((e) => !e.name.endsWith('/host/host.mjs')), /missing BeeDazzle\/desktop\/host\/host\.mjs/);
    await stage([...good, { name: 'BeeDazzle/../../escape.txt', data: Buffer.from('x') }], /Unsafe path in zip/);
    await assert.rejects(fs.stat(path.join(f.dir, 'web/public/download/windows-release.json')));
  } finally { await f.cleanup(); }
});

test('the zip reader rejects traversal, absolute, drive, stream and symlink entries before writing anything', async () => {
  const one = (name) => writeZip([{ name: 'ok/file.txt', data: Buffer.from('fine') }, { name, data: Buffer.from('evil') }]);
  for (const name of ['../evil.txt', 'ok/../../evil.txt', '/etc/evil', '\\evil.txt', 'C:/evil.txt', 'ok\\..\\..\\evil.txt', 'ok/file.txt:stream', 'ok//evil', './evil', 'ok/\0evil']) {
    assert.throws(() => readZip(one(name)), /Unsafe path in zip/, name);
  }
  assert.throws(() => readZip(writeZip([{ name: 'a/B.txt', data: Buffer.alloc(1) }, { name: 'a/b.txt', data: Buffer.alloc(1) }])), /Duplicate zip entry/);
  // A Unix symlink entry (mode 120777 in the external attributes).
  const link = writeZip([{ name: 'BeeDazzle/link', data: Buffer.from('/etc/passwd') }]);
  const cd = link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  link.writeUInt32LE((0o120777 << 16) >>> 0, cd + 38);
  assert.throws(() => readZip(link), /Symbolic link/);
  // A corrupted body fails its CRC check instead of being written.
  const body = writeZip([{ name: 'a.txt', data: Buffer.from('hello hello hello hello') }]);
  body[31 + 'a.txt'.length] ^= 0xff;
  assert.throws(() => readZip(body)[0].read());
  assert.deepEqual(safeEntryName('dir\\sub/'), { name: 'dir/sub/', dir: true });
  // Unix modes round-trip: 0644 unless a file says otherwise.
  assert.deepEqual(readZip(writeZip([{ name: 'a', data: Buffer.alloc(1) }, { name: 'b', data: Buffer.alloc(1), mode: 0o755 }])).map((e) => e.mode), [0o644, 0o755]);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-zip-extract-'));
  try {
    const target = path.join(dir, 'out');
    assert.throws(() => extractZip(one('../evil.txt'), target), /Unsafe path/);
    assert.deepEqual(await fs.readdir(dir), []);
    extractZip(writeZip([{ name: 'BeeDazzle/a/b.txt', data: Buffer.from('ok') }]), target);
    assert.equal(await fs.readFile(path.join(target, 'BeeDazzle/a/b.txt'), 'utf8'), 'ok');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('install-windows.ps1 stays within its own paths and runs on Windows PowerShell 5.1', async () => {
  const ps = await fs.readFile(path.join(root, 'web/public/install-windows.ps1'), 'utf8');
  // Windows PowerShell 5.1 reads a script without a BOM, and irm decodes a response without a charset, as ANSI.
  assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(ps), 'ASCII only');
  const code = ps.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');
  assert.doesNotMatch(code, /Set-ExecutionPolicy|Unblock-File|Zone\.Identifier|Stop-Process|taskkill|\.Kill\(|Invoke-Expression|\biex\b/i);
  assert.doesNotMatch(code, /HK(CU|LM|CR|U):|Registry::|New-ItemProperty|Set-ItemProperty|reg(\.exe)?\s+(add|delete)/i);
  assert.doesNotMatch(code, /http:\/\//);
  assert.doesNotMatch(code, /\?\?|\?\.|-AsHashtable|\bclean\s*\{/, 'no PowerShell 7-only syntax');
  // Remove-Item only on the folders and shortcut this run created, and always as a literal path.
  const removes = code.match(/Remove-Item[^\n]*/g);
  assert.ok(removes.length > 0);
  for (const line of removes) assert.match(line, /^Remove-Item -LiteralPath \$(stage|temp|shortcut) /, line);
  // Downloads only from beedazzle.app over https, after the manifest is validated.
  for (const url of code.match(/https:\/\/[^\s'")]+/g)) assert.match(url, /^https:\/\/beedazzle\.app(\/|\.?$)/, url);
  assert.ok(code.indexOf('Get-Sha256 $archivePath') < code.indexOf('ExtractToDirectory'), 'checksum before extracting');
  assert.ok(code.indexOf('Unexpected archive paths') < code.indexOf('ExtractToDirectory'), 'paths checked before extracting');
  assert.ok(code.indexOf('ExtractToDirectory') < code.indexOf('Move-Folder $installDir $backup'), 'the old copy is moved only after the new one is unpacked');
  // An agent app's MCP proxy keeps BeeDazzle.exe (or an older node.exe) open: the installer says so before it stops anything.
  assert.ok(code.indexOf("mcp-stdio\\.mjs'") > 0 && code.indexOf("mcp-stdio\\.mjs'") < code.indexOf("'--quit'"), 'proxies are checked before the running copy is asked to quit');
  assert.match(code, /Name = 'BeeDazzle\.exe' OR Name = 'node\.exe'/, 'finds the app and older Node copies');
  // exit only when run as a file; through irm | iex it would close the person's window.
  assert.deepEqual(code.match(/\bexit\b[^\n]*/g), ['exit 1 }']);
  assert.match(code, /if \(\$PSCommandPath\) \{ exit 1 \}/);
  for (const v of ['BEEDAZZLE_ARCHIVE', 'BEEDAZZLE_MANIFEST', 'BEEDAZZLE_DESTINATION', 'BEEDAZZLE_NO_OPEN']) assert.ok(code.includes(`$env:${v}`), v);
  // The shortcut starts BeeDazzle.exe itself, in a normal window, with its own icon.
  assert.match(code, /\$link\.TargetPath = \$appExe\n/);
  assert.match(code, /\$link\.Arguments = ''\n/);
  assert.match(code, /\$link\.WindowStyle = 1\b/);
  assert.match(code, /\$link\.IconLocation = \$appExe \+ ',0'\n/);
  assert.match(code, /else \{ Start-Process -FilePath \$appExe -WorkingDirectory \$installDir \}\n/);
  // An in-app update can start it the way the login item does (-Background), and logs to a file.
  assert.match(code, /Start-Process -FilePath \$appExe -ArgumentList \$startArgs -WorkingDirectory \$installDir/);
  assert.match(code, /\$startArgs = @\('--background'\)/);
  assert.match(code, /Start-Transcript -LiteralPath \$LogFile -Append/);
  for (const v of ['BEEDAZZLE_BACKGROUND', 'BEEDAZZLE_LOG_FILE']) assert.ok(code.includes(`$env:${v}`), v);
  assert.doesNotMatch(code, /BeeDazzle\.cmd/);
  // beedazzle:// links: one key in this account's classes (no PowerShell registry drive, which the
  // check above keeps out), opening BeeDazzle.exe with the link, the command Electron's
  // setAsDefaultProtocolClient writes, so the app leaves it as it is.
  assert.deepEqual(code.match(/\[Microsoft\.Win32\.Registry\]::\w+/g), ['[Microsoft.Win32.Registry]::CurrentUser']);
  assert.match(code, /\[Microsoft\.Win32\.Registry\]::CurrentUser\.CreateSubKey\('Software\\Classes\\beedazzle'\)/);
  assert.match(code, /\$key\.SetValue\('', 'URL:BeeDazzle'\)/);
  assert.match(code, /\$key\.SetValue\('URL Protocol', ''\)/);
  assert.match(code, /\$icon = \$key\.CreateSubKey\('DefaultIcon'\)\n\s*try \{ \$icon\.SetValue\('', \$Exe \+ ',0'\) \}/);
  assert.match(code, /\$command = \$key\.CreateSubKey\('shell\\open\\command'\)\n\s*try \{ \$command\.SetValue\('', '"' \+ \$Exe \+ '" "%1"'\) \}/);
  assert.doesNotMatch(code, /LocalMachine|ClassesRoot|DeleteSubKey|DeleteValue/);
  // Once the new copy is in place, for that copy, and never a reason to fail the install.
  assert.match(code, /try \{ Register-Links \$appExe \}\n\s*catch \{ Write-Host /);
  assert.ok(code.indexOf('Register-Links $appExe') > code.indexOf('Move-Folder $newApp $installDir'), 'after the new copy is in place');
});

test('Frida tarballs are read as plain files: links and unsafe names are refused, and a new import fails the build', () => {
  const files = readTarGz(FRIDA_PACKAGE);
  assert.deepEqual([...files.keys()], ['package/package.json', 'package/build/src/frida.js', 'package/README.md']);
  const link = tarGz([{ name: 'build/frida_binding.node', data: Buffer.alloc(0) }]);
  const raw = zlib.gunzipSync(link); raw[156] = '2'.charCodeAt(0);
  let sum = 0; raw.fill(' ', 148, 156); for (const b of raw.subarray(0, 512)) sum += b; raw.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  assert.throws(() => readTarGz(zlib.gzipSync(raw)), /Unexpected entry in a Frida tarball/);
  assert.throws(() => readTarGz(tarGz([{ name: '../escape', data: Buffer.from('x') }])), /Unsafe path/);
  const pins = { binding: sha(FRIDA_BINDING) };
  assert.equal(fridaFiles({ package: FRIDA_PACKAGE, binary: FRIDA_BINARY }, pins).length, 3 + FRIDA_SHIMS.length);
  assert.throws(() => fridaFiles({ package: tarGz([{ name: 'package/package.json', data: Buffer.from('{}') }, { name: 'package/build/src/frida.js', data: Buffer.from('import left from "left-pad";\n' + FRIDA_JS) }]), binary: FRIDA_BINARY }, pins), /frida\.js imports left-pad, bindings/);
});
