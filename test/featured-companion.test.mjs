import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserBridge, CHROME_APP } from '../desktop/browser.mjs';
import { NativeMods, validateTool } from '../desktop/core.mjs';
import { FeaturedChanges } from '../desktop/featured.mjs';
import { localFeatured, appFeatureKey } from '../desktop/featured-files.mjs';
import { featured, loadFeatured } from '../extension/featured/index.mjs';
import { readFile } from 'node:fs/promises';

const spotify = 'app:spotify_spotify';

function fixture() {
  const state = { mods: {}, history: {} };
  const actions = [], writes = [], events = [];
  const f = { connected:true, fail:false, linked:false, running:false, native:false, web:[],
    url:'https://open.spotify.com/collection/tracks', state, actions, writes, events };
  const mods = new NativeMods(state, async () => { writes.push(true); }, async (target, name, input) => {
    actions.push([target, name, input]);
    return f.fail && input.mods.length ? {isError:true, content:'Client rejected the style'} : {content:'ok'};
  });
  const installed = {
    info:{[spotify]:{ name:'Spotify', status:'ready', enabled:true }},
    isNative:() => f.native,
    status:(app,status) => events.push({app,status}),
  };
  const relay = {
    async call(op,input,tab) {
      actions.push([op,input,tab]);
      if (op === '__current_tab') return {content:JSON.stringify({protocol:'beedazzle-browser-1',tab_id:18,url:f.url})};
      if (f.error) return {content:'The tab changed sites.',isError:true};
      if (op === 'list_mods') return {content:JSON.stringify(f.web)};
      if (op === 'toggle_mod') return {content:JSON.stringify(input)};
      assert.equal(op,'save_mod');
      return {content:JSON.stringify({saved:true,id:'saved-1',ranOnCurrentTab:true})};
    },
  };
  const browser = new BrowserBridge(relay,()=>f.connected);
  f.api = new FeaturedChanges({
    browser, installed, mods, modsTarget:t=>t+':installed', assertTarget:()=>{},
    noteChange:()=>{}, runningOn:()=>f.running, hubLinked:()=>f.linked,
  });
  return Object.assign(f,{mods,installed,close:()=>{installed.info[spotify].status='closed';}});
}

test('the packaged site and desktop readers produce identical pristine changes with safe keys', async () => {
  for (const { key, app } of featured) {
    const body = localFeatured(key);
    const fromExtension = await loadFeatured(key,url=>readFile(url,url.pathname.endsWith('avif')?'base64':'utf8'));
    assert.deepEqual(body,fromExtension);
    assert.equal(appFeatureKey(body),app ? key : undefined);
    assert.equal(appFeatureKey({ ...body, js:body.js+' ' }),undefined);
  }
  assert.throws(()=>localFeatured('../account'),/Unknown/);
  await assert.rejects(loadFeatured('__proto__'),/Unknown/);
});

test('one item, one desktop switch, repeat requests deduplicate and the normal undo path works', async () => {
  const f=fixture(), slot=spotify+':installed', msg={key:'needle',target:spotify};
  const [a,b] = await Promise.all([f.api.install(msg),f.api.install(msg)]);
  assert.deepEqual(a,b);
  assert.equal(a.status,'added');
  assert.equal(f.writes.length,1);
  assert.equal(appFeatureKey(f.mods.list(slot)[0]),'needle');
  assert.equal((await f.api.install(msg)).status,'already-on');
  await f.mods.change(slot,'toggle_mod',{id:a.id,enabled:false});
  f.linked=true;
  await assert.rejects(f.api.install(msg), /Hub/);
  f.linked=false;
  assert.equal((await f.api.install(msg)).status,'enabled');
  assert.equal(f.mods.list(slot).length,1);
  await f.mods.undo(slot);
  assert.equal(f.mods.list(slot)[0].enabled,false);
});

test('closed client saves without live calls, an edited copy is left alone and renderer failure rolls back', async () => {
  const f=fixture(), msg={key:'needle',target:spotify};
  f.fail=true;
  await assert.rejects(f.api.install(msg),/rejected/);
  assert.equal(f.writes.length,0);
  assert.equal(f.actions.at(-1)[2].mods.length,0);
  const n=f.actions.length;
  f.close();
  await f.api.install(msg);
  assert.equal(f.actions.length,n);
  f.mods.list(spotify+':installed')[0].js='my edits';
  await assert.rejects(f.api.install(msg), /different change/);
  assert.equal(f.mods.list(spotify+':installed')[0].js,'my edits');
});

test('rejects ineligible app types, wrong products, inactive clients and busy targets', async () => {
  const f=fixture(), launch=(key='needle',target=spotify)=>f.api.install({key,target});
  await assert.rejects(launch('alpine'));
  await assert.rejects(launch('liftoff'));
  await assert.rejects(launch('needle','discord:demo'));
  f.running=true;
  await assert.rejects(launch(),/current/);
  f.running=false; f.native=true;
  await assert.rejects(launch(),/frontend/);
  f.native=false; f.installed.info[spotify].enabled=false;
  await assert.rejects(launch(),/frontend/);
  assert.equal(f.actions.length,0);
});

test('paired Chrome uses the active HTTPS site, pinned target and only packaged data, including Calendar', async () => {
  for (const {key,host} of featured) {
    const f=fixture();
    f.url='https://'+host+'/';
    const outcome=await f.api.install({key,target:CHROME_APP,css:'ignored',matches:['<all_urls>'],tabId:92});
    assert.equal(outcome.status,'added');
    const [op,input,target]=f.actions.at(-1);
    assert.equal(op,'save_mod');
    const {matches,...expected}=localFeatured(key);
    assert.deepEqual(input,expected);
    assert.equal(target.tabId,18);
    assert.equal(target.origin,'https://'+host);
    assert.equal(f.actions[1][2],target);
    if (key==='alpine') assert.throws(()=>validateTool('save_mod',input));
  }
});

test('paired Chrome rejects origin drift, user scripts errors, disabled pairing and unsupported keys', async () => {
  const f=fixture(), add=()=>f.api.install({key:'needle',target:CHROME_APP});
  for (const url of ['http://open.spotify.com/', 'https://open.spotify.com.attacker.example/', 'https://open.spotify.com:444/']) {
    f.url=url;
    await assert.rejects(add(),/active Chrome/);
  }
  assert.ok(f.actions.every(([op])=>op==='__current_tab'));
  f.url='https://open.spotify.com/';
  f.error=true;
  await assert.rejects(add(),/changed sites/);
  f.connected=false;
  await assert.rejects(add(),/Connect/);
  assert.ok(!f.actions.some(([op])=>op==='save_mod'));
});

test('the exact same web source is reused, with an existing switch handling re-enable', async () => {
  const f=fixture(), add=()=>f.api.install({key:'needle',target:CHROME_APP});
  f.web=[{...localFeatured('needle'),id:'original',enabled:false}];
  assert.equal((await add()).status,'enabled');
  assert.equal(f.actions.at(-1)[0],'toggle_mod');
  f.web[0].enabled=true;
  assert.equal((await add()).status,'already-on');
  assert.equal(f.actions.at(-1)[0],'list_mods');
  f.web[0].css='edited';
  await assert.rejects(add(),/different change/);
  assert.ok(!f.actions.some(([op])=>op==='save_mod'));
});
