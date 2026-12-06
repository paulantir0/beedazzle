import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { InstalledApps } from '../desktop/installed.mjs';
import { allowedAppURL, pageSocket, verifyListener, CDP, Renderer, bootSource } from '../desktop/cdp.mjs';

function fixture(state = { installed: {} }, platform = 'darwin') {
  let item = { app: 'discord', installed: true, path: '/Applications/Discord.app', pid: 101 }, refusal = false, now = 0;
  const launches = [], applied = [], endpoints = [], emitted = [], launchers = [], listening = new Set(), busy = new Set(); let saves = 0;
  const harness = new InstalledApps({ state, persist: async () => { saves++; }, runtime: '', patches: () => [{ id: 'paper', css: 'body{color:red}' }], now: () => now, platform,
    emit: (type, value) => emitted.push({ type, value }), allocate: async () => 40000 + launches.length,
    free: async port => !busy.has(port), owns: async (pid, port) => listening.has(`${pid}:${port}`),
    host: async (name, input) => {
      if (name === 'inventory') return { apps: [item] };
      if (name === 'keep-launcher' || name === 'forget-launcher') { launchers.push({ name, ...input }); return {}; }
      launches.push(input);
      if (refusal) throw new Error('App declined to quit.');
      assert.equal(input.expectedPID, item.pid);
      item = { ...item, pid: item.pid + 10 || 1 }; return item;
    },
    endpoint: (app, binding) => {
      const e = { app, binding, cleared: false, closed: false, sync: async mods => { applied.push({ app, mods }); }, close: async clear => { e.cleared = clear; e.closed = true; }, invoke: async () => ({ content: 'ok' }) }; endpoints.push(e); return e;
    }
  });
  return { harness, launches, applied, endpoints, emitted, launchers, state, saves: () => saves, listen: (pid, port) => listening.add(`${pid}:${port}`), take: port => busy.add(port), setPID: pid => { item.pid = pid; }, setInstalled: value => { item.installed = value; }, refuse: value => { refusal = value; }, advance: amount => { now += amount; } };
}

