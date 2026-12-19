import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { localFeatured, recordRoomBytes, appFeatureKey } from '../desktop/featured-files.mjs';
import { Renderer } from '../desktop/cdp.mjs';
import { compileRecordRoom, roomAsset } from '../scripts/build-record-room.mjs';
import { isRecordRoomRequest } from '../extension/featured/needle/asset.js';

test('the saved change is reproducible from source and fits both mod stores', () => {
  const mod = localFeatured('needle');
  assert.deepEqual(mod.matches, ['https://open.spotify.com/*']);
  assert.equal(appFeatureKey(mod), 'needle');
  assert.ok(Buffer.byteLength(mod.js) <= 100_000);
  assert.ok(Buffer.byteLength(mod.css) <= 100_000);
  assert.ok(
    mod.js === compileRecordRoom(),
    'Run node scripts/build-record-room.mjs after editing the room sources',
  );
  assert.doesNotMatch(mod.js, /data:video|data:image\/.+base64/);
});

test('the room contains a complete indexed mesh, 64 individually selectable crates and textures without personal art or a cue video', () => {
  const bytes = Buffer.from(recordRoomBytes(), 'base64');
  assert.equal(bytes.toString('ascii', 0, 4), 'BDR1');
  let start = 8 + bytes.readUInt32LE(4);
  assert.ok(start < 100_000 && bytes.length <= 16 * 1024 * 1024);
  const cfg = JSON.parse(bytes.toString('utf8', 8, start));
  assert.deepEqual(Object.keys(cfg).sort(), ['batches', 'files', 'indices', 'lamps', 'palette', 'rects', 'verts']);
  assert.ok(cfg.verts > 0 && cfg.verts <= 1000000 && cfg.indices > 0 && cfg.indices <= 2000000);
  const images = ['walnut', 'smoke', 'stone', 'press', 'plates', 'sky', 'label'];
  // Public scenes contain no individual album JPEGs or listening history.
  assert.deepEqual(
    cfg.files.map(([key]) => key),
    ['geometry', ...images],
  );
  const assets = {};
  for (const [key, len] of cfg.files) {
    assert.ok(Number.isInteger(len) && len > 0 && start + len <= bytes.length);
    assets[key] = bytes.subarray(start, start + len);
    start += len;
  }
  assert.equal(start, bytes.length);
  const geometry = gunzipSync(assets.geometry, { maxOutputLength: 28_000_000 });
  const offset = cfg.verts * 20;
  assert.equal(geometry.length, offset + 4 * cfg.indices);
  let maxIndex = 0;
  for (let i = offset; i < geometry.length; i += 4) maxIndex = Math.max(maxIndex, geometry.readUInt32LE(i));
  assert.ok(maxIndex < cfg.verts);
  let position = 0;
  const bins = new Set();
  for (const [tag, base, size, ...bounds] of cfg.batches) {
    assert.equal(base, position);
    assert.ok(size > 0 && size % 3 === 0);
    assert.ok(bounds.length === 6 && bounds.every(Number.isFinite));
    assert.ok(bounds.slice(0, 3).every((n, i) => n <= bounds[i + 3]));
    position += size;
    if (tag >= 700 && tag < 764) bins.add(tag);
  }
  assert.equal(position, cfg.indices);
  assert.equal(bins.size, 64);
  for (const name of images) assert.equal(assets[name].toString('ascii', 8, 12), 'WEBP');
  const {path,bytes: size,integrity} = roomAsset();
  assert.match(path,/^mod-sets\/record-room-[a-f0-9]{64}\.bin$/);
  assert.equal(bytes.length,size);
  const script=localFeatured('needle').js;
  assert.ok(script.includes('https://beedazzle.app/'+path) && script.includes(integrity));
  assert.ok(!script.includes('127.0.0.1'));
  assert.ok(!script.includes('Choose room file'));
  assert.equal(createHash('sha256').update(assets.sky).digest('hex'), '1463e32f947d719ce5ada006fbd7d4066080a5e051e67d1dbe17ab3292eacb19');
});

test('web scene delivery requires a top level Spotify tab and an explicit request', () => {
  const sender = { origin: 'https://open.spotify.com', frameId: 0, tab: { id: 37 } };
  const request = { beedazzle: 'record-room' };
  assert.ok(isRecordRoomRequest(request, sender));
  for (const patch of [
    { origin: 'http://open.spotify.com' },
    { origin: 'https://open.spotify.com.invalid' },
    { origin: 'https://xpui.app.spotify.com' },
    { frameId: 4 },
    { tab: null },
    { tab: { id: -1 } },
  ]) {
    assert.ok(!isRecordRoomRequest(request, { ...sender, ...patch }));
  }
  for (const msg of [null, {}, 'record-room', { beedazzle: 'wrong' }])
    assert.ok(!isRecordRoomRequest(msg, sender));
});

test('the desktop uploads data once to the matching isolated Spotify document and drops it on disable', async () => {
  const emitter = new EventEmitter();
  const app = { origins: ['https://xpui.app.spotify.com'] };
  const mod = { ...localFeatured('needle'), enabled: true };
  const calls = [];
  let allowed = false;
  const inspect = async (expression) => {
    if (expression.includes('globalThis.__bdRecordRoomSet=')) calls.push('send');
    else if (expression.startsWith('delete ')) calls.push('delete');
    else {
      calls.push('origin');
      return allowed;
    }
    return true;
  };
  for (const [target, mode] of [
    [app, 'main'],
    [{ origins: ['https://example.com'] }, 'isolated'],
  ]) {
    const other = new Renderer(emitter, target, '', mode);
    other.context = 4;
    other.evaluate = inspect;
    await other.prepareRecordRoom([mod]);
  }
  const renderer = new Renderer(emitter, app, '');
  renderer.context = 9;
  renderer.evaluate = inspect;
  for (const patch of [{ enabled: false }, { js: mod.js + ' altered' }, { css: '' }, { name: 'Different' }])
    await renderer.prepareRecordRoom([{ ...mod, ...patch }]);
  assert.deepEqual(calls, []);
  await renderer.prepareRecordRoom([mod]);
  assert.deepEqual(calls, ['origin']);
  allowed = true;
  await renderer.prepareRecordRoom([mod]);
  await renderer.prepareRecordRoom([mod]);
  assert.deepEqual(calls, ['origin', 'origin', 'send']);
  await renderer.prepareRecordRoom([{ ...mod, enabled: false }]);
  await renderer.prepareRecordRoom([]);
  assert.deepEqual(calls, ['origin', 'origin', 'send', 'delete']);
  await renderer.prepareRecordRoom([mod]);
  emitter.emit('Runtime.executionContextDestroyed', { executionContextId: 9 });
  assert.equal(renderer.context, null);
  assert.equal(renderer.sceneContext, null);
});
