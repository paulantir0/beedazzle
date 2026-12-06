// A small WebSocket client (RFC 6455) for the dictation stream. Node's built-in WebSocket can't send an
// Authorization header on the upgrade, and it hides why a server refused one; BeeDazzle's server says
// why in a JSON body ("you used today's minutes", "another computer is dictating"), so this reads it.
import http from 'node:http';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 1024 * 1024;

// Resolves with a socket once the server accepts; rejects with { status, body } when it refuses.
export function connectWebSocket(address, { headers = {}, timeout = 15000 } = {}) {
  const url = new URL(address);
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') throw new Error('Not a WebSocket address.');
  const key = randomBytes(16).toString('base64');
  const secure = url.protocol === 'wss:';
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      hostname: url.hostname, port: url.port || (secure ? 443 : 80), path: url.pathname + url.search, method: 'GET',
      headers: { ...headers, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': key, 'sec-websocket-version': '13' },
      timeout,
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('The server didn’t answer.'), { code: 'timeout' })));
    req.on('error', reject);
    req.on('response', res => {
      const chunks = [];
      res.on('data', c => { if (chunks.length < 64) chunks.push(c); });
      res.on('end', () => {
        let body = null; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
        reject(Object.assign(new Error(body?.error || `The server refused (${res.statusCode}).`), { status: res.statusCode, body }));
      });
    });
    req.on('upgrade', (res, socket, head) => {
      const accept = createHash('sha1').update(key + GUID).digest('base64');
      if (res.headers['sec-websocket-accept'] !== accept) { socket.destroy(); return reject(new Error('The server answered with a bad handshake.')); }
      socket.setTimeout(0); socket.setNoDelay(true);
      resolve(new WebSocketClient(socket, head));
    });
    req.end();
  });
}

class WebSocketClient extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket; this.buffer = Buffer.alloc(0); this.parts = []; this.partsType = 0; this.closed = false; this.closeSent = false;
    socket.on('data', data => this.read(data));
    socket.on('error', e => { if (this.listenerCount('error')) this.emit('error', e); }); // 'close' follows either way
    socket.on('close', () => this.finish(1006, ''));
    // Bytes that came with the handshake are read once whoever awaited the connection is listening.
    if (head?.length) setImmediate(() => this.read(head));
  }
  get open() { return !this.closed && !this.closeSent; }
  send(data) {
    if (!this.open) return false;
    const binary = Buffer.isBuffer(data) || data instanceof Uint8Array;
    this.write(binary ? 2 : 1, binary ? Buffer.from(data) : Buffer.from(String(data), 'utf8'));
    return true;
  }
  close(code = 1000, reason = '') {
    if (this.closed || this.closeSent) return;
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason)); payload.writeUInt16BE(code, 0); payload.write(reason, 2);
    this.write(8, payload); this.closeSent = true;
    this.closeTimer = setTimeout(() => this.socket.destroy(), 3000); this.closeTimer.unref?.();
  }
  write(opcode, payload) {
    const len = payload.length, mask = randomBytes(4);
    const header = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    if (len < 126) header[1] = 0x80 | len;
    else if (len < 65536) { header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
    else { header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  read(data) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    for (;;) {
      const b = this.buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0, opcode = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, at = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (b.length < 10) return; const big = b.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) return this.fail(1009); len = Number(big); at = 10; }
      if (len > MAX_MESSAGE) return this.fail(1009);
      const maskAt = at; if (masked) at += 4;
      if (b.length < at + len) return;
      let payload = b.subarray(at, at + len);
      if (masked) { const m = b.subarray(maskAt, maskAt + 4); payload = Buffer.from(payload); for (let i = 0; i < len; i++) payload[i] ^= m[i & 3]; }
      this.buffer = b.subarray(at + len);
      this.frame(fin, opcode, payload);
      if (this.closed) return;
    }
  }
  frame(fin, opcode, payload) {
    if (opcode === 9) { if (this.open) this.write(10, payload); return; }
    if (opcode === 10) return;
    if (opcode === 8) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      if (!this.closeSent) { this.write(8, payload.subarray(0, 2)); this.closeSent = true; }
      this.socket.end();
      return this.finish(code, payload.subarray(2).toString('utf8'));
    }
    if (opcode === 1 || opcode === 2) { this.parts = [payload]; this.partsType = opcode; }
    else if (opcode === 0 && this.parts.length) this.parts.push(payload);
    else return this.fail(1002);
    if (this.parts.reduce((n, p) => n + p.length, 0) > MAX_MESSAGE) return this.fail(1009);
    if (!fin) return;
    const whole = Buffer.concat(this.parts); const binary = this.partsType === 2;
    this.parts = [];
    this.emit('message', binary ? whole : whole.toString('utf8'), binary);
  }
  fail(code) { this.close(code); this.socket.destroy(); this.finish(code, ''); }
  finish(code, reason) {
    if (this.closed) return;
    this.closed = true; clearTimeout(this.closeTimer);
    this.emit('close', code, reason);
  }
}
