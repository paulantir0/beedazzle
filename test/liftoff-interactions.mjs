// Run with Node, Playwright installed (or PLAYWRIGHT_PATH) and optional LIFTOFF_QA_DIR.
// No account or external requests. Exercise the real extension and desktop stylesheet paths.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localFeatured } from '../desktop/featured-files.mjs';
import { cssCode, undoCode } from '../extension/shared.js';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const mod = { ...localFeatured('liftoff'), id: 'offline-liftoff', enabled: true };
assert.equal(mod.js, '');
assert.ok(Buffer.byteLength(mod.css) <= 100000);
assert.equal(mod.css.match(/data:image\/avif;base64/g)?.length, 1);
assert.doesNotMatch(mod.css, /@import|url\(\s*['"]?https?:|__PHOTO__/);
const output = process.env.LIFTOFF_QA_DIR;
if (output) await mkdir(output, { recursive: true });
const runtime = await readFile(new URL('../desktop/runtime.js', import.meta.url), 'utf8');

// Use the same shell geometry as the film. The extra classes are intentional.
// In the client the module name is not always the first class on an element.
const people = ['Cam', 'Noah', 'Lina', 'Parker', 'Jay', 'Syd', 'Chloe', 'Del', 'Rio'];
const colors = ['#75e0b0', '#a6bfff', '#faa1af', '#f7cf87', '#91c2fe', '#feb7d9'];
const samples = [
  'One song each for the drive. Mine’s Orbit.',
  'Honey Hour. No debate.',
  'That’s two Tame Impala songs in a row.',
  'Who put this on last summer?',
  'That was me. Still in my liked songs.',
  'Send the playlist?',
  'Check the pins.',
  'An extra long message to check the launch highlight doesn’t obscure a line of text as it crosses the cloud and the rocket.',
  'Windows down for this one.',
  'Calling shotgun now.',
];
const portrait = (n) => '<i style="--hue:' + 44 * n + '">' + people[n % people.length][0] + '</i>';
const html = `<!doctype html><meta charset="utf-8"><style>
  *{box-sizing:border-box}body{margin:0;font:16px/1.4 system-ui;color:var(--text-default);background:#25252c}
  #app-mount{--text-default:#eeeef2;--text-muted:#ababbb;--background-primary:#2e2e34;--background-secondary:#29292f;
    --background-base-lowest:#202024;--channels-default:#bfbfca;--background-modifier-selected:#41414a}
  button,textarea{font:inherit;color:inherit;border:0;border-radius:8px;background:none;cursor:pointer;text-align:left}
  .base_x{height:100vh;background:#23232a;position:relative}
  .bar_y{height:32px;font-size:13px;text-align:center;line-height:32px;position:relative}
  .content_w,.sidebar_h,.page_s,.inner,.title_p,.toolbar_x,.panels_p,.message_g,.member_e{display:flex}
  .content_w{height:calc(100% - 32px);background:var(--background-base-lowest)}
  .sidebar_h{position:relative;flex:none}
  .guilds_f{width:72px;padding:8px 16px;background:#24242a}
  i,.guilds_f b{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:50%;
    background:linear-gradient(145deg,hsl(var(--hue) 42% 53%),hsl(var(--hue) 61% 26%));color:white;font-style:normal}
  .guilds_f b{border-radius:12px;margin-bottom:9px;background:#354767}.guilds_f b:nth-child(2){background:#5865f2}
  .sidebarList_m{padding-bottom:76px;width:clamp(200px,14.32vw,275px);background:var(--background-secondary);overflow:hidden;border-right:1px solid #161619}
  .bannerVisible_f{position:relative}.bannerImage_x{position:absolute;inset:0;background:#4e4057}.header_t{position:relative;height:122px;padding:15px;font-weight:650;background:#41414a}
  .channels{max-height:calc(100% - 122px);overflow-y:auto;scrollbar-width:none;display:grid;gap:3px;padding:9px;color:var(--channels-default)}
  h6{font-size:13px;margin:22px 10px 8px;color:var(--text-muted)}
  .channels h6{margin:17px 10px 1px}.channels .separated{margin-top:16px}
  .channels button{padding:5px 10px;width:100%}.modeSelected_n button{background:var(--background-modifier-selected)}
  .panels_p{position:absolute;bottom:9px;left:9px;right:9px;padding:10px 12px;gap:12px;align-items:center;border-radius:10px;background:#35353c}
  .page_s,.chat_k,.chatContent_k{flex:1;min-width:0}.chat_k,.chatContent_k{display:flex;flex-direction:column;background:var(--background-primary)}
  .title_p{height:48px;flex:none;padding:0 16px;align-items:center;gap:16px;background:#2d2d33}
  .toolbar_x{margin-left:auto;align-items:center;gap:14px}
  .toolbar_x button{padding:4px 9px;background:#fff2}.searchBar_r{min-width:144px;padding:4px 9px;border-radius:6px;font-size:14px}
  .inner{flex:1;min-height:0}.messagesWrapper_p{flex:1;min-height:0;overflow:auto;background:var(--background-primary)}
  .message_g{align-items:flex-start;gap:16px;padding:10px 18px}.message_g:hover{background:var(--background-message-hover)}
  .timestamp_x{font-size:12px;color:var(--text-muted);margin-left:9px}
  .embedFull_r{width:min(390px,100%);padding:10px;border-inline-start:4px solid #37df8c;border-radius:6px;
    font-size:13px;background:var(--background-secondary)}
  .album{display:flex;align-items:center;gap:14px;background:#7b4b40;padding:10px;margin:5px 0 0;border-radius:10px}
  .album i{width:56px;height:56px;background:#d8b6a6;color:#513832;border-radius:6px}
  .membersWrap_g{width:clamp(188px,12.76vw,245px);background:#27272e;overflow:hidden}
  .members_h,.member_e{background:var(--background-secondary)}.member_e{padding:5px 15px;align-items:center;gap:11px}
  .member_e i,.panels_p i{width:34px;height:34px}
  .channelTextArea_c{margin:14px 16px 20px;border-radius:10px;background:#33333a;border:1px solid #ffffff1a}
  textarea{display:block;resize:none;width:100%;cursor:text;padding:14px;color:var(--text-muted)}
  [role=dialog]{position:absolute;inset:20%;padding:40px;background:var(--background-primary)}
  @media(max-width:1000px){.membersWrap_g,.topic,.searchBar_r{display:none}.toolbar_x{gap:2px}}
  @media(max-width:680px){.sidebar_h{display:none}}
</style>
<div id="app-mount"><div class="theme-dark base_x">
<div class="bar_y">Side B</div><div class="content_w">
<div class="wrap sidebar_h"><nav class="guilds_f">${['BD', 'B', 'IR', '●', 'R', 'X', 'P', '+'].map((x) => '<b>' + x + '</b>').join('')}</nav>
<div class="theme-dark sidebarList_m"><div class="bannerVisible_f"><div class="bannerImage_x"></div><header class="header_t clickable_f">Side B　⌄</header></div>
<nav class="channels"><button>Events</button><button>Server Boosts</button>
<button class="separated">announcements</button><button>rules</button>
<h6>The lounge</h6><button>#　general</button><div class="modeSelected_n"><button class="link_n">
<span class="name_z">#　music</span></button></div><button>#　setups</button><button>#　off-topic</button>
<h6>Studio</h6><button>#　show-and-tell</button><button>#　feedback</button><button>#　work-in-progress</button>
<h6>Voice channels</h6><button>◖　Hangout</button></nav></div>
<div class="panels_p">${portrait(4)} Jay <span style="margin-left:auto">◉　◌　⚙</span></div></div>
<div class="router page_s"><div class="client chat_k">
<section class="container_a title_p" aria-label="Channel header"><strong>#　music</strong>
<span class="topic">what’s on repeat?</span><div class="toolbar_x">
<button id="pins">Pins</button><button id="members">Members</button><div class="searchBar_r">Search Side B</div></div></section>
<div class="inner"><main class="chatContent_k"><div class="messagesWrapper_p">
${samples
  .map(
    (s, i) =>
      '<article class="message_g">' +
      portrait(i) +
      '<div><b class="username_v" style="color:' +
      colors[i % colors.length] +
      '">' +
      people[i % people.length] +
      '</b><span class="timestamp_x">7:' +
      String(24 + i) +
      ' PM</span><div class="messageContent_b">' +
      s +
      '</div>' +
      (i === 2
        ? '<div class="embedFull_r">Spotify<div class="album"><i>♫</i><b>Night Bus<br>Jun-Po</b></div></div>'
        : '') +
      '</div></article>',
  )
  .join('')}
</div><div class="channelTextArea_c"><textarea rows="1" aria-label="Message" placeholder="Message #music"></textarea></div></main>
<aside class="membersWrap_g"><div class="members_h"><h6>Online — 9</h6>
${people.map((p, i) => '<div class="member_e">' + portrait(i) + p + '</div>').join('')}</div></aside>
</div></div></div></div><div role="dialog" hidden>Channel pins</div></div></div>`;

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL,
  args: [
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-dev-shm-usage',
    '--renderer-process-limit=1',
  ],
});

async function verify(mode) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1032 },
    reducedMotion: 'reduce',
    offline: true,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('request', (req) => errors.push('Unexpected request ' + req.url()));
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => {
    if (output) await page.screenshot({ path: join(output, mode + '-' + name + '.png'), animations: 'disabled' });
  };
  const install = (on) =>
    mode === 'extension'
      ? page.evaluate(on ? cssCode(mod) : undoCode(mod.id))
      : page.evaluate(
          async (mods) => {
            const r = await globalThis.BeeDazzleHarness.invoke('apply_mods', { mods });
            if (r.isError) throw new Error(r.content);
          },
          on ? [mod] : [],
        );
  const status = () =>
    page.evaluate(() => {
      const style = (s, p) => getComputedStyle(document.querySelector(s), p);
      const base = style('.base_x');
      return {
        wallpaper: base.backgroundImage.includes('data:image/avif;base64,'),
        size: base.backgroundSize.split(', ').at(-1),
        x: base.backgroundPositionX.split(', ').at(-1),
        header: style('.toolbar_x', '::before').content,
        animation: style('.base_x', '::before').animationName,
        rail: style('.guilds_f').backgroundColor,
        visibleBanner: style('.bannerImage_x').opacity,
        placeholder: style('textarea', '::placeholder').color,
        pane: style('.sidebarList_m').backgroundColor,
        chat: style('.chat_k').backgroundImage.startsWith('linear-gradient'),
        name: style('.name_z').color,
        role: style('.username_v').color,
        textColor: style('.messageContent_b').color,
        memberColor: style('.member_e').color,
        input: style('.channelTextArea_c').backgroundColor,
        dialog: style('[role=dialog]').backgroundColor,
        embed: style('.embedFull_r').backgroundColor,
        width: document.documentElement.scrollWidth,
        text: document.body.textContent,
        clientHeight: document.querySelector('.messagesWrapper_p').clientHeight,
      };
    });
  try {
    await page.setContent(html);
    if (mode === 'desktop') await page.evaluate(runtime);
    await page.evaluate(() => {
      const dialog = document.querySelector('[role=dialog]');
      document.getElementById('pins').addEventListener('click', () => {
        dialog.hidden = !dialog.hidden;
      });
    });
    const before = await status();
    assert.equal(before.wallpaper, false);
    await install(true);
    await install(true);
    const after = await status();
    assert.ok(after.wallpaper && after.chat);
    assert.equal(after.name, 'rgb(255, 255, 255)');
    for (const k of ['textColor', 'memberColor']) assert.equal(after[k], 'rgb(237, 243, 252)');
    for (const k of ['rail', 'pane', 'input']) assert.notEqual(after[k], before[k]);
    for (const k of ['role', 'width', 'text', 'clientHeight']) assert.equal(after[k], before[k]);
    for (const k of ['embed', 'dialog']) assert.match(after[k], /^rgb\(/);
    assert.match(after.header, /Only on this device/);
    assert.equal(after.visibleBanner, '0');
    assert.equal(after.placeholder, 'rgb(198, 215, 237)');
    assert.ok(Math.abs(parseFloat(after.size) - 2352) < 2 && Math.abs(parseFloat(after.x)) < 2);
    assert.equal(after.animation, 'none');
    assert.equal(
      await page.evaluate(
        () => document.adoptedStyleSheets.length + document.querySelectorAll('style[data-beedazzle]').length,
      ),
      1,
    );
    assert.deepEqual(
      await page.evaluate(async () => {
        const src = getComputedStyle(document.querySelector('#app-mount')).getPropertyValue('--bd-pad-photo');
        const img = new Image();
        img.src = src.match(/data:image\/avif;base64,[A-Za-z0-9+/=]+/)[0];
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      }),
      [1920, 1080],
    );
    await shot('wide');
    await page.getByRole('button', { name: 'Pins' }).click();
    assert.equal(await page.getByRole('dialog').isVisible(), true);
    await page.getByRole('button', { name: 'Pins' }).click();
    const input = page.getByRole('textbox', { name: 'Message' });
    await input.fill('Unsent local draft');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    if (await page.evaluate(() => matchMedia('(prefers-reduced-transparency: no-preference)').matches)) {
      assert.equal((await status()).animation, 'bd-pad-ignition');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [width, height] of [
      [1280, 720],
      [880, 710],
      [412, 800],
    ]) {
      await page.setViewportSize({ width, height });
      const check = await status();
      assert.equal(check.width, width);
      assert.equal(check.wallpaper, true);
      if (width < 1260) assert.equal(check.header, 'none');
      if (mode === 'desktop') await shot(width);
    }
    await page.setViewportSize({ width: 1920, height: 1032 });
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal((await status()).wallpaper, false);
    await page.emulateMedia({ forcedColors: 'none', contrast: 'more' });
    assert.equal((await status()).wallpaper, false);
    await page.emulateMedia({ contrast: 'no-preference' });
    assert.equal((await status()).wallpaper, true);
    await install(false);
    assert.deepEqual(await status(), before);
    assert.equal(await input.inputValue(), 'Unsent local draft');
    await install(true);
    // Friends/DM navigation replaces the native route, not the root stylesheet.
    await page.locator('.page_s').evaluate((e) => {
      e.innerHTML = '<div class="container_r"><div class="tabBody_r">Friends</div></div>';
    });
    assert.ok(
      await page
        .locator('.container_r')
        .evaluate((e) => getComputedStyle(e).backgroundImage.includes('linear-gradient')),
    );
    await page.locator('.content_w').evaluate((e) => e.remove());
    assert.equal(await page.locator('.base_x').evaluate((e) => getComputedStyle(e).backgroundImage), 'none');
    await install(false);
    assert.deepEqual(errors, []);
    console.log(mode, 'passed. Wallpaper size', after.size, 'offset', after.x, 'no requests or page errors.');
  } finally {
    await page.close();
  }
}

try {
  await verify('desktop');
  await verify('extension');
  if (output) {
    const [desktop, web] = await Promise.all(
      ['desktop', 'extension'].map((mode) => readFile(join(output, mode + '-wide.png'))),
    );
    assert.ok(desktop.equals(web), 'Different client rendering at the film viewport.');
  }
} finally {
  await browser.close();
}
