// Offline art direction for listing images. Execute the packed mods on invented data.
// No site or image may load from the network. The game still is supplied separately.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { offerings } from './offerings.mjs';
import { runtime } from './pack.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
if (!process.argv[2]) throw Error('Pass a local review folder');
const out = resolve(process.argv[2], 'Listing images');
await mkdir(out, { recursive: true });
const changes = new Map(offerings().map(({ key, draft }) => [key, draft]));
const path = (data, size = 19) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${data}"/></svg>`;
const heart = 'M12 21.1S2.2 14.8 2.2 8a5.47 5.47 0 0 1 9.8-3.3A5.47 5.47 0 0 1 21.8 8C21.8 14.8 12 21.1 12 21.1Z';
const like = `<button data-testid="like">${path(heart, 39)}</button>`;
const reply = 'M10 19a8 8 0 0 1 0-16h4a8 8 0 1 1 0 16l-5 3z';
const share = 'M5 12v7h14v-7m-7 2V3M7 8l5-5 5 5';
const boosts = 'M3 9l3-3 3 3m-3-3v12h8M21 15l-3 3-3-3m3 3V6h-8';
const bookmark = 'M5 21V3h14v18l-7-4z';
const chart = 'M4 16v-5m5 6V4m5 12V8m5 8v-3';

const closeup = `<style>body{height:100vh;display:grid;place-items:center;background:#fff;}
button{display:grid;place-items:center;color:#f91880;background:none;border:none}button svg{fill:currentColor;stroke:none}
</style>${like}`;
function dawn(id) {
  const rows = Array.from(
    { length: 14 },
    (_, j) =>
      `<path d="M-5 ${311 + j * 8} q127 ${j * 3 - 31} 223 -1t237 0t207 -6" opacity=".52" stroke="#fae6d0" stroke-width="1.6" fill="none"/>`,
  ).join('');
  return `<svg viewBox="0 0 620 410" id="${id}" width="100%"><defs><linearGradient id="h" x2="0" y2="1"><stop stop-color="#4d6093"/><stop offset=".63" stop-color="#f09b7d"/><stop offset=".7" stop-color="#ffc078"/><stop offset="1" stop-color="#6c658a"/></linearGradient></defs><rect width="620" height="410" fill="url(#h)"/>
 <circle cx="312" cy="264" r="84" fill="#fff1bc"/><path d="M0 294L83 258 117 281 195 237 250 271 327 294 438 211 473 224 504 208 542 226 620 186V313H0Z" fill="#905d77"/>
 <path d="M0 198l157 89 76 8 56 14H0M620 215l-108 47-118 30-28 17h254" fill="#3f375d"/>${rows}
 <path d="M0 308q159 -12 312 72L347 410H0M620 269Q498 319 352 410h268" fill="#212844"/>
 <g fill="#f3d0ab"><circle cx="190" cy="102" r="2"/><circle cx="101" cy="83" r="1.4"/><circle cx="383" cy="83" r="2"/><circle cx="418" cy="128" r="1.5"/></g></svg>`;
}
const x = `<style>
body{background:#05070a;color:#f4f7fb}
main{position:relative;width:528px;height:100vh;border-inline:1px solid #364153;margin:auto}
article{display:flex;gap:12px;padding:17px 17px;border-bottom:1px solid var(--orb-line);font:15px/1.32 Arial}
article>div{flex:1}article a{color:inherit;text-decoration:none;font-weight:700}
article p{margin:5px 0 13px}small,aside{color:#91a5bc;font-size:14px}
article>svg{width:41px;height:41px;border-radius:50%;background:#413581;flex-shrink:0}
article button{color:#e9f5ff;background:transparent;border:1px solid #6282a6;float:right;padding:5px 14px;font-size:13px;border-radius:18px;font-weight:bold}
#horizon{display:block;border-radius:14px}
aside,section{display:flex;justify-content:space-between;font-size:12px;align-items:center;}
aside{margin-top:12px}aside span{display:flex;align-items:center;gap:6px}
section{font-size:15px;font-weight:600;justify-content:center;gap:75px;border-bottom:1px solid var(--orb-line);height:49px}
section b{border-bottom:3px solid #459eea;line-height:46px}section span{color:#91a5bc}
</style><main data-testid="primaryColumn"><section><b>For you</b><span>Following</span></section>
<article data-testid="tweet"><svg viewBox="0 0 40 40"><rect width="40" height="40" fill="#423461"/><circle cx="22" cy="23" r="14" fill="#ffb876"/><path d="M0 34L12 16l6 8 4-5 18 18v3H0" fill="#171b3b"/></svg>
<div><div data-testid="User-Name"><button data-testid="234-unfollow">Following</button><a href="/duskclub">Dusk Club</a> <small>@duskclub · 26m</small></div>
<p>Last light across the bay. Two colours of ink, one little screen print.</p>${dawn('horizon')}
<aside>${[reply, boosts, heart, chart, bookmark, share].map((p, i) => `<span>${path(p, 17)}${['6', '12', '82', '2.4K', '', ''][i]}</span>`).join('')}</aside></div></article>
<article data-testid="tweet"><svg viewBox="0 0 40 40"><rect width="40" height="40" fill="#a7d6ce"/><circle cx="20" cy="20" r="12" fill="#153536"/><circle cx="20" cy="20" r="4" fill="#fffce1"/></svg>
<div><div data-testid="User-Name"><button data-testid="248-follow">Follow</button><a href="/tapside">Tape Side A</a> <small>@tapside · 34m</small></div><p>Anyone else still making a playlist for every road trip?</p></div></article></main>`;
const about =
  '<main><span>@duskclub</span><div role="tab"><span>Account based in</span><span>New Zealand</span></div></main>';

