// Optional offline integration check. Set PLAYWRIGHT_PATH to a local Playwright module.
// All issues are fixtures. The installed app and user's calendars are never touched.
import { strict as assert } from 'node:assert';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
import { cssCode, jsCode, undoCode } from '../extension/shared.js';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL,
  headless: true,
  args: ['--disable-background-networking', '--disable-gpu', '--disable-dev-shm-usage'],
});
const url = 'https://linear.app/studio/team/BEE/all';
const mod = { id: 'test-shuffle', enabled: true, ...localFeatured('shuffle') };
const output = process.env.SHUFFLE_SCREENSHOTS;
const issues = [
  'Launch BeeDazzle',
  'Cut the trailer',
  'Tune bee flight',
  'Finish dark mode',
  'Ship record room',
  'Check keyboard nav',
  'Animate reactions',
  'Publish changelog',
];
function row(i, title = issues[i] ?? 'Issue ' + i) {
  const id = 'BEE-' + (241 - i);
  return (
    '<a role="row" href="/studio/issue/' +
    id +
    '/fixture?private=never-export">' +
    '<strong>' +
    id +
    '</strong><span title="' +
    title +
    '">' +
    title +
    '</span>' +
    '<span data-testid="issue-status">Todo</span><span aria-label="Assignee: cam"></span>' +
    '<span data-testid="issue-label">Motion</span></a>'
  );
}
const fixture = `<!doctype html><meta charset="utf-8"><style>
body {margin:0;background:#101114;color:#ededf2;font:13px system-ui}
main {position:absolute;inset:0 0 0 187px;background:#141518;overflow:auto;border-left:1px solid #26272c}
nav {display:flex;flex-direction:column;gap:21px;padding:20px}
[role=tablist],header {display:flex;gap:20px;align-items:center;height:40px;padding-left:18px;border-bottom:1px solid #27272d}
button {padding:7px;color:inherit;background:none;border:none}
a {display:flex;color:inherit;gap:16px;padding:8px 17px;text-decoration:none}
[hidden]{display:none}
@media(max-width:760px){nav{display:none}main{left:0}}
</style>
<nav>BeeDazzle <b>Inbox</b><b>My issues</b><b>Projects</b><b>Views</b><b>Issues</b></nav>
<main><header>BeeDazzle 　›　 Issues</header>
<div role="tablist"><button role="tab">All issues</button><button role="tab">Active</button><button role="tab">Backlog</button></div>
<div id="rows">${issues.map((name, i) => row(i, name)).join('')}</div>
<a href="/studio/issue/bee-241/duplicate">Duplicate</a>
<a hidden href="/studio/issue/BEE-800/hidden">Invisible</a>
<a href="/studio/issue/INVALID">Malformed</a>
<a href="/other/issue/BEE-810/other">Different workspace</a>
<a href="https://different.invalid/studio/issue/BEE-900/other">Foreign domain</a>
</main>`;
const context = await browser.newContext({
  offline: true,
  serviceWorkers: 'block',
  viewport: { width: 1470, height: 790 },
});
const page = await context.newPage();
page.setDefaultTimeout(5500);
const errors = [],
  unexpected = [];
page.on('pageerror', (error) => errors.push(error.message));
await context.route('**/*', (route) => {
  if (route.request().url() === url) return route.fulfill({ contentType: 'text/html', body: fixture });
  unexpected.push(route.request().url());
  return route.abort();
});
const shot = async (name) => {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, name + '.png') });
};
const root = page.locator('#bd-next');
const open = page.locator('#bd-next-open'),
  spin = root.locator('.wheel button');
const boxes = root.locator('.issues input'),
  winner = root.locator('[data-picked]');
const use = (enabled) =>
  page.evaluate(
    async (args) => {
      const result = await globalThis.BeeDazzleHarness.invoke('apply_mods', { mods: args });
      if (result.isError) throw new Error(result.content);
    },
    enabled ? [mod] : [],
  );
