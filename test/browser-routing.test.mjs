import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserBridge, BROWSER_TOOLS, CHROME_APP, browserSetupURL, requireBrowserExtension } from '../desktop/browser.mjs';
import { rpc, TOOLS } from '../desktop/core.mjs';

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
test('the pinned page gets screenshots, input, JS and logs, but never another tab or the browser', async () => {
  const calls = [];
  const relay = { call: async (name,input,target,timeout) => { calls.push({name,input,target,timeout}); return name === '__current_tab' ? {content:JSON.stringify({protocol:'beedazzle-browser-1',tab_id:7,url:'https://example.com/quiz',title:'Quiz'})} : {content:'ok'}; } };
  const bridge = new BrowserBridge(relay,()=>true), target = await bridge.resolve();
  const capabilities=JSON.parse((await bridge.invoke(target,'discover_app',{})).content);
  for (const name of ['screenshot','find','act','run_js','reload_tab','navigate','console_log','network_log']) assert(capabilities.tools.includes(name), name);
  await bridge.invoke(target,'screenshot',{full_page:true,scale:0.5});
  assert.deepEqual([calls.at(-1).name,calls.at(-1).target.tabId,calls.at(-1).timeout],['screenshot',7,120000]);
  await bridge.invoke(target,'act',{steps:[{action:'click',selector:'#menu'},{action:'wait_for',text:'Settings',timeout_ms:3000}]});
  assert.equal(calls.at(-1).name,'act');
  await bridge.invoke(target,'run_js',{code:'return document.title'});
  assert.equal(calls.at(-1).timeout,undefined);
  await assert.rejects(bridge.invoke(target,'act',{steps:[{action:'submit_everything'}]}),/Invalid action/);
  await assert.rejects(bridge.invoke(target,'act',{steps:[{action:'click',tab_id:8}]}),/Unexpected/);
  await assert.rejects(bridge.invoke(target,'act',{steps:[]}),/Invalid steps/);
  await assert.rejects(bridge.invoke(target,'screenshot',{tab_id:8}),/Unexpected/);
  await assert.rejects(bridge.invoke(target,'screenshot',{scale:5}),/Invalid scale/);
  for (const name of ['cookies','cdp','open_tab','list_tabs','close_tab','activate_tab']) await assert.rejects(bridge.invoke(target,name,{}),/not available/, name);
});
test('a screenshot reaches the agent as an image it can look at', async () => {
  const msg = (name, args) => ({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
  const tools = [...TOOLS, ...BROWSER_TOOLS];
  const shot = await rpc(msg('screenshot',{}), async () => ({content:'Screenshot of Quiz', image:{mimeType:'image/jpeg',data:'QUJD'}}), {tools});
  assert.deepEqual(shot.result.content,[{type:'text',text:'Screenshot of Quiz'},{type:'image',data:'QUJD',mimeType:'image/jpeg'}]);
  const odd = await rpc(msg('screenshot',{}), async () => ({content:'Odd', image:{mimeType:'text/html',data:'PHNjcmlwdD4='}}), {tools});
  assert.deepEqual(odd.result.content,[{type:'text',text:'Odd'}]);
  const listed = (await rpc({jsonrpc:'2.0',id:2,method:'tools/list'}, null, {tools})).result.tools.map(t => t.name);
  assert(listed.includes('screenshot') && !listed.includes('cookies') && !listed.includes('cdp'));
});
test('missing or old Chrome bridges report setup errors without a panel fallback', async () => {
  const disconnected=new BrowserBridge({call:async()=>{throw Error('must not call')}},()=>false);
  await assert.rejects(disconnected.resolve(),/Connect the BeeDazzle Chrome extension/);
  const old=new BrowserBridge({call:async()=>({isError:true,content:'Invalid target'})},()=>true);
  await assert.rejects(old.resolve(),/Update the BeeDazzle Chrome extension/);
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
