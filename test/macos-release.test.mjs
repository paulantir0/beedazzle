import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const script = name => path.join(root, 'scripts', name);

test('download verification rejects missing or false notarization on a production release', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-release-test-'));
  try {
    await fs.mkdir(path.join(temp, 'scripts'));
    await fs.mkdir(path.join(temp, 'web/public/download'), { recursive: true });
    await fs.copyFile(script('verify-macos-download.mjs'), path.join(temp, 'scripts/verify-macos-download.mjs'));
    const bytes = Buffer.from('release verification fixture');
    const manifest = { version: '0.15.3', file: 'BeeDazzle-macOS-0.15.3-arm64.zip', architecture: 'arm64', sha256: createHash('sha256').update(bytes).digest('hex'), notarized: false };
    const download = path.join(temp, 'web/public/download');
    await fs.writeFile(path.join(download, manifest.file), bytes);
    const verify = () => exec(process.execPath, [path.join(temp, 'scripts/verify-macos-download.mjs')], { env: { ...process.env, BEEDAZZLE_RELEASE_MODE: 'notarized' } });
    await fs.writeFile(path.join(download, 'macos-release.json'), JSON.stringify(manifest));
    await assert.rejects(verify(), /still an unnotarized preview/);
    manifest.notarized = 'true';
    await fs.writeFile(path.join(download, 'macos-release.json'), JSON.stringify(manifest));
    await assert.rejects(verify(), /Unexpected Mac release manifest/);
    manifest.notarized = true;
    await fs.writeFile(path.join(download, 'macos-release.json'), JSON.stringify(manifest));
    await fs.writeFile(path.join(download, manifest.file), 'tampered');
    await assert.rejects(verify(), /does not match its SHA-256/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('notarized build refuses ad-hoc signing before compiling or producing an archive', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-release-refusal-'));
  try {
    await assert.rejects(exec('bash', [script('build-macos.sh'), temp], { env: { ...process.env, BEEDAZZLE_RELEASE_MODE: 'notarized', BEEDAZZLE_SIGN_IDENTITY: '-', BEEDAZZLE_NOTARY_PROFILE: 'test-unused' } }), /ad-hoc signature cannot be notarized/);
    assert.deepEqual(await fs.readdir(temp), []);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('packaged preview cannot be submitted or staged as notarized; hardened Node supports JIT', { skip: process.platform !== 'darwin' || !process.env.BEEDAZZLE_PACKAGE_TEST, timeout: 60000 }, async () => {
  const app = path.join(root, 'dist/BeeDazzle.app');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-package-test-'));
  try {
    await assert.rejects(exec('bash', [script('notarize-macos.sh'), app, temp], { env: { ...process.env, BEEDAZZLE_NOTARY_PROFILE: 'test-unused' } }), /Notarization needs Developer ID/);
    const manifestPath = path.join(root, 'web/public/download/macos-release.json');
    const before = await fs.readFile(manifestPath, 'utf8');
    assert.equal(JSON.parse(before).notarized, false);
    await assert.rejects(exec(process.execPath, [script('stage-macos-download.mjs')], { env: { ...process.env, BEEDAZZLE_RELEASE_MODE: 'notarized' } }), /Publication stopped/);
    assert.equal(await fs.readFile(manifestPath, 'utf8'), before);
    const helper = path.join(temp, 'node');
    await fs.copyFile(path.join(app, 'Contents/MacOS/node'), helper);
    await fs.chmod(helper, 0o755);
    await exec('codesign', ['--force', '--timestamp=none', '--options', 'runtime', '--entitlements', path.join(root, 'desktop/node.entitlements.plist'), '--sign', '-', helper]);
    const result = await exec(helper, ['-e', 'const vm=require("node:vm"); let n=0; for(let i=0;i<100000;i++)n+=i; if(n!==4999950000)throw Error("JIT failed"); console.log(vm.runInNewContext("21*2"));']);
    assert.equal(result.stdout.trim(), '42');
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('opt-in installer keeps the previous app and rejects corrupt downloads before replacement', { skip: process.platform !== 'darwin' || !process.env.BEEDAZZLE_PACKAGE_TEST, timeout: 90000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bee-installer-test-'));
  try {
    const destination = path.join(temp, 'Applications');
    const installer = path.join(root, 'web/public/install-macos.sh');
    const archive = path.join(root, 'dist/BeeDazzle-macOS-arm64.zip');
    const manifest = path.join(root, 'web/public/download/macos-release.json');
    const args = [installer, '--archive', archive, '--manifest', manifest, '--destination', destination, '--no-open'];
    await assert.rejects(exec('bash', args), /explicitly opt in/);
    await exec('bash', [...args, '--allow-unnotarized']);
    const executable = path.join(destination, 'BeeDazzle.app/Contents/MacOS/BeeDazzle');
    const original = createHash('sha256').update(await fs.readFile(executable)).digest('hex');
    await exec('bash', [...args, '--allow-unnotarized']);
    assert.equal((await fs.readdir(destination)).filter(name => name.startsWith('BeeDazzle-backup-')).length, 1);
    const badArchive = path.join(temp, 'corrupt.zip'); await fs.writeFile(badArchive, 'not the released bytes');
    const badArgs = [...args]; badArgs[badArgs.indexOf('--archive') + 1] = badArchive;
    await assert.rejects(exec('bash', [...badArgs, '--allow-unnotarized']), /checksum is wrong/);
    assert.equal(createHash('sha256').update(await fs.readFile(executable)).digest('hex'), original);
    assert.equal((await fs.readdir(destination)).filter(name => name.startsWith('.beedazzle-install')).length, 0);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