const settled = () => page.waitForFunction(() => document.getElementById('bd-next')?.dataset.phase === 'won');
async function assertCentered() {
  const distance = await root.locator('.face').evaluate((node) => {
    const center = (element) => {
      const r = element.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    };
    const a = center(node),
      b = center(node.querySelector('.rotor'));
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  });
  assert.ok(distance < 10, 'Wheel shifted by ' + distance + ' pixels');
}
try {
  await page.goto(url);
  await page.addScriptTag({ path: join(import.meta.dirname, '../desktop/runtime.js') });
  await page.evaluate(() => {
    document.querySelector('main').addEventListener('click', (event) => {
      event.preventDefault();
      document.body.dataset.clicked = event.target.closest('a').pathname;
    });
  });
  await use(true);
  await open.click();
  assert.equal(await boxes.count(), 8);
  assert.equal(await root.locator('.wheel text').count(), 8);
  assert.equal(await open.textContent(), 'Issue wheel');
  if (output) await page.waitForTimeout(775);
  await assertCentered();
  await shot('ready');
  await spin.click();
  assert.equal(await spin.isDisabled(), true);
  if (output) await page.waitForTimeout(1040);
  await assertCentered();
  await shot('spinning');
  await settled();
  const id = await winner.locator('small').textContent();
  const title = issues[241 - Number(id.slice(4))];
  assert.equal(await root.locator('.result').textContent(), title);
  assert.equal(await root.locator('[data-won] .code').textContent(), id);
  assert.deepEqual(await root.locator('dd').allTextContents(), ['Todo', 'cam', 'Motion']);
  if (output) await page.waitForTimeout(400);
  await assertCentered();
  await shot('picked');
  console.log('Loaded eight unique issues, wheel and selected row matched', id);
  await root.locator('.calendar').first().click();
  if (output) await page.waitForTimeout(370);
  await shot('calendar');
  const [download] = await Promise.all([page.waitForEvent('download'), root.getByText('Save .ics').click()]);
  const calendar = await readFile(await download.path(), 'utf8');
  assert.equal(download.suggestedFilename(), id + '.ics');
  assert.ok(calendar.includes('SUMMARY:' + id + ' ' + title));
  assert.ok(calendar.includes('URL:https://linear.app/studio/issue/' + id + '\r\n'));
  assert.doesNotMatch(calendar, /ATTENDEE|private|never-export/);
  assert.equal(await page.locator('[data-clicked]').count(), 0);
  await root.locator('a.active').click();
  assert.equal(await page.locator('body').getAttribute('data-clicked'), '/studio/issue/' + id + '/fixture');
  await root.waitFor({ state: 'hidden' });
  console.log('Calendar file and native link behavior passed.');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    document.body.style.backgroundColor = 'white';
    document.body.style.color = '#23252b';
    document.querySelector('main').style.backgroundColor = '#fff';
    document.documentElement.dataset.theme = 'light';
  });
  await page.setViewportSize({ width: 938, height: 640 });
  await open.click();
  await boxes.first().uncheck();
  assert.equal(await root.locator('.wheel text').count(), 7);
  await spin.focus();
  await page.keyboard.press('Space');
  await settled();
  assert.notEqual(await winner.locator('small').textContent(), 'BEE-241');
  assert.equal(await root.locator('.odds').textContent(), 'Each issue has a 1 in 7 chance.');
  await shot('light');
  await root.locator('.next button.secondary').click();
  await settled();
  assert.notEqual(await winner.locator('small').textContent(), 'BEE-241');
  await root.getByRole('button', { name: 'Select all' }).click();
  await root.getByRole('button', { name: 'Clear selection' }).click();
  assert.ok(await spin.isDisabled());
  await boxes.nth(2).check();
  await spin.click();
  assert.equal(await winner.locator('small').textContent(), 'BEE-239');
  assert.equal(await root.locator('.result').textContent(), 'Tune bee flight');
  await shot('one');
  await page.keyboard.press('Escape');
  await root.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement.id === 'bd-next-open');
  console.log('Keyboard spin, seven-item exclusions, respin, empty and single issue passed.');

  for (const [width, height] of [
    [390, 742],
    [742, 660],
    [1320, 558],
  ]) {
    await page.setViewportSize({ width, height });
    await open.click();
    await spin.click();
    await settled();
    const dimensions = await root.evaluate((d) => ({
      client: d.clientWidth,
      scroll: d.scrollWidth,
      rotor: d.querySelector('.wheel').getBoundingClientRect().width,
      close: d.querySelector('.details .ghost').getBoundingClientRect().top,
    }));
    assert.ok(dimensions.client >= dimensions.scroll - 2, JSON.stringify(dimensions));
    assert.ok(dimensions.rotor > 180, JSON.stringify(dimensions));
    assert.ok(dimensions.close >= 0 && dimensions.close < height, JSON.stringify(dimensions));
    await shot('layout-' + width);
    await root.getByRole('button', { name: 'Back to issues (Esc)', exact: true }).click();
    await root.waitFor({ state: 'hidden' });
  }
  console.log('Phone, compact, and short desktop layouts passed.');

  await page.setViewportSize({ width: 1180, height: 670 });
  await page.locator('#rows').evaluate(
    (target, html) => {
      target.innerHTML = html;
    },
    Array.from({ length: 187 }, (_, i) => row(i)).join(''),
  );
  await open.click();
  assert.equal(await boxes.count(), 187);
  await spin.click();
  assert.equal(await winner.count(), 1);
  assert.equal(
    await root.locator('a.active').getAttribute('href'),
    'https://linear.app/studio/issue/' +
      (await winner.locator('small').textContent()) +
      '/fixture?private=never-export',
  );
  assert.equal(
    await root.locator('.readout .code').textContent(),
    await winner.locator('small').textContent(),
  );
  await shot('many');
  await page.evaluate(() => {
    history.pushState(null, '', '/studio/team/BEE/closed');
    document.getElementById('rows').replaceChildren();
  });
  await root.waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    history.replaceState(null, '', '/studio/team/BEE/all');
  });
  await page.locator('#rows').evaluate(
    (target, html) => {
      target.innerHTML = html;
    },
    issues.map((name, i) => row(i, name)).join(''),
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open.click();
  await spin.click();
  assert.equal(await spin.isDisabled(), true);
  console.log('Large issue pool, native route change, and reload passed.');

  await use(false);
  assert.equal(await page.locator('#bd-next-open,#bd-next').count(), 0);
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
  // Execute the normal Chrome wrappers on the same private, offline page.
  // Reapplying a saved change during a spin must clean up the previous run.
  const web = { ...mod, featuredKey: 'shuffle' };
  const inject = async () => {
    assert.ok((await page.evaluate(cssCode(web))).ok);
    assert.ok((await page.evaluate(jsCode(web))).ok);
  };
  await inject();
  await open.click();
  await spin.click();
  await inject();
  assert.equal(await open.count(), 1);
  assert.equal(await root.count(), 1);
  assert.equal(await page.locator('style[data-beedazzle]').count(), 1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open.click();
  await spin.click();
  await settled();
  const href = await root.locator('a.active').getAttribute('href');
  await page.evaluate(() => {
    document.querySelectorAll('#rows a').forEach((a) => {
      a.href = '/studio/issue/OTHER-1/changed';
    });
    document.body.dataset.clicked = '';
    document.getElementById('bd-next').addEventListener('click', (e) => {
      if (e.target.matches('a')) {
        e.preventDefault();
        document.body.dataset.safe = e.target.href;
      }
    });
  });
  await root.locator('a.active').click();
  assert.equal(await page.locator('body').getAttribute('data-safe'), href);
  assert.equal(await page.locator('body').getAttribute('data-clicked'), '');
  assert.ok((await page.evaluate(undoCode(mod.id))).ok);
  assert.equal(await page.locator('#bd-next-open, #bd-next, style[data-beedazzle]').count(), 0);
  console.log('Chrome wrappers, reapplication during a spin, row reuse and undo passed.');
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  console.log('No unexpected requests, runtime errors or leftover UI.');
} finally {
  await browser.close();
}
