// Exercise the local file with the real packaged effect, without using a real account or clipboard.
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
if (!process.argv[2]) throw Error('Pass the extracted Studio directory.');
const dest = resolve(process.argv[2]),
  jar = join(dest, 'Minecraft', 'BeeDazzle-26.1.2.jar');
const bytes = await readFile(jar);
assert.equal(
  createHash('sha256').update(bytes).digest('hex'),
  (await readFile(join(dest, 'Minecraft', 'SHA256.txt'), 'utf8')).split(' ')[0],
);
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium',
  args: [
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-dev-shm-usage',
    '--host-resolver-rules=MAP * ~NOTFOUND',
  ],
});
try {
  const page = await browser.newPage({ viewport: { width: 1090, height: 848 }, colorScheme: 'light' });
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160));
  });
  await page.route(/^https?:/, (r) => {
    errors.push('Unexpected network request');
    return r.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (s) => {
          window.copied = s;
        },
      },
    });
  });
  await page.goto(pathToFileURL(join(dest, 'Start here.html')).href);
  const like = page.getByRole('button', { name: 'Try the bee burst' });
  const burst = page.locator('[data-bd-pollinate] svg');
  const shot = async (name) => {
    if (process.env.QA_DIR) await page.screenshot({ path: join(process.env.QA_DIR, name + '.png') });
  };
  assert.ok(await page.locator('#browser').isVisible());
  const preview = page.getByRole('button', { name: 'Try Garden' });
  await preview.click();
  await page.locator('html[data-bd-orbit] #bd-orbit-art').waitFor();
  assert.equal(await page.locator('#bd-orbit-art canvas').count(), 4);
  assert.equal(await page.locator('#garden-preview').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-bd-flight-card]').count(), 0);
  await page.evaluate(() => document.getAnimations().filter((a) => Number.isFinite(a.effect.getComputedTiming().endTime)).forEach((a) => a.finish()));
  await shot('garden');
  await like.click();
  assert.equal(await burst.count(), 11);
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = 238;
    }
  });
  await shot('start');
  await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
  await page.locator('[data-bd-pollinate]').waitFor({ state: 'detached' });
  await preview.click();
  await page.locator('#bd-orbit-art').waitFor({ state: 'detached' });
  assert.equal(await page.locator('html[data-bd-orbit]').count(), 0);
  assert.equal(await page.locator('style[data-local-bdstudio]').count(), 0);
  console.log('Offline Garden on and off, desktop burst and fade verified.');
  const link = (name) => page.getByRole('link', { name, exact: true }).click();
  await link('Minecraft');
  await page.locator('#flag').waitFor({ state: 'visible' });
  const opt = await page.locator('#flag').inputValue();
  const raw = '-javaagent:' + jar;
  assert.equal(opt, /\s/.test(jar) ? '"' + raw + '"' : raw);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  assert.equal(await page.evaluate(() => window.copied), opt);
  assert.deepEqual(
    await page.evaluate(() =>
      [
        'file:///D:/Bee%20Kit/Test.jar',
        'file:///Users/Player/Kit/Test.jar',
        'file:///home/bee/Test.jar',
        'file:///a=b.jar',
        'https://example.test/test.jar',
      ].map((s) => option(new URL(s))),
    ),
    [
      '"-javaagent:D:\\Bee Kit\\Test.jar"',
      '-javaagent:/Users/Player/Kit/Test.jar',
      '-javaagent:/home/bee/Test.jar',
      '',
      '',
    ],
  );
  console.log('Launcher path, whitespace, local-only and copy checks passed.');
  await link('Marketplace');
  await page.locator('#market').waitFor();
  if (await page.locator('#samples').isVisible()) {
    const gallery = page.locator('.gallery img');
    assert.equal(await gallery.count(), 10);
    await gallery.evaluateAll(async (images) =>
      Promise.all(
        images.map(async (img) => {
          img.loading = 'eager';
          await img.decode();
          if (img.naturalWidth !== 1280 || img.naturalHeight !== 800) throw Error('Image dimensions');
        }),
      ),
    );
    assert.equal(await page.locator('.gallery a').count(), 10);
    for (const [key, label] of Object.entries({
      needle: 'open.spotify.com',
      shuffle: 'linear.app',
      liftoff: 'discord.com',
      'needle-desktop': 'Spotify desktop',
      'shuffle-desktop': 'Linear desktop',
      'liftoff-desktop': 'Discord desktop',
      'gold-and-honey': 'Minecraft Java',
      orbit: 'x.com',
      pollinate: 'x.com',
      alpine: 'calendar.google.com',
    })) {
      assert.equal(await page.locator('.gallery a[href$="/' + key + '.jpg"] small').textContent(), label);
    }
    await page.locator('.gallery').scrollIntoViewIfNeeded();
    await shot('listing-index');
    console.log('Ten local JPEGs decoded, all 1280 by 800.');
  }
  await page.goBack();
  await page.locator('#game').waitFor();
  await link('Chrome');
  for (const width of [393, 320]) {
    await page.setViewportSize({ width, height: 828 });
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const name of ['Chrome', 'Minecraft', 'Marketplace']) {
      await link(name);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  }
  await like.focus();
  await like.press('Enter');
  assert.equal(await burst.count(), 8);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('[data-bd-pollinate]').waitFor({ state: 'detached' });
  await like.click();
  assert.equal(await burst.count(), 0);
  console.log('Narrow screens, keyboard, navigation and reduced motion verified.');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
