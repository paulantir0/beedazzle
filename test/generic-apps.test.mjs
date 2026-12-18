import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { InstalledApps } from '../desktop/installed.mjs';
import { SharedEngines } from '../desktop/engines.mjs';
import { MacApps, hasAppAccess } from '../desktop/mac-apps.mjs';
import { NativeMods } from '../desktop/core.mjs';
import { AppEndpoint, captureRendererScope, rendererResources, allowedAppURL, bootSource } from '../desktop/cdp.mjs';
import { isGenericApp, isGenericAppId } from '../desktop/generic-apps.mjs';
import { launchSpec, runAgent, validModel } from '../desktop/agents.mjs';
import { AgentConnections, connectedRequest } from '../desktop/connected.mjs';

// Generic Electron/CEF apps on Linux and Windows (app:<slug>), driven through a fake shell host
// and a fake DevTools endpoint whose page runs the real runtime.js in a vm context.
const runtime = await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');
const app = 'app:slack';

function fakePage(href) {
  const styles = [];
  const document = { readyState: 'complete', createElement: () => ({ dataset: {}, textContent: '', isConnected: false, remove() { this.isConnected = false; const i = styles.indexOf(this); if (i >= 0) styles.splice(i, 1); } }), head: { append: el => { el.isConnected = true; styles.push(el); } } };
  const context = vm.createContext({ document, location: { href }, URL }); context.window = context; context.top = context;
  return { context, css: () => styles.map(s => s.textContent) };
}
// The DevTools methods the renderer engine uses, answered against a fake page.
async function answer(page, scripts, method, params = {}) {
  if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame', url: page.context.location.href } } };
  if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
  if (method === 'Runtime.evaluate') {
    try { return { result: { value: await vm.runInContext(params.expression, page.context) } }; }
    catch (e) { return { exceptionDetails: { text: String(e?.message || e) } }; }
  }
  if (method === 'Page.addScriptToEvaluateOnNewDocument') { const identifier = 'script-' + (++scripts.next); scripts.set(identifier, params.source); return { identifier }; }
  if (method === 'Page.removeScriptToEvaluateOnNewDocument') { scripts.delete(params.identifier); return {}; }
  return {};
}
function scriptStore() { const scripts = new Map(); scripts.next = 0; return scripts; }
function fakeCDP(page) {
  const scripts = scriptStore(), cdp = { closed: false, on() {}, close() { cdp.closed = true; }, send: (method, params) => answer(page, scripts, method, params) };
  return cdp;
}
const fakeStat = entries => async p => {
  const kind = entries[p];
  if (!kind) throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' });
  return { isFile: () => kind === 'file', isDirectory: () => kind === 'dir' };
};

// InstalledApps + NativeMods + SharedEngines as companion.mjs wires them, on a chosen platform.
function lifecycle({ platform = 'linux', install = '/opt/Slack/slack', resources = '/opt/Slack/resources', files = { '/opt/Slack/slack': 'file', '/opt/Slack/resources': 'dir' }, owns = () => true } = {}) {
  const state = { installed: {}, mods: {}, history: {} }, hostCalls = [], emitted = [], verified = [], fetched = [];
  const page = fakePage('https://app.slack.example/client/T1');
  const running = { pid: 500, port: 0 };
  const persist = async () => {};
  const host = async (name, input) => {
    hostCalls.push({ name, input });
    if (name === 'inventory') return { apps: input.apps.map(id => id === app ? { app, installed: true, path: install, pid: running.pid, name: 'Slack' } : { app: id, installed: false, path: '', pid: 0 }) };
    if (name === 'launch-installed') {
      assert.equal(input.expectedPID, running.pid);
      Object.assign(running, { pid: running.pid + 100, port: input.port });
      return { pid: running.pid, path: install, ...(resources ? { resources } : {}) };
    }
    if (name === 'engine-discover') return { bundleID: app, name: 'Slack', runtime: 'electron', version: '4.41', build: 'stable', path: install, pid: running.pid };
    if (name === 'focus-installed') return { ok: true };
    throw new Error('Unexpected host request ' + name);
  };
  let installed;
  const mods = new NativeMods(state, persist, (target, name, input) => installed.invoke(target, name, input));
  installed = new InstalledApps({ state, persist, host, runtime, patches: target => mods.list(target), emit: (type, value) => emitted.push({ type, ...value }),
    reapply: (target, endpoint) => mods.reapply(target, (_t, _n, args) => endpoint.sync(args.mods)), allocate: async () => 45678, platform, stat: fakeStat(files),
    endpoint: (id, binding, rt, options) => new AppEndpoint(id, binding, rt, { ...options,
      verify: async (pid, port) => { verified.push({ pid, port }); return owns(pid, port) && pid === running.pid && port === running.port; },
      fetcher: async url => {
        fetched.push(url);
        return { ok: true, json: async () => [{ type: 'page', id: 'w1', title: 'Slack', url: page.context.location.href, webSocketDebuggerUrl: `ws://127.0.0.1:${running.port}/devtools/page/w1` }, { type: 'service_worker', id: 'sw', url: 'https://app.slack.example/sw.js' }] };
      },
      connect: async () => fakeCDP(page) }) });
  const engines = new SharedEngines({ state, persist, host, installed, mods, macApps: new MacApps({ state, persist, host }), platform });
  const status = () => emitted.filter(e => e.type === 'installed-status').at(-1)?.apps.find(a => a.app === app);
  return { state, installed, engines, mods, page, hostCalls, emitted, verified, fetched, running, status };
}

