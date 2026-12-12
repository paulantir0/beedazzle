// The native messaging host that lets the extension start the app (desktop/native-host.mjs).
// Everything is written under a temporary home; the script is run with a harmless command.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { launchCommand, hostScript, registerNativeHost, NATIVE_HOST } from '../desktop/native-host.mjs';

const ORIGIN = 'chrome-extension://' + 'a'.repeat(32);

test('the launch command comes from the shell, or from BeeDazzle.app on macOS', () => {
  const launch = { command: '/opt/BeeDazzle/BeeDazzle', args: ['--background'] };
  assert.deepEqual(launchCommand({ env: { BEEDAZZLE_LAUNCH: JSON.stringify(launch) }, platform: 'linux' }), launch);
  assert.deepEqual(launchCommand({ env: { BEEDAZZLE_LAUNCH: JSON.stringify({ command: 'C:\\BeeDazzle\\BeeDazzle.exe', args: ['--background'] }) }, platform: 'win32' }).command, 'C:\\BeeDazzle\\BeeDazzle.exe');
  for (const bad of ['{"command":"BeeDazzle"}', '{"command":"/x","args":[1]}', 'not json']) assert.equal(launchCommand({ env: { BEEDAZZLE_LAUNCH: bad }, platform: 'linux' }), null);
  assert.deepEqual(launchCommand({ env: {}, platform: 'darwin', execPath: '/Applications/BeeDazzle.app/Contents/MacOS/node' }), { command: '/usr/bin/open', args: ['-g', '-a', '/Applications/BeeDazzle.app'] });
  // A checkout or a test: nothing to register.
  assert.equal(launchCommand({ env: {}, platform: 'linux', execPath: '/usr/bin/node' }), null);
  assert.equal(launchCommand({ env: {}, platform: 'darwin', execPath: '/usr/local/bin/node' }), null);
});

test('the script quotes the command and refuses what a shell or cmd.exe could misread', () => {
  const sh = hostScript({ command: "/home/o'neil/BeeDazzle", args: ['--background'] }, 'linux');
  assert.match(sh, /setsid '\/home\/o'\\''neil\/BeeDazzle' '--background' &/);
  assert.match(sh, /^exec <\/dev\/null >\/dev\/null 2>&1$/m);
  assert.doesNotMatch(hostScript({ command: '/usr/bin/open', args: ['-g', '-a', '/Applications/BeeDazzle.app'] }, 'darwin'), /setsid/);
  assert.match(hostScript({ command: 'C:\\Apps\\BeeDazzle\\BeeDazzle.exe', args: ['--background'] }, 'win32'), /^start "" "C:\\Apps\\BeeDazzle\\BeeDazzle.exe" "--background" <nul >nul 2>&1\r$/m);
  assert.throws(() => hostScript({ command: 'C:\\100%\\BeeDazzle.exe', args: [] }, 'win32'));
  assert.throws(() => hostScript({ command: '/a\nb', args: [] }, 'linux'));
});

test('registering writes the script and a manifest for each Chromium browser installed, for the paired extension only', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-host-'));
  const data = path.join(home, 'data'), marker = path.join(home, "started 'here'");
  await fs.mkdir(path.join(home, '.config', 'google-chrome'), { recursive: true });
  await fs.mkdir(path.join(home, '.config', 'BraveSoftware', 'Brave-Browser'), { recursive: true });
  // The "app": writes a marker, so running the script shows it starts the command.
  const launch = { command: '/bin/sh', args: ['-c', 'echo started > "$0"', marker] };

  assert.deepEqual((await registerNativeHost({ origin: 'chrome-extension://bad', launch, dataDir: data, platform: 'linux', home, env: {} })).manifests, []);
  assert.deepEqual((await registerNativeHost({ origin: ORIGIN, launch: null, dataDir: data, platform: 'linux', home, env: {} })).manifests, []);

  const written = await registerNativeHost({ origin: ORIGIN, launch, dataDir: data, platform: 'linux', home, env: {} });
  assert.deepEqual(written.manifests, [
    path.join(home, '.config/google-chrome/NativeMessagingHosts', `${NATIVE_HOST}.json`),
    path.join(home, '.config/BraveSoftware/Brave-Browser/NativeMessagingHosts', `${NATIVE_HOST}.json`),
  ]);
  await assert.rejects(fs.access(path.join(home, '.config/chromium')));
  const manifest = JSON.parse(await fs.readFile(written.manifests[0], 'utf8'));
  assert.deepEqual(manifest, { name: NATIVE_HOST, description: 'Opens the BeeDazzle app for its extension', path: written.script, type: 'stdio', allowed_origins: [`${ORIGIN}/`] });
  assert.equal((await fs.stat(written.script)).mode & 0o111, 0o111);

  // Unchanged files aren't written again.
  const before = (await fs.stat(written.manifests[0])).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  await registerNativeHost({ origin: ORIGIN, launch, dataDir: data, platform: 'linux', home, env: {} });
  assert.equal((await fs.stat(written.manifests[0])).mtimeMs, before);

  // Chrome runs the script with pipes and the extension's origin; it starts the command and exits.
  const child = spawn(written.script, [`${ORIGIN}/`], { stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [];
  child.stdout.on('data', (d) => out.push(d));
  assert.equal(await new Promise((resolve) => child.on('exit', resolve)), 0);
  assert.equal(Buffer.concat(out).length, 0);
  let started = null;
  for (let i = 0; i < 100 && !started; i++) { started = await fs.readFile(marker, 'utf8').catch(() => null); if (!started) await new Promise((r) => setTimeout(r, 30)); }
  assert.equal(started, 'started\n');
  await fs.rm(home, { recursive: true, force: true });
});

test('on Windows the manifest is registered for each browser under HKCU', async () => {
  const written = new Map(), calls = [];
  const files = {
    readFile: async (f) => { if (!written.has(f)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return written.get(f); },
    mkdir: async () => {},
    writeFile: async (f, text) => { written.set(f, text); },
    rename: async (from, to) => { written.set(to, written.get(from)); written.delete(from); },
    stat: async () => { throw new Error('not used on Windows'); },
  };
  const data = 'C:\\Users\\Ann\\AppData\\Roaming\\BeeDazzle';
  const result = await registerNativeHost({ origin: ORIGIN, launch: { command: 'C:\\Users\\Ann\\AppData\\Local\\Programs\\BeeDazzle\\BeeDazzle.exe', args: ['--background'] }, dataDir: data, platform: 'win32', home: 'C:\\Users\\Ann', env: {}, files, run: async (file, args) => { calls.push([file, ...args]); if (args[1].includes('Brave')) throw new Error('no access'); } });
  const manifest = `${data}\\native-host\\${NATIVE_HOST}.json`;
  assert.equal(JSON.parse(written.get(manifest)).path, `${data}\\native-host\\open-beedazzle.cmd`);
  assert.deepEqual(calls[0], ['reg', 'add', `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST}`, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f']);
  assert.equal(calls.length, 4);
  assert.deepEqual(result.keys.map((k) => k.split('\\')[2]), ['Google', 'Chromium', 'Microsoft']);
});
