// Optional window check. Run with Playwright installed and optionally pass a screenshot directory.
// The real window, Shell, companion preset handler, persistence logic and DOM runtime
// run against a disposable player and in-memory browser relay. No installed app is touched.
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Shell } from '../desktop/host/shell.mjs';
import { createUiServer } from '../desktop/host/ui-server.mjs';
import { CHROME_APP } from '../desktop/browser.mjs';
import { NativeMods } from '../desktop/core.mjs';
import { InstalledApps } from '../desktop/installed.mjs';
import { FeaturedChanges } from '../desktop/featured.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(join(tmpdir(), 'bd-window-'));
const shell = new Shell({
  dataDir, bundleDir: dataDir, desktopDir: dataDir, adapter: { label: 'Linux' },
  env: { HOME: dataDir }, fetch: async () => { throw Error('Offline'); },
});
const spotify = 'app:spotify_spotify', requests = [];
shell.listed = [
  { id: spotify, name: 'Spotify', engine: 'chromium' },
  { id: 'discord', name: 'Discord', engine: 'electron' },
  { id: 'app:linear', name: 'Linear', engine: 'electron' },
];
let player;
const store = { mods: {}, history: {}, installed: { [spotify]: { name: 'Spotify', enabled: true }, discord: { enabled: true } } };
const mods = new NativeMods(store, async () => {}, async (target, name, input) => {
  assert.equal(target, spotify + ':installed');
  return player.evaluate(([op, args]) => globalThis.BeeDazzleHarness.invoke(op, args), [name, input]);
});
const installed = new InstalledApps({ state: store, patches: key => mods.list(key), platform: 'linux',
  emit: (_type, { apps }) => shell.installedStatus(apps) });
const changes = new FeaturedChanges({
  installed, mods, modsTarget: target => target + ':installed', runningOn: () => false,
  assertTarget: target => assert.equal(target, spotify), noteChange() {}, hubLinked: () => false,
  browser: {
    resolve: async () => ({ kind: 'browser', origin: 'https://x.com' }), connected: () => true,
    invoke: async () => ({ content: '[]' }),
    relay: { call: async (name, input) => {
      assert.equal(name, 'save_mod');
      assert.equal(input.name, 'Garden');
      assert.match(input.js, /bd-orbit-art/);
      return { content: JSON.stringify({ saved: true, id: 'garden', ranOnCurrentTab: true }) };
    } },
  },
});
shell.state.browserConnected = true;
shell.state.companion = 'running';
installed.status(spotify, 'ready', 'Connected');
installed.status('discord', 'closed', 'Closed');
shell.submit = async m => {
  requests.push(m);
  if (m.type === 'mod') {
    await mods.change(spotify + ':installed', m.name, { id: m.id, enabled: m.enabled });
    installed.status(spotify, 'ready', 'Connected');
    return;
  }
  assert.equal(m.type, 'featured-install');
  return changes.install(m);
};
const root = join(import.meta.dirname, '..');
const ui = createUiServer({ shell, uiDir: join(root, 'desktop/host/ui'),
  assets: { icon: join(root, 'desktop/assets/BeeDazzle.png'), beeCat: join(root, 'extension/icons/cat-bee.png') } });