test('an app: app on Linux enables, reopens on a verified debugging port, attaches, and saves, undoes and resets changes', async () => {
  const f = lifecycle();
  await f.installed.enable(app);
  assert(f.hostCalls.find(c => c.name === 'inventory').input.apps.includes(app), 'the app is inventoried while it is being enabled');
  assert.deepEqual(f.hostCalls.find(c => c.name === 'launch-installed').input, { app, expectedPID: 500, port: 45678 });
  assert.equal(f.state.installed[app].name, 'Slack');
  await f.installed.refresh();
  assert.equal(f.status().status, 'ready');
  assert.deepEqual(f.verified.at(-1), { pid: 600, port: 45678 });
  assert.deepEqual(f.fetched, ['http://127.0.0.1:45678/json/list']);
  assert.deepEqual(f.state.installed[app].binding.scope, { resources: '/opt/Slack/resources/', origins: ['https://app.slack.example'] });
  assert.equal(f.status().name, 'Slack'); assert.deepEqual(f.status().mods, []);

  const discovered = JSON.parse((await f.engines.invoke('discover_app', { app })).content);
  assert.equal(discovered.engines.dom.available, true); assert.equal(discovered.engines.dom.connected, true);
  assert.equal(discovered.engines.accessibility.available, false);

  await f.engines.invoke('save_mod', { app, name: 'Roomy sidebar', description: 'A wider channel list', css: '.sidebar{width:320px}' });
  assert.deepEqual(f.page.css(), ['.sidebar{width:320px}']);
  assert.equal(JSON.parse((await f.engines.invoke('run_js', { app, code: 'return location.href;' })).content).result, 'https://app.slack.example/client/T1');
  await f.installed.refresh();
  const [saved] = f.status().mods;
  assert.deepEqual(Object.keys(saved).sort(), ['description', 'enabled', 'id', 'name', 'updatedAt']);
  assert.equal(saved.name, 'Roomy sidebar'); assert.equal(saved.description, 'A wider channel list'); assert.equal(saved.enabled, true); assert(Number.isFinite(saved.updatedAt));

  await f.engines.invoke('undo', { app }); assert.deepEqual(f.page.css(), []);
  await f.engines.invoke('save_mod', { app, name: 'Gold', css: 'body{color:gold}' });
  await f.engines.invoke('restore_original', { app }); assert.deepEqual(f.page.css(), []); assert.deepEqual(f.mods.list(app + ':installed'), []);
  await f.engines.invoke('undo', { app }); assert.deepEqual(f.page.css(), ['body{color:gold}']);
  // An enabled app opens with its kept port, so it is connected when it starts.
  await f.engines.invoke('focus_app', { app }); assert.deepEqual(f.hostCalls.at(-1), { name: 'focus-installed', input: { app, port: 45678 } });
  await assert.rejects(f.engines.invoke('inspect_app', { app }), /Mac app only/);

  // Disabling removes the live change, stops reconciling the app and keeps its saved changes.
  await f.installed.disable(app);
  assert.deepEqual(f.page.css(), []); assert.equal(f.status().status, 'disabled'); assert.equal(f.mods.list(app + ':installed').length, 1);
  await f.installed.refresh();
  assert(!f.hostCalls.filter(c => c.name === 'inventory').at(-1).input.apps.includes(app));
  await assert.rejects(f.engines.invoke('get_page', { app }), /Turn on BeeDazzle for this app/);
  // After a restart the disabled app is still reported, with its name and saved changes.
  const again = new InstalledApps({ state: f.state, persist: async () => {}, host: async () => ({ apps: [] }), runtime: '', patches: t => f.mods.list(t), emit: () => {}, platform: 'linux' });
  assert.equal(again.info[app].status, 'disabled'); assert.equal(again.info[app].name, 'Slack'); assert.equal(again.info[app].mods.length, 1);
});

