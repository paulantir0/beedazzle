// Optional integration checks for the real desktop wrapper and MV3 user-script world.
// All Spotify pages, cover art and input events are offline synthetic fixtures.
// Run this in an empty temporary Playwright profile, never the personal browser.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { roomAsset } from '../scripts/build-record-room.mjs';
import { localFeatured, recordRoomBytes } from '../desktop/featured-files.mjs';
import { toUserScripts } from '../extension/shared.js';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const dir = resolve(import.meta.dirname, '..');
const web = process.argv.includes('--extension');
const out = process.env.ROOM_PROOF;
const host = web ? 'open.spotify.com' : 'xpui.app.spotify.com';
const mod = { id: 'room-qa', ...localFeatured('needle'), enabled: true, featuredKey: 'needle' };
const extension = resolve(process.env.ROOM_EXTENSION || join(dir, 'extension'));
const stock = !!process.env.ROOM_STOCK;
const corruptFirst = process.env.ROOM_CORRUPT === '1';
// Opt in to a single immutable public set while retaining the offline Spotify fixture.
const liveAsset = process.env.ROOM_LIVE_SCENE === '1';
if (liveAsset) assert.ok(stock && !corruptFirst);
const scene = roomAsset();
const assetURL = 'https://beedazzle.app/' + scene.path;
const sceneFile = join(dir, 'web/dist', scene.path);
const send =
  stock && web ? (await import(pathToFileURL(join(extension, 'shared.js')))).toUserScripts : toUserScripts;
if (stock) delete mod.featuredKey;
let downloaded = 0;
const args = [
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-background-networking',
  '--disable-dev-shm-usage',
  '--enable-gpu',
  '--no-first-run',
];
const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: web ? 'chromium' : process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  offline: !liveAsset,
  viewport: { width: 1470, height: 825 },
  deviceScaleFactor: 1,
  args: web ? [...args, '--disable-extensions-except=' + extension, '--load-extension=' + extension] : args,
});
const shot = async (name) => {
  if (!out) return;
  await mkdir(out, { recursive: true });
  await page.screenshot({
    path: join(out, (web ? 'web' : 'desktop') + '-' + name + '.jpg'),
    quality: 91,
    timeout: 18000,
  });
};
const entry = 'https://' + host + '/collection/tracks';
const errors = [],
  external = [];
