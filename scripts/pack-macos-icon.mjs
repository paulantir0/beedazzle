// Package sips-generated PNGs without depending on iconutil's image conversion service.
// Small icons use legacy RGB + alpha slots to avoid PNG-in-icp4/icp5 display bugs.
// Format references: Apple's IconStorage.h and Chromium docs/mac/icons.md.
import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

const [iconset, destination] = process.argv.slice(2);
if (!iconset || !destination) throw new Error('Usage: pack-macos-icon.mjs source.iconset destination.icns');
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const entries = [];
const chunk = (type, bytes) => {
  const header = Buffer.alloc(8); header.write(type, 0, 4, 'ascii'); header.writeUInt32BE(bytes.length + 8, 4);
  return Buffer.concat([header, bytes]);
};
async function png(name, size) {
  const bytes = await fs.readFile(path.join(iconset, name));
  if (!bytes.subarray(0, 8).equals(signature) || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) throw new Error(`Invalid PNG size: ${name}`);
  return bytes;
}
function rgba(bytes, size) {
  if (bytes[24] !== 8 || bytes[25] !== 6 || bytes[28] !== 0) throw new Error('Small icons require non-interlaced 8-bit RGBA PNGs.');
  const compressed = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (offset + length + 12 > bytes.length) throw new Error('Truncated PNG.');
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const stride = size * 4, expected = (stride + 1) * size;
  const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected });
  if (raw.length !== expected) throw new Error('Unexpected PNG scanline size.');
  const result = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const filter = raw[y * (stride + 1)];
    if (filter > 4) throw new Error('Unknown PNG filter.');
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x, a = x >= 4 ? result[i - 4] : 0, b = y ? result[i - stride] : 0, c = y && x >= 4 ? result[i - stride - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      result[i] = (raw[y * (stride + 1) + x + 1] + predictor) & 255;
    }
  }
  return result;
}
// ICNS PackBits literals: a byte 0...127 introduces the next 1...128 samples.
function literals(plane) {
  const parts = [];
  for (let i = 0; i < plane.length; i += 128) {
    const part = plane.subarray(i, i + 128); parts.push(Buffer.from([part.length - 1]), part);
  }
  return Buffer.concat(parts);
}
for (const [size, colorType, maskType] of [[16, 'is32', 's8mk'], [32, 'il32', 'l8mk']]) {
  const pixels = rgba(await png(`icon_${size}x${size}.png`, size), size), planes = [];
  for (let channel = 0; channel < 4; channel++) {
    const plane = Buffer.alloc(size * size);
    for (let i = 0; i < plane.length; i++) plane[i] = pixels[i * 4 + channel];
    planes.push(plane);
  }
  entries.push(chunk(colorType, Buffer.concat(planes.slice(0, 3).map(literals))), chunk(maskType, planes[3]));
}
for (const [type, base, scale] of [['ic11', 16, 2], ['ic12', 32, 2], ['ic07', 128, 1], ['ic13', 128, 2], ['ic08', 256, 1], ['ic14', 256, 2], ['ic09', 512, 1], ['ic10', 512, 2]]) {
  entries.push(chunk(type, await png(`icon_${base}x${base}${scale === 2 ? '@2x' : ''}.png`, base * scale)));
}
const toc = chunk('TOC ', Buffer.concat(entries.map(entry => entry.subarray(0, 8))));
await fs.writeFile(destination, chunk('icns', Buffer.concat([toc, ...entries])));
console.log(`Packed ${destination} (10 image sizes, transparency preserved)`);