test('an app: app on Windows uses its drive path and resources folder as a case-insensitive file: scope', async () => {
  const install = 'C:\\Users\\Example\\AppData\\Local\\slack\\slack.exe', resources = 'C:\\Users\\Example\\AppData\\Local\\slack\\app-4.41.0\\resources';
  const f = lifecycle({ platform: 'win32', install, resources, files: { [install]: 'file', [resources]: 'dir' } });
  await f.installed.enable(app); await f.installed.refresh();
  assert.equal(f.status().status, 'ready');
  const scope = f.state.installed[app].binding.scope;
  assert.equal(scope.resources, '/C:/Users/Example/AppData/Local/slack/app-4.41.0/resources/');
  assert(allowedAppURL(scope, 'file:///c:/users/example/appdata/local/slack/app-4.41.0/resources/app.asar/index.html'));
  assert(!allowedAppURL(scope, 'file:///C:/Users/Example/AppData/Local/slack/app-4.41.0/resources/..%5C..%5Csecret.txt'));
});

test('an app: app is never reopened or attached when its install is missing or another process owns its port', async () => {
  const missing = lifecycle({ files: {} });
  await assert.rejects(missing.installed.enable(app), /could not find this app/);
  assert(!missing.hostCalls.some(c => c.name === 'launch-installed'), 'checked before the app is asked to quit');
  const relative = lifecycle({ install: 'opt/Slack/slack' });
  await assert.rejects(relative.installed.enable(app), /Invalid installed app path/);
  assert(!relative.hostCalls.some(c => c.name === 'launch-installed'));
  const broad = lifecycle({ resources: '/home/example', files: { '/opt/Slack/slack': 'file', '/home/example': 'dir' } });
  await assert.rejects(broad.installed.enable(app), /resource path/);
  assert.equal(broad.status().status, 'blocked'); assert(!broad.installed.sessions.has(app));
  const gone = lifecycle({ files: { '/opt/Slack/slack': 'file' } });
  await assert.rejects(gone.installed.enable(app), /resource path/);
  const foreign = lifecycle({ owns: () => false });
  await foreign.installed.enable(app); await foreign.installed.refresh();
  assert.equal(foreign.status().status, 'connecting'); assert.deepEqual(foreign.fetched, [], 'no window list is read from a port the app does not own');
  assert.deepEqual(foreign.page.css(), []);
});

test('app: ids are refused on macOS, and nothing about Mac apps changes', async () => {
  assert(isGenericApp(app, 'linux')); assert(isGenericApp(app, 'win32')); assert(!isGenericApp(app, 'darwin'));
  for (const bad of ['app:', 'app:Slack', 'app:-slack', 'app:a/b', 'app:a b', 'app:installed', 'app:demo', 'app:' + 'a'.repeat(82), 'mac:com.example.Editor', 'slack', 42]) assert(!isGenericAppId(bad), String(bad));
  const state = { installed: { [app]: { enabled: true, name: 'Slack', binding: { pid: 1, port: 45000, path: '/opt/Slack/slack' } } }, macApps: {} }, hostCalls = [];
  const host = async (name, input) => { hostCalls.push({ name, input }); return { apps: [] }; };
  const installed = new InstalledApps({ state, persist: async () => {}, host, runtime: '', patches: () => [], emit: () => {}, platform: 'darwin' });
  assert.deepEqual(Object.keys(installed.info), ['notion', 'discord']);
  await installed.refresh(); assert.deepEqual(hostCalls[0].input.apps, ['notion', 'discord']);
  await assert.rejects(installed.enable(app), /Linux and Windows/);
  await assert.rejects(installed.invoke(app + ':installed', 'get_page', {}), /Linux and Windows/);
  assert(!hostCalls.some(c => c.name === 'launch-installed'));
  const engines = new SharedEngines({ state, persist: async () => {}, host, installed, mods: {}, macApps: new MacApps({ state, persist: async () => {}, host }), platform: 'darwin' });
  await assert.rejects(engines.invoke('get_page', { app }), /Linux and Windows/);
  await assert.rejects(engines.discover(app), /Linux and Windows/);
  // A mac: endpoint still uses the bundle rules wherever the tests run.
  assert.throws(() => rendererResources('/opt/Slack/slack', undefined), /bundle path/);
  assert.equal(rendererResources('/Applications/Example.app', undefined), '/Applications/Example.app/Contents/Resources/');
  assert.equal(new AppEndpoint('mac:com.example.Editor', { pid: 1, port: 45000, path: '/Applications/Example.app' }, '', { platform: 'linux' }).platform, 'darwin');
});