let largeRequests = 0;
const names = ['Paper Lantern', "it isn't raining", 'Night Bus', 'Honey Hour', 'ORBIT', 'My Kite My Map'];
const artists = ['Ada Vale', 'Mira Sol', 'Jun-Po', 'The Larks', 'Theo Marsh', 'OSKAR'];
const records = Array.from({ length: process.env.ROOM_LARGE ? 771 : 128 }, (_, i) => ({
  i,
  title: names[i] || 'Track ' + String(i + 1).padStart(3, '0'),
  artist: artists[i] || 'Artist ' + (15 - (i % 16)),
  album: i < 6 ? 'Single ' + i : 'Volume ' + ((i - 6) % 41),
  date: 'Dec ' + (1 + (i % 16)) + ', 2026',
  art: 'https://i.scdn.co/image/ab67616d00004851' + String(i + 1).padStart(24, '0'),
}));
function fixture(records, web) {
  const qs = (s) => document.querySelector(s);
  const grid = qs('[role=grid]');
  const title = qs(web ? '[data-testid=context-item-link]' : '[data-testid=context-item-info-title]');
  const artist = qs(web ? '[data-testid=now-playing-widget-v2-byline] a' : '[data-testid=context-item-info-subtitles]');
  const transport = qs('[data-testid=control-button-playpause]');
  window.setNativeSong = (t) => {
    // Spotify can reuse both links while only changing their text nodes.
    title.firstChild.nodeValue = t.title;
    artist.firstChild.nodeValue = t.artist;
    transport.ariaLabel = 'Pause';
  };
  function fill(indie) {
    const set = indie ? records.filter((t) => t.i % 4 === 0) : records;
    grid.ariaRowCount = String(set.length + 1);
    grid.replaceChildren();
    for (const [i, t] of set.entries()) {
      const el = document.createElement('div');
      el.setAttribute('role', 'row');
      el.setAttribute('aria-rowindex', i + 2);
      const title = '<div data-encore-id="text" dir="auto">' + t.title + '</div>';
      el.innerHTML =
        '<div data-testid="tracklist-row">' +
        '<div aria-colindex="1"><button aria-label="Play">▶</button></div>' +
        '<div aria-colindex="2"><img width="40" height="40" src="' +
        t.art +
        '"><div>' +
        (web ? '<a href="/track/code' + t.i + '">' + title + '</a>' : title) +
        '<a href="/artist/alpha">' +
        t.artist +
        '</a></div></div>' +
        '<div aria-colindex="3"><a href="/album/' +
        t.album.replaceAll(' ', '') +
        '">' +
        t.album +
        '</a></div>' +
        '<div aria-colindex="4"><span data-encore-id="text">' +
        t.date +
        '</span></div>' +
        '<div aria-colindex="5"><div data-encore-id="text">3:' +
        String(t.i % 60).padStart(2, '0') +
        '</div></div></div>';
      const b = el.querySelector('button');
      b.addEventListener('click', () => {
        document.body.dataset.played = t.title;
        document.body.dataset.plays = String(Number(document.body.dataset.plays || 0) + 1);
        if (!document.body.dataset.delay) window.setNativeSong(t);
      });
      grid.append(el);
    }
  }
  fill(false);
  const chip = qs('[data-encore-id=chip]');
  chip.onclick = () => {
    chip.ariaChecked = String(chip.ariaChecked !== 'true');
    fill(chip.ariaChecked === 'true');
  };
  for (const b of document.querySelectorAll('[data-testid=now-playing-bar] button')) {
    b.onclick = () => {
      document.body.dataset.transport = b.dataset.testid;
      if (b === transport) transport.ariaLabel = transport.ariaLabel === 'Pause' ? 'Play' : 'Pause';
    };
  }
}
const body =
  '<meta charset="utf-8"><style>body{font:14px system-ui;background:#050505;color:white;margin:0}header,[data-testid=now-playing-bar]{height:62px;display:flex;gap:24px;align-items:center;justify-content:center}main{height:calc(100vh - 152px);overflow:auto}[data-testid=now-playing-bar]{height:90px}a{color:inherit}h1{margin:14px}[data-testid=tracklist-row],[aria-colindex="2"]{display:flex;align-items:center;gap:16px;height:54px}button{color:white;background:#222;border:none;padding:6px}</style>' +
  '<header data-testid="global-nav-bar">Spotify  ·  Your Library</header><main><h1>Liked Songs</h1>' +
  '<div data-testid="action-bar-row" style="display:flex;width:820px"></div>' +
  '<div role="listbox" aria-label="Liked Songs Filter Tags"><button data-encore-id="chip" role="checkbox" aria-checked="false">Indie</button></div>' +
  '<div role="grid" aria-label="Liked Songs" data-testid="track-list"></div></main>' +
  (web
    ? '<aside data-testid="now-playing-bar"><div data-testid="now-playing-widget-v2"><a data-testid="context-item-link" href="/album/Single4">ORBIT</a><div data-testid="now-playing-widget-v2-byline"><a href="/artist/alpha">Theo Marsh</a></div></div>'
    : '<footer data-testid="now-playing-bar"><div data-testid="now-playing-widget"><span data-testid="context-item-info-title">ORBIT</span> · <span data-testid="context-item-info-subtitles">Theo Marsh</span></div>') +
  '<button data-testid="control-button-skip-back">Previous</button><button data-testid="control-button-playpause" aria-label="Play">Play</button><button data-testid="control-button-skip-forward">Next</button>' +
  '<div data-testid="playback-position">1:34</div><div data-testid="playback-progressbar"><input type="range" max="180000" step="5000" value="94000"></div><div data-testid="playback-duration">3:00</div>' +
  '<div data-testid="volume-bar"><input type="range" min="0" max="1" step=".1" value=".7"></div>' + (web ? '</aside>' : '</footer>');
