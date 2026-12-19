// Optional integration check. All page requests are fulfilled by tiny DOM fixtures.
// No accounts, service workers from the sites, live posts, or hand-entered credentials.
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { pack } from './pack.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const temp = await mkdtemp(join(tmpdir(), 'bd-studio-browser-'));
const ext = join(temp, 'Browser');
await pack(temp);
const manifestPath = join(ext, 'manifest.json');
const release = JSON.parse(await readFile(manifestPath, 'utf8'));
const id = createHash('sha256')
  .update(ext)
  .digest('hex')
  .slice(0, 32)
  .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const popupUrl = 'chrome-extension://' + id + '/index.html';
import { styles, fixtures } from './browser-fixtures.mjs';
const errors = [];
async function launch(profile) {
  const ctx = await chromium.launchPersistentContext(join(temp, profile), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1290, height: 820 },
    serviceWorkers: 'block',
    args: [
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-dev-shm-usage',
      '--disable-extensions-except=' + ext,
      '--load-extension=' + ext,
    ],
  });
  ctx.setDefaultTimeout(7000);
  await ctx.route(/^https?:/, (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (!fixtures[hostname] || route.request().resourceType() !== 'document') return route.abort();
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body:
        '<!doctype html><html lang="en"><head>' +
        styles +
        '</head><body>' +
        fixtures[hostname](pathname) +
        '</body></html>',
    });
  });
  ctx.on('page', (page) => page.on('pageerror', (err) => errors.push(err.message)));
  return ctx;
}
let ctx;
try {
  ctx = await launch('consent');
  let popup = await ctx.newPage();
  await popup.goto(popupUrl);
  await popup.waitForSelector('#list input');
  assert.equal(await popup.locator('#list input').count(), 6);
  assert.equal(await popup.locator('#list input:checked').count(), 0);
  assert.deepEqual(await popup.evaluate(async () => (await chrome.permissions.getAll()).origins), []);
  console.log('Release extension loaded. No access to any site at startup.');
  await ctx.close();
  ctx = null;
  // Only in this disposable profile, give fixture pages the permissions they would
  // have after an opt-in. Browser permission prompts are not automated or dismissed.
  const test = { ...release, host_permissions: release.optional_host_permissions };
  delete test.optional_host_permissions;
  await writeFile(manifestPath, JSON.stringify(test));
  ctx = await launch('fixtures');
  popup = await ctx.newPage();
  await popup.goto(popupUrl);
  await popup.waitForSelector('#list input');
  const toggle = async (name) => {
    const checkbox = popup.getByRole('switch', { name: new RegExp('^' + name + ' on') });
    await checkbox.click();
    await popup.waitForFunction(() => [...document.querySelectorAll('input')].every((el) => !el.disabled));
  };
  for (const name of ['Pollinate', 'Garden', 'Liftoff', 'Last light', 'Next up', 'Record room']) {
    await toggle(name);
  }
  const n = await popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length);
  assert.equal(n, 6, 'Six registered scripts. Popup says ' + (await popup.locator('#note').textContent()));
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('BeeDazzle')) errors.push(m.text().slice(0, 160));
  });
  await page.goto('https://x.com/home');
  await page.waitForSelector('[data-bd-flight-card]');
  const card = page.locator('[data-bd-flight-card]');
  assert.match(await card.textContent(), /Not following/);
  assert.equal(await page.locator('#bd-orbit-art canvas').count(), 4);
  const quick = card.locator('button');
  await page.evaluate(() => {
    window.calls = [];
    const native = document.querySelector('button[data-testid="123-follow"]');
    native.addEventListener('click', () => {
      if (native.dataset.testid === '123-follow') {
        window.calls.push('follow');
        native.dataset.testid = '123-unfollow';
        native.textContent = 'Following';
      } else {
        window.calls.push('unfollow requested');
        const confirmation = document.createElement('button');
        confirmation.textContent = 'Confirm';
        confirmation.onclick = () => window.calls.push('confirmed');
        document.body.append(confirmation);
      }
    });
  });
  // Programmatic clicks on the extra control must have no account effect.
  await quick.evaluate((b) => b.click());
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await quick.click();
  await page.waitForSelector('[data-bd-flight-card] button[data-action=unfollow]');
  assert.deepEqual(await page.evaluate(() => window.calls), ['follow']);
  const like = page.locator('button[data-testid="like"]');
  await like.click();
  assert.equal(await page.locator('[data-bd-pollinate] svg').count(), 11);
  await page.waitForSelector('[data-bd-pollinate]', { state: 'detached' });
  await like.evaluate((b) => (b.dataset.testid = 'unlike'));
  await page.locator('button[data-testid=unlike]').click();
  assert.equal(await page.locator('[data-bd-pollinate]').count(), 0);
  await quick.click();
  assert.deepEqual(await page.evaluate(() => window.calls), ['follow', 'unfollow requested']);
  await page.getByRole('button', { name: 'Confirm' }).waitFor();
  await page.evaluate(() =>
    document.querySelector('article').append(document.querySelector('button[data-testid="123-unfollow"]')),
  );
  await quick.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('[data-bd-flight-card]').textContent.includes('Following'));
  const tab = ctx.waitForEvent('page');
  await card.locator('a').click();
  const about = await tab;
  await about.waitForSelector('[role=tab]');
  await page.waitForFunction(() =>
    document.querySelector('[data-bd-flight-card]').textContent.includes('United States'),
  );
  await about.close();
  await page.bringToFront();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('button[data-testid=unlike]').evaluate((b) => (b.dataset.testid = 'like'));
  await like.click();
  assert.equal(await page.locator('[data-bd-pollinate]').count(), 0);
  await page.evaluate(() => (document.querySelector('[data-testid="User-Name"] a').href = '/newowner'));
  await page.waitForSelector('[data-bd-flight-card=newowner]');
  assert.ok(!(await card.textContent()).includes('United States'));
  assert.equal(await page.locator('article p').textContent(), 'Today in the studio');
  await toggle('Pollinate');
  assert.equal(await card.count(), 1);
  await toggle('Garden');
  await page.waitForSelector('[data-bd-flight-card]', { state: 'detached' });
  assert.equal(await page.locator('#bd-orbit-art').count(), 0);
  console.log(
    'X • 11 bees, fade, no unlike burst, reduced motion, account location, delegated follow and unfollow, untouched confirmation and clean removal.',
  );
  await page.goto('https://discord.com/channels/@me');
  await page.waitForFunction(() =>
    getComputedStyle(document.querySelector('#app-mount'))
      .getPropertyValue('--bd-pad-photo')
      .includes('data:image/avif'),
  );
  await toggle('Liftoff');
  await page.waitForFunction(
    () => !getComputedStyle(document.querySelector('#app-mount')).getPropertyValue('--bd-pad-photo'),
  );
  console.log('Discord • packaged launch photograph applied and removed.');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('https://calendar.google.com/calendar/u/0/r/week');
  await page.waitForSelector('html[data-bd-alpine]');
  await page.mouse.move(50, 180);
  await page.mouse.down();
  await page.mouse.move(560, 300, { steps: 8 });
  await page.waitForSelector('#bd-alpine-drop');
  const floating = page.locator('#bd-alpine-card');
  await floating.waitFor();
  assert.equal(await floating.locator('strong').textContent(), 'Study');
  assert.ok(await floating.evaluate((e) => e.inert));
  const pos = await page.locator('#bd-alpine-drop').boundingBox();
  assert(pos.x >= 400 && Math.abs(pos.y - 285) < 3);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForSelector('#bd-alpine-drop', { state: 'detached' });
  assert.equal(await page.locator('[data-bd-carry]').count(), 0);
  assert.equal(await floating.count(), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Start the second gesture after the media-query change and drag cancellation.
  await page.reload();
  await page.waitForSelector('html[data-bd-alpine]');
  await page.mouse.move(50, 180);
  await page.mouse.down();
  await page.mouse.move(540, 280, { steps: 6 });
  await page.waitForSelector('#bd-alpine-drop');
  assert.equal(await floating.count(), 0);
  await page.mouse.up();
  await page.waitForSelector('#bd-alpine-drop', { state: 'detached' });
  await toggle('Last light');
  await page.waitForSelector('html[data-bd-alpine]', { state: 'detached' });
  console.log('Calendar • day change, floating card, quarter-hour guide, reduced motion, Escape and switch off.');
  await page.goto('https://linear.app/demo/team/BEE/all');
  await page.locator('#bd-next-open').click();
  await page.locator('#bd-next input').first().uncheck();
  await page.locator('#bd-next .wheel button').click();
  const winner = page.locator('#bd-next a');
  await winner.waitFor({ state: 'visible' });
  assert.match(await winner.getAttribute('href'), /issue\/BEE-[2-8]\//);
  await page.keyboard.press('Escape');
  await page.locator('#bd-next').waitFor({ state: 'hidden' });
  await page.locator('#bd-next-open').click();
  await page.locator('#bd-next .wheel button').click();
  await toggle('Next up');
  await page.waitForSelector('#bd-next', { state: 'detached' });
  assert.equal(await page.locator('#bd-next-open').count(), 0);
  console.log('Linear • 8 issues, one excluded, correct destination and cleanup during spin.');
  await page.goto('https://open.spotify.com/collection/tracks');
  await page.locator('#bd-crates-toggle').click();
  await page.locator('#bd-crates').waitFor();
  const camera = page.locator('#bd-crates .room');
  await page.locator('#bd-crates .hall').focus();
  const start = await camera.evaluate((e) => e.style.transform);
  await page.keyboard.down('w');
  await page.waitForFunction((prev) => document.querySelector('#bd-crates .room').style.transform !== prev, start);
  await page.keyboard.up('w');
  await page.locator('#bd-crates [aria-label="Next record"]').click();
  await page.locator('#bd-crates .play').click();
  assert.equal(await page.title(), '1');
  await page.evaluate(() => document.querySelectorAll('[data-testid=tracklist-row]')[1].remove());
  await page.locator('#bd-crates .play').evaluate((b) => b.click());
  assert.equal(await page.title(), '1');
  await page.keyboard.press('Escape');
  await page.locator('#bd-crates').waitFor({ state: 'detached' });
  await page.locator('#bd-crates-toggle').click();
  await page.locator('#bd-crates').waitFor();
  await toggle('Record room');
  await page.waitForSelector('#bd-crates', { state: 'detached' });
  assert.equal(await page.locator('#bd-crates-toggle').count(), 0);
  console.log('Spotify • walk, native row binding, recycled row rejected, Escape and switch off.');
  assert.equal(await popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 0);
  assert.equal(await popup.locator('#list input:checked').count(), 0);
  console.log('No registrations left after all six changes were turned off.');
  assert.deepEqual(errors, []);
} finally {
  await ctx?.close();
  await rm(temp, { recursive: true, force: true });
}
