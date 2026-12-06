// The Windows bundle, its staging and verification, built on any OS with a fake Node.js zip, plus
// static checks of the PowerShell installer (it runs for real on the windows-2022 CI runner).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readZip, extractZip, writeZip, safeEntryName, nodePins } from '../scripts/build-windows.mjs';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const VERSION = '9.8.7';
const NODE_EXE = Buffer.from('MZ fake node.exe for tests');
const NODE_LICENSE = 'Node.js is licensed for use as follows: (test fixture)\n';

// A throwaway checkout: the real scripts and icon artwork, a fixture desktop/ and extension/.
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-windows-release-'));
  const put = async (rel, data) => { await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }); await fs.writeFile(path.join(dir, rel), data); };
  for (const name of ['build-windows.mjs', 'stage-windows-download.mjs', 'verify-windows-download.mjs', 'companion-version.mjs']) {
    await put(`scripts/${name}`, await fs.readFile(path.join(root, 'scripts', name)));
  }
  await put('desktop/companion.mjs', `json(res, 200, { name: 'BeeDazzle', version: '${VERSION}' });\n`);
  await put('desktop/paths.mjs', 'export {};\n');
  await put('desktop/host/host.mjs', '// shell\n');
  await put('desktop/BeeDazzle.swift', 'import SwiftUI\n');
  await put('desktop/node.entitlements.plist', '<plist/>\n');
  await put('desktop/web/Thing.SWIFT', 'mac only\n');
  await put('desktop/injection/native-host.py', '# kept\n');
  await put('desktop/injection/runtime/agent.jar', 'built for the Mac\n');
  await put('desktop/.DS_Store', 'finder\n');
  await put('desktop/assets/BeeDazzle.png', await fs.readFile(path.join(root, 'desktop/assets/BeeDazzle.png')));
  await put('extension/manifest.json', '{"manifest_version":3}\n');
  await put('extension/icons/icon-16.png', 'png\n');
  const nodeZip = writeZip([
    { name: 'node-v22.13.1-win-x64/LICENSE', data: Buffer.from(NODE_LICENSE) },
    { name: 'node-v22.13.1-win-x64/node.exe', data: NODE_EXE },
    { name: 'node-v22.13.1-win-x64/npm.cmd', data: Buffer.from('@echo off\r\n') },
  ]);
  await put('node.zip', nodeZip);
  const env = { ...process.env, BEEDAZZLE_NODE_ZIP: path.join(dir, 'node.zip'), BEEDAZZLE_TEST_NODE_ZIP_SHA256: sha(nodeZip), BEEDAZZLE_TEST_NODE_EXE_SHA256: sha(NODE_EXE) };
  delete env.BEEDAZZLE_RELEASE;
  const run = (name, extraEnv = {}, args = []) => exec(process.execPath, [path.join(dir, 'scripts', name), ...args], { env: { ...env, ...extraEnv }, timeout: 60000 });
  return { dir, put, env, run, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('builds one BeeDazzle folder with node.exe, the shell, the extension and no Mac-only files', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const zipPath = path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip');
    const bytes = await fs.readFile(zipPath);
    const entries = readZip(bytes);
    const names = entries.map((e) => e.name);
    const file = (n) => entries.find((e) => e.name === `BeeDazzle/${n}`).read();
    assert.ok(names.every((n) => n.startsWith('BeeDazzle/') && !n.includes('\\')));
    for (const n of ['node.exe', 'BeeDazzle.cmd', 'VERSION', 'beedazzle.ico', 'THIRD_PARTY_LICENSES.txt', 'desktop/host/host.mjs', 'desktop/companion.mjs', 'desktop/injection/native-host.py', 'extension/manifest.json', 'extension/icons/icon-16.png']) {
      assert.ok(names.includes(`BeeDazzle/${n}`), n);
    }
    assert.deepEqual(names.filter((n) => /\.(swift|plist)$/i.test(n) || n.includes('/injection/runtime/') || n.includes('.DS_Store') || n.includes('npm')), []);
    assert.deepEqual(file('node.exe'), NODE_EXE);
    assert.equal(file('VERSION').toString().trim(), VERSION);
    assert.match(file('THIRD_PARTY_LICENSES.txt').toString(), /Node\.js 22\.13\.1[\s\S]*\(test fixture\)/);
    const cmd = file('BeeDazzle.cmd').toString();
    assert.match(cmd, /^@echo off\r\n/);
    assert.ok(!/[^\r]\n/.test(cmd), 'BeeDazzle.cmd uses CRLF line endings');
    assert.ok(cmd.includes('"%~dp0node.exe" "%~dp0desktop\\host\\host.mjs" %*\r\n'));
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

test('the build refuses a Node.js zip or node.exe that does not match the pinned hashes', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_NODE_ZIP_SHA256: '', BEEDAZZLE_TEST_NODE_EXE_SHA256: '' }), /is not the official node-v22\.13\.1-win-x64\.zip/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_NODE_EXE_SHA256: '' }), /node\.exe inside the Node\.js zip does not match/);
    await assert.rejects(f.run('build-windows.mjs', { CI: 'true', BEEDAZZLE_RELEASE: '1' }), /for tests only/);
    await assert.rejects(f.run('build-windows.mjs', { BEEDAZZLE_TEST_NODE_ZIP_SHA256: 'abc' }), /64 lowercase hex/);
    await assert.rejects(fs.stat(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip')));
    await fs.rm(path.join(f.dir, 'desktop/host/host.mjs'));
    await assert.rejects(f.run('build-windows.mjs'), /host\.mjs is missing/);
  } finally { await f.cleanup(); }
  assert.throws(() => nodePins({ BEEDAZZLE_TEST_NODE_EXE_SHA256: 'a'.repeat(64), CI: 'true', BEEDAZZLE_RELEASE: '1' }), /for tests only/);
  assert.equal(nodePins({}).test, false);
});

