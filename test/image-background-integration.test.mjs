// Real companion + real subprocess/MCP transport, synthetic agent and renderer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PORT } from '../desktop/core.mjs';

test('one attached-image tool call applies large bytes outside model text and reports progress', { skip: process.env.BEEDAZZLE_MCP_TEST !== '1', timeout: 30000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-image-job-'));
  const bin = path.join(dir, 'bin'); await fs.mkdir(bin);
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4f8viPwAH/gMRC61SqwAAAABJRU5ErkJggg==';
  const original = Buffer.concat([Buffer.from(pixel, 'base64'), Buffer.alloc(150000)]);
  const file = path.join(dir, 'background.png'); await fs.writeFile(file, original);
  await fs.writeFile(path.join(bin, 'codex'), `#!${process.execPath}
const fs=require('node:fs');
if(process.argv.includes('login')){console.log('Logged in using ChatGPT');process.exit(0);}
let prompt='';process.stdin.on('data',x=>prompt+=x);process.stdin.on('end',async()=>{
  try {
    if(!prompt.includes('save_image_background'))throw Error('Missing direct-image instructions');
    let id=0;
    const rpc=async(method,params={})=>{const r=await fetch('http://127.0.0.1:${PORT}/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.BEEDAZZLE_JOB_TOKEN},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});const b=await r.json();if(!r.ok||b.error)throw Error('MCP transport failed');return b.result;};
    await rpc('initialize',{protocolVersion:'2025-11-25'});
    const tools=await rpc('tools/list');if(!tools.tools.some(t=>t.name==='save_image_background'))throw Error('Image tool not exposed');
    const attachments=JSON.parse((await rpc('tools/call',{name:'list_attachments',arguments:{}})).content[0].text);
    const result=await rpc('tools/call',{name:'save_image_background',arguments:{attachment_id:attachments[0].id,name:'My image',css:'body{background-image:url("beedazzle-attachment:image")}'} });
    if(result.isError)throw Error(result.content[0].text);
    if(JSON.stringify(result).length>5000||JSON.stringify(result).includes('data:image'))throw Error('Image bytes leaked into model output');
    const out=process.argv.indexOf('--output-last-message');fs.writeFileSync(process.argv[out+1],'Applied your original image.');
  }catch(e){console.error(e.message);process.exitCode=1;}
});
`, { mode: 0o700 });
  let errors = '', child; const messages = [], waiters = [];
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  const wait = predicate => {
    const found = messages.find(predicate); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('No companion event: ' + errors)), 18000); waiters.push({ predicate, resolve: m => { clearTimeout(timer); resolve(m); } }); });
  };
  try {
    child = spawn(process.execPath, [fileURLToPath(new URL('../desktop/companion.mjs', import.meta.url))], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, BEEDAZZLE_DATA_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.on('data', value => { errors += value; });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      const m = JSON.parse(line); messages.push(m);
      if (m.type === 'host') send({ type: 'host-result', id: m.id, result: m.name === 'attachment-preview' ? { image: pixel } : m.name === 'inventory' ? { apps: [] } : { ok: true } });
      if (m.type === 'native') send({ type: 'native-result', id: m.id, result: { content: 'Applied' } });
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(m)) waiters.splice(i, 1)[0].resolve(m);
    });
    await wait(m => m.type === 'status' && m.agents.some(a => a.name === 'codex' && a.ready));
    send({ type: 'ask', requestID: 'image-request', target: 'discord:demo', agent: 'codex', text: 'Make this the background.', files: [file] });
    assert(!(await wait(m => m.type === 'request-result' && m.id === 'image-request')).error);
    const reply = await wait(m => m.type === 'reply'); assert.equal(reply.text, 'Applied your original image.');
    const applied = messages.find(m => m.type === 'native' && m.name === 'apply_mods');
    assert(applied.input.mods[0].css.includes(original.toString('base64')));
    assert(messages.some(m => m.type === 'status' && m.progress?.text.includes('Applying your image')));
    assert(messages.some(m => m.type === 'status' && m.progress?.text.includes('Change saved')));
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(Object.keys(saved.images).length, 1); assert(!JSON.stringify(saved.mods).includes(original.toString('base64')));
  } finally {
    if (child?.exitCode === null) { const ended = new Promise(resolve => child.once('exit', resolve)); child.stdin.end(); await ended; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