test('enabling the actual app restarts it once and reapplies saved changes', async () => {
  const f = fixture(); await f.harness.enable('discord'); await f.harness.refresh(); await f.harness.refresh();
  assert.equal(f.launches.length, 1); assert.equal(f.launches[0].expectedPID, 101);
  assert.equal(f.state.installed.discord.binding.pid, 111); assert.equal(f.harness.info.discord.status, 'ready');
  assert.equal(f.applied[0].mods[0].id, 'paper'); assert(f.saves() >= 2);
});
test('Mac: quitting stays closed; an ordinary later launch reconnects and restores', async () => {
  const f = fixture({ installed: {} }, 'darwin'); await f.harness.enable('discord'); await f.harness.refresh();
  f.setPID(0); await f.harness.refresh(); await f.harness.refresh();
  assert.equal(f.launches.length, 1); assert.equal(f.harness.info.discord.status, 'closed'); assert(f.endpoints[0].closed);
  f.setPID(205); await f.harness.refresh(); await f.harness.refresh();
  assert.equal(f.launches.length, 2); assert.equal(f.launches[1].expectedPID, 205); assert.equal(f.harness.info.discord.status, 'ready');
});
test('Linux/Windows: an app opened without BeeDazzle is never quit; it waits for Restart', async () => {
  for (const platform of ['linux', 'win32']) {
    const f = fixture({ installed: {} }, platform); await f.harness.enable('discord'); await f.harness.refresh();
    f.setPID(0); await f.harness.refresh();
    assert.equal(f.harness.info.discord.status, 'closed');
    // Opened from the dock, or relaunched by itself: left alone, however often BeeDazzle looks.
    f.setPID(205); await f.harness.refresh(); await f.harness.refresh(); await f.harness.refresh();
    assert.equal(f.launches.length, 1); assert.equal(f.harness.info.discord.status, 'paused');
    // The same goes for BeeDazzle starting up with an app that is open but not connected.
    const g = fixture({ installed: { discord: { enabled: true, binding: { pid: 99, port: 45000, path: '/Applications/Discord.app' } } } }, platform);
    await g.harness.refresh(); assert.equal(g.launches.length, 0); assert.equal(g.harness.info.discord.status, 'paused');
    // Restart (a click) reconnects it.
    await f.harness.enable('discord'); await f.harness.refresh();
    assert.equal(f.launches.length, 2); assert.equal(f.launches[1].expectedPID, 205); assert.equal(f.harness.info.discord.status, 'ready');
  }
});
test('Linux/Windows: an app keeps its port, its launchers carry it, and opening it from them reconnects without a restart', async () => {
  for (const platform of ['linux', 'win32']) {
    const f = fixture({ installed: {} }, platform); await f.harness.enable('discord'); await f.harness.refresh();
    assert.equal(f.launches[0].port, 40000);
    assert.deepEqual(f.launchers, [{ name: 'keep-launcher', app: 'discord', port: 40000 }]);
    f.setPID(0); await f.harness.refresh();
    assert.equal(f.harness.info.discord.status, 'closed'); assert.equal(f.harness.keptPort('discord'), 40000);
    // Opened from its menu entry: it listens on its port, so BeeDazzle connects to it as it is.
    f.setPID(205); f.listen(205, 40000); await f.harness.refresh(); await f.harness.refresh();
    assert.equal(f.launches.length, 1); assert.equal(f.harness.info.discord.status, 'ready');
    assert.deepEqual(f.state.installed.discord.binding, { pid: 205, port: 40000, path: '/Applications/Discord.app' });
    assert.equal(f.endpoints.at(-1).binding.pid, 205);
    assert.deepEqual(f.launchers.at(-1), { name: 'keep-launcher', app: 'discord', port: 40000 });
    // Restart keeps the port its own open app holds...
    await f.harness.enable('discord'); assert.equal(f.launches[1].port, 40000);
    // ...and moves to a new one, launchers too, when something else took it.
    f.setPID(0); await f.harness.refresh(); f.take(40000);
    await f.harness.enable('discord'); assert.equal(f.launches[2].port, 40002);
    assert.deepEqual(f.launchers.at(-1), { name: 'keep-launcher', app: 'discord', port: 40002 });
    // Opened on another port, or without one: still left alone until Restart.
    f.setPID(305); f.listen(305, 40000); await f.harness.refresh();
    assert.equal(f.launches.length, 3); assert.equal(f.harness.info.discord.status, 'paused');
    // Disabling puts the launchers back; a disabled app opens without a port.
    await f.harness.disable('discord');
    assert.deepEqual(f.launchers.at(-1), { name: 'forget-launcher', app: 'discord' }); assert.equal(f.harness.keptPort('discord'), 0);
  }
});
test('Linux/Windows: BeeDazzle starting up with a connected app keeps its launchers too', async () => {
  const f = fixture({ installed: { discord: { enabled: true, binding: { pid: 101, port: 45000, path: '/Applications/Discord.app' } } } }, 'linux');
  await f.harness.refresh(); assert.equal(f.launches.length, 0); assert.equal(f.harness.info.discord.status, 'ready');
  assert.deepEqual(f.launchers, [{ name: 'keep-launcher', app: 'discord', port: 45000 }]);
});
test('Mac: launchers are never changed', async () => {
  const f = fixture({ installed: {} }, 'darwin'); await f.harness.enable('discord'); await f.harness.refresh(); await f.harness.disable('discord');
  assert.deepEqual(f.launchers, []); assert.equal(f.harness.keptPort('discord'), 0);
});
test('restarting BeeDazzle reuses the saved app process connection', async () => {
  const f = fixture({ installed: { discord: { enabled: true, binding: { pid: 101, port: 45000, path: '/Applications/Discord.app' } } } });
  await f.harness.refresh(); assert.equal(f.launches.length, 0); assert.equal(f.endpoints[0].binding.port, 45000); assert.equal(f.harness.info.discord.status, 'ready');
});
test('refused termination is not force-quit or retried in a loop', async () => {
  const f = fixture(); f.refuse(true); await assert.rejects(f.harness.enable('discord'), /declined/);
  await f.harness.refresh(); await f.harness.refresh(); assert.equal(f.launches.length, 1); assert.equal(f.harness.info.discord.status, 'blocked');
  f.refuse(false); await f.harness.enable('discord'); await f.harness.refresh(); assert.equal(f.harness.info.discord.status, 'ready');
});
test('Mac: restart storms pause until explicit retry; app closure never creates a launch', async () => {
  const f = fixture({ installed: {} }, 'darwin'); await f.harness.enable('discord'); f.setPID(200); await f.harness.refresh(); f.setPID(300); await f.harness.refresh();
  assert.equal(f.launches.length, 2); assert.match(f.harness.info.discord.message, /repeatedly/);
  f.setPID(0); await f.harness.refresh(); assert.equal(f.launches.length, 2);
});
test('disabling removes active changes and startup hooks without deleting saved mods', async () => {
  const f = fixture(); await f.harness.enable('discord'); await f.harness.disable('discord');
  assert(f.endpoints[0].cleared); assert.equal(f.state.installed.discord.enabled, false);
  f.setPID(202); await f.harness.refresh(); assert.equal(f.launches.length, 1);
  await assert.rejects(f.harness.invoke('discord:installed', 'get_page', {}), /Enable/);
});
test('missing apps are not replaced by a demo or silently opened in a webview', async () => {
  const f = fixture(); f.setInstalled(false); await assert.rejects(f.harness.enable('discord'), /Install/);
  await f.harness.refresh(); assert.equal(f.launches.length, 0); assert.equal(f.harness.info.discord.status, 'missing');
});
test('app URLs and CDP sockets cannot escape to another app, login page, or host', () => {
  assert(allowedAppURL('discord', 'https://discord.com/channels/@me')); assert(allowedAppURL('notion', 'notion://www.notion.so/workspace'));
  for (const url of ['https://discord.com.evil.test/channels/@me', 'https://notion.so/page', 'https://discord.com/login', 'http://discord.com/channels/@me', 'file:///secret']) assert(!allowedAppURL('discord', url));
  assert.equal(pageSocket('ws://localhost:40000/devtools/page/test-id', 40000), 'ws://127.0.0.1:40000/devtools/page/test-id');
  for (const url of ['ws://evil.test:40000/devtools/page/a', 'ws://127.0.0.1:40001/devtools/page/a', 'ws://127.0.0.1:40000/devtools/browser/a', 'ws://a:b@127.0.0.1:40000/devtools/page/a']) assert.throws(() => pageSocket(url, 40000));
  assert(verifyListener('p123\nf44\nn127.0.0.1:40000\n', 123, 40000));
  for (const output of ['p124\nn127.0.0.1:40000', 'p123\nn*:40000', 'p123\nn0.0.0.0:40000', 'p123\nn192.168.1.2:40000']) assert(!verifyListener(output, 123, 40000));
});

