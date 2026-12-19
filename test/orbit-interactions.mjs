// Offline smoke test for the production X user script. All pages use a synthetic timeline.
// PLAYWRIGHT_PATH=/path/to/playwright/index.mjs PLAYWRIGHT_CHANNEL=chrome node test/orbit-interactions.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
import { cssCode, jsCode, undoCode } from '../extension/shared.js';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const mod = { id: 'test-orbit', featuredKey: 'orbit', ...localFeatured('orbit') };
const post = (name, handle, copy) => `<article data-testid="tweet">
<div class="avatar">${name[0]}</div>
<div class="content">
  <div class="row"><div class="identity"><div data-testid="User-Name"><a href="/${handle}">${name}</a> <span>@${handle} · 3h</span></div></div><button data-testid="caret">···</button></div>
  <div data-testid="tweetText">${copy}</div>
  <div role="group"><button data-testid="reply">Reply</button><button data-testid="like">Like</button><button>Share</button></div>
</div></article>`;
const home = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}
body {margin:0; color:#0f1419; background:white; font:15px/20px Arial,sans-serif}
button,a{appearance:none;font:inherit;text-decoration:none;color:inherit;cursor:pointer}
button{border:0;background:transparent;padding:1px 6px}
.layout{margin:auto;display:grid;align-items:start;width:min(1250px,100%);grid-template-columns:270px 600px 380px}
header{padding:14px 18px 0 6px}nav{margin-top:15px}
nav a{display:block;font-size:20px;padding:5px 0}nav a>div{width:fit-content;min-width:126px;padding:12px 20px 12px 16px}
nav a[aria-current]{font-weight:bold}
header button{font-weight:bold;width:230px;height:52px;border-radius:40px;margin-top:12px}
main{min-height:100vh;border-inline:1px solid #e9eff2}
[role=tablist]{display:flex;align-items:center;gap:42px;padding:18px 16px;border-bottom:1px solid #caddcd}
article {display:flex;gap:9px;padding:13px 16px 6px;border-bottom:1px solid #caddcd}
.content {flex:1;min-width:0}.row,[role=group]{display:flex;justify-content:space-between;align-items:center}
.avatar{width:40px;height:40px;border-radius:50%;background:#fbe3ac;color:#2f3620;display:grid;place-items:center;font-weight:bold}
[data-testid=User-Name] a{font-weight:bold}
[data-testid=User-Name] span,[role=group],p{color:#536471}
[role=group]{margin-top:12px;font-size:13px}
aside{margin:12px 0 0 30px}aside section,aside form{padding:14px 16px;margin:0 0 15px}
h2 {font-size:20px;margin:0 0 16px}
[data-testid=UserCell] {display:flex;justify-content:space-between;align-items:center;padding-block:8px}
[data-testid=UserCell] button{font-weight:700;padding:4px 13px;background:#0f1419;color:white;border-radius:18px}
@media(max-width:1250px){.layout{width:min(870px,100%);grid-template-columns:270px 1fr}aside{display:none}}
@media(max-width:780px){.layout{display:block;width:min(600px,100%)}header{display:none}[role=tablist]{gap:12px}}
</style><div class="layout">
<header role="banner"><strong>𝕏</strong><nav>
${['Home', 'Explore', 'Notifications', 'Chat', 'Calls', 'Grok', 'Subscription', 'Money', 'History', 'Profile', 'More'].map((s, i) => '<a ' + (i === 0 ? 'aria-current="page"' : '') + ' href="/' + s.toLowerCase() + '"><div>' + s + '</div></a>').join('')}
</nav><button data-testid="SideNav_NewTweet_Button">Post</button></header>
<main data-testid="primaryColumn"><div role="tablist"><b role="tab" aria-selected="true">For you</b><span>Following</span><span>Software</span></div>
${post('Sunny Meadows', 'sunny', 'I finally figured out why my garden is so quiet. The bees are on a pollen break.')}
${post('Flora Finch', 'flora', 'A little late summer bloom on the windowsill.')}
${post('Quiet Pines', 'pines', 'The weather this morning felt like an old film.')}
</main>
<aside data-testid="sidebarColumn"><form role="search">Search</form><section role="region" aria-label="News"><h2>Today’s News</h2>
<strong>City garden welcomes its first pollinators</strong><p>Local · 21 posts</p>
<strong>Late summer seedlings take root</strong><p>Nature · 42 posts</p></section>
<section role="region" aria-label="People"><h2>Who to follow</h2>
<div data-testid="UserCell"><a href="/sunny">Sunny Meadows</a><button data-testid="1-follow" aria-label="Follow @sunny">Follow</button></div>
<div data-testid="UserCell"><a href="/flora">Flora Finch</a><button data-testid="2-unfollow" aria-label="Following @flora">Following</button></div>
</section></aside></div>`;
const about = `<!doctype html><main data-testid="primaryColumn"><h1><span>@sunny</span></h1>
<div role="tab" hidden><span>Account based in</span><span>Hidden field</span></div>
<div role="tab"><span><span>Account based in</span></span><span>United States</span></div></main>`;
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL,
  args: ['--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking'],
});
const ctx = await browser.newContext({
  offline: true,
  viewport: { width: 1920, height: 945 },
  serviceWorkers: 'block',
});
const errors = [],
  requests = [];
ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
await ctx.route('**/*', (r) => {
  const { origin, pathname } = new URL(r.request().url());
  if (origin !== 'https://x.com' || !['/home', '/sunny/about'].includes(pathname)) return r.abort();
  requests.push(pathname);
  return r.fulfill({ contentType: 'text/html', body: pathname === '/home' ? home : about });
});
const page = await ctx.newPage();
const capture = async (name) => {
  if (!process.env.OUTPUT) return;
  await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.effect.getTiming().iterations === 1)
      .forEach((a) => a.finish()),
  );
  await page.screenshot({ path: join(process.env.OUTPUT, name + '.png') });
};
const apply = async (p) => {
  assert.ok((await p.evaluate(cssCode(mod))).ok);
  const result = await p.evaluate(jsCode(mod));
  assert.ok(result.ok, result.error);
};
try {
  page.setDefaultTimeout(6600);
  await page.goto('https://x.com/home');
  const before = await page.locator('[data-testid=tweetText]').allTextContents();
  await page.evaluate(() => {
    window.actions = [];
    document.querySelector('[data-testid="1-follow"]').onclick = function () {
      if (this.dataset.testid === '1-follow') {
        actions.push('follow');
        this.dataset.testid = '1-unfollow';
        this.setAttribute('aria-label', 'Following @sunny');
        this.textContent = 'Following';
      } else {
        actions.push('request');
        const d = document.createElement('dialog'),
          b = document.createElement('button');
        b.innerText = 'Confirm';
        b.addEventListener('click', () => actions.push('unfollow'));
        d.append(b);
        document.body.append(d);
        d.showModal();
      }
    };
    document.querySelector('[data-testid="2-unfollow"]').onclick = () => actions.push('other');
  });
  await apply(page);
  const card = page.locator('[data-bd-flight-card=sunny]');
  const quick = card.locator('button');
  const native = page.locator('[data-testid="1-follow"],[data-testid="1-unfollow"]');
  const art = page.locator('#bd-orbit-art');
  const log = () => page.evaluate(() => window.actions);
  assert.equal(await art.locator('canvas').count(), 4);
  assert.equal(await art.locator('img.back').count(), 2);
  assert.equal(await art.locator('.bd-pollen i').count(), 28);
  assert.ok(await art.evaluate((host) => host.inert && getComputedStyle(host).pointerEvents === 'none'));
  assert.deepEqual(requests, ['/home']);
  assert.equal(await quick.innerText(), 'Follow');
  assert.equal(await card.locator('a').innerText(), 'Account location');
  assert.equal(await page.locator('[data-bd-flight-card=pines] button').innerText(), 'Profile ↗');
  assert.ok(await card.evaluate((n) => n.previousElementSibling.matches('.row')));
  await quick.evaluate((b) => b.click());
  assert.deepEqual(await log(), []);
  const tab = ctx.waitForEvent('page');
  await card.locator('a').click();
  const child = await tab;
  await child.waitForSelector('[role=tab]:visible');
  await apply(child);
  await card.getByText('United States', { exact: true }).waitFor();
  assert.deepEqual(requests, ['/home', '/sunny/about']);
  await child.close();
  await page.bringToFront();
  await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.effect.getTiming().iterations === 1)
      .forEach((a) => a.finish()),
  );
  await page.locator('[data-bd-flight-card=flora] button').hover();
  await capture('garden-day');
  // Switching labels must not briefly draw Following and Unfollow over each other.
  assert.equal(
    await page.locator('[data-bd-flight-card=flora] button').evaluate((b) => getComputedStyle(b).color),
    'rgba(0, 0, 0, 0)',
  );
  const fallback = page.locator('[data-bd-flight-card=pines] button');
  await page.evaluate(() => {
    const menu = document.querySelectorAll('article [data-testid=caret]')[2];
    menu.setAttribute('aria-haspopup', 'menu');
    menu.onclick = () => (menu.dataset.clicked = String(Number(menu.dataset.clicked || 0) + 1));
    const hover = document.createElement('aside');
    hover.dataset.testid = 'HoverCard';
    hover.innerHTML =
      '<a href="/flora">Flora</a> <span>@flora</span> <div data-testid="accountBasedIn"><span>Account based in</span><span>Europe</span></div>';
    document.body.append(hover);
  });
  await page.locator('[data-bd-flight-card=flora]').getByText('Europe', { exact: true }).waitFor();
  await page.locator('[data-bd-flight-card=pines] button[data-action=menu]').waitFor();
  await fallback.evaluate((b) => b.click());
  assert.equal(await page.locator('[data-testid=caret][data-clicked]').count(), 0);
  await fallback.click();
  assert.equal(await page.locator('[data-testid=caret][data-clicked="1"]').count(), 1);
  assert.deepEqual(await log(), []);
  await page.locator('[data-testid=HoverCard]').evaluate((box) => box.remove());
  await quick.click();
  await card.locator('[data-action=unfollow]').waitFor();
  assert.equal(await quick.innerText(), 'Following');
  assert.deepEqual(await log(), ['follow']);
  assert.equal(await quick.evaluate((b) => getComputedStyle(b, '::before').content), 'none');
  await quick.click();
  assert.deepEqual(await log(), ['follow']);
  await page.mouse.move(12, 9);
  await quick.hover();
  assert.equal(await quick.evaluate((b) => getComputedStyle(b, '::before').content), '"Unfollow"');
  await page.waitForTimeout(760);
  await quick.click();
  assert.deepEqual(await log(), ['follow', 'request']);
  assert.equal(await page.getByRole('dialog').isVisible(), true);
  await page.getByRole('dialog').evaluate((d) => d.remove());
  console.log('Author controls, deliberate lookup, trusted delegation and untouched confirmation passed.');
  await native.evaluate((btn) => btn.setAttribute('aria-label', 'Following @wrong'));
  await card.locator('button[data-action=profile]').waitFor();
  await native.evaluate((btn) => btn.setAttribute('aria-label', 'Following @sunny'));
  await card.locator('button[data-action=unfollow]').waitFor();
  await native.evaluate((btn) => {
    const other = btn.cloneNode(false);
    other.dataset.testid = '1-follow';
    other.textContent = 'Follow';
    other.setAttribute('aria-label', 'Follow @sunny');
    btn.after(other);
  });
  await card.locator('button[data-action=profile]').waitFor();
  assert.equal(await quick.innerText(), 'Profile ↗');
  await page.locator('[data-testid="1-follow"]').evaluate((b) => b.remove());
  await card.locator('button[data-action=unfollow]').waitFor();
  await page.evaluate(() =>
    document.querySelector('article').append(document.querySelector('[data-testid="1-unfollow"]')),
  );
  await quick.waitFor({ state: 'hidden' });
  await page
    .locator('article [data-testid="User-Name"] a')
    .first()
    .evaluate((a) => (a.href = '/recycled'));
  await page.locator('[data-bd-flight-card=recycled]').waitFor();
  assert.ok(!(await page.locator('[data-bd-flight-card=recycled]').textContent()).includes('United States'));
  assert.equal(await page.locator('[data-bd-flight-card=recycled] button').textContent(), 'Profile ↗');
  assert.deepEqual(await log(), ['follow', 'request']);
  await page.evaluate(() => {
    document.body.style.backgroundColor = 'rgb(0,0,0)';
    document.body.style.color = 'white';
    const quote = document.createElement('article');
    quote.dataset.testid = 'tweet';
    const link = document.createElement('div');
    link.role = 'link';
    link.append(document.querySelector('article .row').cloneNode(true));
    quote.append(link);
    document.querySelector('main').append(quote);
  });
  await page.locator('html[data-bd-orbit=night]').waitFor();
  assert.equal(await page.locator('[data-bd-flight-card]').count(), 3);
  await page.evaluate(() => {
    document.querySelectorAll('article')[3].remove();
    const first = document.querySelector('article');
    first.querySelector('[data-testid="User-Name"] a').href = '/sunny';
    document.querySelector('[data-testid="UserCell"]').append(first.querySelector('[data-testid="1-unfollow"]'));
  });
  await card.locator('button[data-action=unfollow]').waitFor();
  await page.mouse.move(10, 10);
  await capture('garden-night');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await apply(page);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.bd-vine.west')).width === '0px');
  assert.equal(await art.count(), 1);
  assert.equal(await page.locator('[data-bd-flight-card]').count(), 3);
  assert.equal(await art.evaluate((n) => n.getAnimations({ subtree: true }).length), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('garden-mobile');
  assert.deepEqual(await page.locator('[data-testid=tweetText]').allTextContents(), before);
  assert.equal((await page.evaluate(undoCode(mod.id))).ok, true);
  assert.equal(
    await page.locator('#bd-orbit-art,[data-bd-flight-card],[data-bd-orbit],style[data-beedazzle]').count(),
    0,
  );
  assert.deepEqual(await log(), ['follow', 'request']);
  assert.deepEqual(requests, ['/home', '/sunny/about']);
  assert.deepEqual(errors, []);
  console.log(
    'Conflicts, recycled rows, quote boundaries, day and night themes, mobile, reduced motion and complete removal passed.',
  );
} finally {
  await browser.close();
}
