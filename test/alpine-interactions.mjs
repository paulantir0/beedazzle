// Run node test/alpine-interactions.mjs with Playwright installed or set PLAYWRIGHT_PATH.
// A local day/week fixture exercises the packaged extension code. No calendar or login is used.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
import { cssCode, jsCode, undoCode } from '../extension/shared.js';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const mod = { ...localFeatured('alpine'), id: 'alpine-test', featuredKey: 'alpine' };
const url = 'https://calendar.google.com/calendar/u/0/r/week';
const hour = 64;
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const tint = ['#1a73e8', '#0a9a71', '#0197a9', '#7950c8', '#da4656'];
const meetings = [
  [0, 11, 1, 'Brunch', 1],
  [1, 9, 1, 'Planning', 0],
  [1, 12.25, 1, 'Lunch', 1],
  [1, 15, 1.5, 'Cut review', 4],
  [2, 10, 1, 'Product sync', 0],
  [2, 11.5, 1.5, 'Design crit', 3],
  [2, 16.5, 1, 'Gym', 2],
  [3, 8.5, 1, 'Standup', 0],
  [3, 10.5, 1.25, 'Trailer export', 4],
  [3, 13, 1, 'Tune bee flight', 0],
  [4, 9.5, 1.5, 'Office hours', 2],
  [4, 13.5, 1, 'Launch retro', 0],
  [4, 16, 1.5, 'Climbing', 1],
  [5, 11, 1.5, 'Demos', 0],
  [5, 14.5, 1.5, 'Recording', 3],
  [6, 17.5, 1, 'Coffee', 1],
];
const time = (h) => (Math.floor(h) % 12 || 12) + (h % 1 ? ':' + (h % 1) * 60 : '');
const badge = (h) =>
  (Math.floor(h) % 12 || 12) + ':' + String((h % 1) * 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
const event = ([, start, length, label, color]) =>
  '<div role="button" data-eventid="' +
  label +
  '" data-eventchip style="top:' +
  start * hour +
  'px;height:' +
  (length * hour - 2) +
  'px;background-color:' +
  tint[color] +
  '">' +
  '<span style="position:absolute;clip:rect(0,0,0,0)">Hidden summary</span>' +
  '<div>' +
  label +
  '</div><span>' +
  time(start) +
  ' – ' +
  time(start + length) +
  (start + length < 12 ? 'am' : 'pm') +
  '</span><span data-dragsource-type="3"></span></div>';
const column = (i) =>
  '<div role="gridcell" data-column-index="' +
  i +
  '">' +
  meetings
    .filter(([j]) => i === j)
    .map(event)
    .join('') +
  '</div>';
const clocks = Array.from({ length: 24 }, (_, i) => '<div>' + time(i) + (i < 12 ? ' AM' : ' PM') + '</div>').join(
  '',
);
const week =
  '<div role="grid"><div class="scroll"><aside>' +
  clocks +
  '</aside>' +
  days.map((_, i) => column(i)).join('') +
  '</div></div>';
const markup = `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><style>
 *{box-sizing:border-box}body{margin:0;font:14px "Google Sans",Arial,system-ui,sans-serif;background:#fff;color:#202124;user-select:none}
 [role=banner]{height:64px;display:flex;align-items:center;gap:25px;padding:0 27px;font:500 22px Arial}
 [role=banner] span{border:1px solid currentColor;border-radius:20px;padding:10px 18px;font-size:14px;margin-left:50px}
 [role=navigation]{position:absolute;top:64px;bottom:0;width:202px;padding:20px;line-height:38px;background:#fff}
 [role=navigation] b{display:block;font-weight:500;color:#1e2e40;border-radius:14px;padding:5px 14px;background:white;margin:0 40px 16px 0}
 [role=main]{margin:0 12px 0 210px;background:#fff;border-radius:18px;overflow:hidden}
 section{display:flex;height:78px;padding:12px 0 0 60px;background:#fff}
 [role=columnheader]{flex:1;text-align:center;text-transform:uppercase;font-size:11px;letter-spacing:.5px}
 [role=columnheader] b{font-size:23px;display:block;border-radius:50%;width:36px;line-height:36px;margin:5px auto;font-weight:400}
 [role=grid]{background:white;height:calc(100vh - 153px);border-radius:0 0 18px 18px;}
 .scroll{display:flex;overflow-y:auto;height:100%}
 aside{flex:0 0 60px;color:#202124;text-align:right;font-size:11px;padding-right:8px;height:${24 * hour + 1}px}
 aside div{height:${hour}px;transform:translateY(-5px)}
 [role=gridcell]{position:relative;flex:1;min-width:0;height:${24 * hour + 1}px;background-color:white;
  background-image:repeating-linear-gradient(#fff4 0 1px,transparent 1px ${hour}px);border-left:1px solid #ccc}
 [data-eventchip]{position:absolute;left:2px;right:10px;padding:10px 12px 6px 14px;font-size:14px;line-height:19px;overflow:hidden}
 [data-eventchip]>div{font-weight:600} [data-eventchip]>span{font-size:13px}
 [data-dragsource-type]{position:absolute;inset:auto 0 0;height:7px}
 </style></head><body><div role="banner">Calendar <span>Today</span> ‹　›　 December 2026</div>
 <div role="navigation"><b>＋　Create</b>December 2026<br>My calendars<br>▣　Studio<br>▣　Tasks</div>
 <div role="main"><section>${days.map((day, i) => '<div role="columnheader">' + day + '<b' + (i === 3 ? ' aria-current="date"' : '') + '>' + (13 + i) + '</b></div>').join('')}</section>${week}</div>
 </body></html>`;

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL,
  args: ['--disable-background-networking', '--disable-dev-shm-usage', '--disable-gpu'],
});
const shots = process.env.ALPINE_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const errors = [],
  requests = [];
