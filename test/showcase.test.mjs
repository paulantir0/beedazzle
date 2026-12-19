import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hubSha } from '../desktop/host/hub.mjs';
import { cleanFiles } from '../desktop/hub.mjs';
import { readPreset } from '../desktop/host/minecraft.mjs';
import { loadFeatured } from '../extension/featured/index.mjs';
import { offerings } from '../mods/scripts/offerings.mjs';
import { roomAsset, compileRecordRoom } from '../scripts/build-record-room.mjs';
import { pack, validate, runtime } from '../mods/scripts/pack.mjs';

test('six site mods, three corresponding desktop apps and a data-only game preset', () => {
  const set = offerings();
  assert.equal(set.length, 10);
  assert.equal(set.filter(({ draft }) => draft.kind === 'site').length, 6);
  assert.equal(new Set(set.map((m) => m.key)).size, 10);
  for (const { key, draft } of set) {
    const { files } = draft;
    if (key === 'orbit') {
      assert.equal(draft.name, 'Garden');
      assert.match(files['style.css'], /image-rendering:\s*pixelated/);
      assert.match(files['script.js'], /event\.isTrusted/);
      assert.doesNotMatch(files['script.js'], /bd-atmosphere|saturn|alien/i);
    }
    if (key === 'alpine') {
      assert.match(files['script.js'], /bd-alpine-card/);
      assert.match(files['script.js'], /prefers-reduced-motion/);
    }
    assert.equal(validate(draft), hubSha(files));
    assert.ok(files['README.md'].length > 200);
    assert.ok(!JSON.stringify(files).includes('__PHOTO__'));
    const source = files['script.js'] || '';
    assert.doesNotMatch(source, /\b(XMLHttpRequest|WebSocket|sendBeacon|eval|localStorage|cookie)\b/);
    if (key === 'needle' || key === 'needle-desktop') {
      // One asset request is allowed for clients without the packaged room.
      const { path, integrity } = roomAsset();
      assert.equal(source.trim(), compileRecordRoom().trim());
      assert.ok(source.includes('https://beedazzle.app/' + path) && source.includes(integrity));
      assert.equal(source.match(/\bfetch\b/g)?.length, 1);
      assert.match(source, /\bfetch\(\w+,\{mode:"cors",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:[^}]+,integrity:\w+,signal[:},]/);
    } else assert.doesNotMatch(source, /\bfetch\b/);
    assert.doesNotMatch(files['style.css'] || '', /@import|url\(\s*["']?https?:/);
    if (draft.kind === 'site') {
      assert.deepEqual(draft.matches, [
        'https://' +
          {
            orbit: 'x.com',
            pollinate: 'x.com',
            liftoff: 'discord.com',
            alpine: 'calendar.google.com',
            shuffle: 'linear.app',
            needle: 'open.spotify.com',
          }[key] +
          '/*',
      ]);
      if (source) assert.match(source, /onCleanup\(/);
      const { start, stop } = runtime(key, draft);
      assert.doesNotThrow(() => new vm.Script(start));
      assert.doesNotThrow(() => new vm.Script(stop));
      assert.doesNotMatch(start + stop, /data-beedazzle|dataset\.beedazzle/);
      if (files['style.css']) assert.match(start, /dataset\.localBdstudio/);
      assert.match(stop, /data-local-bdstudio/);
    } else if (key.endsWith('-desktop')) {
      const site = key.replace(/-desktop$/, '');
      const appName = { needle: 'Spotify', shuffle: 'Linear', liftoff: 'Discord' }[site];
      assert.equal(draft.kind, 'app');
      assert.equal(draft.app_name, appName);
      assert.equal(draft.app, appName.toLowerCase());
      assert.equal(draft.matches, undefined);
      assert.ok(draft.description.includes(appName + ' desktop'));
      const web = set.find((entry) => entry.key === site).draft;
      assert.deepEqual(cleanFiles(files), cleanFiles(web.files));
      assert.equal(Boolean(source), site !== 'liftoff');
    } else {
      assert.deepEqual(readPreset(files), { gold: true, bees: true });
      assert.equal(draft.app, 'minecraft-java');
    }
  }
});
test('every site and desktop payload matches the packaged featured change', async () => {
  const asset = (url) => {
    assert.equal(url.protocol, 'file:');
    return readFile(url, url.pathname.endsWith('.avif') ? 'base64' : 'utf8');
  };
  for (const { key, draft } of offerings()) {
    if (draft.app === 'minecraft-java') continue;
    const bundled = await loadFeatured(key.replace(/-desktop$/, ''), asset);
    assert.equal(draft.name, bundled.name);
    assert.equal(draft.files['style.css'] ?? '', bundled.css);
    assert.equal(draft.files['script.js'] ?? '', bundled.js);
  }
});
test('build is deterministic and requests site access only at opt-in', async (t) => {
  const out = await mkdtemp(join(tmpdir(), 'bd-showcase-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const first = await pack(out);
  assert.deepEqual(await pack(out), first);
  const read = async (p) => JSON.parse(await readFile(join(out, p), 'utf8'));
  assert.equal(first.length, 10);
  assert.equal((await readdir(join(out, 'Drafts'))).length, 10);
  assert.equal((await readdir(join(out, 'Hub'))).length, 10);
  for (const { key, draft } of offerings()) {
    assert.deepEqual(await read('Drafts/' + key + '.json'), draft);
    assert.equal(first.find((row) => row.key === key).app_name, draft.app_name);
    for (const [path, source] of Object.entries(draft.files))
      assert.equal(await readFile(join(out, 'Hub', key, path), 'utf8'), source);
  }
  const manifest = await read('Browser/manifest.json');
  assert.deepEqual(manifest.permissions, ['scripting']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.optional_host_permissions.length, 5);
  assert.equal(manifest.background.service_worker, 'room.js');
  assert.equal((await readFile(join(out, 'Browser/featured/needle/record-room.bin'))).toString('ascii', 0, 4), 'BDR1');
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.equal((await read('Browser/cards.json')).length, 6);
});
