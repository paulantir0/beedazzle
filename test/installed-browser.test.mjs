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
import { MacBrowser } from '../desktop/mac-browser.mjs';
import { NativeMods } from '../desktop/core.mjs';
import { SAMPLE_PANEL } from '../desktop/mac-apps.mjs';
import { MacApps } from '../desktop/mac-apps.mjs';
import { SharedEngines } from '../desktop/engines.mjs';
import { IMAGE_MARKER } from '../desktop/image-background.mjs';

for (const app of ['notion', 'discord', 'unfamiliar']) test(`${app} real renderer: custom features, app-world logic, interaction, reload, reopen and undo`, { skip: process.env.BEEDAZZLE_BROWSER_TEST !== '1', timeout: 90000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-renderer-')), port = await freePort();
  const runtime = await fs.readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');
  const child = spawn(process.env.BEEDAZZLE_TEST_CHROME || '/usr/bin/google-chrome', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '', browser, endpoint; const controllers = [];
  child.stderr.on('data', data => { errors = (errors + data).slice(-4000); });
  child.on('error', e => { errors += e.message; });
  try {
    let version;
    for (let i = 0; i < 300; i++) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) })).json(); break; } catch { await delay(100); }
    }
    assert(version, `Disposable browser did not start: ${errors}`);
    browser = await CDP.connect(version.webSocketDebuggerUrl);
    const url = app === 'notion' ? 'https://www.notion.so/beedazzle-fixture' : app === 'discord' ? 'https://discord.com/channels/@me' : 'https://never-seen-before.example/workspace';
    const html = '<!doctype html><meta charset="utf-8"><title>Fixture</title><aside id="sidebar"><button id="page">A page</button></aside><main><h1>My page</h1><div id="editor" contenteditable="true">Keep this document.</div></main>';
    async function window() {
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const controller = await CDP.connect(targets.find(t => t.id === targetId).webSocketDebuggerUrl); controllers.push(controller);
      await controller.send('Page.enable');
      await controller.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      controller.on('Fetch.requestPaused', e => {
        void controller.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }, { name: 'Content-Security-Policy', value: "default-src 'none'; script-src 'none'; style-src 'none'; img-src data:" }], body: Buffer.from(html).toString('base64') }).catch(() => {});
      });
      await controller.send('Page.navigate', { url });
      await waitFor(controller, '!!document.querySelector("#editor")');
      return { controller, targetId };
    }
    const evalIn = async (controller, expression) => (await controller.send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
    async function waitFor(controller, expression) { for (let i = 0; i < 100; i++) { if (await evalIn(controller, expression)) return; await delay(50); } assert.fail(`Renderer condition did not become true: ${expression}`); }
    let page = await window();
    if (app === 'unfamiliar') {
      // Use a real document with the same synchronous/JSON boundary as the Mac host.
      const mods = new NativeMods({ mods: {}, history: {} }, async () => {}, () => assert.fail('native fallback'));
      const bridge = new MacBrowser(async input => input.script
        ? JSON.parse(await evalIn(page.controller, input.script))
        : { origin: new URL(url).origin }, mods);
      const target = await bridge.resolve('mac:com.google.Chrome', child.pid);
      const outline = JSON.parse((await bridge.invoke(target, 'get_page', {})).content).outline;
      assert.match(outline, /sidebar/);
      assert.doesNotMatch(outline, /editor|Keep this document/);
      const heading = async () => JSON.parse((await bridge.invoke(target, 'query_page', { selector: 'h1' })).content).elements[0].fontSize;
      const original = await heading();
      await bridge.invoke(target, 'save_mod', { name: 'Larger headings', css: 'h1 { font-size: 46px !important }' });
      assert.equal(await heading(), '46px');
      await bridge.invoke(target, 'undo', {});
      assert.equal(await heading(), original);
    }
    await evalIn(page.controller, 'globalThis.originalEditor=document.querySelector("#editor")');
    const engineApp = app === 'unfamiliar' ? 'mac:dev.unfamiliar.Editor' : app;
    const binding = { pid: child.pid, port, path: '/Applications/Unfamiliar.app' };
    const connect = () => new AppEndpoint(engineApp, binding, runtime, { verify: async pid => pid === child.pid && child.exitCode === null });
    endpoint = connect();
    const state = { mods: {}, history: {} }; const store = path.join(dir, 'mods.json');
    let mods = new NativeMods(state, async () => fs.writeFile(store, JSON.stringify(state)), (_, name, input) => endpoint.invoke(name, input));
    await mods.change(app + ':installed', 'save_mod', { name: 'Top navigation', css: 'body{font-size:23px !important} #sidebar{display:none !important}', js: 'const nav=document.createElement("nav");nav.id="new-nav";const button=document.querySelector("#page");const parent=button.parentNode;nav.append(button);document.body.prepend(nav);onCleanup(()=>{parent.append(button);nav.remove()});' });
    assert.equal(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    assert.equal(await evalIn(page.controller, 'document.querySelector("#editor")===globalThis.originalEditor'), true);
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#new-nav #page")'), true);
    assert.equal(await evalIn(page.controller, 'typeof globalThis.BeeDazzleHarness'), 'undefined', 'isolated from app JS');
    const read = await endpoint.invoke('query_page', { selector: '#editor' }); assert(!read.content.includes('Keep this document.'));
    const windows = JSON.parse((await endpoint.invoke('list_windows', {})).content); assert.equal(windows.length, 1);
    const window_id = windows[0].id;
    await evalIn(page.controller, 'globalThis.appFeature={counter:10}');
    assert.equal(JSON.parse((await endpoint.invoke('run_js', { code: 'return typeof globalThis.appFeature;', window_id })).content).result, 'undefined');
    await mods.change(app + ':installed', 'save_mod', { name: 'Custom interactive feature', world: 'main', js: 'globalThis.appFeature ||= {counter:0}; const button=document.createElement("button");button.id="feature";const show=()=>button.textContent="Clicks: "+storage.get("clicks",0);show();const click=()=>{globalThis.appFeature.counter++;storage.set("clicks",storage.get("clicks",0)+1);show()};button.addEventListener("click",click);document.body.prepend(button);onCleanup(()=>{button.removeEventListener("click",click);button.remove()});' });
    await endpoint.invoke('act', { operation: 'click', selector: '#feature', window_id });
    assert.equal(JSON.parse((await endpoint.invoke('run_js', { world: 'main', code: 'return globalThis.appFeature.counter;', window_id })).content).result, 11);
    assert.equal(await evalIn(page.controller, 'document.querySelector("#feature").textContent'), 'Clicks: 1');
    await endpoint.invoke('act', { operation: 'type', selector: '#editor', text: ' Local fixture text.', window_id });
    assert((await evalIn(page.controller, 'document.querySelector("#editor").textContent')).includes('Local fixture text.'));
    await endpoint.invoke('act', { operation: 'press', key: 'Escape', window_id });
    const shot = await endpoint.invoke('screenshot_app', { window_id });
    assert.equal(shot.content[0].mimeType, 'image/png'); assert.equal(Buffer.from(shot.content[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
    if (app === 'unfamiliar') {
      let version = '1'; const mappingState = { macApps: { [engineApp]: { enabled: true } }, installed: { [engineApp]: { enabled: true, binding } } };
      const host = async () => ({ bundleID: engineApp.slice(4), runtime: 'electron', version, build: version, path: binding.path, pid: child.pid, accessibility: false });
      const engine = new SharedEngines({ state: mappingState, persist: async () => {}, host, installed: { info: { [engineApp]: { status: 'ready' } }, invoke: (_, name, args) => endpoint.invoke(name, args) }, mods, macApps: new MacApps({ state: mappingState, persist: async () => {}, host }) });
      const mapping = { schema: 1, bindings: [{ key: 'open_page', engine: 'dom', operation: 'click', locator: { selector: '#page' } }, { key: 'page_title', engine: 'dom', operation: 'read', locator: { selector: 'h1' } }] };
      await evalIn(page.controller, 'globalThis.mappedClicks=0;document.querySelector("#page").addEventListener("click",()=>mappedClicks++);');
      assert(!(await engine.invoke('save_mapping', { app: engineApp, version: 0, mapping: JSON.stringify(mapping) })).isError);
      assert.equal(await evalIn(page.controller, 'mappedClicks'), 0, 'validation must not click');
      assert.equal(JSON.parse((await engine.invoke('read_mapping', { app: engineApp, key: 'page_title' })).content).text, 'My page');
      await engine.invoke('run_mapping', { app: engineApp, key: 'open_page' }); assert.equal(await evalIn(page.controller, 'mappedClicks'), 1);
      await evalIn(page.controller, 'document.body.append(document.querySelector("#page").cloneNode(true));');
      await assert.rejects(engine.invoke('run_mapping', { app: engineApp, key: 'open_page' }), /exactly one/);
      await evalIn(page.controller, 'document.querySelectorAll("#page")[1].remove();');
      version = '2'; await assert.rejects(engine.invoke('run_mapping', { app: engineApp, key: 'open_page' }), /updated/);
      assert(!(await engine.invoke('verify_mapping', { app: engineApp })).isError);
      await engine.invoke('run_mapping', { app: engineApp, key: 'open_page' }); assert.equal(await evalIn(page.controller, 'mappedClicks'), 2);
    }
    await page.controller.send('Page.reload');
    await waitFor(page.controller, '!!document.querySelector("#new-nav #page") && !!document.querySelector("#feature")');
    assert.equal(await evalIn(page.controller, 'document.querySelector("#feature").textContent'), 'Clicks: 1');
    assert.equal(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    await endpoint.close();
    await browser.send('Target.closeTarget', { targetId: page.targetId }); page = await window();
    const loaded = JSON.parse(await fs.readFile(store, 'utf8')); endpoint = connect();
    mods = new NativeMods(loaded, async () => {}, (_, name, input) => endpoint.invoke(name, input));
    await endpoint.sync(mods.list(app + ':installed'));
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#new-nav #page")'), true);
    await mods.undo(app + ':installed');
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#feature")'), false);
    await mods.undo(app + ':installed');
    assert.equal(await evalIn(page.controller, '!!document.querySelector("#sidebar #page") && !document.querySelector("#new-nav")'), true);
    assert.notEqual(await evalIn(page.controller, 'getComputedStyle(document.body).fontSize'), '23px');
    if (app === 'discord') {
      const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4f8viPwAH/gMRC61SqwAAAABJRU5ErkJggg==';
      const applied = await mods.saveImage(app + ':installed', { name: 'Uploaded image', css: `body{background-image:url("${IMAGE_MARKER}") !important}` }, { name: 'pixel.png', mime: 'image/png', data });
      assert(!applied.content.includes(data), 'image bytes never enter the agent result');
      assert((await evalIn(page.controller, 'getComputedStyle(document.body).backgroundImage')).includes(data));
      await evalIn(page.controller, `globalThis.imageDecoded=false;const img=new Image();img.onload=()=>globalThis.imageDecoded=img.naturalWidth===1;img.src=${JSON.stringify('data:image/png;base64,' + data)};`);
      await waitFor(page.controller, 'imageDecoded');
      await page.controller.send('Page.reload'); await waitFor(page.controller, 'getComputedStyle(document.body).backgroundImage.startsWith(\'url("data:image/png\')');
      const imageStore = JSON.parse(JSON.stringify(mods.state));
      await endpoint.close(); endpoint = connect();
      mods = new NativeMods(imageStore, async () => {}, (_, name, input) => endpoint.invoke(name, input));
      await mods.reapply(app + ':installed');
      assert((await evalIn(page.controller, 'getComputedStyle(document.body).backgroundImage')).includes(data));
      await mods.undo(app + ':installed'); assert.equal(await evalIn(page.controller, 'getComputedStyle(document.body).backgroundImage'), 'none');
    }
    await page.controller.send('Page.navigate', { url: 'https://example.test/foreign' });
    await waitFor(page.controller, 'location.hostname==="example.test" && !!document.querySelector("#editor")');
    await assert.rejects(endpoint.invoke('get_page', {}), /workspace|selected app|signing in/);
    if (app === 'notion') {
      // The same panel shell/runtime shipped to WKWebView, exercised with the
      // native message bridge stubbed. Native AppKit/AX still need Mac testing.
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const panel = await CDP.connect(targets.find(t => t.id === targetId).webSocketDebuggerUrl); controllers.push(panel);
      await panel.send('Page.enable');
      const shell = await fs.readFile(new URL('../desktop/web/panel-shell.html', import.meta.url), 'utf8');
      const bootstrap = await fs.readFile(new URL('../desktop/panel-runtime.js', import.meta.url), 'utf8');
      const { frameTree } = await panel.send('Page.getFrameTree');
      await panel.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: shell });
      await evalIn(panel, `globalThis.saved={};globalThis.webkit={messageHandlers:{beedazzlePanel:{postMessage:async ({operation,key,value})=>{if(operation==='storage_get')return {found:key in saved,value:saved[key]};saved[key]=value;return {ok:true};}}}};`);
      const run = async source => {
        const result = await panel.send('Runtime.evaluate', { expression: `(async()=>{${source}\n})()`, awaitPromise: true, returnByValue: true });
        assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result?.value;
      };
      const mount = () => run(`const html=${JSON.stringify(SAMPLE_PANEL.html)},css=${JSON.stringify(SAMPLE_PANEL.css)};${bootstrap}\n${SAMPLE_PANEL.js}`);
      await mount(); assert.equal(await evalIn(panel, 'document.querySelector("#note").value'), '');
      await evalIn(panel, 'document.querySelector("#note").value="A note that survives reopening"');
      const point = await evalIn(panel, '(()=>{const r=document.querySelector("#save").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
      await panel.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await panel.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
      await waitFor(panel, 'document.querySelector("#status").textContent.includes("Saved")');
      assert.equal(await evalIn(panel, 'saved.note'), 'A note that survives reopening');
      await mount(); assert.equal(await evalIn(panel, 'document.querySelector("#note").value'), 'A note that survives reopening');
      assert.equal(await evalIn(panel, 'getComputedStyle(document.querySelector("#save")).backgroundColor'), 'rgb(255, 218, 56)');
      assert.equal(await run('try{await fetch("https://example.test/blocked");return false}catch{return true}'), true, 'panels cannot send network requests');
      await run('const s=document.createElement("script");s.textContent="globalThis.inlineRan=true";document.body.append(s);');
      assert.equal(await evalIn(panel, 'globalThis.inlineRan===true'), false);
      assert.deepEqual(await evalIn(panel, '__beeErrors'), []);
    }
  } finally {
    await endpoint?.close().catch(() => {});
    for (const controller of controllers) controller.close();
    if (browser) { await browser.send('Browser.close').catch(() => {}); browser.close(); }
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(resolve, 3000).unref(); } });
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
