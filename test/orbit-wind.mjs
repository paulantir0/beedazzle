// Offline checks for both shipped Garden entry points. Uses the same clock
// and the same pixels twice to distinguish brushing a stem from the breeze.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
import { cssCode, jsCode, undoCode } from '../extension/shared.js';
import { siteFiles } from '../mods/scripts/files.mjs';
import { runtime } from '../mods/scripts/pack.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  args: ['--disable-background-networking', '--disable-dev-shm-usage', '--disable-gpu'] });
const mod = { id: 'garden-check', featuredKey: 'orbit', ...localFeatured('orbit') };
const kit = runtime('orbit', { name: mod.name, files: siteFiles('orbit') });
const html = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:white} main{width:min(760px,100%);margin:auto;height:200vh}
  #dock{position:fixed;width:310px;height:180px;bottom:18px;right:0;background:#2d3455}
  #dock video{height:145px;width:310px;display:block} button{height:32px}
  #dock button{width:105px} #outside{position:fixed;left:25px;top:90px}
  </style><main data-testid="primaryColumn"><video controls width="400"></video></main>
  <button id="outside">Control</button>`;
const faults = [];
try {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 1560, height: 920 } });
  await ctx.route('**/*', (r) => r.request().url() === 'https://x.com/home'
    ? r.fulfill({ body: html, contentType: 'text/html' }) : r.abort());
  for (const studio of [false, true]) {
    const page = await ctx.newPage();
    page.on('pageerror', (err) => faults.push(err.message));
    page.setDefaultTimeout(4500);
    await page.goto('https://x.com/home');
    await page.clock.install({ time: new Date('2026-01-01T01:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T01:00:01Z'));
    const run = (ms) => page.clock.runFor(ms);
    const apply = async () => {
      if (studio) await page.evaluate(kit.start);
      else {
        await page.evaluate(cssCode(mod));
        const result = await page.evaluate(jsCode(mod));
        assert.ok(result.ok, result.error);
      }
      await page.evaluate(() => {
        for (const a of document.getAnimations()) if (a.effect.getTiming().iterations === 1) a.finish();
      });
    };
    const stop = () => page.evaluate(studio ? kit.stop : undoCode(mod.id));
    const art = page.locator('#bd-orbit-art');
    const pixels = () => art.evaluate((root) => Array.from(root.querySelectorAll('canvas'), (node) => {
      const data = node.getContext('2d').getImageData(0,0,node.width,node.height).data;
      let sum = 0;
      for (const c of data) sum = (Math.imul(sum, 31) + c) | 0;
      return sum;
    }));
    const shot = async (name) => {
      if (!studio && process.env.OUTPUT) await page.screenshot({ path: join(process.env.OUTPUT, name + '.png') });
    };
    await apply();
    assert.ok(await art.evaluate((n) => n.inert && getComputedStyle(n).pointerEvents === 'none' && !n.style.clipPath));
    await run(320);
    const calm = await pixels();
    // Keep both runs at the same active frame rate, first in empty air.
    await page.mouse.move(292, 219);
    await run(320);
    const gust = await pixels();
    assert.ok(calm.every((value, i) => value !== gust[i]), 'Wind moves all four corners');
    await stop();
    await apply();
    await run(320);
    assert.deepEqual(await pixels(), calm, 'No drift on reapply');
    await page.mouse.move(54, 219);
    await run(320);
    const brushed = await pixels();
    assert.notEqual(brushed[0], gust[0], 'Local branch deflection');
    assert.equal(brushed[2], gust[2], 'The opposite canopy stays independent');
    await shot('brush');
    // Coordinates follow the CSS-scaled bluebird's branch.
    const perch = await art.locator('canvas.bottom.west').evaluate((c) => {
      const r = c.getBoundingClientRect();
      return [r.x + r.width * 43 / 104, r.y + r.height * 27 / 102];
    });
    const bird = () => art.locator('canvas.bottom.west').evaluate((c) => {
      const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let y = 0, count = 0;
      for (let i = 0; i < pixels.length; i+=4) {
        if (pixels[i] === 51 && pixels[i+1] === 100 && pixels[i+2] === 147) {
          y += Math.floor(i/4/c.width); count++;
        }
      }
      return count ? y/count : Infinity;
    });
    const branch = await bird();
    assert.ok(Number.isFinite(branch));
    await page.mouse.move(...perch);
    await run(820);
    assert.ok(await bird() < branch - 16, 'The bird flies up on approach');
    await shot('flight');
    await run(1850);
    assert.ok(Math.abs((await bird()) - branch) < 6, 'It lands and remains settled near a still pointer');
    await page.evaluate(() => {
      window.clicks = 0;
      document.addEventListener('click', () => window.clicks++);
      const dock = document.createElement('div');
      dock.id = 'dock';
      dock.dataset.testid = 'videoPlayer';
      dock.innerHTML = '<video controls></video><button data-testid="videoPlayerControls">Pause</button>';
      document.body.append(dock);
    });
    await run(80);
    const clip = () => art.evaluate((n) => getComputedStyle(n).clipPath);
    assert.match(await clip(), /path\(evenodd/, 'A docked video and its controls displace the entire margin');
    await shot('dock');
    await page.locator('#dock button').click();
    await page.locator('#outside').click();
    assert.equal(await page.evaluate(() => window.clicks), 2);
    // The native fullscreenchange event runs outside Playwright's virtual clock.
    await page.locator('#dock').evaluate(async n => {
      const changed = new Promise(resolve => document.addEventListener('fullscreenchange', () => resolve(), { once: true }));
      await n.requestFullscreen();
      await changed;
    });
    await run(160);
    assert.ok(await art.isHidden(), 'Fullscreen playback hides the whole garden');
    await page.evaluate(async () => {
      const changed = new Promise(resolve => document.addEventListener('fullscreenchange', () => resolve(), { once: true }));
      await document.exitFullscreen();
      await changed;
    });
    await run(160);
    assert.ok(await art.isVisible());
    const first = await clip();
    await page.locator('#dock').evaluate((n) => n.style.cssText = 'inset:0 auto auto 0');
    await run(80);
    assert.notEqual(await clip(), first);
    await page.evaluate(() => {
      const modal = document.createElement('div');
      modal.role = 'dialog';
      modal.append(document.querySelector('#dock'));
      document.body.append(modal);
    });
    await run(160);
    assert.ok(await art.isHidden(), 'Immersive video hides all artwork');
    const paused = await pixels();
    await run(400);
    assert.deepEqual(await pixels(), paused);
    await page.evaluate(() => document.querySelector('[role=dialog]').remove());
    await run(100);
    assert.equal(await clip(), 'none');
    assert.ok(await art.isVisible());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await run(160);
    const still = await pixels();
    await page.mouse.move(84, 125);
    await run(640);
    assert.deepEqual(await pixels(), still);
    assert.equal(await art.evaluate((n) => n.getAnimations({ subtree: true }).length), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.emulateMedia({ forcedColors: 'active' });
    await run(160);
    assert.ok(await art.isHidden(), 'Forced colors remove the decorative layer');
    await page.emulateMedia({ forcedColors: 'none' });
    await run(160);
    assert.ok(await art.isVisible());
    await page.setViewportSize({width:390,height:840});
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await run(320);
    assert.equal(await art.locator('.west').first().evaluate((n) => n.clientWidth), 0);
    await stop();
    await run(200);
    assert.equal(await art.count(), 0);
    assert.deepEqual(faults, []);
    console.log(studio ? 'Studio' : 'BeeDazzle', 'wind, brushing, bird flight, video dock, controls, theatre, fullscreen, forced colors, reduced motion and teardown passed.');
    await page.close();
  }
} finally { await browser.close(); }