try {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 1536, height: 868 },
  });
  await context.route('**/*', (route) => {
    if (route.request().url() === url) return route.fulfill({ contentType: 'text/html', body: markup });
    requests.push(route.request().url());
    return route.abort();
  });
  const p = await context.newPage();
  p.setDefaultTimeout(4500);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url);
  const save = async (name) => {
    if (shots) await p.screenshot({ path: join(shots, name + '.jpg'), type: 'jpeg', quality: 93 });
  };
  const apply = async () => {
    assert.equal((await p.evaluate(cssCode(mod))).ok, true);
    assert.equal((await p.evaluate(jsCode(mod))).ok, true);
    await p.waitForSelector('html[data-bd-alpine=hours]');
  };
  const reset = async () => assert.equal((await p.evaluate(undoCode(mod.id))).ok, true);
  const eventName = 'Tune bee flight';
  const chip = p.locator('[data-eventid="' + eventName + '"]');
  const card = p.locator('#bd-alpine-card'),
    guide = p.locator('#bd-alpine-drop');
  const noCarry = async () => {
    await card.waitFor({ state: 'detached' });
    await guide.waitFor({ state: 'detached' });
    assert.equal(await p.locator('[data-bd-carry]').count(), 0);
  };
  const scroll = async (h) => p.locator('.scroll').evaluate((el, n) => (el.scrollTop = n), h * hour);
  const pickup = async () => {
    const box = await chip.boundingBox();
    const x = box.x + box.width * 0.72,
      y = box.y + 28;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 2, y + 1);
    assert.equal(await guide.count(), 0, 'no guide for normal clicks');
    return { x, y };
  };
  const ready = async (text) =>
    p.waitForFunction(
      (t) => document.querySelector('#bd-alpine-drop span')?.textContent.replace(/\s/g, ' ') === t,
      text,
    );
  const cancel = async () => {
    await p.keyboard.press('Escape');
    await p.mouse.up();
    await noCarry();
  };
  await scroll(8);
  const start = await chip.boundingBox(),
    text = await chip.innerText();
  await apply();
  await apply();
  assert.equal(await p.locator('style[data-beedazzle]').count(), 1);
  assert.match(
    await p.locator('[role=grid]').evaluate((g) => getComputedStyle(g).backgroundImage),
    /data:image\/avif/,
  );
  assert.deepEqual(await chip.boundingBox(), start);
  await p.evaluate(() => {
    window.nativeEvents = { move: 0, up: 0, prevented: 0 };
    for (const name of ['pointerdown', 'pointermove', 'pointerup']) {
      document.addEventListener(name, (e) => {
        if (e.defaultPrevented) window.nativeEvents.prevented++;
        if (name === 'pointermove' && e.buttons) window.nativeEvents.move++;
        if (name === 'pointerup') window.nativeEvents.up++;
      });
    }
  });
  const grab = await pickup();
  await save('calendar-week');
  const seen = [],
    swings = [];
  for (let i = 1; i <= 16; i++) {
    const target = 13 + i * 0.25;
    await p.mouse.move(grab.x + Math.sin((i / 16) * Math.PI) * 7, grab.y + (i * hour) / 4, { steps: 3 });
    await ready(badge(target));
    seen.push(badge(target));
    swings.push(await card.evaluate((c) => new DOMMatrixReadOnly(getComputedStyle(c).transform).b));
    if (i === 8) {
      assert.equal(await card.locator('strong').textContent(), eventName);
      assert.equal(await card.locator('span').textContent(), '3 – 4pm');
      assert.equal(await card.evaluate((c) => c.inert && getComputedStyle(c).pointerEvents === 'none'), true);
      assert.equal(await p.locator('#bd-alpine-card [data-eventid],#bd-alpine-card a').count(), 0);
      assert.equal(await card.evaluate((c) => c.innerText.includes('Hidden')), false);
      assert.ok(
        Math.abs(await card.evaluate((c) => new DOMMatrixReadOnly(getComputedStyle(c).transform).b)) > 0.001,
      );
      await save('calendar-drag');
    }
  }
  await p.waitForFunction(() =>
    document.querySelector('#bd-alpine-card')?.style.transform.endsWith('rotate(0deg)'),
  );
  assert.ok(Math.max(...swings) > 0.01 && Math.min(...swings) < -0.01, 'card swings both ways');
  assert.ok(
    swings.every((s) => Math.abs(s) < 0.08),
    'sway stays gentle',
  );
  const drop = await guide.boundingBox();
  assert.ok(Math.abs(drop.y - (start.y + 4 * hour)) < 1);
  await save('calendar-5pm');
  await p.mouse.up();
  await noCarry();
  const events = await p.evaluate(() => window.nativeEvents);
  assert.equal(events.up, 1);
  assert.equal(events.prevented, 0);
  assert.ok(events.move >= 16);
  assert.deepEqual(await chip.boundingBox(), start);
  assert.equal(await chip.innerText(), text);
  console.log('16 quarter-hour targets matched,', seen.at(-1), 'settled. Native pointer path intact.');
  const otherDay = await p.locator('[data-column-index="6"]').boundingBox();
  await pickup();
  await p.mouse.move(otherDay.x + 42, grab.y + hour);
  await ready(badge(14));
  assert.ok((await guide.boundingBox()).x > otherDay.x);
  await scroll(9);
  await ready(badge(15));
  await p.mouse.move(45, 125);
  await guide.waitFor({ state: 'hidden' });
  await p.mouse.move(otherDay.x + 30, grab.y);
  await ready(badge(14));
  await cancel();
  await scroll(8);
  await p.mouse.move(start.x + 30, start.y + start.height - 4);
  await p.mouse.down();
  await p.mouse.move(grab.x + 120, grab.y);
  await p.mouse.up();
  await noCarry();
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await pickup();
  await p.mouse.move(grab.x, grab.y + 2 * hour);
  await ready(badge(15));
  assert.equal(await card.count(), 0);
  await p.mouse.up();
  await noCarry();
  await p.emulateMedia({ forcedColors: 'active', reducedMotion: 'no-preference' });
  await p.waitForSelector('html[data-bd-alpine]', { state: 'detached' });
  await pickup();
  await p.mouse.move(grab.x, grab.y + hour);
  await p.mouse.up();
  await noCarry();
  assert.equal(await p.locator('[role=grid]').evaluate((g) => getComputedStyle(g).backgroundImage), 'none');
  await p.emulateMedia({ forcedColors: 'none' });
  await p.waitForSelector('html[data-bd-alpine=hours]');
  console.log('Cross-day, scroll, outside grid, Escape, resize handles and accessibility preferences passed.');

  await pickup();
  await p.mouse.move(grab.x, grab.y + hour);
  await ready(badge(14));
  await p.locator('[role=grid]').evaluate((g) => g.remove());
  await noCarry();
  await p.waitForSelector('html[data-bd-alpine]', { state: 'detached' });
  await p.mouse.up();
  await p.setViewportSize({ width: 600, height: 760 });
  await p.locator('[role=main]').evaluate(
    (main, body) => {
      main.style.margin = '0';
      main.querySelector('section').remove();
      document.querySelector('[role=navigation]').remove();
      main.insertAdjacentHTML('beforeend', body);
    },
    '<div role="grid"><div class="scroll"><aside>' + clocks + '</aside>' + column(3) + '</div></div>',
  );
  await p.waitForSelector('html[data-bd-alpine=hours]');
  await scroll(8);
  const narrow = await pickup();
  await p.mouse.move(narrow.x, narrow.y + hour * 2);
  await ready(badge(15));
  assert.equal(await guide.getAttribute('data-side'), 'inside');
  const tag = await guide.locator('span').boundingBox();
  assert.ok(tag.x >= 0 && tag.x + tag.width <= 600 && tag.y > 0);
  await p.waitForFunction(() =>
    document.querySelector('#bd-alpine-card')?.style.transform.endsWith('rotate(0deg)'),
  );
  await save('calendar-day');
  await reset();
  await p.mouse.up();
  await noCarry();
  assert.equal(await p.locator('[data-bd-alpine],style[data-beedazzle]').count(), 0);
  await p.evaluate(() => (document.documentElement.lang = 'de-DE'));
  await apply();
  const local = await pickup();
  await p.mouse.move(local.x, local.y + 2 * hour);
  await ready('15:00');
  assert.equal(await card.locator('span').textContent(), '15:00 – 16:00');
  await cancel();
  await reset();
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log(
    'SPA replacement, single-day layout, 24-hour locale, mid-drag switch-off, no external requests or errors.',
  );
} finally {
  await browser.close();
}
