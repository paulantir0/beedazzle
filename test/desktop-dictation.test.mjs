// The Linux/Windows app's sign-in (device flow) and dictation relay, against fake servers on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Account } from '../desktop/host/account.mjs';
import { Dictation } from '../desktop/host/dictation.mjs';
import { connectWebSocket } from '../desktop/host/ws-client.mjs';

const TOKEN = 'bd_desktop_' + 'a'.repeat(40);
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

// A WebSocket server that speaks just enough: reads masked client frames, sends unmasked ones.
function serverFrame(opcode, payload) {
  const len = payload.length;
  const header = len < 126 ? Buffer.from([0x80 | opcode, len]) : Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]);
  return Buffer.concat([header, payload]);
}
function readClientFrames(buffer, each) {
  while (buffer.length >= 6) {
    let len = buffer[1] & 0x7f, at = 2;
    if (len === 126) { len = buffer.readUInt16BE(2); at = 4; }
    if (buffer.length < at + 4 + len) break;
    const mask = buffer.subarray(at, at + 4), data = Buffer.from(buffer.subarray(at + 4, at + 4 + len));
    for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
    each(buffer[0] & 0x0f, data);
    buffer = buffer.subarray(at + 4 + len);
  }
  return buffer;
}
async function fakeDictationServer({ refuse = null } = {}) {
  const seen = { auth: [], audio: [], text: [] };
  const sockets = new Set();
  const server = http.createServer((req, res) => { res.writeHead(426); res.end(); });
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    seen.auth.push(req.headers.authorization); seen.url = req.url;
    if (refuse) { const body = JSON.stringify(refuse.body); socket.end(`HTTP/1.1 ${refuse.status} No\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`); return; }
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`);
    const send = m => socket.write(serverFrame(1, Buffer.from(JSON.stringify(m))));
    let buffer = Buffer.alloc(0);
    socket.on('data', d => {
      buffer = readClientFrames(Buffer.concat([buffer, d]), (op, data) => {
        if (op === 2) { seen.audio.push(data.toString()); send({ type: 'Results', transcript: `heard ${seen.audio.length}`, is_final: false, speech_final: false, extra: 'dropped' }); }
        if (op === 1) {
          seen.text.push(JSON.parse(data));
          if (JSON.parse(data).type === 'CloseStream') { send({ type: 'Results', transcript: 'hide the gift button', is_final: true, speech_final: true }); send({ type: 'Closed', seconds: 3 }); socket.write(serverFrame(8, Buffer.from([0x03, 0xe8]))); }
        }
        if (op === 8) socket.end();
      });
    });
    socket.on('error', () => {});
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { seen, api: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => { for (const s of sockets) s.destroy(); server.close(r); }) };
}
const signedIn = (extra = {}) => ({ token: () => TOKEN, signOut: async () => {}, ...extra });

test('dictation relays audio in recorded order and transcripts back, then settles on stop', async () => {
  const fake = await fakeDictationServer();
  const dictation = new Dictation({ account: signedIn(), api: fake.api });
  const { id } = await dictation.start({ language: 'en' });
  assert.equal(fake.seen.auth[0], `Bearer ${TOKEN}`);
  assert.equal(fake.seen.url, '/v1/dictation?language=en');
  const lines = []; let ended = false;
  dictation.events(id, l => { if (l == null) ended = true; else lines.push(JSON.parse(l)); });
  dictation.audio(id, 1, Buffer.from('second'));
  dictation.audio(id, 0, Buffer.from('first'));
  await tick(80);
  assert.deepEqual(fake.seen.audio, ['first', 'second']);
  assert.deepEqual(lines[0], { type: 'Results', transcript: 'heard 1', is_final: false, speech_final: false });
  dictation.stop(id);
  await tick(80);
  assert.deepEqual(fake.seen.text, [{ type: 'CloseStream' }]);
  assert.deepEqual(lines.slice(-2), [{ type: 'Results', transcript: 'hide the gift button', is_final: true, speech_final: true }, { type: 'Closed', seconds: 3 }]);
  assert.ok(ended);
  assert.throws(() => dictation.audio(id, 2, Buffer.from('late')), /ended/);
  await fake.close();
});

test('the server’s refusals come back as sentences, and a dead token signs the computer out', async () => {
  for (const [status, code, words] of [[409, 'busy', /Another computer/], [429, 'daily_limit', /120 minutes/], [503, 'not_configured', /isn’t set up/]]) {
    const fake = await fakeDictationServer({ refuse: { status, body: { error: 'x', code } } });
    await assert.rejects(new Dictation({ account: signedIn(), api: fake.api }).start(), words);
    await fake.close();
  }
  const fake = await fakeDictationServer({ refuse: { status: 401, body: { error: 'x', code: 'unauthorized' } } });
  let reason = null;
  await assert.rejects(new Dictation({ account: signedIn({ signOut: async m => { reason = m; } }), api: fake.api }).start(), /isn’t signed in/);
  assert.match(reason, /signed out/);
  await fake.close();
  await assert.rejects(new Dictation({ account: { token: () => null }, api: 'http://127.0.0.1:9' }).start(), /Sign in/);
});

test('a dictation nobody reads anymore stops by itself; an unknown one ends at once', async () => {
  const fake = await fakeDictationServer();
  const dictation = new Dictation({ account: signedIn(), api: fake.api });
  const { id } = await dictation.start();
  const off = dictation.events(id, () => {});
  off();
  await tick(4300);
  assert.deepEqual(fake.seen.text, [{ type: 'CloseStream' }]);
  const out = [];
  dictation.events('00000000-0000-4000-8000-000000000000', l => out.push(l));
  assert.match(out[0], /"type":"Error"/); assert.equal(out[1], null);
  await fake.close();
});

test('the WebSocket client reassembles fragments and answers pings', async t => {
  const server = http.createServer();
  let peer;
  server.on('upgrade', (req, socket) => {
    peer = socket;
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 OK\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`);
    socket.write(Buffer.concat([Buffer.from([0x01, 3]), Buffer.from('hel'), Buffer.from([0x80, 2]), Buffer.from('lo'), Buffer.from([0x89, 1]), Buffer.from('p')]));
    let buffer = Buffer.alloc(0);
    socket.on('data', d => { buffer = readClientFrames(Buffer.concat([buffer, d]), (op, data) => { if (op === 10) socket.write(serverFrame(1, Buffer.from(`pong:${data}`))); }); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { peer?.destroy(); server.close(); });
  const ws = await connectWebSocket(`ws://127.0.0.1:${server.address().port}/`);
  const got = [];
  ws.on('message', m => got.push(m));
  await tick(80);
  assert.deepEqual(got, ['hello', 'pong:p']);
  ws.close();
});