test('Linux and Windows install paths and resource folders follow their own system’s rules', () => {
  assert.equal(rendererResources('/opt/Slack/slack', '/opt/Slack/resources', 'linux'), '/opt/Slack/resources/');
  assert.equal(rendererResources('/var/lib/flatpak/app/com.example.App', '/var/lib/flatpak/app/com.example.App/current/active/files/resources/', 'linux'), '/var/lib/flatpak/app/com.example.App/current/active/files/resources/');
  assert.equal(rendererResources('/opt/Slack/slack', undefined, 'linux'), null);
  for (const bad of ['opt/Slack/slack', '', '/', '/opt/../etc/passwd', '/opt/./slack', 'C:\\Slack\\slack.exe', '/opt/a\nb', 42]) assert.throws(() => rendererResources(bad, undefined, 'linux'), /Invalid installed app path/, String(bad));
  for (const bad of ['/opt/Slack', '/', '/opt/Slack/resources/../..', 'resources', '/home/example']) assert.throws(() => rendererResources('/opt/Slack/slack', bad, 'linux'), /resource path/, bad);
  assert.equal(rendererResources('c:/Program Files/Example/Example.exe', 'C:\\Program Files\\Example\\Resources', 'win32'), '/C:/Program Files/Example/Resources/');
  for (const bad of ['\\\\server\\share\\slack.exe', '\\Windows\\slack.exe', 'slack.exe', 'C:', 'C:\\a\\..\\b', 'C:\\a\\file.exe:stream', 'C:\\a\\name.\\b', '/opt/Slack/slack']) assert.throws(() => rendererResources(bad, undefined, 'win32'), /Invalid installed app path/, bad);
  assert.throws(() => rendererResources('C:\\Example\\Example.exe', 'C:\\Users\\Example', 'win32'), /resource path/);

  const win = captureRendererScope('C:\\Program Files\\Example\\Example.exe', [{ type: 'page', url: 'file:///C:/Program%20Files/Example/resources/app.asar/index.html' }, { type: 'page', url: 'https://example.com/app' }], 'C:\\Program Files\\Example\\resources', 'win32');
  assert.deepEqual(win, { resources: '/C:/Program Files/Example/resources/', origins: ['https://example.com'] });
  assert(allowedAppURL(win, 'file:///c:/program%20files/example/RESOURCES/app.asar/index.html'));
  for (const url of ['file:///C:/Program%20Files/Example/resources/..%5C..%5Csecret.txt', 'file:///C:/Program%20Files/Example/secret.txt', 'file:///C:/Program%20Files/Example/resources-other/x.html', 'file://server/share/resources/x.html', 'file:///D:/Program%20Files/Example/resources/x.html', 'https://example.com/login']) assert(!allowedAppURL(win, url), url);
  const context = vm.createContext({ URL, location: { href: 'file:///C:/Program%20Files/Example/resources/app.asar/index.html' }, document: { readyState: 'complete' } }); context.window = context; context.top = context;
  vm.runInContext(bootSource(win, 'globalThis.injected = true;', []), context); assert.equal(context.injected, true, 'the embedded guard runs in the page');
  context.location.href = 'file:///C:/Users/Example/secret.html'; context.injected = false;
  vm.runInContext(bootSource(win, 'globalThis.injected = true;', []), context); assert.equal(context.injected, false);

  const linux = captureRendererScope('/opt/Example/example', [{ type: 'page', url: 'app://example/index.html' }], undefined, 'linux');
  assert.equal(linux.resources, null);
  assert(!allowedAppURL(linux, 'file:///opt/Example/resources/app.asar/index.html'), 'no resources folder, no file: pages');
  assert(allowedAppURL(linux, 'app://example/next'));
});

