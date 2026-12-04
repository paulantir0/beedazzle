// Actual companion and local-agent subprocess; no real app, account or TCC edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PORT } from '../desktop/core.mjs';

test('a denied native request never launches an agent; regrant uses original-window tools', { skip: process.env.BEEDAZZLE_MCP_TEST !== '1', timeout: 30000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-native-access-'));
  const bin = path.join(dir, 'bin'); await fs.mkdir(bin);
  const marker = path.join(dir, 'agent-started');
  await fs.writeFile(path.join(bin, 'codex'), `#!${process.execPath}
const fs=require('node:fs');
if(process.argv.includes('login')){console.log('Logged in using ChatGPT');process.exit(0);}
fs.writeFileSync(${JSON.stringify(marker)},'started');
let prompt='';process.stdin.on('data',x=>prompt+=x);process.stdin.on('end',async()=>{
  try {
    if(!prompt.includes('original_window'))throw Error('Missing original-window policy');
    let id=0;const rpc=async(method,params={})=>{const r=await fetch('http://127.0.0.1:${PORT}/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.BEEDAZZLE_JOB_TOKEN},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});return (await r.json()).result;};
    const tools=(await rpc('tools/list')).tools;
    if(tools.some(t=>['save_panel','save_surface'].includes(t.name)))throw Error('Overlay tools were exposed');
    const bypass=await rpc('tools/call',{name:'save_surface',arguments:{version:0,name:'Cover',anchor:'window',html:'<p>Cover</p>'}});
    if(!bypass.isError)throw Error('Undeclared overlay tool succeeded');
    const inspected=await rpc('tools/call',{name:'inspect_app',arguments:{scope:'window'}});
    if(inspected.isError)throw Error(inspected.content[0].text);
    fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],'Permission works. The requested native color is unsupported.');
  }catch(e){console.error(e.message);process.exitCode=1;}
});
`, { mode: 0o700 });
  let child, errors = '', granted = false; const messages = [], pending = [];
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  const wait = predicate => {
    const found = messages.find(predicate); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No companion event: ' + errors)), 18000);
      pending.push({ predicate, resolve: value => { clearTimeout(timer); resolve(value); } });
    });
  };
  try {
    child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, BEEDAZZLE_DATA_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.on('data', value => { errors += value; });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      const m = JSON.parse(line); messages.push(m);
      if (m.type === 'host') send({ type: 'host-result', id: m.id, result:
        m.name === 'inventory' ? { apps: [] } :
        m.name === 'engine-discover' ? { bundleID: 'com.apple.Notes', runtime: 'native', version: '1', build: '1', path: '/Applications/Notes.app', pid: 123, accessibility: granted, accessibilityClient: { message: 'Re-add the current BeeDazzle at /exact/BeeDazzle.app.' } } :
        m.name === 'mac-inspect_app' ? { elements: [], truncated: false } : { ok: true } });
      for (let i = pending.length - 1; i >= 0; i--) if (pending[i].predicate(m)) pending.splice(i, 1)[0].resolve(m);
    });
    await wait(m => m.type === 'status' && m.agents.some(a => a.name === 'codex' && a.ready));
    const target = 'mac:com.apple.Notes';
    send({ type: 'enable-mac-app', app: target, name: 'Notes' });
    await wait(m => m.type === 'mac-apps' && m.apps.some(a => a.app === target));
    send({ type: 'ask', requestID: 'denied', target, agent: 'codex', text: 'Change the background color.' });
    assert.match((await wait(m => m.type === 'request-result' && m.id === 'denied')).error, /\/exact\/BeeDazzle.app/);
    await assert.rejects(fs.access(marker));
    assert(!messages.some(m => m.type === 'host' && m.name === 'mac-inspect_app'));
    granted = true;
    send({ type: 'ask', requestID: 'granted', target, agent: 'codex', text: 'Check whether the real app exposes a background color control.' });
    assert(!(await wait(m => m.type === 'request-result' && m.id === 'granted')).error);
    const reply = await wait(m => m.type === 'reply' && m.text === 'Permission works. The requested native color is unsupported.');
    assert(!reply.error); await fs.access(marker);
    assert(messages.some(m => m.type === 'host' && m.name === 'mac-inspect_app'));
  } finally {
    if (child?.exitCode === null) { const ended = new Promise(resolve => child.once('exit', resolve)); child.stdin.end(); await ended; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
