#!/usr/bin/env node
// Zips extension/ into a folder named "tamperagent" inside the archive, for people who install it
// with Load unpacked. The website serves the result at /download/tamperagent-extension.zip (web's
// prebuild runs this). With --store it writes the Chrome Web Store upload instead: manifest.json at
// the root of the zip, to dist/tamperagent-<version>.zip unless an output path is given.
//   node scripts/pack-extension.mjs [out.zip]
//   node scripts/pack-extension.mjs --store [out.zip]
// No dependencies: a plain zip writer (deflate via zlib, CRC from zlib.crc32), with fixed
// timestamps so the same files give the same archive.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'extension');
const args = process.argv.slice(2);
const store = args.includes('--store');
const outArg = args.find((a) => a !== '--store');
const { version } = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const out = path.resolve(outArg ?? path.join(root, store ? `dist/tamperagent-${version}.zip` : 'web/public/download/tamperagent-extension.zip'));
const PREFIX = store ? '' : 'tamperagent/';
// 2026-01-01 00:00 in DOS time.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    if (e.name.startsWith('.')) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const locals = [];
const central = [];
let offset = 0;
for (const file of walk(src)) {
  const name = Buffer.from(PREFIX + path.relative(src, file).split(path.sep).join('/'));
  const data = fs.readFileSync(file);
  const packed = zlib.deflateRawSync(data, { level: 9 });
  const crc = zlib.crc32(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(20, 4); // version needed
  head.writeUInt16LE(0x0800, 6); // UTF-8 names
  head.writeUInt16LE(8, 8); // deflate
  head.writeUInt16LE(DOS_TIME, 10);
  head.writeUInt16LE(DOS_DATE, 12);
  head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(packed.length, 18);
  head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(name.length, 26);
  head.writeUInt16LE(0, 28);
  locals.push(head, name, packed);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt16LE(0x031e, 4); // made by: Unix, 3.0
  dir.writeUInt16LE(20, 6);
  dir.writeUInt16LE(0x0800, 8);
  dir.writeUInt16LE(8, 10);
  dir.writeUInt16LE(DOS_TIME, 12);
  dir.writeUInt16LE(DOS_DATE, 14);
  dir.writeUInt32LE(crc, 16);
  dir.writeUInt32LE(packed.length, 20);
  dir.writeUInt32LE(data.length, 24);
  dir.writeUInt16LE(name.length, 28);
  dir.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
  dir.writeUInt32LE(offset, 42);
  central.push(dir, name);
  offset += head.length + name.length + packed.length;
}
const dirBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(central.length / 2, 8);
end.writeUInt16LE(central.length / 2, 10);
end.writeUInt32LE(dirBuf.length, 12);
end.writeUInt32LE(offset, 16);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([...locals, dirBuf, end]));
console.log(`${path.relative(process.cwd(), out)}: ${central.length / 2} files, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