test('installed-status names every app and lists its saved changes without their code, keeping its earlier fields', async () => {
  const state = { installed: { discord: { enabled: true }, 'mac:com.example.Editor': { enabled: false } }, macApps: { 'mac:com.example.Editor': { name: 'Example Editor', enabled: true } } };
  const saved = { 'discord:installed': [{ id: 'focus', name: 'Focus', description: 'Hide the member list', css: '[class*=members]{display:none}', js: 'onCleanup(()=>{});', world: 'main', enabled: false, updatedAt: 1764979200000 }] };
  const emitted = [];
  const installed = new InstalledApps({ state, persist: async () => {}, runtime: '', patches: t => saved[t] || [], emit: (type, value) => emitted.push({ type, ...value }), platform: 'darwin',
    host: async (name, input) => ({ apps: input.apps.map(id => id === 'discord' ? { app: id, installed: true, path: '/Applications/Discord.app', pid: 0 } : { app: id, installed: false, path: '', pid: 0 }) }) });
  await installed.refresh();
  const apps = emitted.at(-1).apps, byApp = Object.fromEntries(apps.map(a => [a.app, a]));
  assert.deepEqual(Object.keys(byApp).sort(), ['discord', 'mac:com.example.Editor', 'notion']);
  for (const a of apps) for (const key of ['app', 'enabled', 'status', 'message', 'changes', 'installed', 'path', 'pid', 'name', 'mods']) assert(key in a, `${a.app} has ${key}`);
  assert.equal(byApp.discord.name, 'Discord'); assert.equal(byApp.notion.name, 'Notion'); assert.equal(byApp['mac:com.example.Editor'].name, 'Example Editor');
  assert.equal(byApp.discord.status, 'closed'); assert.equal(byApp.discord.changes, 1); assert.equal(byApp.discord.path, '/Applications/Discord.app');
  assert.deepEqual(byApp.discord.mods, [{ id: 'focus', name: 'Focus', description: 'Hide the member list', enabled: false, updatedAt: 1764979200000 }]);
  assert.deepEqual(byApp.notion.mods, []);
  assert(!/display:none|onCleanup|"world"/.test(JSON.stringify(apps)), 'no code in the status');
});

test('a chosen model reaches Claude Code and Codex as --model; no flag without one or for an invalid name', async () => {
  for (const ok of ['opus', 'sonnet', 'gpt-5.1-codex', 'claude-opus-4-6[1m]', 'o3:high']) assert(validModel(ok), ok);
  for (const bad of ['', '-m', '--model', 'opus --dangerously-skip-permissions', 'a b', 'x'.repeat(82), 'gpt/5', 'opus;rm', null, 7]) assert(!validModel(bad), String(bad));
  const config = { url: 'http://127.0.0.1:8798/mcp', token: 'test-token', dir: '/tmp/job', prompt: 'p' };
  const pair = args => { const i = args.indexOf('--model'); return i < 0 ? null : args.slice(i, i + 2); };
  assert.deepEqual(pair(launchSpec({ name: 'claude', binary: '/bin/claude' }, { ...config, model: 'opus' }).args), ['--model', 'opus']);
  const codex = launchSpec({ name: 'codex', binary: '/bin/codex' }, { ...config, model: 'gpt-5.1-codex' }).args;
  assert.deepEqual(pair(codex), ['--model', 'gpt-5.1-codex']); assert.equal(codex[0], 'exec'); assert.equal(codex.at(-1), '-');
  for (const name of ['claude', 'codex']) {
    const plain = launchSpec({ name, binary: '/bin/' + name }, config).args;
    for (const model of [undefined, '', '--yolo', 'a b']) assert.deepEqual(launchSpec({ name, binary: '/bin/' + name }, { ...config, model }).args, plain, `${name} ${model}`);
    assert.equal(pair(plain), null);
  }

  const jobs = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-model-')), runs = [];
  const start = (file, argv, opts) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4321, exitCode: null, signalCode: null, kill() {} });
    runs.push({ file, argv });
    setImmediate(async () => {
      child.emit('spawn');
      const out = argv.indexOf('--output-last-message');
      if (out >= 0) await fs.writeFile(argv[out + 1], 'Done.'); else child.stdout.write('Done.');
      await new Promise(resolve => setImmediate(resolve));
      child.exitCode = 0; child.emit('exit', 0); child.emit('close', 0);
    });
    return child;
  };
  const run = async (file, argv) => ({ stdout: argv.includes('login') ? 'Logged in using ChatGPT' : JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }), stderr: '' });
  const options = { url: config.url, token: 'SECRET-TOKEN', prompt: 'User request: roomier sidebar', jobsDir: jobs, signal: new AbortController().signal, spawn: start, run, platform: 'linux', env: { PATH: '/bin' } };
  try {
    for (const [name, model] of [['claude', 'sonnet'], ['codex', 'gpt-5.1-codex'], ['claude', undefined], ['codex', undefined], ['codex', '--dangerously-bypass-approvals-and-sandbox']]) {
      assert.equal(await runAgent({ name, binary: '/bin/' + name }, { ...options, model }), 'Done.');
      assert.equal(runs.at(-1).file, '/bin/' + name);
      assert.deepEqual(pair(runs.at(-1).argv), validModel(model) ? ['--model', model] : null, `${name} ${model}`);
      assert(!runs.at(-1).argv.includes('--dangerously-bypass-approvals-and-sandbox'));
    }
    // A Windows npm shim runs `node <script>`; the flag still follows the script's own arguments.
    const script = 'C:\\Users\\Example\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js';
    await runAgent({ name: 'codex', binary: 'C:\\Users\\Example\\AppData\\Roaming\\npm\\codex.cmd', launcher: ['C:\\Program Files\\nodejs\\node.exe', script] }, { ...options, platform: 'win32', model: 'gpt-5.1-codex' });
    assert.equal(runs.at(-1).file, 'C:\\Program Files\\nodejs\\node.exe'); assert.equal(runs.at(-1).argv[0], script); assert.deepEqual(pair(runs.at(-1).argv), ['--model', 'gpt-5.1-codex']);
    assert.deepEqual(await fs.readdir(jobs), [], 'job folders are removed');
  } finally { await fs.rm(jobs, { recursive: true, force: true }); }
});