const names = [
  'Tighten the player controls',
  'Restore keyboard focus',
  'Align the artwork grid',
  'Polish the launch cut',
  'Fix the empty playlist',
  'Set up the listening room',
  'Shorten the invite link',
  'Review the dark theme',
];
const issues = `<style>body{background:#121316;color:#e1e2e3}main{padding:26px}a{display:block;color:inherit;text-decoration:none;font:14px system-ui;border-bottom:1px solid #303038;padding:13px}a span{margin-left:18px}</style>
<main><strong>Studio &nbsp; · &nbsp; Active issues</strong>${names.map((name, i) => `<a href="/studio/issue/BEE-${192 - i}/item">BEE-${192 - i}<span title="${name}">${name}</span></a>`).join('')}</main>`;

const meetings = [
  [0, 9, 1, 'Check-in', '#336fc9'],
  [0, 14, 1, 'Library', '#00826b'],
  [1, 10, 1, 'Run-through', '#704fc2'],
  [2, 9.5, 1, 'Photo selects', '#00796a'],
  [3, 14, 1, 'Launch cut', '#3a66bd'],
  [4, 10, 1, 'Final review', '#3863ba'],
  [4, 15, 1, 'Train home', '#b24c41'],
];
const hour = (h) => ((Math.floor(h) + 11) % 12) + 1 + (h % 1 ? ':30' : '') + (h < 12 ? 'am' : 'pm');
const days = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const grid = `<style>
body{color:#272b2c;background:#fafafd}
header,section,[role=grid]{display:flex;align-items:center;}
header{height:60px;font-size:22px;gap:21px;letter-spacing:-.025em;background:#f6f8fc;padding:0 32px}
header b,header span{padding:10px 17px;border-radius:24px;border:1px solid #85919e;font-size:14px;font-weight:500}
header span{margin-left:auto}section{height:73px;margin-left:67px;text-align:center}
section>div{flex:1;letter-spacing:.06em;font-size:11px;color:#51575b}
section b{display:grid;place-items:center;border-radius:50%;font-size:25px;font-weight:400;letter-spacing:-.03em;margin:3px auto 0;width:40px;height:40px}
section>div:nth-child(3) b{color:white;background:#1057b7}
[role=grid]{align-items:start;height:calc(100vh - 133px);overflow:auto;scrollbar-width:none;background-color:white;border-radius:0 0 20px 20px;}
aside{width:67px;font-size:11px;color:#394958;text-align:right;padding-right:9px;margin-top:-6px}
aside div{height:64px}
[role=gridcell]{position:relative;flex:1;height:1537px;background:repeating-linear-gradient(#51637844 0px 1px,transparent 1px 64px);border-left:1px solid #576e813d}
[role=button]{position:absolute;left:2px;right:11px;padding:6px 9px;color:white;font-size:12px;line-height:1.5;user-select:none}
</style>
<div role="main"><header><b>Today</b>${path('M15 5l-7 7 7 7')}${path('M9 5l7 7-7 7')}December 2026<span>Week &nbsp; ⌄</span></header>
<section>${days.map((d, i) => `<div>${d}<b>${14 + i}</b></div>`).join('')}</section>
<div role="grid"><aside>${Array.from({ length: 24 }, (_, i) => `<div>${hour(i)}</div>`).join('')}</aside>
${days
  .map(
    (d, i) =>
      `<div role="gridcell" data-column-index="${i}">${meetings
        .filter((a) => a[0] === i)
        .map(
          ([day, at, length, name, tint]) =>
            `<div data-eventid="${name}" data-eventchip role="button" style="top:${at * 64}px;height:${length * 64 - 2}px;background-color:${tint}"><b>${name}</b><br>${hour(at)} – ${hour(at + length)}</div>`,
        )
        .join('')}</div>`,
  )
  .join('')}</div></div>`;
