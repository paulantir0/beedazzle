// The e2e's own helpers (lib.mjs) against fake servers, on any OS.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { AppWindow, FIXTURES, Mcp, REFUSALS, near, pngPixel, until } from './lib.mjs';
import { slug } from '../../desktop/host/apps.mjs';

const serve = (handler) => new Promise((resolve) => { const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server)); });
const body = async (req) => { let raw = ''; for await (const c of req) raw += c; return raw ? JSON.parse(raw) : null; };

test('the fixtures have the app ids and titles agreed in #154 and #163', () => {
  assert.deepEqual(FIXTURES.map((f) => 'app:' + slug(f.title)), ['win32', 'win32-x86', 'winforms', 'wpf', 'qt', 'swing', 'winui', 'winforms-fx', 'winforms-fx-x86', 'packaged', 'appcontainer'].map((k) => `app:beedazzle-fixture-${k}`));
  assert.deepEqual(REFUSALS.map((f) => 'app:' + slug(f.title)), ['app:beedazzle-fixture-anticheat', 'app:beedazzle-fixture-elevated', 'app:beedazzle-fixture-system']);
  for (const f of FIXTURES.filter((f) => !f.package && !f.compiled)) assert.match(f.exe, new RegExp(`BeeDazzleFixture${f.title.slice(18).replace(' ', '')}\\.exe$`, 'i'));
});

test('Mcp speaks stateless JSON-RPC with the connection token and reads tool results', async () => {
  const seen = [];
  const server = await serve(async (req, res) => {
    const m = await body(req); seen.push({ auth: req.headers.authorization, m });
    if (m.id === undefined) { res.writeHead(202); return res.end(); }
    const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18' }
      : m.params.name === 'bad' ? { content: [{ type: 'text', text: 'Refused: part of Windows.' }], isError: true }
      : { content: [{ type: 'text', text: JSON.stringify({ pid: 7 }) }] };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  try {
    const mcp = new Mcp(`http://127.0.0.1:${server.address().port}/agent/mcp`, 'a'.repeat(64));
    await mcp.init();
    assert.deepEqual(await mcp.ok('attach_runtime', { app: 'app:x' }), { pid: 7 });
    const bad = await mcp.call('bad', {});
    assert.equal(bad.isError, true);
    assert.match(bad.text, /part of Windows/);
    await assert.rejects(mcp.ok('bad', {}), /bad failed: Refused/);
    assert(seen.every((s) => s.auth === 'Bearer ' + 'a'.repeat(64)));
    assert.deepEqual(seen.map((s) => s.m.method), ['initialize', 'notifications/initialized', 'tools/call', 'tools/call', 'tools/call']);
  } finally { server.close(); }
});

test('AppWindow trades the link code for a session and follows the state stream', async () => {
  let stream;
  const server = await serve(async (req, res) => {
    if (req.url === '/api/session') { const { code } = await body(req); res.writeHead(code === 'c0de' ? 200 : 401); return res.end(JSON.stringify({ session: 's3ss' })); }
    if (req.headers['x-beedazzle-session'] !== 's3ss') { res.writeHead(401); return res.end('{}'); }
    if (req.url === '/api/events') { res.writeHead(200); stream = res; return res.write(JSON.stringify({ companion: 'starting' }) + '\n'); }
    const m = await body(req);
    if (m.type === 'nope') { res.writeHead(400); return res.end(JSON.stringify({ error: 'Choose an app from the list.' })); }
    res.writeHead(200); res.end(JSON.stringify({ ok: true }));
    stream.write('\n' + JSON.stringify({ companion: 'running', apps: [{ id: 'app:a' }] }).slice(0, 20));
    stream.write(JSON.stringify({ companion: 'running', apps: [{ id: 'app:a' }] }).slice(20) + '\n');
  });
  const win = await new AppWindow(`http://127.0.0.1:${server.address().port}/#c0de`).open();
  try {
    await win.waitFor((s) => s.companion === 'starting', 2000, 'first state');
    await win.command({ type: 'refresh-apps' });
    const s = await win.waitFor((s) => s.companion === 'running', 2000, 'running');
    assert.deepEqual(s.apps, [{ id: 'app:a' }]);
    await assert.rejects(win.command({ type: 'nope' }), /Choose an app/);
    await assert.rejects(win.waitFor(() => false, 100, 'never'), /never \(window state:/);
  } finally { win.close(); server.closeAllConnections(); server.close(); }
});

test('near and until', async () => {
  assert(near('#1E3A5F', '#1E3A5F'));
  assert(near('#203C61', '#1E3A5F'));
  assert(!near('#F0F0F0', '#1E3A5F'));
  let n = 0;
  assert.equal(await until(() => ++n === 3 && 'done', 5000, 'x'), 'done');
  await assert.rejects(until(() => { throw new Error('boom'); }, 600, 'It never worked'), /It never worked \(after 0.6 s: boom\)/);
});

test('pngPixel reads a colour out of an RGB or RGBA PNG with every row filter', () => {
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (kind, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(kind, 4, 'latin1'); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
  for (const bpp of [3, 4]) {
    const width = 8, height = 8, color = (x, y) => (y >= 4 ? [0x1e, 0x3a, 0x5f] : [x * 30, y * 20, 200]);
    const rows = [];
    let previous = Buffer.alloc(width * bpp);
    for (let y = 0; y < height; y++) {
      const plain = Buffer.alloc(width * bpp);
      for (let x = 0; x < width; x++) { plain.set(color(x, y), x * bpp); if (bpp === 4) plain[x * bpp + 3] = 255; }
      const filter = y % 5, line = Buffer.alloc(plain.length);
      for (let i = 0; i < plain.length; i++) {
        const a = i >= bpp ? plain[i - bpp] : 0, b = previous[i], c = i >= bpp ? previous[i - bpp] : 0, p = a + b - c;
        const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
        line[i] = (plain[i] - [0, a, b, (a + b) >> 1, paeth][filter]) & 0xff;
      }
      rows.push(Buffer.from([filter]), line);
      previous = plain;
    }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = bpp === 4 ? 6 : 2;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
    assert.equal(pngPixel(png, 0.5, 0.75), '#1E3A5F');
    assert.equal(pngPixel(png, 0.25, 0.25), '#3C28C8'); // x 2, y 2
  }
});
