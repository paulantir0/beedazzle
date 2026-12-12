#!/usr/bin/env node
// Screenshots of the extension for the store images, from the demo harnesses in test/visual: the
// Ctrl+Shift+K menu over a demo page with a question answered, and the side panel in light and dark.
// Headless Chrome over the DevTools protocol at 2x, into store/shots/. store/render.sh runs it first;
// the dashboard shots (setup, sites, activity) come from docs/screenshots (test/visual/capture.mjs).
//   node store/capture.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'store/shots');
fs.mkdirSync(outDir, { recursive: true });

// A static server for the repo: the harnesses import ../../extension/*.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const files = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => files.listen(0, '127.0.0.1', r));
const FILES = `http://127.0.0.1:${files.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-store-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-lcd-text', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
let port;
for (let i = 0; i < 100 && !port; i++) {
  await new Promise((r) => setTimeout(r, 100));
  try {
    port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  } catch {}
}
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const waiting = new Map();
const events = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) {
    const { resolve, reject } = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  } else if (m.method) events.push(m.method);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable');

async function shot(name, url, { width, height, scheme = 'light', before } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  events.length = 0;
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !events.includes('Page.loadEventFired'); i++) await sleep(50);
  await sleep(1200);
  if (before) await before();
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
  console.log(path.join(outDir, `${name}.png`));
}

try {
  await shot('menu', `${FILES}/test/visual/palette.html`, {
    width: 1280,
    height: 760,
    before: async () => {
      await send('Input.insertText', { text: 'make the headlines use the same font as the body' });
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(1500);
      // Blur the ask field so a blinking caret doesn't land in the picture. The menu's shadow root is
      // closed, so reach the field through the DevTools DOM.
      const { root: doc } = await send('DOM.getDocument', { depth: -1, pierce: true });
      const find = (n) => (n.nodeName === 'INPUT' ? n : [...(n.children ?? []), ...(n.shadowRoots ?? [])].map(find).find(Boolean));
      const field = find(doc);
      if (field) {
        const { object } = await send('DOM.resolveNode', { backendNodeId: field.backendNodeId });
        await send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function () { this.blur(); }' });
      }
    },
  });
  // The side panel as people see it (extension/quickpanel.*): a site's chat with the app connected.
  await shot('panel', `${FILES}/test/visual/quickpanel.html?state=connected`, { width: 400, height: 720 });
  await shot('panel-dark', `${FILES}/test/visual/quickpanel.html?state=connected`, { width: 400, height: 720, scheme: 'dark' });
} finally {
  ws.close();
  const exited = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await exited;
  files.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