test('agent connections reach app: apps only through the explicit apps scope', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-scope-'));
  try {
    const registry = await new AgentConnections(dir).load();
    const old = await registry.create('Existing agent'), scoped = await registry.create('Desktop agent', ['discord', 'notion', 'apps']);
    await assert.rejects(registry.create('Bad', [app]), /Unknown app access/);
    assert(!hasAppAccess(registry.active(old.id), app)); assert(hasAppAccess(registry.active(scoped.id), app));
    assert(!hasAppAccess(registry.active(scoped.id), 'mac:com.example.Editor'), 'apps does not grant Mac apps');
    assert(scoped.setup.includes('app:<name>')); assert(!old.setup.includes('app:<name>'));
    const calls = [];
    const request = async (token, name, args) => (await connectedRequest({ method: 'POST', host: '127.0.0.1:8798', authorization: 'Bearer ' + token, message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } }, registry,
      async (n, a) => { calls.push({ n, a }); return n === 'list_apps' ? { content: JSON.stringify([{ app: 'discord' }, { app }]) } : { content: 'ok' }; })).body.result;
    assert((await request(old.token, 'get_page', { app })).isError); assert.equal(calls.length, 0);
    assert(!(await request(scoped.token, 'get_page', { app })).isError); assert.deepEqual(calls.at(-1), { n: 'get_page', a: { app } });
    assert.deepEqual(JSON.parse((await request(old.token, 'list_apps', {})).content[0].text).map(a => a.app), ['discord']);
    assert.deepEqual(JSON.parse((await request(scoped.token, 'list_apps', {})).content[0].text).map(a => a.app), ['discord', app]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ---- The real companion, as the Linux shell runs it ----

// A DevTools endpoint on the port the companion picked: /json/list plus one page WebSocket.
function devtools(port, page) {
  const scripts = scriptStore(), sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url !== '/json/list') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify([{ type: 'page', id: 'w1', title: 'Slack', url: page.context.location.href, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/w1` }]));
  });
  server.on('upgrade', (req, socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = text => {
      const data = Buffer.from(text), head = data.length < 126 ? Buffer.from([0x81, data.length]) : data.length < 65536 ? Buffer.from([0x81, 126, data.length >> 8, data.length & 255]) : Buffer.concat([Buffer.from([0x81, 127]), Buffer.alloc(8)]);
      if (data.length >= 65536) head.writeBigUInt64BE(BigInt(data.length), 2);
      socket.write(Buffer.concat([head, data]));
    };
    let buffer = Buffer.alloc(0), parts = [];
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const fin = buffer[0] & 0x80, opcode = buffer[0] & 0x0f, masked = buffer[1] & 0x80;
        let length = buffer[1] & 0x7f, offset = 2;
        if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
        else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
        const mask = masked ? buffer.subarray(offset, offset + 4) : null; if (masked) offset += 4;
        if (buffer.length < offset + length) return;
        const payload = Buffer.from(buffer.subarray(offset, offset + length).map((b, i) => mask ? b ^ mask[i % 4] : b));
        buffer = buffer.subarray(offset + length);
        if (opcode === 8) { socket.end(Buffer.from([0x88, 0])); return; }
        if (opcode !== 0 && opcode !== 1) continue;
        parts.push(payload);
        if (!fin) continue;
        const message = JSON.parse(Buffer.concat(parts).toString()); parts = [];
        answer(page, scripts, message.method, message.params).then(result => send(JSON.stringify({ id: message.id, result })));
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ close: () => { for (const s of sockets) s.destroy(); server.closeAllConnections(); server.close(); } }));
  });
}

// Records each run's arguments and target. When the test owns port 8798 it also calls the
// request's MCP endpoint, as a real agent would.
const FAKE_AGENT = `const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]), args = process.argv.slice(2);
if (args[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0); }
let input = '';
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', async () => {
  let reply = 'Looked at the app.';
  if (fs.existsSync(path.join(__dirname, 'mcp-ok'))) {
    const call = async (method, params) => (await (await fetch('http://127.0.0.1:8798/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.BEEDAZZLE_JOB_TOKEN }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    const tools = (await call('tools/list')).tools;
    const saved = await call('tools/call', { name: 'save_mod', arguments: { name: 'Agent gold', css: '.agent{color:gold}' } });
    reply = JSON.stringify({ tools: tools.map(t => t.name), saveModArgs: Object.keys(tools.find(t => t.name === 'save_mod').inputSchema.properties), saved: !saved.isError, text: saved.content[0].text });
  }
  fs.appendFileSync(path.join(__dirname, 'runs.jsonl'), JSON.stringify({ name, args, target: (/^Target: (.*)$/m.exec(input) || [])[1] || null, context: input.includes('Electron/CEF web frontend') }) + '\\n');
  const i = args.indexOf('--output-last-message');
  if (i >= 0) fs.writeFileSync(args[i + 1], reply); else process.stdout.write(reply);
});
`;

test('the companion runs app: requests from the Linux shell: enable, attach, ask with a model, undo, reset, disable', { skip: process.platform !== 'linux' && 'runs the Linux companion end to end', timeout: 90000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-generic-'));
  const data = path.join(dir, 'data'), bin = path.join(dir, 'bin'), home = path.join(dir, 'home'), install = path.join(dir, 'Slack');
  for (const d of [data, bin, home, path.join(install, 'resources')]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(install, 'slack'), '');
  const modA = { id: 'a', name: 'Paper', description: 'Warm paper colors', css: '.a{}', enabled: true, updatedAt: 1 }, modB = { id: 'b', name: 'Roomy', description: 'Wider sidebar', css: '.b{}', enabled: true, updatedAt: 2 };
  await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({ mods: { [app + ':installed']: [modA, modB] }, history: { [app + ':installed']: [[modA]] }, agent: 'codex' }));
  for (const name of ['codex', 'claude']) await fs.writeFile(path.join(bin, name), `#!${process.execPath}\n${FAKE_AGENT}`, { mode: 0o700 });

  const page = fakePage('https://app.slack.example/client/T1');
  let pid = 0, endpoint = null, errors = '';
  const messages = [], waiters = [];
  const child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env: { PATH: bin, HOME: home, BEEDAZZLE_DATA_DIR: data }, stdio: ['pipe', 'pipe', 'pipe'] });
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  const wait = (match, from = 0, ms = 20000) => {
    const found = messages.slice(from).find(match); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The companion did not answer. ' + errors.slice(-1000))), ms);
      waiters.push({ match, resolve: m => { clearTimeout(timer); resolve(m); } });
    });
  };
  async function host({ id, name, input }) {
    const reply = result => send({ type: 'host-result', id, result }), fail = error => send({ type: 'host-result', id, error });
    if (name === 'inventory') return reply({ apps: input.apps.map(a => a === app ? { app, installed: true, path: path.join(install, 'slack'), pid, name: 'Slack' } : { app: a, installed: false, path: '', pid: 0 }) });
    if (name === 'launch-installed') {
      if (input.app !== app || input.expectedPID !== pid) return fail('The app restarted while connecting. Click Reconnect.');
      endpoint = await devtools(input.port, page); pid = process.pid; // this process owns the listener
      return reply({ pid, path: path.join(install, 'slack'), resources: path.join(install, 'resources') });
    }
    if (name === 'engine-discover') return reply({ bundleID: app, name: 'Slack', runtime: 'electron', version: '4.41', build: 'stable', path: path.join(install, 'slack'), pid });
    if (name === 'focus-installed') return reply({ ok: true });
    fail('Unknown app operation.');
  }
  child.stderr.on('data', d => { errors += d; });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line); messages.push(m);
    if (m.type === 'host') void host(m);
    for (const w of [...waiters]) if (w.match(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const runs = async () => (await fs.readFile(path.join(bin, 'runs.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  try {
    const first = await wait(m => m.type === 'listening' || m.type === 'error' && /Agent connection could not start/.test(m.text));
    const mcp = first.type === 'listening';
    if (mcp) await fs.writeFile(path.join(bin, 'mcp-ok'), '');
    else t.diagnostic('Port 8798 belongs to another BeeDazzle on this computer, so the fake agent skips its MCP calls.');
    await wait(m => m.type === 'status' && ['codex', 'claude'].every(name => m.agents.some(a => a.name === name && a.ready)));

    let mark = messages.length;
    send({ type: 'ask', requestID: 'early', target: app, text: 'Hello', files: [] });
    assert.match((await wait(m => m.type === 'request-result' && m.id === 'early', mark)).error, /Turn on BeeDazzle for this app/);

    mark = messages.length;
    send({ type: 'enable-app', app, name: 'Slack' });
    const ready = await wait(m => m.type === 'installed-status' && m.apps.some(a => a.app === app && a.status === 'ready'), mark, 30000);
    const entry = ready.apps.find(a => a.app === app);
    assert.equal(entry.name, 'Slack'); assert.equal(entry.enabled, true); assert.equal(entry.changes, 2); assert.equal(entry.pid, process.pid);
    assert.deepEqual(entry.mods, [modA, modB].map(({ css, ...m }) => m));
    assert.deepEqual(page.css(), ['.a{}', '.b{}']);
    assert.deepEqual(ready.apps.find(a => a.app === 'discord').mods, []);

    const reply = async message => { const from = messages.length; send(message); return wait(m => (m.type === 'reply' && m.target === app) || m.type === 'error', from); };
    assert.equal((await reply({ type: 'undo', target: app })).text, 'Undid the last change.'); assert.deepEqual(page.css(), ['.a{}']);
    assert.match((await reply({ type: 'reset', target: app })).text, /Restored the original look/); assert.deepEqual(page.css(), []);
    await reply({ type: 'undo', target: app }); assert.deepEqual(page.css(), ['.a{}']);
    assert.match((await reply({ type: 'preset', target: app, name: 'focus' })).text, /Discord and Notion/);

    const ask = async (id, extra) => {
      const from = messages.length;
      send({ type: 'ask', requestID: id, target: app, text: 'Make the sidebar roomy', files: [], ...extra });
      assert.equal((await wait(m => m.type === 'request-result' && m.id === id, from)).error, undefined);
      const answered = await wait(m => m.type === 'reply' && m.target === app, from, 30000);
      assert(!answered.error, answered.text);
      await wait(m => m.type === 'status' && !m.busy, messages.indexOf(answered));
      return { text: answered.text, run: (await runs()).at(-1) };
    };
    const codex = await ask('codex-model', { agent: 'codex', model: 'gpt-5.1-codex' });
    assert.equal(codex.run.name, 'codex');
    assert.deepEqual(codex.run.args.slice(codex.run.args.indexOf('--model'), codex.run.args.indexOf('--model') + 2), ['--model', 'gpt-5.1-codex']);
    assert.deepEqual(JSON.parse(codex.run.target), { kind: 'native', key: app }); assert(codex.run.context, 'the prompt says how to change this app');
    if (mcp) {
      const result = JSON.parse(codex.text);
      assert(result.saved, result.text);
      assert(result.tools.includes('save_mod') && result.tools.includes('discover_app'));
      for (const name of ['list_apps', 'inspect_app', 'next_request', 'save_panel']) assert(!result.tools.includes(name), name);
      assert(!result.saveModArgs.includes('app'), 'the request is pinned to its app');
      assert.deepEqual(page.css(), ['.a{}', '.agent{color:gold}']);
    }
    const claude = await ask('claude-default', { agent: 'claude' });
    assert.equal(claude.run.name, 'claude'); assert(!claude.run.args.includes('--model'));
    const invalid = await ask('codex-invalid', { agent: 'codex', model: '--dangerously-bypass-approvals-and-sandbox' });
    assert.equal(invalid.run.name, 'codex'); assert(!invalid.run.args.includes('--model')); assert(!invalid.run.args.includes('--dangerously-bypass-approvals-and-sandbox'));

    mark = messages.length;
    send({ type: 'disable-app', app });
    const disabled = await wait(m => m.type === 'installed-status' && m.apps.some(a => a.app === app && a.status === 'disabled'), mark);
    assert.deepEqual(page.css(), [], 'disabling removes the live change');
    assert(disabled.apps.find(a => a.app === app).mods.length >= 1, 'saved changes are kept');
    mark = messages.length;
    send({ type: 'ask', requestID: 'after-disable', target: app, text: 'Again', files: [] });
    assert.match((await wait(m => m.type === 'request-result' && m.id === 'after-disable', mark)).error, /Turn on BeeDazzle for this app/);
  } finally {
    if (child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.stdin.end(); await exited; }
    endpoint?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
