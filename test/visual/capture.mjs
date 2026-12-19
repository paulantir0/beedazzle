// Takes the README's and the store listing's screenshots with headless Chrome over the DevTools protocol, at 2x.
//   node test/visual/capture.mjs [web-url] [window-url]
// Serves the repo itself for the extension pages. The website needs its mock dev server (npm --prefix web
// run dev:mock, default http://127.0.0.1:5197) and the app's window its demo (npm run dev:window, default
// http://127.0.0.1:8797/start). Output: docs/screenshots/*.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'docs/screenshots');
const WEB = process.argv[2] || 'http://127.0.0.1:5197';
const WINDOW = process.argv[3] || 'http://127.0.0.1:8797/start';
fs.mkdirSync(outDir, { recursive: true });

// A static server for the repo (the extension pages import ../../extension/*).
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const files = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => files.listen(0, '127.0.0.1', r));
const FILES = `http://127.0.0.1:${files.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-capture-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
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

async function shot(name, url, { width = 1280, height = 760, scheme = 'light', wait = 1200, before } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  events.length = 0;
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !events.includes('Page.loadEventFired'); i++) await sleep(50);
  await sleep(wait);
  if (before) await before();
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
  console.log(`saved docs/screenshots/${name}.png`);
}

const type = async (text) => send('Input.insertText', { text });
const enter = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};

try {
  await shot('menu', `${FILES}/test/visual/palette.html`, {
    before: async () => {
      await type('make the headlines use the same font as the body');
      await enter();
      await sleep(1500);
    },
  });
  const up = (url) => fetch(url).then((r) => r.ok).catch(() => false);
  if (await up(WINDOW)) await shot('window', WINDOW, { width: 1280, height: 800, wait: 2500 });
  else console.log(`skipped the app's window: nothing at ${WINDOW} (start npm run dev:window)`);
  const web = await up(WEB);
  if (web) {
    await shot('landing', WEB, { width: 1440, height: 900, wait: 2500 });
    // The store's pictures (store/art.html).
    await shot('setup', `${WEB}/dashboard/setup?fresh`);
    for (const view of ['sites', 'activity']) await shot(view, `${WEB}/dashboard/${view}`);
  } else {
    console.log(`skipped the website: nothing at ${WEB} (start npm --prefix web run dev:mock)`);
  }
} finally {
  ws.close();
  const exited = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await exited;
  files.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