test('staging writes a correct manifest, and verification rejects a tampered zip, a wrong version or a signature claim', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const built = await fs.readFile(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip'));
    const { stdout } = await f.run('stage-windows-download.mjs');
    assert.match(stdout, /Staged BeeDazzle-windows-9\.8\.7-x64\.zip \(unsigned preview, TEST Node\.js binary\)/);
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

test('staging refuses archives with Mac-only files, a different node.exe, extra top folders or traversal', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    await f.run('build-windows.mjs');
    const good = readZip(await fs.readFile(path.join(f.dir, 'dist/BeeDazzle-windows-x64.zip'))).map((e) => ({ name: e.name, data: e.read() }));
    const stage = async (files, pattern) => {
      const zip = path.join(f.dir, 'bad.zip');
      await fs.writeFile(zip, writeZip(files));
      await assert.rejects(f.run('stage-windows-download.mjs', {}, [zip]), pattern);
    };
    await stage([...good, { name: 'BeeDazzle/desktop/Leftover.swift', data: Buffer.from('x') }], /Mac-only files/);
    await stage([...good, { name: 'BeeDazzle/desktop/injection/runtime/a.jar', data: Buffer.from('x') }], /Mac-only files/);
    await stage(good.map((e) => (e.name.endsWith('/node.exe') ? { ...e, data: Buffer.from('MZ other') } : e)), /not the pinned official Node\.js binary/);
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
  // An agent app's MCP proxy keeps node.exe open: the installer says so before it stops anything.
  assert.ok(code.indexOf("mcp-stdio\\.mjs'") > 0 && code.indexOf("mcp-stdio\\.mjs'") < code.indexOf("'--quit'"), 'proxies are checked before the running copy is asked to quit');
  // exit only when run as a file; through irm | iex it would close the person's window.
  assert.deepEqual(code.match(/\bexit\b[^\n]*/g), ['exit 1 }']);
  assert.match(code, /if \(\$PSCommandPath\) \{ exit 1 \}/);
  for (const v of ['BEEDAZZLE_ARCHIVE', 'BEEDAZZLE_MANIFEST', 'BEEDAZZLE_DESTINATION', 'BEEDAZZLE_NO_OPEN']) assert.ok(code.includes(`$env:${v}`), v);
  assert.match(code, /\$link\.WindowStyle = 7/);
});