const channels = ['welcome', 'news', 'lounge', 'launch-day', 'telemetry', 'photos', 'after-hours'];
function discord(full) {
  const channel = full ? 'launch-day' : 'photos';
  const lines = full
    ? [
        ['Mia', 'We have a clear sky.', '9:16 PM'],
        ['Kit', 'One minute to go', '9:17 PM'],
        ['Cal', 'Liftoff!', '9:18 PM'],
      ]
    : [
        ['Jun', 'Is everyone at the overlook?', '9:02 PM'],
        ['Ari', 'Left of the tower. Look for the blue light.', '9:04 PM'],
        ['Jun', 'Found you!', '9:05 PM'],
      ];
  return `<style>
 body{font:16px Arial;background:#17191a}
 .base_demo{height:100vh;color:#fff}.bar_demo{height:34px;position:relative;display:grid;place-items:center;font-size:13px;font-weight:600}
 .content_demo,.sidebar_demo,.page_demo,article,.panels_demo,.input{display:flex}
 .content_demo{height:calc(100vh - 34px)}
 .sidebar_demo{position:relative}nav{width:64px;padding:0 10px}
 nav b,article i,aside i,.panels_demo i{display:grid;place-items:center;flex-shrink:0;border-radius:50%;height:39px;width:39px;background:#345490;color:#fff;font:600 normal 14px Arial}
 nav b{border-radius:14px;margin:9px 2px;background:#253448;color:#dfebfc}
 nav b:nth-child(2){background:#5560e0;outline:2px solid #7990ff;outline-offset:2px;margin-top:18px;color:#fff}
 .sidebarList_demo{width:212px}.header_demo,.title_demo{height:47px;display:flex;gap:9px;align-items:center;border:1px solid var(--border-subtle);padding:0 15px;font-weight:600}
 .sidebarList_demo p{height:34px;margin:2px 9px;padding:6px 10px;color:var(--channels-default);border-radius:7px;font-weight:500}
 .modeSelected_demo{background:var(--background-modifier-selected)}
 h6{margin:23px 17px 10px;font-size:12px;color:var(--text-muted);font-weight:600}
 em{font:500 normal 19px/20px Arial;width:22px;display:inline-block;color:#a6bdd8;vertical-align:middle;}
 .panels_demo{position:absolute;bottom:8px;left:9px;right:8px;align-items:center;gap:10px;padding:9px;border-radius:9px;border:1px solid var(--bd-pad-edge);font-size:14px}
 .panels_demo i{background:#397e77}.panels_demo span{margin-left:auto;color:#c6d3e4}
 .page_demo,.chat_demo{flex:1}
 .chat_demo{position:relative;display:flex;flex-direction:column}
 .title_demo span{margin-left:auto;color:#b5c6da;font-weight:400;font-size:13px}
 .messagesWrapper_demo{margin-top:auto;padding:16px 20px;}
 article{gap:13px;line-height:1.45;margin-top:22px;color:var(--text-normal)}
 article small{margin-left:7px;color:var(--text-muted);font-size:12px}
 article b{font-size:16px}
 .input{margin:0 16px 18px;padding:15px 16px;border-radius:9px;border:1px solid var(--bd-pad-edge);color:var(--text-muted);align-items:center;gap:13px}
 .input strong{margin-left:auto}
 aside{width:175px}aside div{display:flex;gap:10px;align-items:center;margin:9px 14px;color:var(--text-secondary);font-size:15px}
 aside i,.panels_demo i{width:32px;height:32px}aside i{position:relative}aside i:after{content:'';position:absolute;bottom:0;right:0;width:8px;height:8px;border-radius:100%;background:#3acf8d;border:2px solid #0b1928}
 </style>
 <div id="app-mount"><div class="base_demo"><div class="bar_demo">Ground Control</div><div class="content_demo"><div class="sidebar_demo">
 <nav class="guilds_demo"><b>${path('M4 4h16v13H9l-5 4zM8 10h1m6 0h1')}</b><b>GC</b><b>W</b><b>OS</b><b>+</b></nav>
 <div class="sidebarList_demo"><div class="header_demo clickable_demo">Ground Control &nbsp;⌄</div><h6>⌄ &nbsp; Text Channels</h6>
 ${channels.map((c) => `<p class="${c === channel ? 'modeSelected_demo' : ''}"><em>#</em><span class="name_demo">${c}</span></p>`).join('')}
 <h6>⌄ &nbsp; Voice Channels</h6><p>◖)) &nbsp; Watch party</p></div>
 <div class="panels_demo"><i>N</i>Noa<span>◉ &nbsp; ◌ &nbsp; ⚙</span></div></div>
 <div class="page_demo"><div class="chat_demo"><div class="title_demo container_demo"><em>#</em>${channel}<span>${path(bookmark)} &nbsp; &nbsp; Search &nbsp; ⌕</span></div>
 <div class="messagesWrapper_demo">${lines
   .map(
     ([name, t, timestamp], i) => `<article><i style="background:${['#8460a9', '#44827c', '#af5635'][i]}">${name[0]}</i>
 <div><b class="username_demo" style="color:${['#d4bdff', '#7adcd3', '#ffb381'][i]}">${name}</b><small>${timestamp}</small>
 <div class="messageContent_demo">${t}</div></div></article>`,
   )
   .join('')}</div>
 <div class="channelTextArea_demo input">⊕ &nbsp; Message #${channel}<strong> GIF &nbsp; ◉ &nbsp; ☺</strong></div></div>
 ${full ? `<aside class="membersWrap_demo"><h6>Online — 4</h6>${['Mia', 'Kit', 'Cal', 'Noa'].map((s, i) => `<div><i style="background:${['#8460a9', '#44827c', '#af5635', '#397e77'][i]}">${s[0]}</i>${s}</div>`).join('')}</aside>` : ''}
 </div></div></div></div>`;
}
const tracks = [
  'Westbound',
  'Rain on film',
  'Velvet',
  'After hours',
  'Six o’clock',
  'The tide',
  'Soft pedal',
  'Hillside',
  'Slow dance',
  'July',
  'Sun spot',
  'Afloat',
  'Bitter lemon',
  'Distant lights',
  'Orange',
  'Open air',
  'Postage',
  'Low water',
  'B-side',
  'Quiet',
  'Windows',
  'Peach',
  'Indian ink',
  'Flight',
  'Sunday paper',
  'New moon',
  'Rendezvous',
  'Swells',
  'Late bus',
  'May',
  'Night train',
  'Ink blue',
  'Porchlight',
  'Two miles',
  'Daydream',
  'Weather',
];
const art = (i) => {
  const [bg, ink, paper] = [
    ['#da5233', '#f7ca58', '#271e34'],
    ['#283253', '#ee8873', '#ede6d6'],
    ['#124b48', '#9acaba', '#fff7c5'],
    ['#f3dfbc', '#eb5619', '#14234d'],
    ['#e6a0bd', '#4c2666', '#f3d376'],
    ['#25221f', '#f1e3b6', '#d46241'],
    ['#86acbd', '#faf4e8', '#234c2d'],
  ][i % 7];
  const pattern = [
    `<circle cx="146" cy="135" r="87" fill="${ink}"/><path d="M0 256L17 115l39 89 37-79 94 76 75-97v152" fill="${paper}"/>`,
    Array.from(
      { length: 13 },
      (_, n) =>
        `<ellipse cx="${34 + n * 16}" cy="${126 + 35 * Math.sin(n * 0.46)}" rx="14" ry="64" stroke="${ink}" stroke-width="4" fill="none"/>`,
    ).join(''),
    `<path d="M-12 176Q128 50 268 176Q128 291 -12 176" fill="${paper}"/><circle fill="${ink}" cx="128" cy="174" r="58"/><circle fill="${bg}" cx="128" cy="174" r="25"/>`,
    Array.from(
      { length: 9 },
      (_, n) => `<circle r="${100 - n * 9}" cx="126" cy="149" fill="${n % 2 ? bg : ink}"/>`,
    ).join(''),
    `<path d="M-5 225V34L58 116 115 78 153 140 173 90 259 217Z" fill="${ink}"/><rect x="114" y="58" width="32" height="186" fill="${paper}" transform="rotate(-34 130 150)"/>`,
  ][i % 5];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><rect width="256" height="256" fill="${bg}"/>${pattern}<text x="12" y="35" font-family="Arial" font-size="24" font-weight="bold" fill="${paper}">${tracks[i].toUpperCase()}</text></svg>`;
};
const library = `<style>body{background:#080808;color:#fff;}</style><main><div data-testid="action-bar-row"><button>Play</button></div>
${tracks.map((t, i) => `<div data-testid="tracklist-row"><div aria-colindex="1"><button aria-label="Play">Play</button></div><img width="34" height="34" src="https://i.scdn.co/sample/${i}"><a href="/track/Sample${i}">${t}</a> <a href="/artist/test">${['June Club', 'Violet Tide', 'Stereo Park', 'Halflight', 'Meadow', 'Cass &amp; Co'][i % 6]}</a></div>`).join('')}</main>`;
const site = `<!doctype html><html lang="en-US"><meta charset="utf-8"><style>*{box-sizing:border-box}body{font:15px Arial;margin:0}button{font:inherit}</style><body>`;
const desktopRuntime = await readFile(new URL('../../desktop/runtime.js', import.meta.url), 'utf8');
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
async function shoot(key, url, html, width, act, clip, extra = 0) {
  const h = (width * 5) / 8;
  const scale = 1280 / (clip?.width || width);
  const ctx = await browser.newContext({
    viewport: { width, height: h + extra },
    deviceScaleFactor: scale,
    serviceWorkers: 'block',
    locale: 'en-US',
  });
  const errors = [];
  ctx.setDefaultTimeout(6400);
  const draft = changes.get(key);
  const desktop = draft.kind === 'app';
  if (!desktop)
    await ctx.addInitScript(
      (src) =>
        addEventListener('DOMContentLoaded', () => {
          const script = document.createElement('script');
          script.textContent = src;
          document.head.append(script);
        }),
      runtime(key, draft).start,
    );
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'i.scdn.co' && u.pathname.startsWith('/sample/'))
      return r.fulfill({ contentType: 'image/svg+xml', body: art(Number(u.pathname.split('/').pop())) });
    if (u.origin !== new URL(url).origin || r.request().resourceType() !== 'document') return r.abort();
    return r.fulfill({
      contentType: 'text/html',
      body: site + (u.pathname.endsWith('/about') ? about : html) + '</body></html>',
    });
  });
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  const p = await ctx.newPage();
  await p.goto(url);
  // Exercise the actual desktop apply and Undo code in a disposable sample page.
  if (desktop) {
    await p.addScriptTag({ content: desktopRuntime });
    const result = await p.evaluate((mod) => globalThis.BeeDazzleHarness.invoke('apply_mods', { mods: [mod] }), {
      id: key,
      css: draft.files['style.css'],
      js: draft.files['script.js'] || '',
    });
    assert.ok(!result.isError, result.content);
    assert.deepEqual(JSON.parse(result.content).applied, [key]);
  }
  const afterShot = await act?.(p);
  await p.evaluate(async () => {
    await Promise.all([...document.images].filter((i) => i.src).map((i) => i.decode()));
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  assert.deepEqual(errors, []);
  const jpg = await p.screenshot({ type: 'jpeg', quality: 94, clip: clip || { x: 0, y: 0, width, height: h } });
  assert.ok(jpg.length < 512 * 1024);
  await afterShot?.();
  if (desktop) {
    const result = await p.evaluate(() => globalThis.BeeDazzleHarness.invoke('apply_mods', { mods: [] }));
    assert.deepEqual(JSON.parse(result.content).applied, []);
    assert.equal(await p.evaluate(() => document.adoptedStyleSheets.length), 0);
    assert.equal(await p.locator('#bd-next, #bd-next-open, #bd-crates, #bd-crates-toggle').count(), 0);
    assert.deepEqual(errors, []);
  }
  await writeFile(join(out, key + '.jpg'), jpg);
  console.log(key, jpg.length);
  await ctx.close();
}
try {
  await shoot(
    'pollinate',
    'https://x.com/home',
    closeup,
    640,
    async (p) => {
      await p.evaluate(() => {
        let seed = 291;
        Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        document.querySelector('button').click();
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 310;
        }
      });
      assert.equal(await p.locator('[data-bd-pollinate] svg').count(), 11);
    },
    { x: 96, y: 60, width: 448, height: 280 },
  );
  await shoot('orbit', 'https://x.com/home', x, 1040, async (p) => {
    const opened = p.context().waitForEvent('page');
    await p.locator('[data-bd-flight-card] a').first().click();
    const tab = await opened;
    await p.getByText('New Zealand', { exact: true }).waitFor();
    await tab.close();
    await p.mouse.move(10, 10);
    await p.evaluate(() => document.getAnimations().filter((a) => Number.isFinite(a.effect.getComputedTiming().endTime)).forEach((a) => a.finish()));
    assert.equal(await p.locator('#bd-orbit-art canvas').count(), 4);
    assert.equal(await p.locator('[data-bd-flight-card] button:visible').count(), 0);
  });
  await shoot('shuffle', 'https://linear.app/studio/team/BEE/all', issues, 960, async (p) => {
    await p.locator('#bd-next-open').click();
    await p.locator('#bd-next .wheel button').click();
    await p.locator('#bd-next a').waitFor();
    await p.mouse.move(20, 20);
  });
  const lightIssues = issues.replace('#121316', '#f6f7fb').replace('#e1e2e3', '#242732').replace('#303038', '#e6e8ef');
  await shoot('shuffle-desktop', 'https://linear.app/studio/team/BEE/all', lightIssues, 960, async (p) => {
    await p.locator('#bd-next-open').click();
    await p.locator('#bd-next input').nth(1).uncheck();
    await p.locator('#bd-next input').nth(5).uncheck();
    await p.locator('#bd-next .wheel button').click();
    await p.locator('#bd-next a').waitFor();
    await p.mouse.move(20, 20);
    return async () => {
      const link = p.locator('#bd-next a');
      const chosen = await link.getAttribute('href');
      assert.doesNotMatch(chosen, /BEE-(191|187)\//);
      await p.locator('main').evaluate((main) =>
        main.addEventListener('click', (e) => {
          e.preventDefault();
          main.dataset.opened = e.target.closest('a').href;
        }),
      );
      await link.click();
      assert.equal(await p.locator('main').getAttribute('data-opened'), chosen);
    };
  });
  await shoot('alpine', 'https://calendar.google.com/calendar/u/0/r/week', grid, 1120, async (p) => {
    await p.locator('[role=grid]').evaluate((el) => (el.scrollTop = 8 * 64));
    await p.locator('[data-eventid="Run-through"]').hover();
    await p.mouse.down();
    await p.mouse.move(798, 404, { steps: 8 });
    await p.locator('#bd-alpine-drop').waitFor();
    await p.locator('#bd-alpine-card').waitFor();
    await p.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  });

  for (const full of [false, true]) {
    const key = full ? 'liftoff-desktop' : 'liftoff';
    await shoot(key, 'https://discord.com/channels/@me', discord(full), full ? 1280 : 1056, async (p) => {
      const photo = await p.locator('.base_demo').evaluate((el) => getComputedStyle(el).backgroundImage);
      assert.ok(photo.includes('data:image/avif'));
      await p.evaluate(
        async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
        },
        photo.match(/data:image\/avif;base64,[A-Za-z0-9+/=]+/)[0],
      );
    });
  }
  await shoot(
    'needle',
    'https://open.spotify.com/collection/tracks',
    library,
    1280,
    async (p) => {
      await p.locator('#bd-crates-toggle').click();
      await p.locator('#bd-crates .cover img').first().waitFor();
      assert.equal(await p.locator('#bd-crates .play').textContent(), 'Play');
      await p.mouse.move(10, 10);
    },
    null,
    90,
  );
  await shoot(
    'needle-desktop',
    'https://open.spotify.com/collection/tracks',
    library.replaceAll('href="/track/', 'href="spotify:track:').replaceAll('href="/artist/', 'href="spotify:artist:'),
    1280,
    async (p) => {
      await p.locator('#bd-crates-toggle').click();
      await p.locator('#bd-crates .cover img').first().waitFor();
      await p.locator('#bd-crates [aria-label="Walk forward"]').click();
      await p.locator('#bd-crates [aria-label="Next record"]').click();
      assert.equal(await p.locator('#bd-crates h2').textContent(), tracks[1]);
      assert.equal(await p.locator('#bd-crates h2 + p').textContent(), 'Violet Tide');
      await p.mouse.move(10, 10);
      await p.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
      return async () => {
        const row = p.locator('[data-testid="tracklist-row"]').nth(1);
        const play = p.locator('#bd-crates .play');
        await row.evaluate((el) => {
          el.querySelector('button').onclick = () => {
            el.dataset.plays = String(Number(el.dataset.plays || 0) + 1);
          };
        });
        await play.click();
        assert.equal(await row.getAttribute('data-plays'), '1');
        // Recycled rows must stop forwarding play before a different track can start.
        await row
          .locator('a')
          .first()
          .evaluate((a) => a.setAttribute('href', 'spotify:track:Recycled'));
        await p.locator('#bd-crates .play:disabled').waitFor();
        await play.evaluate((button) => button.click());
        assert.equal(await row.getAttribute('data-plays'), '1');
      };
    },
    null,
    90,
  );
} finally {
  await browser.close();
}
