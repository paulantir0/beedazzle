import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import net from 'node:net';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Pairing, Relay, NativeMods, rpc, validateTool, allowedOrigin, validHost, equalSecret } from '../desktop/core.mjs';
import { launchSpec, runAgent, subscriptionEnvironment, subscriptionLogin } from '../desktop/agents.mjs';
import { reconstructionPreset } from '../desktop/presets.mjs';
import { resolveChoice, preferredModel, modelCatalog, AGENTS } from '../desktop/models.mjs';
import { subscriptionPlan } from '../desktop/agents.mjs';
import { STORE_EXTENSION, portFrom } from '../desktop/core.mjs';

test('pairing needs approval, binds an extension, expires, and consumes the secret once', () => {
  let now = 0, shown; const p = new Pairing(x => shown = x, () => now);
  const origin = 'chrome-extension://' + 'a'.repeat(32), other = 'chrome-extension://' + 'b'.repeat(32);
  const start = p.start(origin); assert.equal(shown.code, start.code);
  assert.deepEqual(p.poll(start.id, origin), { pending: true });
  assert.throws(() => p.poll(start.id, other));
  const token = p.approve(start.id).token; assert.equal(token.length, 64);
  assert.equal(p.poll(start.id, origin).token, token); assert.throws(() => p.poll(start.id, origin));
  const expired = p.start(origin); now = 120001; assert.throws(() => p.approve(expired.id));
  // The store extension: the caller approves it at once, so the app shows no code.
  shown = null; now = 0;
  const trusted = p.start(STORE_EXTENSION, { trusted: true }); assert.equal(shown, null);
  assert.equal(p.approve(trusted.id).origin, STORE_EXTENSION);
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
  await assert.rejects(mods.change('x','save_mod',{name:'Second',css:'b{}'}),/so it was undone/);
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

test('each agent starts on its best model: Opus (Sonnet on Pro), Codex’s newest Astra, else Sol; levels fall back to High', async () => {
  const claude = (await modelCatalog({ plans: { claude: 'max' }, env: {} })).claude;
  assert.deepEqual(claude.map((m) => [m.id, !!m.default]), [['opus', true], ['sonnet', false], ['haiku', false]]);
  assert.deepEqual(resolveChoice(claude), { model: 'opus', effort: 'high' });
  assert.deepEqual(resolveChoice(claude, 'opus', 'max'), { model: 'opus', effort: 'max' });
  // A model that is gone, or the old "Default" (''), goes back to the preferred one.
  assert.deepEqual(resolveChoice(claude, 'retired-model', 'max'), { model: 'opus', effort: 'max' });
  assert.deepEqual(resolveChoice(claude, '', ''), { model: 'opus', effort: 'high' });
  assert.deepEqual(resolveChoice(claude, 'haiku', 'max'), { model: 'haiku', effort: '' });
  assert.deepEqual(resolveChoice([{ id: 'x', efforts: ['low', 'medium'] }], '', 'xhigh'), { model: 'x', effort: 'medium' });
  for (const [plan, id] of [['max', 'opus'], ['team', 'opus'], ['', 'opus'], ['pro', 'sonnet'], ['free', 'sonnet']]) assert.equal(preferredModel('claude', AGENTS.claude.models, plan), id, plan);
  const codex = (labels) => labels.map((label, i) => ({ id: `m${i}`, label, efforts: [] }));
  assert.equal(preferredModel('codex', codex(['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6-Astra'])), 'm1');
  assert.equal(preferredModel('codex', codex(['GPT-6.1 Terra', 'GPT-6.1-Sol', 'GPT-6-Luna'])), 'm1');
  assert.equal(preferredModel('codex', codex(['Console', 'Other'])), 'm0');
  assert.equal(preferredModel('codex', []), '');
  assert.deepEqual([subscriptionPlan('claude', '{"loggedIn":true,"subscriptionType":"max"}'), subscriptionPlan('claude', '{}'), subscriptionPlan('claude', 'nope'), subscriptionPlan('codex', '{"subscriptionType":"max"}'), subscriptionPlan('claude', '{"subscriptionType":"Max; rm"}')], ['max', '', '', '', '']);
});

test('BEEDAZZLE_PORT moves the companion only to a valid unprivileged port', () => {
  for (const [value, port] of [[undefined, 8798], ['', 8798], ['8799', 8799], ['1024', 1024], ['65535', 65535], ['1023', 8798], ['65536', 8798], ['80', 8798], ['8799x', 8798], [' 8799', 8798], ['-8799', 8798], ['8.5e3', 8798]]) assert.equal(portFrom(value), port, String(value));
});

// The real companion, on a free port (BEEDAZZLE_PORT, so a running BeeDazzle
// app keeps 8798), with fake Claude Code and Codex CLIs that record how they were launched.
test('the extension picks a model and thinking level per agent; its requests launch the agent with them', { timeout: 45000, skip: process.platform === 'darwin' && "on macOS the Swift shell registers Chrome's native host" }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-models-'));
  const bin = path.join(dir, 'bin'), home = path.join(dir, 'home'), data = path.join(dir, 'data'), launches = path.join(dir, 'launches.jsonl'), hold = path.join(dir, 'hold');
  await fs.mkdir(bin); await fs.mkdir(path.join(home, '.codex'), { recursive: true }); await fs.mkdir(data);
  await fs.writeFile(path.join(home, '.codex', 'models_cache.json'), JSON.stringify({ models: [
    { slug: 'gpt-test-large', display_name: 'GPT-Test-Large', description: 'The bigger test model.', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'low', description: 'Fast answers' }, { effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }] },
    { slug: 'gpt-test-mini', display_name: 'GPT-Test-Mini', visibility: 'list', priority: 2, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }] },
    { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide', priority: 3 },
  ] }));
  const fake = `#!${process.execPath}
const fs = require('fs'), path = require('path'), a = process.argv.slice(2);
if (a[0] === 'login' && a[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (a[0] === 'auth' && a[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0); }
let input = ''; process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => { fs.appendFileSync(process.env.FAKE_AGENT_LOG, JSON.stringify({ name: path.basename(process.argv[1]), args: a, input }) + '\\n'); const finish = () => { const i = a.indexOf('--output-last-message'); if (i >= 0) fs.writeFileSync(a[i + 1], 'Done.'); else process.stdout.write('Done.'); }; if (!input.includes('Hold on')) return finish(); const t = setInterval(() => { if (!fs.existsSync(process.env.FAKE_AGENT_HOLD)) { clearInterval(t); finish(); } }, 25); });
`;
  for (const name of ['claude', 'codex']) await fs.writeFile(path.join(bin, name), fake, { mode: 0o700 });
  const port = await new Promise((resolve, reject) => { const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  // BEEDAZZLE_LAUNCH as the Linux shell passes it; Chrome's folder is in the test home only.
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: home, BEEDAZZLE_DATA_DIR: data, BEEDAZZLE_PORT: String(port), FAKE_AGENT_LOG: launches, FAKE_AGENT_HOLD: hold, BEEDAZZLE_LAUNCH: JSON.stringify({ command: '/opt/BeeDazzle/BeeDazzle', args: ['--background'] }) };
  delete env.CODEX_HOME; delete env.XDG_CONFIG_HOME;
  await fs.mkdir(path.join(home, '.config', 'google-chrome'), { recursive: true });
  let child, errors = '';
  const messages = [], waiters = [];
  const wait = (predicate) => {
    const seen = messages.find(predicate); if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The companion did not answer. ' + errors.slice(-2000))), 15000);
      waiters.push({ predicate, resolve: (m) => { clearTimeout(timer); resolve(m); } });
    });
  };
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  async function start() {
    messages.length = 0;
    child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.on('data', (d) => { errors += d; });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const m = JSON.parse(line); messages.push(m);
      if (m.type === 'host') send({ type: 'host-result', id: m.id, result: m.name === 'inventory' ? { apps: [] } : m.name === 'account-share' ? { token: appAccount } : { ok: true } });
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) waiters.splice(i, 1)[0].resolve(m);
    });
    assert.equal((await wait((m) => m.type === 'listening')).port, port);
    await wait((m) => m.type === 'status' && m.agents.length === 2);
  }
  async function stop() {
    if (child && child.exitCode === null) { const exited = new Promise((resolve) => child.once('exit', resolve)); child.stdin.end(); await exited; }
  }
  const extension = 'a'.repeat(32);
  const appAccount = 'bd_desktop_' + 'A'.repeat(24);
  let token;
  const ext = async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle': '1', 'x-beedazzle-extension': extension, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  const agentsOf = async () => Object.fromEntries((await ext('/ext/poll')).agents.map((a) => [a.name, a]));
  const launched = async (count) => {
    for (let i = 0; i < 200; i++) {
      const lines = (await fs.readFile(launches, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
      // The fake agent may still be appending this line: read again until it is whole.
      if (lines.length >= count) { try { return JSON.parse(lines[count - 1]); } catch {} }
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('The agent was not launched. ' + errors.slice(-2000));
  };
  // Sends a request as the panel does, and waits for the reply and for the companion to be free again.
  const chat = async (n, extra = {}) => {
    const from = messages.length;
    assert.equal((await ext('/ext/chat', { text: 'Make the links blue', tab_id: 7, url: 'https://example.com/page', title: 'Example page', ...extra })).ok, true);
    const launch = await launched(n);
    const reply = await wait((m) => m.type === 'reply' && messages.indexOf(m) >= from);
    assert.deepEqual([reply.text, reply.error], ['Done.', false]);
    await wait((m) => m.type === 'status' && !m.busy && messages.indexOf(m) > messages.indexOf(reply));
    return launch;
  };
  const hostFile = path.join(home, '.config/google-chrome/NativeMessagingHosts/app.beedazzle.open.json');
  const hostFor = async (origin) => {
    for (let i = 0; i < 100; i++) {
      const host = JSON.parse(await fs.readFile(hostFile, 'utf8').catch(() => 'null'));
      if (host?.allowed_origins?.[0] === `${origin}/`) return host;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error(`Chrome can't start the app for ${origin}.`);
  };
  try {
    await start();
    // Before any pairing, the store extension may start the app, so its first Connect can open it.
    await hostFor(STORE_EXTENSION);
    // Saying it is the store extension in BeeDazzle's own header doesn't skip the code: only Chrome's Origin does.
    const claimed = await (await fetch(`http://127.0.0.1:${port}/pair/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle': '1', 'x-beedazzle-extension': STORE_EXTENSION.slice(19) }, body: '{}' })).json();
    assert.equal(claimed.approved, false);
    assert.equal((await wait((m) => m.type === 'pair' && m.id === claimed.id)).code, claimed.code);
    const pair = await ext('/pair/start', {});
    assert.equal(pair.approved, false);
    send({ type: 'approve-pair', id: pair.id }); await wait((m) => m.type === 'paired');
    token = (await ext('/pair/poll', { id: pair.id })).token;

    // Pairing lets this extension (only) start the app from Chrome: a native messaging host for
    // Chrome, whose script starts the shell's launcher in the background.
    const host = await hostFor(`chrome-extension://${extension}`);
    assert.deepEqual(host.allowed_origins, [`chrome-extension://${extension}/`]);
    assert.equal(host.path, path.join(data, 'native-host', 'open-beedazzle.sh'));
    assert.match(await fs.readFile(host.path, 'utf8'), /setsid '\/opt\/BeeDazzle\/BeeDazzle' '--background' &/);

    // Every agent's models, each on its best one at High.
    let agents = await agentsOf();
    assert.deepEqual(agents.claude.models.map((m) => m.id), ['opus', 'sonnet', 'haiku']);
    assert.equal(agents.claude.label, 'Claude Code');
    assert.deepEqual(agents.codex.models.map((m) => m.id), ['gpt-test-large', 'gpt-test-mini']);
    assert.deepEqual(agents.codex.models[0], { id: 'gpt-test-large', label: 'GPT-Test-Large', efforts: ['Low', 'Medium', 'High', 'Extra high'].map((label) => ({ id: label === 'Extra high' ? 'xhigh' : label.toLowerCase(), label })) });
    assert.deepEqual(agents.claude.models[2].efforts, []);
    assert.deepEqual([agents.claude.ready, agents.claude.model, agents.claude.effort], [true, 'opus', 'high']);
    assert.deepEqual([agents.codex.ready, agents.codex.model, agents.codex.effort], [true, 'gpt-test-large', 'high']);

    // Picks are checked against the list, in plain words.
    const refused = async (body, error) => { const r = await ext('/ext/agent', body); assert.equal(r.status, 400); assert.match(r.error, error); };
    await refused({ name: 'codex', model: 'gpt-unknown' }, /^Codex can’t use that model\. Choose one from the list\.$/);
    await refused({ name: 'codex', model: 'gpt-hidden' }, /can’t use that model/);
    await refused({ name: 'codex', effort: 'turbo' }, /^That isn’t a thinking level\./);
    await refused({ name: 'codex', effort: 'toString' }, /^That isn’t a thinking level\./);
    await refused({ name: 'codex', model: 'gpt-test-mini', effort: 'xhigh' }, /^GPT-Test-Mini can’t think at the Extra high level\./);
    await refused({ name: 'claude', model: 'haiku', effort: 'low' }, /^Haiku 5\.5 has no thinking levels/);
    await refused({ name: 'gemini', model: 'opus' }, /isn’t signed in/);

    // A model without High settles on the nearest level below it.
    assert.deepEqual(await ext('/ext/agent', { name: 'codex', model: 'gpt-test-mini' }), { status: 200, ok: true, agent: 'codex', model: 'gpt-test-mini', effort: 'medium' });
    assert.deepEqual(await ext('/ext/agent', { name: 'codex', model: 'gpt-test-large', effort: 'xhigh' }), { status: 200, ok: true, agent: 'codex', model: 'gpt-test-large', effort: 'xhigh' });
    assert.equal((await ext('/ext/agent', { name: 'claude', model: 'opus' })).effort, 'high');
    assert.deepEqual(await ext('/ext/agent', { name: 'claude', effort: 'max' }), { status: 200, ok: true, agent: 'claude', model: 'opus', effort: 'max' });
    agents = await agentsOf();
    assert.deepEqual([agents.claude.model, agents.claude.effort, agents.codex.model, agents.codex.effort], ['opus', 'max', 'gpt-test-large', 'xhigh']);
    const idle = await ext('/ext/poll');
    assert.deepEqual([idle.agent, idle.busy, idle.browserBusy], ['claude', false, false]);

    // A request from the extension runs the picked agent with its model and level.
    let launch = await chat(1);
    assert.equal(launch.name, 'claude');
    assert.equal(launch.args[launch.args.indexOf('--model') + 1], 'opus');
    assert.equal(launch.args[launch.args.indexOf('--effort') + 1], 'max');
    await ext('/ext/agent', { name: 'codex' });
    launch = await chat(2);
    assert.equal(launch.name, 'codex');
    assert.equal(launch.args[launch.args.indexOf('--model') + 1], 'gpt-test-large');
    assert(launch.args.includes('model_reasoning_effort="xhigh"'));

    // The choices survive a restart; there is no "Default" model to pick any more.
    await stop(); await start();
    agents = await agentsOf();
    assert.deepEqual([agents.claude.model, agents.claude.effort, agents.codex.model, agents.codex.effort], ['opus', 'max', 'gpt-test-large', 'xhigh']);
    await refused({ name: 'codex', model: '' }, /can’t use that model/);
    await ext('/ext/agent', { name: 'codex', model: 'gpt-test-mini' });
    launch = await chat(3);
    assert.equal(launch.args[launch.args.indexOf('--model') + 1], 'gpt-test-mini');
    assert(launch.args.includes('model_reasoning_effort="medium"'));

    // Each of the panel's chats remembers its own requests, and a chat opened again after a restart
    // brings what was said in it (only well-formed pairs).
    const recent = (input) => JSON.parse(input.match(/^Recent requests and replies: (.*)$/m)[1]);
    launch = await chat(4, { chat: 'chat-one' });
    assert.deepEqual(recent(launch.input), []);
    assert.doesNotMatch(launch.input, /chat-one|"memory"/);
    launch = await chat(5, { chat: 'chat-one' });
    assert.deepEqual(recent(launch.input), [{ request: 'Make the links blue', reply: 'Done.' }]);
    launch = await chat(6, { chat: 'chat-two', earlier: [{ request: 'Hide the banner', reply: 'Hidden.' }, { request: 5, reply: 'Not a request' }, null] });
    assert.deepEqual(recent(launch.input), [{ request: 'Hide the banner', reply: 'Hidden.' }]);
    // The app's own memory of a chat stands, unless the chat went on with a cloud model in between.
    launch = await chat(7, { chat: 'chat-one', earlier: [{ request: 'Make the links blue', reply: 'Done.' }] });
    assert.equal(recent(launch.input).length, 2);
    const between = [{ request: 'Make the links blue', reply: 'Done.' }, { request: 'Now a bigger font', reply: 'Bigger.' }];
    launch = await chat(8, { chat: 'chat-one', earlier: between });
    assert.deepEqual(recent(launch.input), between);
    // Not an id: the tab's own memory, which has the one request sent without a chat since the restart.
    launch = await chat(9, { chat: '../not an id' });
    assert.equal(recent(launch.input).length, 1);

    // Chats run side by side: one that works doesn't hold up another, a second request to the same chat
    // is refused, and stopping a chat stops only that one. Replies say which chat they belong to.
    const commands = [];
    const poll = async () => { const p = await ext('/ext/poll'); commands.push(...p.commands); return p; };
    const chatsOf = (runs) => runs.map((r) => r.chat).sort();
    await fs.writeFile(hold, '');
    const held = { text: 'Hold on, make it purple', tab_id: 7, url: 'https://example.com/page', title: 'Example page' };
    assert.equal((await ext('/ext/chat', { ...held, chat: 'chat-a' })).ok, true);
    assert.equal((await ext('/ext/chat', { ...held, tab_id: 8, chat: 'chat-b' })).ok, true);
    await launched(11);
    const both = await poll();
    assert.deepEqual([chatsOf(both.runs), both.busy, both.browserBusy], [['chat-a', 'chat-b'], true, true]);
    assert(both.runs.every((r) => r.kind === 'browser' && r.target === 'mac:com.google.Chrome' && r.started > 0 && r.origin === 'https://example.com'));
    assert.deepEqual(chatsOf((await wait((m) => m.type === 'status' && m.runs?.length === 2)).runs), ['chat-a', 'chat-b']);
    const again = await ext('/ext/chat', { ...held, chat: 'chat-a' });
    assert.equal(again.status, 400); assert.match(again.error, /still working/);
    const from = messages.length;
    assert.equal((await ext('/ext/cancel', { chat: 'chat-a' })).ok, true);
    await wait((m) => m.type === 'status' && messages.indexOf(m) >= from && m.runs.length === 1);
    assert.deepEqual(chatsOf((await poll()).runs), ['chat-b']);
    await fs.rm(hold);
    await wait((m) => m.type === 'status' && messages.indexOf(m) >= from && m.runs.length === 0 && !m.busy);
    await poll();
    assert.deepEqual(commands.filter((c) => c.kind === 'reply' && c.chat).map((c) => [c.chat, c.error]).slice(-2).sort(), [['chat-a', true], ['chat-b', false]]);
    // Each reply says what its request took, for the extension's usage analytics (docs/ANALYTICS.md).
    const stats = Object.fromEntries(commands.filter((c) => c.kind === 'reply' && c.chat).map((c) => [c.chat, c.stats]));
    assert.deepEqual([stats['chat-a'].stopped, stats['chat-b'].stopped], [true, false]);
    assert(Object.values(stats).every((s) => Number.isInteger(s.seconds) && s.steps === 0 && Object.keys(s).every((k) => ['seconds', 'steps', 'tokens', 'cost_usd', 'stopped'].includes(k))));
    launch = await chat(12, { chat: 'chat-a' });
    assert.match(recent(launch.input).at(-1).reply, /Stopped by the user/);

    // Mac windows stop a specific run, even with two requests for one browser.
    await fs.writeFile(hold, '');
    await ext('/ext/chat', { ...held, chat: 'one' });
    await ext('/ext/chat', { ...held, chat: 'two' });
    await launched(14);
    const runs = (await poll()).runs, after = messages.length;
    send({ type: 'cancel', runID: runs.find(r => r.chat === 'one').id });
    await wait(m => m.type === 'status' && messages.indexOf(m) >= after && m.runs.length === 1);
    assert.deepEqual(chatsOf((await poll()).runs), ['two']);
    await fs.rm(hold);

    // One dictation sign-in: the paired extension sends its token (if any) and gets the app's back.
    const shared = messages.length;
    assert.equal((await ext('/ext/account', { token: 'bd_desktop_' + 'B'.repeat(24) })).token, appAccount);
    assert.equal(messages.slice(shared).find((m) => m.type === 'host' && m.name === 'account-share').input.token, 'bd_desktop_' + 'B'.repeat(24));
    token = 'wrong'; assert.equal((await ext('/ext/account', {})).status, 401); token = null;

    // The extension from the Chrome Web Store pairs without a code: Chrome's Origin header says which it is.
    const before = messages.length;
    const store = await (await fetch(`http://127.0.0.1:${port}/pair/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle': '1', origin: STORE_EXTENSION }, body: '{}' })).json();
    assert.equal(store.approved, true);
    await wait((m) => m.type === 'paired' && messages.indexOf(m) >= before);
    assert(!messages.slice(before).some((m) => m.type === 'pair'), 'the app asked nobody to allow a code');
    const storeToken = (await (await fetch(`http://127.0.0.1:${port}/pair/poll`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-beedazzle': '1', origin: STORE_EXTENSION }, body: JSON.stringify({ id: store.id }) })).json()).token;
    assert.equal(storeToken.length, 64);
    await hostFor(STORE_EXTENSION);
  } finally {
    await stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
