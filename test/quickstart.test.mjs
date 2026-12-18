import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
const event={addListener(){},removeListener(){}};
let storage={},failInjection=false,tab={id:1,url:'https://example.com/article',title:'Example'},injections=[];
Object.defineProperty(globalThis,'navigator',{value:{locks:{request:async(_name,fn)=>fn()}},configurable:true});
globalThis.chrome={
  debugger:{onDetach:event,onEvent:event},
  tabs:{onRemoved:event,get:async()=>tab,query:async({url})=>{if(url?.includes('invalid'))throw Error('bad match');return [tab];},reload:async()=>{}},
  storage:{local:{get:async keys=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,structuredClone(storage[k])])),set:async s=>{Object.assign(storage,structuredClone(s));}}},
  scripting:{executeScript:async o=>{if(failInjection)throw Error('Tab closed');injections.push(o);return [{result:{ok:true}}];}},
};
const actions=await import('../extension/actions.js');
const shared=await import('../extension/shared.js');
const {scopedBrowserCall,currentBrowserTarget}=await import('../extension/companion.js');
function reset(){storage={};injections=[];failInjection=false;tab={id:1,url:'https://example.com/article',title:'Example'};delete chrome.userScripts;}
test('Chrome side-toggle selection uses the existing website and saves inline without creating a window',async()=>{
  reset();let newWindows=0;
  chrome.windows={getAll:async()=>[{focused:true,tabs:[{...tab,active:true}]}],create:async()=>{newWindows++;}};
  const selected=JSON.parse((await currentBrowserTarget()).content);
  assert.equal(selected.tab_id,1);assert.equal(selected.protocol,'beedazzle-browser-1');
  const target={kind:'browser',tabId:selected.tab_id,origin:new URL(selected.url).origin};
  await scopedBrowserCall({name:'save_mod',target,input:{name:'Inline',css:'body{background:ivory}'}});
  assert.equal(injections.at(-1).target.tabId,1);assert.equal(newWindows,0);
  assert(!(await scopedBrowserCall({name:'undo',target,input:{}})).isError);
  tab.url='chrome://settings';await assert.rejects(currentBrowserTarget(),/regular website/);
});
test('CSS saves and runs with no chrome.userScripts API; undo restores original',async()=>{
  reset();assert.deepEqual(await shared.registerAll(),[]);
  const result=await actions.saveMod({name:'Paper',matches:['https://example.com/*'],css:'body{background:ivory}'},tab);
  assert(!result.isError);assert.equal(Object.keys(storage.mods).length,1);assert.equal(injections.at(-1).func,shared.updateCSS);
  assert(! (await actions.undoLatest(tab)).isError);assert.equal(Object.keys(storage.mods).length,0);
});
test('failed JS enable/save never leaves an enabled, non-running mod behind',async()=>{
  reset();const result=await actions.saveMod({name:'Script',matches:['https://example.com/*'],js:'throw Error()'},tab);
  assert(result.isError);assert.equal(storage.mods,undefined);
});
test('failed immediate application rolls a saved CSS revision back',async()=>{
  reset();await actions.saveMod({name:'Paper',matches:['https://example.com/*'],css:'body{color:red}'},tab);
  const before=structuredClone(storage.mods);const id=Object.keys(before)[0];failInjection=true;
  const result=await actions.saveMod({id,name:'Paper',matches:['https://example.com/*'],css:'body{color:blue}'},tab);
  assert(result.isError);assert.deepEqual(storage.mods,before);assert.equal(storage.modHistory.length,1);
});
test('API-side dispatcher can delete mods and deletion can be undone',async()=>{
  reset();await actions.saveMod({name:'X',matches:['https://example.com/*'],css:'a{}'},tab);
  const id=Object.keys(storage.mods)[0];const result=await actions.execTool('delete_mod',{id},tab);
  assert(!result.isError);assert.equal(Object.keys(storage.mods).length,0);
  await actions.undoLatest(tab);assert(storage.mods[id]);
});
test('a failed CSS enable restores the disabled state', async()=>{
  reset(); await actions.saveMod({name:'X',matches:['https://example.com/*'],css:'a{}'},tab);
  const id=Object.keys(storage.mods)[0]; await actions.setEnabled(id,false,tab); failInjection=true;
  await assert.rejects(actions.setEnabled(id,true,tab),/Tab closed/);
  assert.equal(storage.mods[id].enabled,false);
});
test('companion cannot follow focus to another tab, broaden matches, or edit another site mod',async()=>{
  reset();const target={kind:'browser',tabId:1,origin:'https://example.com'};
  await assert.rejects(scopedBrowserCall({name:'get_page',target,input:{tab_id:2}}),/fixed/);
  await assert.rejects(scopedBrowserCall({name:'save_mod',target,input:{name:'X',css:'a{}',matches:['<all_urls>']}}),/fixed/);
  await assert.rejects(scopedBrowserCall({name:'cookies',target,input:{}}),/isn’t available/);
  storage.mods={other:{id:'other',matches:['https://other.example/*']}};
  await assert.rejects(scopedBrowserCall({name:'delete_mod',target,input:{id:'other'}}),/different site/);
  tab.url='https://other.example';await assert.rejects(scopedBrowserCall({name:'get_page',target,input:{}}),/navigated/);
});
test('bundled CSS runtime restores changes on fresh load, handles wildcard hosts, and removes disabled styles',async()=>{
  const styles=[];let changed,mutation;
  const document={documentElement:{append(el){styles.push(el);}},querySelectorAll:()=>styles,createElement:()=>({dataset:{},textContent:'',remove(){styles.splice(styles.indexOf(this),1);}})};
  const mod={id:'a',enabled:true,css:'body{color:green}',matches:['https://*.example.com/articles/*']};
  const context=vm.createContext({document,URL,location:{href:'https://news.example.com/articles/1'},queueMicrotask,addEventListener(){},MutationObserver:class{constructor(fn){mutation=fn;}observe(){}},chrome:{storage:{local:{get:async()=>({mods:{a:mod}})},onChanged:{addListener(fn){changed=fn;}}}}});
  vm.runInContext(await fs.readFile(new URL('../extension/css-runtime.js',import.meta.url),'utf8'),context);await new Promise(r=>setImmediate(r));
  assert.equal(styles.length,1);assert.equal(styles[0].textContent,mod.css);
  mutation();await new Promise(r=>setImmediate(r));assert.equal(styles.length,1);
  changed({mods:{newValue:{a:{...mod,enabled:false}}}},'local');await new Promise(r=>setImmediate(r));assert.equal(styles.length,0);
  changed({mods:{newValue:{a:{...mod,matches:['https://other.example.com/*']}}}},'local');await new Promise(r=>setImmediate(r));assert.equal(styles.length,0);
});