let browser;
try {
  await ui.listen();
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking'] });
  // The same desktop runtime, with a synthetic playlist and no real account or music.
  player = await browser.newPage({ viewport: { width: 1024, height: 680 } });
  player.setDefaultTimeout(3500);
  const tracks = ['On the way', 'Mornings', 'The next stop', 'My first day', 'Handwriting', 'The big hill'];
  const palette = ['#df7749', '#aab68b', '#7d95b7', '#b4a3c7', '#736ea8', '#738d88'];
  await player.route('**/*', route => {
    const asset = /^https:\/\/i\.scdn\.co\/image\/fixture-(\d)$/.exec(route.request().url());
    if (asset) {
      const i = Number(asset[1]);
      return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect width="200" height="200" fill="${palette[i]}"/><circle cx="${44 + i * 22}" cy="95" r="45" fill="#fcd59f"/>
        <path d="M0 132L142 80L200 128V200H0" fill="#243336"/><path d="M0 118L200 180V200H0" fill="#142229"/>
        <text x="12" y="26" font-size="16" font-family="serif" fill="#fff">${tracks[i]}</text></svg>` });
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      '<style>body{background:#121212;color:#fff;font:14px system-ui}footer{position:fixed;bottom:0;left:0;right:0;padding:20px;color:#aaa;background:#090909}</style>' +
      '<main><div data-testid="action-bar-row"></div>' + tracks.map((title, i) =>
        '<div data-testid="tracklist-row"><img width="40" src="https://i.scdn.co/image/fixture-' + i + '">' +
        '<a href="spotify:track:record' + i + '">' + title + '</a><a href="/artist/test">Example</a>' +
        '<div aria-colindex="1"><button>Play</button></div></div>').join('') +
      '</main><footer>Offline playback test · No audio or account activity</footer>' });
  });
  await player.goto('https://xpui.example/collection/tracks');
  await player.addScriptTag({ path: join(root, 'desktop/runtime.js') });
  const page = await browser.newPage({ viewport: { width: 1050, height: 740 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    if (out) await page.screenshot({ path: join(out, name + '.png') });
    assert.equal(await page.locator('#home-body').evaluate(el => el.scrollWidth > el.clientWidth), false);
  };
  await page.goto(ui.link().replace('/#', '/?frame=linux#'), { waitUntil: 'domcontentloaded' });
  await button('Add to Spotify · Record room').waitFor();
  await shot('desktop');
  assert.equal(requests.length, 0);
  await button('Add to Spotify · Record room').click();
  await page.getByRole('switch', { name: /Record room/ }).waitFor();
  await player.locator('#bd-crates-toggle').click();
  await player.locator('#bd-crates').waitFor();
  assert.equal(await player.locator('#bd-crates h2').innerText(), tracks[0]);
  await player.locator('#bd-crates img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
  if (out) await player.screenshot({ path: join(out, 'room-fixture.png') });
  await player.locator('#bd-crates .list button').nth(1).click();
  assert.equal(await player.locator('#bd-crates h2').innerText(), tracks[1]);
  await player.locator('[data-testid="tracklist-row"] button').nth(1).evaluate(b => {
    b.addEventListener('click', () => { b.dataset.clicked = 'yes'; });
  });
  await player.locator('#bd-crates .play').click();
  assert.equal(await player.locator('[data-testid="tracklist-row"] button').nth(1).getAttribute('data-clicked'), 'yes');
  await button('Manage Record room in Spotify').click();
  const saved = page.getByRole('switch', { name: /Record room/ });
  assert.equal(await saved.isChecked(), true);
  assert.equal(await button('Share “Record room” publicly').count(), 0);
  // Space on a focused switch toggles the existing change.
  await page.keyboard.press('Space');
  await page.getByRole('switch', { name: 'Record room: off' }).waitFor();
  assert.equal(await player.locator('#bd-crates, #bd-crates-toggle').count(), 0);
  await page.waitForFunction(() => !document.querySelector('#home-body input[role=switch]').disabled);
  await shot('switch');
  await saved.focus();
  await page.keyboard.press('Space');
  await player.locator('#bd-crates-toggle').waitFor();
  assert.equal(await player.locator('#bd-crates-toggle').count(), 1);
  await page.getByRole('switch', { name: 'Record room: on' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#home-body input[role=switch]').disabled);
  await shot('enabled');
  await button('Chrome').click();
  await button('Add to Chrome · Record room · open.spotify.com').click();
  await page.getByText(/open.spotify.com in the active Chrome tab/).waitFor();
  await button('Add to Chrome · Garden · x.com').click();
  await page.getByText(/Garden was added for x.com/).waitFor();
  assert.equal(await page.locator('.featured-row').count(), 6);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('.featured').evaluate(el => el.scrollIntoView());
  await shot('chrome');
  await page.setViewportSize({ width: 800, height: 580 });
  await shot('compact');
  await page.locator('#apps [data-id=web]').first().click();
  await button('Built-in mods').click();
  await page.getByRole('heading', { name: 'Chrome mods' }).waitFor();
  await shot('web-only');
  assert.equal(await page.locator('.featured-row').count(), 6);
  shell.change({ browserConnected: false });
  await button('Set up Chrome').click();
  await page.getByRole('heading', { name: 'Chrome extension' }).waitFor();
  assert.equal(await button('Chrome Web Store').isVisible(), true);
  assert.deepEqual(requests.map(m => [m.target, m.key || m.name]), [
    [spotify, 'needle'], [spotify, 'toggle_mod'], [spotify, 'toggle_mod'], [CHROME_APP, 'needle'], [CHROME_APP, 'orbit'],
  ]);
  assert.deepEqual(errors, []);
  console.log('Shell window checked: Spotify URI, desktop add, open room, toggle, cleanup, six website rows, Chrome site mismatch, install and pairing setup.');
} finally {
  await browser?.close();
  await ui.close();
  await rm(dataDir, { recursive: true, force: true });
}
