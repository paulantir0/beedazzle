import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserBridge, CHROME_APP, browserSetupURL, requireBrowserExtension } from '../desktop/browser.mjs';

test('Chrome selects the paired extension page and pins every operation to it', async () => {
  const calls = [];
  const relay = { call: async (name,input,target,timeout) => { calls.push({name,input,target,timeout}); return name === '__current_tab' ? {content:JSON.stringify({protocol:'beedazzle-browser-1',tab_id:7,url:'https://example.com/article',title:'Article'})} : {content:'Applied inside the page'}; } };
  const bridge = new BrowserBridge(relay,()=>true), target = await bridge.resolve();
  assert.equal(target.displayKey,CHROME_APP); assert.equal(target.origin,'https://example.com');
  assert.equal(calls[0].timeout,10000);
  const capabilities=JSON.parse((await bridge.invoke(target,'discover_app',{})).content);
  assert.equal(capabilities.engines.panel.available,false);assert(capabilities.tools.includes('save_mod'));
  await bridge.invoke(target,'save_mod',{name:'Inline UI',css:'body{color:green}'});
  assert.deepEqual(calls.at(-1).target,target);
  await assert.rejects(bridge.invoke(target,'save_panel',{name:'Separate window',html:'wrong surface'}),/not available/);
  await assert.rejects(bridge.invoke(target,'get_page',{tab_id:8}),/Unexpected/);
  await bridge.invoke(target,'undo',{});assert.equal(calls.at(-1).name,'undo');assert.equal(calls.at(-1).target.tabId,7);
});
test('missing or old Chrome bridges report setup errors without a panel fallback', async () => {
  const disconnected=new BrowserBridge({call:async()=>{throw Error('must not call')}},()=>false);
  await assert.rejects(disconnected.resolve(),/Connect the BeeDazzle Chrome extension/);
  const old=new BrowserBridge({call:async()=>({isError:true,content:'Invalid target'})},()=>true);
  await assert.rejects(old.resolve(),/Reload the updated/);
  for(const url of ['chrome://settings','https://user:password@example.com/','file:///private/file']) {
    const bridge=new BrowserBridge({call:async()=>({content:JSON.stringify({protocol:'beedazzle-browser-1',tab_id:3,url})})},()=>true);
    await assert.rejects(bridge.resolve(),/regular website/);
  }
  await assert.rejects(disconnected.invoke({kind:'browser'},'save_mod',{name:'X',css:'body{}'}),/disconnected/);
});

test('Safari cannot use a paired Chrome tab or fall back to a native panel', async () => {
  let calls = 0;
  const bridge = new BrowserBridge({ call: async () => { calls++; } }, () => true);
  for (const app of ['mac:com.apple.Safari', 'mac:com.apple.SafariTechnologyPreview']) {
    await assert.rejects(bridge.resolve(app), error => error.code === 'browser_setup_required' && error.setupURL === 'https://beedazzle.app/?browser=safari#extension');
    assert.throws(() => requireBrowserExtension(app), /Safari needs/);
  }
  assert.equal(calls, 0);
  assert.equal(browserSetupURL(CHROME_APP), 'https://beedazzle.app/?browser=chrome#extension');
});
test('missing Chrome pairing supplies the exact setup destination', async () => {
  const bridge = new BrowserBridge({ call: async () => { throw Error('not paired'); } }, () => false);
  await assert.rejects(bridge.resolve(), error => error.code === 'browser_setup_required' && error.app === CHROME_APP && error.setupURL.endsWith('?browser=chrome#extension'));
});