class Socket extends EventTarget {
  sent = [];
  send(value) { this.sent.push(JSON.parse(value)); }
  reply(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
  close() { this.dispatchEvent(new Event('close')); }
}
test('CDP correlates out-of-order replies, errors, disconnects, and timeouts', async () => {
  const socket = new Socket(), cdp = new CDP(socket, 15);
  const a = cdp.send('one'), b = cdp.send('two'); socket.reply({ id: 2, result: { two: true } }); socket.reply({ id: 1, result: { one: true } });
  assert.deepEqual(await a, { one: true }); assert.deepEqual(await b, { two: true });
  const error = cdp.send('bad'); socket.reply({ id: 3, error: { message: 'Rejected' } }); await assert.rejects(error, /Rejected/);
  await assert.rejects(cdp.send('timeout'), /timed out/);
  const closed = cdp.send('close'); socket.close(); await assert.rejects(closed, /closed/); assert.equal(cdp.pending.size, 0);
});

test('renderer restores after navigation, changes startup code, and cleans up on disable', async () => {
  const runtime = await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');
  const styles = [], handlers = {}, scripts = new Map(), calls = []; let context;
  const reset = (url = 'https://discord.com/channels/@me') => {
    const doc = { readyState: 'complete', createElement: () => ({ dataset: {}, isConnected: false, remove() { this.isConnected=false; styles.splice(styles.indexOf(this), 1); } }), head: { append: el => { el.isConnected=true; styles.push(el); } } };
    context = vm.createContext({ document: doc, location: { href: url }, URL }); context.window = context; context.top = context;
    handlers['Runtime.executionContextsCleared']?.({});
  };
  reset();
  const cdp = { on: (name, fn) => { handlers[name] = fn; }, close() { this.closed = true; }, async send(name, args) {
    calls.push({ name, args });
    if (name === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame', url: context.location.href } } };
    if (name === 'Page.createIsolatedWorld') return { executionContextId: 17 };
    if (name === 'Runtime.evaluate') return { result: { value: await vm.runInContext(args.expression, context) } };
    if (name === 'Page.addScriptToEvaluateOnNewDocument') { const identifier = String(scripts.size + calls.length); scripts.set(identifier, args.source); return { identifier }; }
    if (name === 'Page.removeScriptToEvaluateOnNewDocument') scripts.delete(args.identifier);
    return {};
  } };
  const renderer = new Renderer(cdp, 'discord', runtime), mods = [{ id: 'a', css: 'body{color:red}', js: 'globalThis.rebuilt=true; onCleanup(()=>{globalThis.rebuilt=false});' }];
  assert(!(await renderer.restore(mods)).isError); assert.equal(styles.length, 1); assert.equal(context.rebuilt, true); assert.equal(scripts.size, 1);
  const startup = [...scripts.values()][0]; styles.length = 0; reset(); vm.runInContext(startup, context); await new Promise(resolve => setImmediate(resolve));
  assert.equal(styles.length, 1); assert.equal(context.rebuilt, true);
  await renderer.restore(mods); assert.equal(styles.length, 1, 'runtime injection is idempotent');
  await renderer.restore([]); assert.equal(context.rebuilt, false); assert.equal(styles.length, 0); assert.equal(scripts.size, 1);
  await renderer.detach(true); assert.equal(scripts.size, 0); assert(cdp.closed);
  assert(calls.filter(c => c.name === 'Page.createIsolatedWorld').every(c => c.args.grantUniveralAccess === false));
});
test('saved startup script does nothing after navigation to an external website', async () => {
  const context = vm.createContext({ URL, location: { href: 'https://accounts.google.com' } }); context.window = context; context.top = context;
  const source = bootSource('notion', 'throw Error("must not execute");', []);
  assert.doesNotThrow(() => vm.runInContext(source, context));
  assert.throws(() => bootSource('discord', '', [{ id: 'bad', js: 'function {' }]), SyntaxError);
});
