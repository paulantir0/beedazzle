import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { Pairing, Relay, NativeMods, rpc, validateTool, allowedOrigin, validHost, equalSecret } from '../desktop/core.mjs';
import { launchSpec, runAgent, subscriptionEnvironment, subscriptionLogin } from '../desktop/agents.mjs';
import { reconstructionPreset } from '../desktop/presets.mjs';

test('pairing needs approval, binds an extension, expires, and consumes the secret once', () => {
  let now = 0, shown; const p = new Pairing(x => shown = x, () => now);
  const origin = 'chrome-extension://' + 'a'.repeat(32), other = 'chrome-extension://' + 'b'.repeat(32);
  const start = p.start(origin); assert.equal(shown.code, start.code);
  assert.deepEqual(p.poll(start.id, origin), { pending: true });
  assert.throws(() => p.poll(start.id, other));
  const token = p.approve(start.id).token; assert.equal(token.length, 64);
  assert.equal(p.poll(start.id, origin).token, token); assert.throws(() => p.poll(start.id, origin));
  const expired = p.start(origin); now = 120001; assert.throws(() => p.approve(expired.id));
});
test('loopback boundary rejects websites and forged host headers', () => {
  assert(allowedOrigin(undefined)); assert(allowedOrigin('chrome-extension://' + 'a'.repeat(32)));
  for (const origin of ['null','https://example.com','chrome-extension://bad','http://127.0.0.1:8798']) assert(!allowedOrigin(origin));
  assert(validHost('127.0.0.1:8798')); assert(validHost('localhost:8798')); assert(!validHost('example.com:8798')); assert(!validHost('127.0.0.1:8799'));
  assert(equalSecret('test', 'test')); assert(!equalSecret('test', undefined)); assert(!equalSecret('test','abcd'));
});
test('MCP initializes, lists only scoped tools, and validates before dispatch', async () => {
  const msg = (method, params) => ({jsonrpc:'2.0',id:1,method,params});
  const init = await rpc(msg('initialize',{protocolVersion:'2025-03-26'})); assert.equal(init.result.protocolVersion,'2025-03-26');
  const list = (await rpc(msg('tools/list'))).result.tools;
  assert(!list.some(t => ['act','cookies','cdp','run_js','open_tab'].includes(t.name)));
  let invoked = false;
  const result = await rpc(msg('tools/call',{name:'save_mod',arguments:{name:'Unsafe scope',css:'x{}',tab_id:999}}),()=>{invoked=true;});
  assert(result.result.isError); assert(!invoked);
  assert.equal(await rpc({jsonrpc:'2.0',method:'notifications/initialized'}),null);
  assert.equal((await rpc(msg('unknown'))).error.code,-32601);
});
test('tool schemas reject malformed patches and do not grant cross-target arguments', () => {
  assert.throws(()=>validateTool('save_mod',{name:'Empty'}));
  assert.throws(()=>validateTool('save_mod',{name:'X',css:'x{}',matches:['<all_urls>']}));
  assert.throws(()=>validateTool('query_page',{selector:42}));
  assert.throws(()=>validateTool('get_page',{max_chars:999999}));
  assert.doesNotThrow(()=>validateTool('save_mod',{name:'Color',css:'body{color:red}'}));
});
test('relay correlates results and drops timed-out commands instead of applying them later', async () => {
  const relay=new Relay(10); const first=relay.call('get_page',{},{}); const cmd=relay.poll()[0];
  assert(relay.result(cmd.id,{content:'ok'})); assert.deepEqual(await first,{content:'ok'}); assert(!relay.result(cmd.id,{}));
  const second=relay.call('save_mod',{},{}); await assert.rejects(second,/did not answer/); assert.deepEqual(relay.poll(),[]); relay.close();
});
test('native mods persist per target and undo revisions, toggles and deletion', async () => {
  const state={mods:{},history:{}}, calls=[]; let saves=0;
  const mods=new NativeMods(state,async()=>{saves++;},async(target,name,input)=>{calls.push({target,name,input});return {content:'ok'};});
  await mods.change('notion:demo','save_mod',{name:'Paper',css:'body{color:red}'});
  const id=mods.list('notion:demo')[0].id; assert.equal(mods.list('notion:live').length,0);
  await mods.change('notion:demo','save_mod',{id,name:'Paper',css:'body{color:blue}'});
  await mods.undo('notion:demo'); assert.equal(mods.list('notion:demo')[0].css,'body{color:red}');
  await mods.change('notion:demo','toggle_mod',{id,enabled:false}); assert.equal(mods.list('notion:demo')[0].enabled,false);
  await mods.undo('notion:demo'); assert.equal(mods.list('notion:demo')[0].enabled,true);
  await mods.change('notion:demo','delete_mod',{id}); assert.equal(mods.list('notion:demo').length,0);
  await mods.undo('notion:demo'); assert.equal(mods.list('notion:demo')[0].id,id);
  assert.equal(saves,7); assert(calls.every(c=>c.name==='apply_mods'));
});
test('a runtime or disk failure rolls back the visible and persisted native change', async () => {
  const state={mods:{x:[{id:'original',name:'Original',css:'a{}'}]},history:{}};const applied=[];
  const mods=new NativeMods(state,async()=>{},async(t,n,{mods})=>{applied.push(mods);return mods.some(m=>m.name==='broken')?{isError:true,content:'JS error'}:{content:'ok'};});
  await assert.rejects(mods.change('x','save_mod',{name:'broken',js:'throw Error()'}),/JS error/);
  assert.equal(mods.list('x').length,1); assert.deepEqual(applied.at(-1),state.mods.x); assert.equal(state.history.x,undefined);
  mods.persist=async()=>{throw new Error('Disk full');};
  await assert.rejects(mods.change('x','save_mod',{name:'Second',css:'b{}'}),/rolled back/);
  assert.equal(mods.list('x').length,1); assert.deepEqual(applied.at(-1),state.mods.x);
});
test('transport exceptions after partial application roll back the visible patch set', async () => {
  const state={mods:{x:[{id:'original',name:'Original',css:'a{}'}]},history:{}};const applied=[];
  const mods=new NativeMods(state,async()=>{},async(t,n,{mods})=>{applied.push(mods);if(mods.length>1)throw new Error('Second window disconnected');return {content:'ok'};});
  await assert.rejects(mods.change('x','save_mod',{name:'Second',css:'b{}'}),/disconnected/);
  assert.equal(mods.list('x').length,1);assert.deepEqual(applied.at(-1),state.mods.x);assert.equal(state.history.x,undefined);
});
test('concurrent changes to native mods serialize without losing a patch', async () => {
  const state={mods:{},history:{}};const mods=new NativeMods(state,async()=>{},async()=>({content:'ok'}));
  await Promise.all([mods.change('x','save_mod',{name:'A',css:'a{}'}),mods.change('x','save_mod',{name:'B',css:'b{}'})]);
  assert.equal(mods.list('x').length,2); await mods.undo('x'); assert.equal(mods.list('x')[0].name,'A');
});
test('automatic reapply waits for the whole save transaction and uses its committed state', async () => {
  let finishSave;const gate=new Promise(resolve=>{finishSave=resolve;});const state={mods:{},history:{}};
  const mods=new NativeMods(state,()=>gate,async()=>({content:'ok'}));
  const saved=mods.change('x','save_mod',{name:'New feature',js:'onCleanup(()=>{});'});
  let reapplied;
  const refresh=mods.reapply('x',async(_t,_n,args)=>{reapplied=args.mods;return {content:'ok'};});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(reapplied,undefined);
  finishSave();await Promise.all([saved,refresh]);assert.equal(reapplied[0].name,'New feature');assert.equal(state.history.x.length,1);
});
test('agent launch uses temporary config, no built-in Claude tools, and no shell interpolation', () => {
  const config={url:'http://127.0.0.1:8798/mcp',token:'test',dir:'/tmp/a directory',prompt:'$(do not execute)',otherServers:[{name:'existing-server',type:'stdio'},{name:'http-server',type:'streamable_http'}]};
  const claude=launchSpec({name:'claude',binary:'/a path/claude'},config); assert.equal(claude.args[claude.args.indexOf('--tools')+1],''); assert(claude.args.includes('--strict-mcp-config')); assert.equal(claude.input,config.prompt);
  const codex=launchSpec({name:'codex',binary:'/a path/codex'},config); assert(codex.args.includes('read-only')); assert(codex.args.includes('features.shell_tool=false')); assert(codex.args.includes('mcp_servers.existing-server={enabled=false,command="/usr/bin/false"}')); assert(codex.args.includes('mcp_servers.http-server.enabled=false'));  assert(!codex.args.some(a=>a.includes('do not execute')));
  assert(codex.args.includes('--ignore-user-config')); assert(codex.args.includes('forced_login_method="chatgpt"'));
  assert(codex.args.includes('mcp_servers.beedazzle_job_test.default_tools_approval_mode="approve"'));
  assert(codex.args.includes('approval_policy="never"'));
  assert(!codex.args.includes('--dangerously-bypass-approvals-and-sandbox'));
  assert.throws(() => launchSpec({name:'codex',binary:'/a path/codex'},{...config,url:'https://example.com/mcp'}), /local, request-scoped/);
  assert.throws(() => launchSpec({name:'codex',binary:'/a path/codex'},{...config,url:'http://127.0.0.1:8798/agent/mcp'}), /local, request-scoped/);
  assert.equal(JSON.parse(claude.args[claude.args.indexOf('--settings')+1]).forceLoginMethod, 'claudeai');
});
test('automatic agents accept subscription sign-ins and strip inherited API billing routes', () => {
  assert(subscriptionLogin('codex','Logged in using ChatGPT'));
  assert(!subscriptionLogin('codex','Logged in using an API key'));
  assert(subscriptionLogin('claude',JSON.stringify({loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty'})));
  for(const authMethod of ['api_key','api_key_helper','oauth_token','third_party','none']) assert(!subscriptionLogin('claude',JSON.stringify({loggedIn:true,authMethod})));
  const env=subscriptionEnvironment({PATH:'/bin',CODEX_HOME:'/profile',OPENAI_API_KEY:'fake',OPENAI_BASE_URL:'https://invalid',ANTHROPIC_AUTH_TOKEN:'fake',CLAUDE_CODE_USE_BEDROCK:'1',CLAUDE_CODE_OAUTH_TOKEN:'fake'});
  assert.deepEqual(env,{PATH:'/bin',CODEX_HOME:'/profile'});
});
test('Stop terminates a running subscription agent and cleans up its temporary files', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'beedazzle-stop-')),controller=new AbortController();
  try {
    const binary=path.join(dir,'fake-codex');
    await fs.writeFile(binary,`#!${process.execPath}\nconst fs=require('fs');if(process.argv.includes('login')){console.log('Logged in using ChatGPT');process.exit(0);}fs.writeFileSync('started','yes');setInterval(()=>{},1000);`,{mode:0o700});
    const running=runAgent({name:'codex',binary},{url:'http://127.0.0.1:8798/mcp',token:'SECRET',prompt:'A long task',jobsDir:dir,signal:controller.signal});
    const rejected=assert.rejects(running,/cancelled/);
    let started=false;
    for(let n=0;n<100;n++){for(const name of await fs.readdir(dir))if(name.startsWith('job-'))started=await fs.access(path.join(dir,name,'started')).then(()=>true,()=>false);if(started)break;await new Promise(r=>setTimeout(r,20));}
    assert(started);controller.abort();await rejected;
    assert.deepEqual(await fs.readdir(dir),['fake-codex']);
  } finally { controller.abort(); await fs.rm(dir,{recursive:true,force:true}); }
});
test('agent runner reads real child output and removes temporary token/config files', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'beedazzle-test-'));
  try {
    const binary=path.join(dir,'fake-codex');
    await fs.writeFile(binary,`#!${process.execPath}\nconst fs=require('fs');if(process.argv.includes('login')){console.log('Logged in using ChatGPT');process.exit(0);}if(process.argv.includes('list')){console.log('[]');process.exit(0);}const i=process.argv.indexOf('--output-last-message');let data='';process.stdin.on('data',c=>data+=c);process.stdin.on('end',()=>{if(!data.includes('User request'))process.exit(2);fs.writeFileSync(process.argv[i+1],'Applied the test change.');});\n`,{mode:0o700});
    const reply=await runAgent({name:'codex',binary},{url:'http://127.0.0.1:8798/mcp',token:'SECRET',prompt:'User request: use paper colors',jobsDir:dir,signal:new AbortController().signal});
    assert.equal(reply,'Applied the test change.'); assert.deepEqual(await fs.readdir(dir),['fake-codex']);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
test('reconstruction presets keep editor/composer nodes and include cleanup', () => {
  for(const target of ['notion:demo','discord:demo']) { const p=reconstructionPreset(target);assert(p.js.includes('onCleanup('));assert(!p.js.includes('innerHTML'));assert(p.js.includes('MutationObserver'));assert(!p.js.includes('fetch(')); }
  assert.throws(()=>reconstructionPreset('notion:live'),/inspect/);
});
test('native runtime undoes JS and CSS, and rolls back a failed script', async () => {
  const styles=[];const document={createElement:()=>({dataset:{},textContent:'',isConnected:false,remove(){this.isConnected=false;styles.splice(styles.indexOf(this),1);}}),head:{append(el){el.isConnected=true;styles.push(el);}}};
  const context=vm.createContext({document});vm.runInContext(await fs.readFile(new URL('../desktop/runtime.js',import.meta.url),'utf8'),context);
  const call=(mods)=>context.BeeDazzleHarness.invoke('apply_mods',{mods});
  let result=await call([{id:'a',css:'a{}',js:'globalThis.changed = true; onCleanup(() => { globalThis.changed = false; });'}]);
  assert(!result.isError);assert.equal(context.changed,true);assert.equal(styles.length,1);
  await call([]);assert.equal(context.changed,false);assert.equal(styles.length,0);
  result=await call([{id:'bad',css:'b{}',js:'onCleanup(() => {}); throw new Error("broken");'}]);assert(result.isError);assert.equal(styles.length,0);
});
