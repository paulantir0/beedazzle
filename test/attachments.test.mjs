import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Attachments, ATTACHMENT_TOOLS, ATTACHMENT_LIMITS } from '../desktop/attachments.mjs';
import { AgentConnections } from '../desktop/connected.mjs';
import { AgentRequests } from '../desktop/mac-apps.mjs';
import { rpc } from '../desktop/core.mjs';

const withFiles = async fn => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'beedazzle-attachments-')); try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); } };
const decode = result => JSON.parse(result.content);
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
test('attachments snapshot selected files, paginate text and release access at request end', () => withFiles(async dir => {
  const file = path.join(dir, 'reference.md'); await fs.writeFile(file, 'hello café world');
  const store = new Attachments(), batch = await store.capture([file]), item = store.list(batch)[0];
  assert.equal(item.name, 'reference.md'); assert(!JSON.stringify(item).includes(dir));
  await fs.writeFile(file, 'changed after submit');
  const part = decode(await store.invoke(batch, 'read_attachment', { id: item.id, offset: 6, limit: 4 }));
  assert.equal(part.text, 'café'); assert.equal(part.next_offset, 10);
  assert.equal(decode(await store.invoke(batch, 'read_attachment', { id: item.id })).text, 'hello café world');
  store.release(batch); assert.equal(store.allocated, 0);
  await assert.rejects(store.invoke(batch, 'read_attachment', { id: item.id }), /ended/);
}));
test('file limits, directories, symlinks and partial failures cannot retain captures', () => withFiles(async dir => {
  const a = path.join(dir, 'a.txt'), b = path.join(dir, 'b.txt'); await fs.writeFile(a, '12345'); await fs.writeFile(b, '678901');
  const store = new Attachments(undefined, { ...ATTACHMENT_LIMITS, count: 2, file: 7, request: 10, pending: 12 });
  await assert.rejects(store.capture([a,b,a]), /up to/);
  await assert.rejects(store.capture([a,b]), /25 MB/); assert.equal(store.allocated, 0);
  await assert.rejects(store.capture([dir]), /folder/);
  const link = path.join(dir, 'link'); await fs.symlink(a, link); await assert.rejects(store.capture([link]), /Cannot open/);
  const batch = await store.capture([b]);
  await assert.rejects(store.capture([a,b]), /25 MB|earlier request/); assert.equal(store.allocated, 6);
  await fs.writeFile(a, 'x'.repeat(8)); await assert.rejects(store.capture([a]), /file limit/);
  store.release(batch); assert.equal(store.allocated, 0);
}));
test('binary chunks preserve original bytes and cannot read a different request', () => withFiles(async dir => {
  const file = path.join(dir, 'reference.bin'); await fs.writeFile(file, Buffer.from([0,255,1,2,3,254]));
  const store = new Attachments(), batch = await store.capture([file]), other = await store.capture([file]);
  const item = store.list(batch)[0];
  assert.match(decode(await store.invoke(batch,'read_attachment',{id:item.id})).warning,/No built-in preview/);
  assert.deepEqual(Buffer.from(decode(await store.invoke(batch,'read_attachment',{id:item.id,format:'base64',offset:1,limit:3})).data,'base64'), Buffer.from([255,1,2]));
  await assert.rejects(store.invoke(batch,'read_attachment',{id:item.id,format:'text'}),/UTF-8/);
  await assert.rejects(store.invoke(other,'read_attachment',{id:item.id}),/not attached/);
  await assert.rejects(store.invoke(batch,'read_attachment',{id:file}),/not attached/);
  await assert.rejects(store.invoke(batch,'read_attachment',{id:item.id,offset:-1}),/range/);
  store.release(batch); store.release(other);
}));
test('image previews reach MCP as images; a cancelled preview returns no file data', () => withFiles(async dir => {
  const file=path.join(dir,'reference.png'); await fs.writeFile(file,image); let calls=0, complete;
  const store=new Attachments(async input=>{calls++;assert.equal(input.data,image.toString('base64'));return {image:input.data};});
  const batch=await store.capture([file]), id=store.list(batch)[0].id;
  const message={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_attachment',arguments:{id}}};
  const result=await rpc(message,(name,args)=>store.invoke(batch,name,args),{tools:ATTACHMENT_TOOLS});
  assert.equal(result.result.content[1].type,'image'); assert.equal(result.result.content[1].mimeType,'image/png');
  await store.invoke(batch,'read_attachment',{id});assert.equal(calls,1);
  store.release(batch);
  const delayed=new Attachments(()=>new Promise(resolve=>{complete=resolve;})), pending=await delayed.capture([file]);
  const read=delayed.invoke(pending,'read_attachment',{id:delayed.list(pending)[0].id});
  delayed.release(pending);complete({image:image.toString('base64')});await assert.rejects(read,/ended/);
}));
test('PDF extraction is paged and reports scanned documents without inventing text', () => withFiles(async dir => {
  const file=path.join(dir,'reference.pdf');await fs.writeFile(file,'%PDF-fixture');
  const store=new Attachments(async()=>({text:'First page\nSecond page',truncated:true})), batch=await store.capture([file]), id=store.list(batch)[0].id;
  const result=decode(await store.invoke(batch,'read_attachment',{id,offset:11,limit:20}));
  assert.equal(result.text,'Second page');assert(result.preview_truncated);store.release(batch);
  const scanned=new Attachments(async()=>({text:''})), empty=await scanned.capture([file]);
  assert.match(decode(await scanned.invoke(empty,'read_attachment',{id:scanned.list(empty)[0].id})).warning,/no extractable text/);
}));
test('external agents only read their claimed request; complete, cancel and revoke release files', () => withFiles(async dir => {
  const file=path.join(dir,'reference.txt');await fs.writeFile(file,'reference');
  const registry=await new AgentConnections(dir).load(), one=await registry.create('one',['macos']), two=await registry.create('two',['macos']);
  const store=new Attachments(), queue=new AgentRequests(registry,()=>{},Date.now,id=>store.release(id));
  const first=await store.capture([file]);queue.enqueue(one.id,'mac:com.apple.TextEdit','Use this file','one',store.list(first),first);
  assert.throws(()=>queue.claimed(one.id),/Claim/);queue.invoke('next_request',{},registry.active(one.id));
  assert.throws(()=>queue.claimed(two.id),/Claim/);
  const request=queue.claimed(one.id);assert.equal(queue.invoke('next_request',{},registry.active(one.id)).content.includes(first),false);
  assert.equal(decode(await store.invoke(request.attachmentBatch,'read_attachment',{id:request.attachments[0].id})).text,'reference');
  queue.invoke('complete_request',{id:request.id,text:'Done'},registry.active(one.id));assert.equal(store.allocated,0);
  for(const end of ['cancel','revoke']) {
    const batch=await store.capture([file]);queue.enqueue(one.id,'mac:com.apple.TextEdit','Again','one',store.list(batch),batch);
    if(end==='cancel')queue.cancelTarget('one');else queue.revoke(one.id);
    assert.equal(store.allocated,0);assert.throws(()=>store.list(batch),/ended/);
  }
}));
