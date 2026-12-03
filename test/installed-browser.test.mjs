// Runs against a fresh, disposable Chromium profile in CI. Requests for the
// fixture URL are fulfilled locally through Fetch; no real account is opened.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { CDP, AppEndpoint, freePort } from '../desktop/cdp.mjs';
import { NativeMods } from '../desktop/core.mjs';

test('real renderer: reconstruct, preserve editor, reload, reopen, undo, and block foreign origins', { skip: process.env.BEEDAZZLE_BROWSER_TEST !== '1', timeout: 60000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-renderer-')), port = await freePort();
  const runtime = await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');
  const child = spawn(process.env.BEEDAZZLE_TEST_CHROME || '/usr/bin/google-chrome', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '', browser, endpoint; const controllers = [];
  child.stderr.on('data', data => { errors = (errors + data).slice(-4000); });
  child.on('error', e => { errors += e.message; });
  try {
    let version;
    for (let i = 0; i < 100; i++) {
      try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await delay(100); }
    }
    assert(version, `Disposable browser did not start: ${errors}`);
    browser = await CDP.connect(version.webSocketDebuggerUrl);
    const url = 'https://www.notion.so/beedazzle-fixture';
    const html = '<!doctype html><meta charset="utf-8"><title>Fixture</title><aside id="sidebar"><button id="page">A page</button></aside><main><h1>My page</h1><div id="editor" contenteditable="true">Keep this document.</div></main>';
    async function window() {
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const controller = await CDP.connect(targets.find(t => t.id === targetId).webSocketDebuggerUrl); controllers.push(controller);
      await controller.send('Page.enable');
      await controller.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      controller.on('Fetch.requestPaused', e => {
        void controller.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }, { name: 'Content-Security-Policy', value: "default-src 'none'; script-src 'none'; style-src 'none'" }], body: Buffer.from(html).toString('base64') }).catch(() => {});
      });
      await controller.send('Page.navigate', { url });
      await waitFor(controller, '!!document.querySelector("#editor")');
      return { controller, targetId };
    }
    const evalIn = async (controller, expression) => (await controller.send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
    async function waitFor(controller, expression) { for (let i = 0; i < 100; i++) { if (await evalIn(controller, expression)) return; await delay(50); } assert.fail(`Renderer condition did not become true: ${expression}`); }
    let page = await window();
    await evalIn(page.controller, 'globalThis.originalEditor=document.querySelector("#editor")');
    const connect = () => new AppEndpoint('notion', { pid: child.pid, port }, runtime, { verify: async pid => pid === child.pid && child.exitCode === null });
    endpoint = connect();
    const state = { mods: {}, history: {} }; const store = path.join(dir, 'mods.json');
    let mods = new NativeMods(state, async () => fs.writeFile(store, JSON.stringify(state)), (_, name, input) => endpoint.invoke(name, input));
    await mods.change('notion:installed', 'save_mod', { name: 'Top navigation', css: 'body{font-size:23px !important} #sidebar{display:none !important}', js: 'const nav=document.createElement("nav");nav.id="new-nav";const button=document.querySelector("#page");const parent=button.parentNode;nav.append(button);document.body.prepend(nav);onCleanup(()=>{parent.append(button);nav.remove()});' });
    assert.equal(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    assert.equal(await evalIn(page.controller, 'document.querySelector("#editor")===globalThis.originalEditor'), true);
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#new-nav #page")'), true);
    assert.equal(await evalIn(page.controller, 'typeof globalThis.BeeDazzleHarness'), 'undefined', 'isolated from app JS');
    const read = await endpoint.invoke('query_page', { selector: '#editor' }); assert(!read.content.includes('Keep this document.'));
    await page.controller.send('Page.reload');
    await waitFor(page.controller, '!!document.querySelector("#new-nav #page")');
    assert.equal(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    await endpoint.close();
    await browser.send('Target.closeTarget', { targetId: page.targetId }); page = await window();
    const loaded = JSON.parse(await fs.readFile(store, 'utf8')); endpoint = connect();
    mods = new NativeMods(loaded, async () => {}, (_, name, input) => endpoint.invoke(name, input));
    await endpoint.sync(mods.list('notion:installed'));
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#new-nav #page")'), true);
    await mods.undo('notion:installed');
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#sidebar #page") && !document.querySelector("#new-nav")'), true);
    assert.notEqual(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    await page.controller.send('Page.navigate', { url: 'https://example.test/foreign' });
    await waitFor(page.controller, 'location.hostname==="example.test" && !!document.querySelector("#editor")');
    await assert.rejects(endpoint.invoke('get_page', {}), /workspace|selected app|signing in/);
  } finally {
    await endpoint?.close().catch(() => {});
    for (const controller of controllers) controller.close();
    if (browser) { await browser.send('Browser.close').catch(() => {}); browser.close(); }
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(resolve, 3000).unref(); } });
    await fs.rm(dir, { recursive: true, force: true });
  }
});