test('signing in: device code, browser opened, polling until approved, token kept 0600', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-account-'));
  const calls = [], opened = [], views = [];
  let polls = 0;
  const fetch = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    const reply = body => ({ ok: true, status: 200, json: async () => body });
    if (url.endsWith('/v1/device/start')) return reply({ device_code: 'dev1', user_code: 'ABCD-EFGH', verification_uri: 'https://beedazzle.app/link?code=ABCD-EFGH', interval: 0, expires_in: 900 });
    return reply(++polls < 2 ? { status: 'pending' } : { status: 'approved', token: TOKEN, desktop_id: 'dsk_1' });
  };
  const account = await new Account({ dataDir: dir, api: 'https://api.example.com', fetch, name: 'BeeDazzle on Linux', minInterval: 0, openUrl: async u => opened.push(u), onChange: v => views.push(v) }).load();
  assert.deepEqual(account.view(), { signedIn: false, linking: null, message: '' });
  await account.link();
  assert.deepEqual(calls[0], ['https://api.example.com/v1/device/start', { client: 'desktop', name: 'BeeDazzle on Linux' }]);
  assert.deepEqual(account.view().linking, { code: 'ABCD-EFGH' });
  assert.deepEqual(opened, ['https://beedazzle.app/link?code=ABCD-EFGH']);
  for (let i = 0; i < 100 && !account.view().signedIn; i++) await tick(50);
  assert.equal(account.view().signedIn, true);
  assert.equal(account.token(), TOKEN);
  assert.ok(!JSON.stringify(views).includes(TOKEN), 'the window never sees the token');
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(dir, 'account.json'))).mode & 0o777, 0o600);
  assert.equal((await new Account({ dataDir: dir }).load()).token(), TOKEN);
  await account.signOut();
  assert.equal((await new Account({ dataDir: dir }).load()).token(), null);
  await fs.rm(dir, { recursive: true, force: true });
});

test('one sign-in for the app and the extension: the first one signed in keeps its token', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-account-'));
  const views = [];
  const account = await new Account({ dataDir: dir, onChange: v => views.push(v) }).load();
  assert.equal(await account.share(null), null, 'neither is signed in');
  assert.equal(await account.share('not a desktop token'), null);
  assert.equal(await account.share(TOKEN), TOKEN, 'the extension signed in first: the app keeps its token');
  assert.equal(account.view().signedIn, true);
  assert.equal(views.at(-1).signedIn, true);
  assert.equal((await new Account({ dataDir: dir }).load()).token(), TOKEN);
  const other = 'bd_desktop_' + 'z'.repeat(24);
  assert.equal(await account.share(other), TOKEN, 'the app was signed in: the extension gets the app’s token');
  await fs.rm(dir, { recursive: true, force: true });
});

test('signing in: a declined or unreachable sign-in says so', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-account-'));
  const fetch = async url => ({ ok: true, status: 200, json: async () => url.endsWith('/start') ? { device_code: 'd', user_code: 'C', verification_uri: 'https://beedazzle.app/link', interval: 0 } : { status: 'denied' } });
  const account = new Account({ dataDir: dir, fetch, minInterval: 0 });
  await account.link();
  for (let i = 0; i < 100 && account.view().linking; i++) await tick(50);
  assert.match(account.view().message, /declined/);
  const offline = new Account({ dataDir: dir, fetch: async () => { throw new Error('ENOTFOUND'); } });
  await assert.rejects(offline.link(), /can’t be reached/);
  await fs.rm(dir, { recursive: true, force: true });
});
