// Offline integration check for both the Chrome user script and the Studio copy.
// Set PLAYWRIGHT_PATH if Playwright isn't installed in the checkout. Set
// POLLINATE_PROOF to save the demo pose and the compact layout for inspection.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { jsCode, cssCode, undoCode } from '../extension/shared.js';
import { localFeatured } from '../desktop/featured-files.mjs';
import { siteFiles } from '../mods/scripts/files.mjs';
import { runtime } from '../mods/scripts/pack.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const proof = process.env.POLLINATE_PROOF;
if (proof) await mkdir(proof, { recursive: true });
const mod = { ...localFeatured('pollinate'), id: 'test-pollinate', featuredKey: 'pollinate' };
const production = { start: jsCode(mod), stop: undoCode(mod.id) };
const studio = runtime('pollinate', { files: siteFiles('pollinate'), name: mod.name });
const selector = '[data-bd-pollinate]';
const pageURL = 'https://x.com/home';
const fixture = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  *{box-sizing:border-box}body{font:16px system-ui;color:#162a20;margin:0;background:#e7f1db}
  main{width:min(598px,100vw);margin:auto;background:#f8fcf6;border-inline:1px solid #caddcd}
  article{min-height:375px;padding:24px 24px 68px;position:relative;border-bottom:1px solid #caddcd}
  [role="group"]{position:absolute;bottom:0;left:0;width:100%;height:60px;display:flex;justify-content:center;align-items:center}
  button{display:flex;align-items:center;gap:8px;background:none;color:inherit;border:0;padding:8px;cursor:pointer;-webkit-tap-highlight-color:transparent}
  button svg,.sprite{display:block;width:20px;height:20px}
  button[data-testid=unlike]{color:#f91880}
  .sprite{background:currentColor;clip-path:polygon(50% 20%,80% 0,100% 30%,50% 100%,0 30%,20% 0)}
  strong,[data-testid="User-Name"] a{color:inherit;text-decoration:none;font-size:15px;font-weight:700}p{margin-top:8px}small{color:#476653}
  .photo{height:212px;background:linear-gradient(120deg,#3c5e67,#25363e);border-radius:14px}
  [hidden]{display:none!important}
</style>
<main>
 <article tabindex="0" data-testid="tweet">
  <strong>Orchard Studio</strong> <small>@orchard · 5m</small>
  <p data-testid="tweetText">The first wildflowers of the season.</p>
  <div class="photo"></div>
  <div role="group"><button data-testid="like" aria-label="Like">
    <svg hidden></svg>
    <svg class="glyph" viewBox="0 0 24 24"><path fill="currentColor" d="M12 21 3 12C-3 4 7-1 12 6C17-1 27 4 21 12Z"/></svg>
    <span data-testid="app-text-transition-container">12.8K</span>
  </button></div>
 </article>
 <article tabindex="0" data-testid="tweet">
   <strong>Cass</strong> <small>@cass · 1h</small>
   <p data-testid="tweetText">I saw those too.</p>
   <input aria-label="Reply" placeholder="Reply" style="position:absolute;bottom:70px;border:1px solid #caddcd;border-radius:15px;padding:8px 14px">
   <div role="group"><button data-testid="like" aria-label="Like"><div><div class="sprite"></div></div><span>84K</span></button></div>
 </article>
 <article tabindex="0" data-testid="tweet"><button data-testid="like" disabled>Disabled</button></article>
</main>
<script>
 window.calls = [];
 function react(button, source) {
   if (button.disabled || button.getAttribute('aria-disabled') === 'true') return;
   calls.push(source + '-' + button.dataset.testid);
   button.dataset.testid = button.dataset.testid === 'like' ? 'unlike' : 'like';
 }
 document.addEventListener('click', event => {
   const b = event.target.closest('button');
   if (b && !event.defaultPrevented) react(b,'click');
 });
 document.addEventListener('keydown', event => {
   const article = event.target.closest('article');
   if (!article || event.target.matches('input') || event.defaultPrevented || event.key !== 'l') return;
   const button = article.querySelector('button');
   if (window.shortcut === 'click') button.click();
   if (window.shortcut === 'update') react(button, 'shortcut');
   if (window.shortcut === 'replace') {
     const clone = button.cloneNode(true);
     react(clone,'replace');
     button.replaceWith(clone);
   }
 });
</script>`;

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL,
  args: ['--disable-background-networking', '--disable-dev-shm-usage', '--disable-gpu'],
});

async function verify(bundle, mobile) {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    hasTouch: mobile,
    viewport: { width: mobile ? 390 : 1120, height: 800 },
  });
  try {
    const errors = [],
      requested = [];
    await context.route('**/*', (route) => {
      if (route.request().url() === pageURL) return route.fulfill({ contentType: 'text/html', body: fixture });
      requested.push(route.request().resourceType());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(pageURL);
    const articles = page.locator('article');
    const first = articles.nth(0).locator('[role=group] button');
    const second = articles.nth(1).locator('[role=group] button');
    const layers = page.locator(selector);
    const bees = layers.locator('svg');
    const count = mobile ? 8 : 11;
    const calls = () => page.evaluate(() => window.calls);
    const freeze = (ms) =>
      layers.evaluateAll((nodes, at) => {
        for (const layer of nodes)
          for (const anim of layer.getAnimations({ subtree: true })) {
            anim.pause();
            anim.currentTime = at;
          }
      }, ms);
    const start = async () => assert.equal((await page.evaluate(bundle.start)).ok, true);
    const stop = async () => assert.equal((await page.evaluate(bundle.stop)).ok, true);
    const checkOrigin = async (icon) => {
      const p = await layers.first().boundingBox();
      const glyph = await icon.boundingBox();
      assert.ok(Math.abs(p.x - glyph.x - glyph.width / 2) < 0.1, 'centred horizontally on heart');
      assert.ok(Math.abs(p.y - glyph.y - glyph.height / 2) < 0.1, 'centred vertically on heart');
    };
    await start();
    await start(); // A reinstall must never double the handler.
    if (mobile) await first.tap();
    else await first.locator('span').click(); // The count is part of the target.
    await freeze(277);
    assert.deepEqual(await calls(), ['click-like']);
    assert.equal(await bees.count(), count);
    assert.equal(await layers.count(), 1);
    await checkOrigin(first.locator('.glyph'));
    assert.equal(await layers.evaluate((el) => el.inert && getComputedStyle(el).pointerEvents === 'none'), true);
    if (!mobile) {
      // Three lead positions relative to the heart in the film at +277 ms.
      const expected = [
        [2, 27.29, 105.87],
        [6, -136.44, -35.75],
        [10, 112.84, -57.12],
      ];
      const origin = await layers.first().boundingBox();
      for (const [index, x, y] of expected) {
        const box = await bees.nth(index).boundingBox();
        assert.ok(
          Math.hypot(box.x + box.width / 2 - origin.x - x, box.y + box.height / 2 - origin.y - y) < 0.5,
          'lead ' + index + ' is within half a CSS pixel of the film',
        );
      }
    }
    if (proof) await page.screenshot({ path: join(proof, mobile ? 'compact.png' : 'desktop.png') });
    const poses = await bees.evaluateAll((nodes) =>
      nodes.map((svg) => {
        const mat = new DOMMatrix(getComputedStyle(svg.parentElement).transform);
        return [mat.e, mat.f, +getComputedStyle(svg.parentElement).opacity];
      }),
    );
    assert.ok(poses.some(([x]) => x < -38) && poses.some(([x]) => x > 38));
    assert.ok(poses.some(([, y]) => y < -27) && poses.some(([, y]) => y > 27));
    assert.ok(poses.every(([x, y, a]) => Number.isFinite(x + y) && a > 0.9));
    await page.evaluate(() => window.scrollTo(0, 91));
    await page.waitForFunction(
      (sel) =>
        Math.abs(
          document.querySelector(sel).getBoundingClientRect().y -
            document.querySelector('.glyph').getBoundingClientRect().y -
            10,
        ) < 1,
      selector,
    );
    await checkOrigin(first.locator('.glyph'));
    await first.click();
    assert.equal(await layers.count(), 1, 'an unlike adds no new burst');
    assert.deepEqual(await calls(), ['click-like', 'click-unlike']);
    await layers.evaluateAll((nodes) =>
      nodes.forEach((node) => node.getAnimations({ subtree: true }).forEach((a) => a.play())),
    );
    await layers.first().waitFor({ state: 'detached' });

    await page.evaluate(() => window.scrollTo(0, 0));
    await first.press('Enter');
    assert.equal(await bees.count(), count);
    await first.press('Space');
    assert.equal(await layers.count(), 1);
    await first.press('Space');
    assert.equal(await layers.count(), 2);
    assert.equal((await calls()).length, 5);
    await first.press('Enter');
    await stop();
    assert.equal(await layers.count(), 0);
    await start();

    await second.click();
    await checkOrigin(second.locator('.sprite'));
    await second.click();
    await stop();
    assert.deepEqual((await calls()).slice(-2), ['click-like', 'click-unlike']);
    await start();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await first.click();
    assert.equal(await layers.count(), 0);
    await first.click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await first.evaluate((b) => b.setAttribute('aria-disabled', 'true'));
    await first.click({ force: true });
    assert.equal(await layers.count(), 0);
    await first.evaluate((b) => b.removeAttribute('aria-disabled'));
    await articles.first().press('l');
    assert.equal(await layers.count(), 0, 'no optimistic shortcut burst');
    await page.evaluate(() => {
      window.shortcut = 'update';
    });
    await page.locator('input').press('l');
    assert.equal(await layers.count(), 0);
    for (const type of ['update', 'replace', 'click']) {
      await stop();
      await start();
      await page.evaluate((mode) => {
        window.shortcut = mode;
      }, type);
      const before = (await calls()).length;
      await articles.first().press('l');
      await layers.first().waitFor({ state: 'attached' });
      await articles.first().press('l');
      assert.equal(await layers.count(), 1, 'one burst for shortcut ' + type);
      assert.equal((await calls()).length, before + 2);
      await checkOrigin(first.locator('.glyph'));
    }
    await stop();
    await start();
    await first.evaluate((b) => {
      b.style.cssText = 'position: fixed; top: 1px; left: 1px;';
    });
    await first.click();
    await freeze(430);
    const centres = await bees.evaluateAll((nodes) =>
      nodes.map((svg) => {
        const box = svg.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
      }),
    );
    assert.ok(
      centres.every(([x, y]) => x > 0 && y > 0),
      'near the edge, the swarm banks into view',
    );
    await first.click();
    await first.evaluate((b) => {
      b.style.cssText = '';
    });
    await stop();
    await start();
    await first.evaluate((b) => {
      for (let i = 0; i < 10; i++) b.click();
    });
    assert.equal(await layers.count(), 3, 'cap concurrent bursts');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await layers.first().waitFor({ state: 'detached' });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await first.click();
    await stop();
    await first.click();
    await first.click();
    assert.equal(await layers.count(), 0);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.equal(
      await articles.nth(0).locator('[data-testid="tweetText"]').innerText(),
      'The first wildflowers of the season.',
    );
    if (!mobile) {
      // Both independent switches run on X. Enabling or removing one must leave
      // the other installed and never invoke a neighbouring native action.
      await page.evaluate(() => {
        document.querySelector('article > small').remove();
        document.querySelector('input').value = '';
        document.querySelector('article > strong').outerHTML =
          '<div data-testid="User-Name"><a href="/orchard">Orchard Studio</a> <small>@orchard · 5m</small></div>';
        document.body.insertAdjacentHTML(
          'beforeend',
          '<aside data-testid="UserCell"><a href="/orchard">Orchard</a>' +
            '<button data-testid="123-follow">Follow</button></aside>',
        );
        document.querySelector('article button').dataset.testid = 'like';
      });
      const garden = { ...localFeatured('orbit'), id: 'test-garden', featuredKey: 'orbit' };
      await start();
      assert.equal((await page.evaluate(cssCode(garden))).ok, true);
      assert.equal((await page.evaluate(jsCode(garden))).ok, true);
      const card = page.locator('[data-bd-flight-card="orchard"]');
      await card.waitFor({ state: 'attached' });
      await page.evaluate(() =>
        document.getAnimations().forEach((a) => {
          if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish();
        }),
      );
      const before = (await calls()).length;
      await first.click();
      await freeze(277);
      assert.equal(await bees.count(), 11);
      await checkOrigin(first.locator('.glyph'));
      if (proof) await page.screenshot({ path: join(proof, 'garden.png') });
      await stop();
      assert.equal(await layers.count(), 0);
      assert.equal(await card.count(), 1);
      await first.click();
      await start();
      await first.click();
      assert.equal((await page.evaluate(undoCode(garden.id))).ok, true);
      assert.equal(await bees.count(), 11);
      assert.equal(await page.locator('[data-bd-flight-card],#bd-orbit-art,html[data-bd-orbit]').count(), 0);
      assert.deepEqual((await calls()).slice(before), ['click-like', 'click-unlike', 'click-like']);
      await stop();
      assert.equal(await layers.count(), 0);
      console.log('X Garden + Pollinate independent switches and native Like coexisted');
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requested, []);
    console.log(
      mobile ? 'Studio mobile' : 'Chrome user script desktop',
      count,
      'bees, Like/Unlike, shortcut, scroll alignment, reduced motion, cleanup passed',
    );
  } finally {
    await context.close();
  }
}
try {
  await verify(production, false);
  await verify(studio, true);
} finally {
  await browser.close();
}
