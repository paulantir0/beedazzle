// Optional offline regression check. Run with Playwright installed or specify PLAYWRIGHT_PATH.
// No Spotify account, media or network. Both hosts use local HTML and the packaged mod.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL,
  args: ['--disable-background-networking', '--disable-dev-shm-usage', '--disable-gpu'],
});
const mod = { id: 'test-needle', enabled: true, ...localFeatured('needle') };
function row(n, linked) {
  const name = 'Test record ' + n;
  const art = linked ? 'https://i.scdn.co/image/' + n : 'spotify:image:' + String(n).padStart(40, '0');
  const title = '<div data-encore-id="text" dir="auto">' + name + '</div>';
  return (
    '<div role="row" aria-rowindex="' +
    (n + 1) +
    '"><div data-testid="tracklist-row" role="presentation">' +
    '<div aria-colindex="1"><button aria-label="Play ' +
    name +
    '">Play</button></div>' +
    '<div aria-colindex="2"><img width="40" height="40" src="' +
    art +
    '"><div>' +
    (linked ? '<a href="/track/test' + n + '">' + title + '</a>' : title) +
    '<a href="/artist/example">Test artist</a></div></div>' +
    '<div aria-colindex="3"><a href="/album/example">Album</a></div>' +
    '<div aria-colindex="4"><div data-encore-id="text">3:00</div></div></div></div>'
  );
}
async function verify(host, web) {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 1200, height: 700 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(3200);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = 'https://' + host + '/collection/tracks';
  await context.route('**/*', (route) =>
    route.request().url() === url
      ? route.fulfill({
          contentType: 'text/html',
          body:
            '<main><div style="display:flex;width:394px" data-testid="action-bar-row"><div style="width:342px;flex:none">Sort</div></div>' +
            row(1, web) +
            row(2, web) +
            row(3, false) +
            '</main><footer>Test</footer>',
        })
      : route.abort(),
  );
  try {
    await page.goto(url);
    await page.addScriptTag({ path: join(import.meta.dirname, '../desktop/runtime.js') });
    await page.evaluate(() => {
      document.querySelectorAll('[aria-colindex="1"] button').forEach((b) => {
        b.addEventListener(
          'click',
          () => (b.dataset.invocations = String(Number(b.dataset.invocations || 0) + 1)),
        );
      });
    });
    const apply = (mods) =>
      page.evaluate((mods) => globalThis.BeeDazzleHarness.invoke('apply_mods', { mods }), mods);
    assert.ok(!(await apply([mod])).isError);
    const toggle = page.locator('#bd-crates-toggle');
    assert.equal(await toggle.count(), 1);
    assert.ok(
      await toggle.evaluate(
        (el) =>
          el.hasAttribute('data-compact') &&
          el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right,
      ),
    );
    await page.locator('[data-testid=action-bar-row]').evaluate((el) => {
      el.style.width = '790px';
    });
    await page.waitForFunction(() => !document.getElementById('bd-crates-toggle').hasAttribute('data-compact'));
    await toggle.click();
    const root = page.locator('#bd-crates');
    await root.waitFor();
    const count = web ? 2 : 3;
    assert.equal(await root.locator('.list button').count(), count);
    assert.equal(await root.locator('h2').innerText(), 'Test record 1');
    assert.equal(await root.locator('.sleeve p').innerText(), 'Test artist');
    assert.equal(
      await root.locator('.jacket img').getAttribute('src'),
      web ? 'https://i.scdn.co/image/1' : 'spotify:image:' + '1'.padStart(40, '0'),
    );
    await root.getByRole('button', { name: 'Next record', exact: true }).click();
    assert.equal(await root.locator('h2').innerText(), 'Test record 2');
    const position = await root.locator('.room').evaluate((el) => el.style.transform);
    await page.keyboard.press('w');
    await page.waitForFunction(
      (before) => document.querySelector('#bd-crates .room').style.transform !== before,
      position,
    );
    assert.equal(await page.locator('[data-invocations]').count(), 0);
    const play = root.locator('.play');
    const second = page.locator('[aria-rowindex="3"]');
    await play.click();
    assert.equal(await second.locator('button').getAttribute('data-invocations'), '1');
    // The same DOM node now represents another track. A stale selection cannot start it.
    if (web)
      await second.locator('a[href^="/track"]').evaluate((el) => el.setAttribute('href', '/track/different'));
    else
      await second.locator('[aria-colindex="2"] [dir=auto]').evaluate((el) => {
        el.textContent = 'New title';
      });
    await play.evaluate((b) => b.click());
    assert.equal(await second.locator('button').getAttribute('data-invocations'), '1');
    assert.ok(await play.isDisabled());
    await page.keyboard.press('Escape');
    await root.waitFor({ state: 'detached' });
    await toggle.click();
    await root.waitFor();
    await apply([]);
    assert.equal(await page.locator('#bd-crates, #bd-crates-toggle').count(), 0);
    assert.equal(await page.locator('[data-testid=tracklist-row]').count(), 3);
    assert.deepEqual(errors, []);
    console.log(host + ' offline fixture passed');
  } finally {
    await context.close();
  }
}
try {
  await verify('xpui.app.spotify.com', false);
  await verify('open.spotify.com', true);
} finally {
  await browser.close();
}