const page = await context.newPage();
page.setDefaultTimeout(9500);
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
page.on('console', (m) => {
  if (m.text().includes('[Record room]')) console.error(m.text().slice(0, 200));
});
await context.route(/^https?:/, async (r) => {
  const u = r.request().url();
  if (stock && u === assetURL) {
    downloaded++;
    assert.ok(!r.request().headers().cookie && !r.request().headers().referer);
    if (liveAsset) return r.continue();
    const bytes = await readFile(sceneFile);
    if (corruptFirst && downloaded === 1) bytes[bytes.length - 2] ^= 1;
    return r.fulfill({
      body: bytes,
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    });
  }
  if (u === entry) return r.fulfill({ body, contentType: 'text/html' });
  if (u.startsWith('https://i.scdn.co/image/')) {
    const i = Number(u.slice(-4)),
      large = u.includes('0000b273');
    if (large) largeRequests++;
    const size = large ? 640 : 64;
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 640 640"><rect fill="hsl(' +
      ((i * 113) % 360) +
      ',32%,36%)" width="640" height="640"/><circle cx="170" cy="370" r="260" fill="hsl(' +
      ((i * 76) % 360) +
      ',46%,65%)"/><text x="42" y="532" font-family="Georgia" font-style="italic" font-size="187" fill="#fff">' +
      i +
      '</text></svg>';
    return r.fulfill({ body: svg, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' } });
  }
  // The extension's separate setup page probes the local companion by design.
  // The test blocks that probe, and every other unmocked request.
  if (web && new URL(u).origin === 'http://127.0.0.1:8798') {
    let own = false;
    try {
      own = !!r.request().serviceWorker() || r.request().frame().url().startsWith('chrome-extension:');
    } catch {}
    if (own) return r.abort();
  }
  external.push(new URL(u).host);
  return r.abort();
});
const room = page.locator('#bd-vinyl');
const canvas = room.locator('canvas');
const shape = () => canvas.boundingBox();
const mode = async (m) => {
  await page.locator('#bd-vinyl[data-mode="' + m + '"][data-ready=yes]').waitFor();
};
const idx = async () => Number(await canvas.getAttribute('data-record'));
const btn = (name) => room.locator('button[aria-label="' + name + '"]').first();
const press = (key) => page.keyboard.press(key);
const frame = () =>
  page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
const settle = (ms) => page.waitForTimeout(ms);
const q = (sel) => room.locator(sel);
const apply = (mods) => page.evaluate((mods) => globalThis.BeeDazzleHarness.invoke('apply_mods', { mods }), mods);
const events = () => page.evaluate(() => ({ ...document.body.dataset }));
let worker;
try {
  if (web) {
    worker =
      context.serviceWorkers().find((w) => w.url().endsWith('/background.js')) ||
      (await context.waitForEvent('serviceworker', { timeout: 8000 }));
    const id = new URL(worker.url()).hostname;
    const enabled = async () =>
      worker.evaluate(async () => {
        try {
          await chrome.userScripts.getScripts();
          return true;
        } catch {
          return false;
        }
      });
    if (!(await enabled())) {
      // Exercise the optional permission only in the disposable local test profile.
      const setup = await context.newPage();
      await setup.goto('chrome://extensions/?id=' + id);
      await setup.locator('#allow-user-scripts cr-toggle').click();
      await setup.close();
    }
    assert.ok(await enabled());
    await worker.evaluate(
      async ({ mod, scripts }) => {
        await chrome.storage.local.set({ mods: { [mod.id]: mod } });
        await chrome.userScripts.configureWorld({ messaging: true });
        await chrome.userScripts.unregister();
        await chrome.userScripts.register(scripts);
      },
      { mod, scripts: send(mod) },
    );
  }
  await page.bringToFront();
  await page.goto(entry, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ([items, linked]) => {
      window.prepare = [items, linked];
    },
    [records, web],
  );
  await page.evaluate('(' + fixture.toString() + ')(...window.prepare)');
  if (!web) {
    await page.addScriptTag({ path: join(process.env.ROOM_STOCK || dir, 'desktop/runtime.js') });
    if (!stock) await page.evaluate((pack) => (globalThis.__bdRecordRoomSet = pack), recordRoomBytes());
    const response = await apply([mod]);
    assert.ok(!response.isError);
  }
  await page.bringToFront();
  const toggle = page.locator('#bd-crates-toggle');
  await toggle.waitFor();
  if (process.env.ROOM_EDGES) await page.evaluate(() => {
    const rows = document.querySelectorAll('[role=row]');
    const clone = rows[126].cloneNode(true);
    clone.setAttribute('aria-rowindex', '129');
    rows[127].replaceWith(clone);
  });
  await toggle.click();
  await mode('walk');
  assert.equal(await q('input[type=file]').count(), 0);
  assert.equal(downloaded, stock ? (corruptFirst ? 2 : 1) : 0);
  await frame();
  console.log(
    'Renderer:',
    await canvas.evaluate((el) => {
      const gl = el.getContext('webgl2');
      const e = gl.getExtension('WEBGL_debug_renderer_info');
      return e && gl.getParameter(e.UNMASKED_RENDERER_WEBGL);
    }),
  );
  console.log(host, stock ? 'stock 3D ready' : 'packaged 3D ready');
  if (process.env.ROOM_LARGE) {
    const native = t => page.evaluate(t=>window.setNativeSong(t),t);
    await btn('Tracks').click();
    await q('.v-queue [data-pos="643"]').click();
    await mode('browse');
    await btn('Pick up').click();
    await mode('inspect');
    await settle(1150);
    await room.evaluate(r=>{
      window.roomProbe = {frames:[],changed:0};
      const el=r.querySelector('.v-queue');
      const observer=new MutationObserver(ms=>{ for (const m of ms)window.roomProbe.changed+=m.addedNodes.length });
      observer.observe(el,{subtree:true,childList:true});
      const st=performance.now();
      (function observe(t){
        if(r.dataset.mode==='deck'){window.roomProbe.end=t-st;observer.disconnect();return}
        window.roomProbe.frames.push(t-st);
        requestAnimationFrame(observe);
      })(st);
    });
    await q('.v-hint .v-play').click();
    await mode('deck');
    await frame();
    const result=await page.evaluate(()=>window.roomProbe);
    const gaps=result.frames.slice(1).map((n,i)=>n-result.frames[i]);
    const since=await q('.v-hint .v-tag strong').textContent();
    assert.equal(since,records[643].title);
    assert.ok(result.changed <= 6, 'a playback change must preserve existing list nodes');
    console.log('771 rows. Added nodes',result.changed,'frames',result.frames.length,'elapsed',Math.round(result.end),'ms, worst gap',Math.round(Math.max(...gaps)));
    await native(records[92]);
    await q('.v-hint .v-tag strong').filter({hasText:records[92].title}).waitFor();
    await btn('Exit 3D').click();
    await room.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    await context.close();
    process.exit(0);
  }
  if (process.env.ROOM_EDGES) {
    const sorts = q('.v-sort select').first();
    const tag = q('.v-hint .v-tag strong');
    const native = async (track) => page.evaluate((t) => window.setNativeSong(t), track);
    await btn('Tracks').click();
    assert.equal(await q('.v-queue [data-pos]').count(), 128, 'repeated IDs occupy distinct playlist positions');
    await q('.v-queue [data-pos="2"]').click();
    await mode('browse');
    await btn('Pick up').click();
    await mode('inspect');
    await sorts.selectOption('title');
    await mode('inspect');
    assert.equal(await tag.textContent(), 'Night Bus');
    await btn('View turntable').click();
    await mode('deck');
    await sorts.selectOption('artist');
    await frame();
    assert.equal(await tag.textContent(), 'Night Bus');
    assert.equal((await events()).played, undefined);
    await page.evaluate(() => { document.body.dataset.delay = '1'; });
    await q('.v-transport .v-motor').click();
    await settle(90);
    await q('.v-transport .v-motor').click();
    assert.equal((await events()).played, 'Night Bus');
    assert.equal((await events()).plays, '1');
    await native(records[2]);
    await q('.v-transport .v-motor[aria-label="Pause"]').waitFor();
    await native({title:'Outside the library',artist:'Guest'});
    await q('.v-hint .v-tag strong').filter({hasText:'Outside the library'}).waitFor();
    assert.equal(await q('.v-transport .v-motor').getAttribute('aria-label'), 'Pause');
    await native(records[1]);
    await tag.filter({hasText:records[1].title}).waitFor();
    await btn('Walk away').click();
    await mode('walk');
    await btn('Exit 3D').click();
    await room.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('Repeated playlist positions, held and cued sorts, delayed double Play, outside tracks and exit passed');
    await context.close();
    process.exit(0);
  }
  if (process.env.ROOM_BRIEF) {
    await shot('verified');
    await btn('Free look').click();
    await press('v');
    await btn('Exit 3D').click();
    await room.waitFor({ state: 'detached' });
    await toggle.click();
    await mode('walk');
    if (stock) assert.equal(downloaded, corruptFirst ? 2 : 1);
    assert.equal(await q('input[type=file]').count(), 0);
    await press('l');
    await room.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('Opened twice and cleaned up. Asset fetches:', downloaded);
    await context.close();
    process.exit(0);
  }
  await shot('walk');
  assert.equal(await idx(), 4);
  assert.equal(await room.locator('.v-sort select').last().locator('option').count(), 2);
  assert.ok(largeRequests > 0);
  assert.equal((await events()).played, undefined);
  const r = await shape();
  const xy = (x, y) => [r.x + x * r.width, r.y + y * r.height];
  // Use the physical stereo sign as a fixed point in the room. When the camera
  // turns right and down, the sign must move left and up in the viewport.
  const stereoSign = async (x, y) => {
    await page.mouse.move(...xy(x, y));
    await settle(170);
    assert.equal(await q('.v-preview:not([hidden])').getAttribute('data-bin'), 'stereo');
  };
  // Free look uses the same hands-off delta in a locked or embedded client.
  // Reference the physical sign again, with no drag and no playback.
  await btn('Free look').click();
  assert.equal(await btn('Free look').getAttribute('aria-pressed'), 'true');
  await settle(180);
  const locked = await canvas.evaluate((el) => document.pointerLockElement === el);
  const shift = [
    Math.round((0.057 * Math.min(2.55, (1.65 * r.width) / r.height) * r.height) / 1.85),
    Math.round((0.066 * 1.65 * r.height) / 1.85),
  ];
  await canvas.evaluate(
    (c, [movementX, movementY]) =>
      c.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY, bubbles: true })),
    shift,
  );
  await settle(400);
  await shot('free-look');
  await press('v');
  assert.equal(await btn('Free look').getAttribute('aria-pressed'), 'false');
  await settle(120);
  assert.equal(await page.evaluate(() => !!document.pointerLockElement), false);
  await stereoSign(0.632, 0.314);
  await press('v');
  await press('Escape');
  await settle(200);
  assert.equal(await btn('Free look').getAttribute('aria-pressed'), 'false');
  await mode('walk');
  await btn('3D').click();
  await settle(730);
  console.log('Free look, mouse direction and escape release passed. Pointer lock:', locked);
  await stereoSign(0.742, 0.447);
  await page.mouse.move(...xy(0.51, 0.48));
  await page.mouse.down();
  await page.mouse.move(...xy(0.567, 0.546), { steps: 10 });
  await page.mouse.up();
  await settle(315);
  await stereoSign(0.632, 0.314);
  await page.mouse.click(...xy(0.632, 0.314));
  await mode('deck');
  await settle(1480);
  assert.equal((await events()).played, undefined);
  await q('.v-transport [aria-label="Seek"]').waitFor();
  await btn('Walk away').click();
  await mode('walk');
  await btn('3D').click();
  await settle(1430);
  console.log('Drag right and down, stereo ray and silent cue passed');
  await page.mouse.move(...xy(0.22, 0.668));
  await settle(260);
  await q('.v-preview:not([hidden])').waitFor();
  const a = Number(await q('.v-preview').getAttribute('data-bin'));
  assert.ok(a < 32);
  await shot('highlight');
  await page.evaluate(() => {
    window.bench = { t: [performance.now()] };
    const tick = (t) => {
      if (window.bench?.t?.length < 110) {
        window.bench.t.push(t);
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.wheel(0, 95);
  await settle(820);
  const b = Number(await q('.v-preview').getAttribute('data-bin'));
  assert.equal(b, (a + 1) % 32);
  await shot('in-bin');
  console.log(
    'Motion test',
    await page.evaluate(() => ({
      frames: window.bench.t.length,
      ms: Math.round(window.bench.t.at(-1) - window.bench.t[0]),
      hidden: document.hidden,
      focused: document.hasFocus(),
    })),
  );
  const choice = Number(await q('.v-preview').getAttribute('data-pos'));
  await q('.v-preview button.v-play').click();
  assert.equal((await events()).played, records[choice].title);
  await mode('transfer');
  assert.equal(await idx(),choice);
  await mode('deck');
  await btn('Back to records').click();
  await mode('browse');
  assert.equal(await idx(), choice);
  await shot('browse');
  await btn('Next bin').click();
  await settle(600);
  assert.equal(Number(await room.getAttribute('data-bin')), (b + 1) % 64);
  const old = await idx();
  await btn('Next record').click();
  await settle(510);
  assert.equal(await idx(), (old + 1) % 128);
  await btn('Pick up').click();
  await mode('inspect');
  await settle(1260);
  await shot('lift');
  // The act of picking up a sleeve is silent. Only Play starts the transfer.
  assert.equal((await events()).played, records[choice].title);
  const plays = Number((await events()).plays);
  const startCue = Date.now();
  await q('.v-hint .v-play').click();
  await mode('transfer');
  assert.equal((await events()).played, records[(old + 1) % 128].title);
  const landing = (old + (out ? 1 : 2)) % records.length;
  if (!out) await page.evaluate((t) => window.setNativeSong(t), records[landing]);
  if(out) for(const ms of [450,710,840,1170,1390]) {
    await settle(Math.max(1,startCue+ms-Date.now()));
    await shot('drop-'+ms);
  }
  await mode('deck');
  await settle(240);
  await shot('stereo');
  assert.equal(await idx(), landing);
  assert.equal(await q('.v-hint .v-tag strong').textContent(), records[landing].title);
  assert.equal(await q('.v-transport .v-motor').getAttribute('aria-label'),'Pause');
  await q('.v-transport .v-motor').click();
  await settle(380);
  assert.equal((await events()).transport,'control-button-playpause');
  assert.equal(await q('.v-transport .v-motor').getAttribute('aria-label'), 'Play');
  await q('.v-transport .v-motor').click();
  await q('.v-transport .v-motor[aria-label="Pause"]').waitFor();
  assert.equal(Number((await events()).plays), plays + 1);
  assert.equal((await events()).played, records[(old + 1) % 128].title);
  await q('.v-transport [aria-label="Next track"]').click();
  assert.equal((await events()).transport, 'control-button-skip-forward');
  await btn('Walk away').click();
  await mode('walk');
  await settle(1050);
  await btn('3D').click();
  await settle(760);
  await page.mouse.move(...xy(0.5, 0.52));
  await page.mouse.down();
  await page.mouse.move(...xy(0.67, 0.62), { steps: 10 });
  await page.mouse.up();
  await settle(300);
  await shot('look-right');
  await page.keyboard.down('w');
  await settle(540);
  await page.keyboard.up('w');
  await settle(440);
  await shot('walked');
  console.log(
    'Hover, physical bin click, adjacent bin, flip, pickup, stereo, playback target, exit and walking passed',
  );

  await btn('Album wall').click();
  await settle(1580);
  const wallTracks = records.filter((t, i) => i === records.findIndex((other) => other.album === t.album));
  const corners = [
    [0.111, 0.34, 0],
    [0.889, 0.34, 8],
    [0.1, 0.66, 18],
    [0.9, 0.66, 26],
  ];
  for (const [x, y, n] of corners) {
    await page.mouse.move(...xy(x, y));
    await settle(160);
    await q('.v-preview [aria-label="Open album"]').waitFor();
    assert.equal(Number(await q('.v-preview').getAttribute('data-pos')), wallTracks[n].i);
  }
  await page.mouse.click(...xy(0.9, 0.66));
  await mode('browse');
  assert.equal(await idx(), wallTracks[26].i);
  await btn('Walk away').click();
  await mode('walk');
  await btn('Album wall').click();
  await settle(1620);
  assert.equal(await q('.v-pages').textContent(), '1 / 2');
  await btn('Next albums').click();
  await settle(385);
  assert.equal(await q('.v-pages').textContent(), '2 / 2');
  await btn('Previous albums').click();
  await settle(380);
  await page.mouse.move(...xy(0.5, 0.5));
  await settle(285);
  await shot('album-wall');
  await q('.v-preview [aria-label="Open album"]').waitFor();
  const slot = Number(await q('.v-preview').getAttribute('data-pos'));
  await page.mouse.wheel(0, 115);
  await settle(360);
  const replacement = Number(await q('.v-preview').getAttribute('data-pos'));
  assert.notEqual(slot, replacement);
  await btn('Open album').click();
  await mode('browse');
  assert.equal(await idx(), replacement);
  const album = records.filter((t) => t.album === records[replacement].album);
  assert.ok(album.length > 1 && album[1].i !== replacement + 1);
  assert.equal(await q('.v-queue .v-row').count(), album.length);
  for (let i = 1; i <= album.length; i++) {
    await btn('Next record').click();
    await settle(495);
    assert.equal(await idx(), album[i % album.length].i);
  }
  await btn('Previous record').click();
  await settle(480);
  assert.equal(await idx(), album.at(-1).i);
  await q('.v-hint .v-play').click();
  assert.equal((await events()).played, album.at(-1).title);
  await mode('deck');
  console.log('Album wall corners, paging, nonconsecutive track wrap and play passed');
  await btn('Albums').click();
  await settle(180);
  await q('.v-search input').fill('Jun-Po');
  assert.equal(await q('.v-queue .v-row').count(), 1);
  await q('.v-queue [data-pos="2"]').click();
  await mode('browse');
  assert.equal(await idx(), 2);
  await shot('wish');
  await btn('Tracks').click();
  const sorts = q('.v-sort select').first();
  for (const field of ['artist', 'album', 'added', 'title', 'duration']) {
    await sorts.selectOption(field);
    await settle(110);
    const selected = q('.v-queue button.v-line').first();
    const label = await selected.getAttribute('title');
    const orig = records.find((t) => label.startsWith(t.title + ' ·'));
    assert.ok(orig);
    await selected.click();
    await q('.v-hint .v-play').click();
    assert.equal((await events()).played, orig.title);
    if(await room.getAttribute('data-mode')==='transfer') await mode('deck');
  }
  await q('.v-sort select').last().selectOption('Indie');
  await page.waitForFunction(() => document.querySelector('#bd-vinyl .v-title').textContent.includes('32 songs'));
  assert.equal(await q('.v-queue [data-pos]').count(), 32);
  await q('.v-sort select').last().selectOption('');
  await page.waitForFunction(() => document.querySelector('#bd-vinyl .v-title').textContent.includes('128 songs'));
  await btn('Walk away').click();
  await mode('walk');
  await btn('Expand view').click();
  assert.ok(
    await room.evaluate(
      (el) => el.getBoundingClientRect().bottom <= document.querySelector('[data-testid=now-playing-bar]').getBoundingClientRect().top,
    ),
  );
  await btn('Expand view').click();
  for (const width of [1310, 1010, 912, 680, 540, 375]) {
    await page.setViewportSize({ width, height: 710 });
    await frame();
    await btn('3D').click();
    await btn('Browse records').click();
    if ((await room.getAttribute('data-mode')) === 'approach') await btn('Skip walk').click();
    await mode('browse');
    const failures = await room.evaluate((el) => {
      const bounds = el.querySelector('.v-room').getBoundingClientRect();
      return [...el.querySelectorAll('.v-hint button,.v-switch button,.v-tools button')]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.width &&
            (r.x < bounds.x - 1 ||
              r.right > bounds.right + 1 ||
              r.top < bounds.top - 1 ||
              r.bottom > bounds.bottom + 1)
          );
        })
        .map((b) => b.ariaLabel);
    });
    await shot(String(width));
    assert.deepEqual(failures, [], width + ' overflow ' + failures);
    await btn('Walk away').click();
    await mode('walk');
  }
  await btn('Exit 3D').click();
  await room.waitFor({ state: 'detached' });
  assert.equal(await toggle.count(), 1);
  await page.setViewportSize({ width: 1280, height: 760 });
  await toggle.click();
  await mode('walk');
  await press('l');
  await room.waitFor({ state: 'detached' });
  if (!web) {
    await apply([]);
    assert.equal(await toggle.count(), 0);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Album search, 5 sorts with play, genre cycle, 6 widths, reopen and cleanup passed');
} catch (err) {
  console.error('Runtime errors:', errors.slice(-5));
  console.error(
    'Room state:',
    await page.evaluate(() => [
      document.querySelector('#bd-vinyl')?.dataset.mode,
      !!document.querySelector('#bd-crates'),
      document.querySelector('.v-notice')?.textContent,
    ]),
  );
  await shot('failure');
  throw err;
} finally {
  await context.close();
}
