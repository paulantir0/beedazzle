// Run the regular BeeDazzle extension in a disposable, network-isolated Chromium
// profile. Use the real permission switch and registration, never a live account.
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fixtures, styles } from './browser-fixtures.mjs';
import { featured } from '../../extension/featured/index.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const extension = resolve(process.argv[2] || join(import.meta.dirname, '../../extension'));
const out = process.env.PROOF;
if (out) await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), 'bd-main-ui-'));
const ctx = await chromium.launchPersistentContext(join(temp, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: 1300, height: 850 },
  args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
});
ctx.setDefaultTimeout(8000);
const errors = [];
try {
  await ctx.route(/^https?:/, async route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (!Object.hasOwn(fixtures, hostname) || route.request().resourceType() !== 'document') return route.abort();
    await route.fulfill({contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' + styles +
      '<body>' + fixtures[hostname](pathname) + '</body>'});
  });
  const worker = ctx.serviceWorkers().find(w => w.url().startsWith('chrome-extension:')) ||
    await ctx.waitForEvent('serviceworker', { predicate: w => w.url().startsWith('chrome-extension:') });
  const home = worker.url().split('/background.js')[0];
  const id = new URL(home).hostname;
  const tab = await ctx.newPage();
  await tab.goto('https://open.spotify.com/collection/tracks');
  await tab.bringToFront();
  const open = async file => {
    const p = ctx.waitForEvent('page', { predicate: p => p.url() === home + '/' + file });
    await worker.evaluate(file => chrome.tabs.create({ url: chrome.runtime.getURL(file), active:false }), file);
    const view = await p;
    view.on('pageerror', e => errors.push(e.message));
    await view.setViewportSize({ width: 400, height: 790 });
    await view.waitForLoadState();
    return view;
  };
  const screen = async (page, name) => {
    if (out) await page.screenshot({ path: join(out, name + '.png'), animations:'disabled' });
  };
  const panel = await open('quickpanel.html');
  await tab.bringToFront();
  await panel.reload();
  await panel.locator('#host').filter({hasText: 'open.spotify.com'}).waitFor({timeout:2500});
  await panel.locator('#site').click();
  const add = key => panel.locator('[data-add-featured="' + key + '"]');
  const row = key => panel.locator('[data-featured="' + key + '"]');
  await add('needle').waitFor();
  await screen(panel, 'spotify-available');
  const allowed = () => worker.evaluate(async () => {
    try { await chrome.userScripts.getScripts(); return true; } catch { return false; }
  });
  if (!await allowed()) {
    await add('needle').click();
    await panel.locator('#featured-error').waitFor();
    assert.match(await panel.locator('#featured-error').innerText(), /user scripts/i);
    assert.equal(await tab.locator('#bd-crates-toggle').count(), 0);
    console.log('Permission off: save refused without leaving a button.');
    const settings = await ctx.newPage();
    await settings.goto('chrome://extensions/?id=' + id);
    await settings.locator('extensions-detail-view').waitFor();
    const allow = settings.locator('#allow-user-scripts');
    await allow.locator('cr-toggle').click();
    await settings.close();
    await tab.bringToFront();
    await panel.reload();
    if (await panel.locator('#site-menu').isHidden()) await panel.locator('#site').click();
    console.log('Allow User Scripts:', await allowed());
  }

  assert.ok(await allowed());
  const menu = async () => {
    if (await panel.locator('#site-menu').isHidden()) await panel.locator('#site').click();
  };
  const check = async (key, on) => {
    // The checkbox changes before Chrome has finished registration/cleanup.
    await panel.evaluate(() => navigator.locks.request('beedazzle-mod-edit', () => true));
    if (key === 'pollinate') {
      await tab.locator('button[data-testid=like]').click();
      if (on) {
        await tab.waitForSelector('[data-bd-pollinate] svg', {state:'attached'});
        assert.equal(await tab.locator('[data-bd-pollinate] svg').count(),11);
        await tab.waitForSelector('[data-bd-pollinate]', {state:'detached'});
      } else assert.equal(await tab.locator('[data-bd-pollinate]').count(),0);
    } else if (key === 'liftoff') {
      await tab.waitForFunction(expected =>
        getComputedStyle(document.getElementById('app-mount')).getPropertyValue('--bd-pad-photo').includes('data:image/avif') === expected, on);
    } else {
      const selector = { needle:'#bd-crates-toggle', orbit:'[data-bd-flight-card]', shuffle:'#bd-next-open', alpine:'html[data-bd-alpine]' }[key];
      await tab.locator(selector).waitFor({state:on?'attached':'detached'});
      if (on) assert.equal(await tab.locator(selector).count(), 1);
    }
  };
  const changes = () => worker.evaluate(async () => Object.values((await chrome.storage.local.get('mods')).mods || {}).map(m=>[m.featuredKey,m.enabled]));
  for (const {key,host} of featured) {
    if (key !== 'needle') {
      await tab.goto('https://' + host + '/');
      await tab.bringToFront();
      await panel.reload();
    }
    await panel.locator('#host').filter({hasText:host}).waitFor();
    await menu();
    await add(key).waitFor();
    assert.equal(await panel.locator('[data-add-featured]').count(),host === 'x.com'? 2:1);
    await add(key).press('Enter');
    await row(key).waitFor();
    assert.deepEqual(await changes(),[[key,true]]);
    await check(key,true);
    if (key === 'needle') {
      await screen(panel,'spotify-added');
      await tab.locator('#bd-crates-toggle').click();
      await tab.locator('#bd-crates, #bd-vinyl').waitFor();
      await tab.keyboard.press('Escape');
      await tab.locator('#bd-crates, #bd-vinyl').waitFor({state:'detached'});
    }
    await tab.reload();
    await check(key,true);
    await menu();
    const toggle = row(key).locator('input[type=checkbox]');
    assert.ok(await toggle.isChecked());
    await toggle.press('Space');
    await check(key,false);
    assert.deepEqual(await changes(),[[key,false]]);
    await menu();
    assert.ok(!await toggle.isChecked());
    await toggle.press('Space');
    await check(key,true);
    await menu();
    await row(key).locator('button.remove').press('Enter');
    await check(key,false);
    await add(key).waitFor();
    assert.deepEqual(await changes(),[]);
    console.log('OK', host, key, 'add, reload, disable, enable, delete');
  }
  const side = await open('sidepanel.html');
  await tab.bringToFront();
  await side.reload();
  await side.locator('[data-add-featured="alpine"]').waitFor();
  await side.locator('[data-add-featured="alpine"]').click();
  await check('alpine',true);
  const remove = side.locator('[data-featured="alpine"] button.remove');
  await remove.press('Enter');
  assert.equal(await remove.textContent(), 'Delete?');
  await remove.press('Enter');
  await check('alpine',false);
  assert.deepEqual(await changes(),[]);
  console.log('OK advanced settings');

  console.log('Extension case complete', errors);
  assert.deepEqual(errors, []);
} catch(e) {
  const reports = [];
  for (const p of ctx.pages()) {
    if (p.url().startsWith('chrome-extension:')) reports.push([p.url().split('/').pop(), (await p.locator('body').innerText({timeout:600}).catch(()=>'' )).slice(0,380)]);
  }
  console.error('Panel diagnostics', reports, errors);
  throw e;
} finally {
  await ctx.close();
  await rm(temp, { recursive:true, force:true });
}
