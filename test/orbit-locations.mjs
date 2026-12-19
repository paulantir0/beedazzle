// Real render and simulated X About fields. No live session or network.
// PLAYWRIGHT_PATH=/path/to/playwright/index.mjs PLAYWRIGHT_CHANNEL=chrome node test/orbit-locations.mjs
import assert from 'node:assert/strict';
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
const home = '<main data-testid="primaryColumn">'+'<div style="padding-top:155px">'+post('Sunny', 'sunny', 'Account based in France')+'</div>'+
post('Sunny again','sunny','Another post')+'<div style="padding-top:395px">'+post('Meadow', 'meadow', 'Profile location: England')+'</div>'+'</main>';
const html = (user) => '<main data-testid="primaryColumn"><span>@'+user+'</span>' +
'<article><div role="tab"><span>Account based in</span><span>United Kingdom</span></div></article>'+
'<div role="tab" hidden><span>Account based in</span><span>Hidden field</span></div>'+
'<div data-testid="UserLocation">Berlin</div>'+
'<div role="tab" data-testid="pivot"><span>Account based in</span><span>United States</span></div></main>';
const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',
  args:['--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
try{
 const ctx=await browser.newContext({offline:true, viewport:{width:1440,height:850},serviceWorkers:'block'});
 const requests=[],faults=[];
 await ctx.route('**/*',r=>{
   const {origin,pathname}=new URL(r.request().url());
   if(origin!=='https://x.com'||!['/home','/sunny/about','/meadow/about'].includes(pathname))return r.abort();
   requests.push(pathname);
   return r.fulfill({contentType:'text/html',body:pathname==='/home'?home:html('sunny')});
 });
 const p=await ctx.newPage();
 p.on('pageerror',e=>faults.push(e.message));
 p.setDefaultTimeout(6800);
 await p.goto('https://x.com/home');
 assert.ok((await p.evaluate(cssCode(mod))).ok);
 const result=await p.evaluate(jsCode(mod));
 assert.ok(result.ok,result.error);
 await p.getByText('United States',{exact:true}).first().waitFor();
 assert.equal(await p.locator('[data-bd-flight-card=sunny]').count(),2);
 assert.deepEqual(await p.locator('[data-bd-flight-card=sunny] a').allInnerTexts(),['United States','United States']);
 await p.locator('[data-bd-flight-card=meadow]').scrollIntoViewIfNeeded();
 await p.waitForFunction(()=>!!document.querySelector('iframe[src="/meadow/about"],iframe[src$="/meadow/about"]'));
 await p.getByText('Checking X…',{exact:true}).waitFor();
 assert.ok(await p.locator('iframe').count()===1);
 await p.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.querySelector('[data-testid=pivot]'));
 await p.evaluate(()=>{document.querySelector('iframe').contentDocument.querySelector('main>span').innerText='@meadow';document.querySelector('iframe').contentDocument.querySelector('[data-testid=pivot] span:last-child').innerText='Western Europe'});
 await p.getByText('Western Europe',{exact:true}).waitFor();
 assert.deepEqual(requests,['/home','/sunny/about','/meadow/about']);
 assert.equal((await p.evaluate(undoCode(mod.id))).ok,true);
 assert.equal(await p.locator('iframe,[data-bd-flight-card]').count(),0);
 assert.deepEqual(faults,[]);
 // Simulate X framing being denied. Only one tab should open for the
 // requested visible authors and a duplicate must not trigger a second visit.
 const noEmbed = await browser.newContext({ offline:true, viewport:{width:1360,height:890} });
 const visits=[];
 let userStarted = false;
 await noEmbed.route('**/*',r=>{
   const {origin,pathname}=new URL(r.request().url());
   if (origin!=='https://x.com')return r.abort();
   if (pathname==='/home')return r.fulfill({contentType:'text/html',body:home.replace('395px','0px')});
   if (!['/sunny/about','/meadow/about'].includes(pathname))return r.abort();
   if (!userStarted)return r.abort('blockedbyresponse');
   visits.push(pathname);
   return r.fulfill({contentType:'text/html',body:pathname==='/meadow/about'?html('meadow').replace('United States','Japan'):html('sunny')});
 });
 await noEmbed.addInitScript({content:'document.addEventListener("DOMContentLoaded",()=>{ if(window!==window.top) return; '+cssCode(mod)+';'+jsCode(mod)+'; });'});
 const feed=await noEmbed.newPage();
 feed.on('pageerror',e=>faults.push(e.message));
 await feed.goto('https://x.com/home');
 const show=feed.locator('[data-bd-flight-card=sunny] a').first();
 await feed.getByText('Show regions',{exact:true}).first().waitFor({timeout:8500});
 assert.deepEqual(visits,[]);
 const opened=noEmbed.waitForEvent('page');
 userStarted = true;
 await show.click();
 const other=await opened;
 await feed.locator('[data-bd-flight-card=meadow]').getByText('Japan',{exact:true}).waitFor({timeout:6500});
 assert.equal(await show.innerText(),'United States');
 assert.deepEqual(visits,['/sunny/about','/meadow/about']);
 if (!other.isClosed()) await other.waitForEvent('close',{timeout:3400});
 assert.deepEqual(faults,[]);
 await noEmbed.close();
 console.log('Single-tab region lookup after frame rejection passed.');
 console.log('Passed automatic lookup, correct author matching, hidden and bogus fields, repeats, cleanup.');
} finally { await browser.close(); }
