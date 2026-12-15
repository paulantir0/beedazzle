#!/usr/bin/env node
// Zips extension/ into a folder named "beedazzle" inside the archive, for development copies loaded
// with Load unpacked. People get the extension from the Chrome Web Store; the website still serves this
// zip at /download/beedazzle-extension.zip (web's prebuild runs this) but no longer links to it. With --store it writes the Chrome Web Store upload instead: manifest.json at
// the root of the zip, to dist/beedazzle-<version>.zip unless an output path is given. Before that it
// checks what the store would reject (see storeProblems) and stops if anything is wrong; a `key` in
// the manifest (a fixed ID for unpacked copies) is left out of the store copy, since the store refuses it.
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
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const { version } = manifest;
const out = path.resolve(outArg ?? path.join(root, store ? `dist/beedazzle-${version}.zip` : 'web/public/download/beedazzle-extension.zip'));
const PREFIX = store ? '' : 'beedazzle/';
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

// What the Chrome Web Store would refuse, or what its review would catch: manifest limits, files the
// manifest names that aren't there, the icon size, code loaded from elsewhere, and a permission with no
// justification ready in store/LISTING.md.
function storeProblems(files) {
  const problems = [];
  const has = (rel) => fs.existsSync(path.join(src, rel));
  if ((manifest.name ?? '').length > 75) problems.push('name is longer than 75 characters');
  if ((manifest.short_name ?? '').length > 12) problems.push('short_name is longer than 12 characters');
  if (!manifest.description || manifest.description.length > 132) problems.push('description is missing or longer than 132 characters');
  if (!/^\d+(\.\d+){0,3}$/.test(version) || version.split('.').some((n) => +n > 65535 || (n.length > 1 && n[0] === '0'))) problems.push(`version "${version}" isn't 1-4 dot-separated numbers`);
  const named = [
    manifest.background?.service_worker, manifest.side_panel?.default_path, manifest.action?.default_popup, manifest.options_page, manifest.options_ui?.page,
    ...Object.values(manifest.icons ?? {}), ...Object.values(manifest.action?.default_icon ?? {}),
    ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
    ...(manifest.web_accessible_resources ?? []).flatMap((w) => w.resources ?? []).filter((r) => !r.includes('*')),
  ].filter(Boolean);
  for (const rel of named) if (!has(rel)) problems.push(`manifest names ${rel}, which isn't in extension/`);
  const icon = manifest.icons?.['128'];
  if (!icon) problems.push('no 128x128 icon in manifest.icons');
  else if (has(icon)) {
    const png = fs.readFileSync(path.join(src, icon));
    if (png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(16) !== 128 || png.readUInt32BE(20) !== 128) problems.push(`${icon} isn't a 128x128 PNG`);
  }
  // Remote code: only the userScripts and debugger APIs may run code from elsewhere. Our own pages
  // load packaged scripts only, and our own code (not the bundled SDK in lib/) never evals a string.
  for (const file of files) {
    const rel = path.relative(src, file).split(path.sep).join('/');
    const text = /\.(html|m?js)$/.test(rel) ? fs.readFileSync(file, 'utf8') : '';
    if (rel.endsWith('.html') && /<script[^>]+src=["']?(https?:)?\/\//i.test(text)) problems.push(`${rel} loads a script from another site`);
    if (/\.m?js$/.test(rel) && !rel.startsWith('lib/') && /(^|[^.\w])(eval\s*\(|new\s+Function\s*\()/m.test(text)) problems.push(`${rel} evaluates a string as code`);
  }
  const listing = fs.readFileSync(path.join(root, 'store/LISTING.md'), 'utf8');
  for (const p of manifest.permissions ?? []) if (!listing.includes(`| ${p} |`)) problems.push(`permission "${p}" has no justification row in store/LISTING.md`);
  if (manifest.host_permissions?.length && !listing.includes('| Host permission')) problems.push('host_permissions have no justification row in store/LISTING.md');
  if (!listing.includes(`beedazzle-${version}.zip`)) problems.push(`store/LISTING.md doesn't name this version's upload (beedazzle-${version}.zip)`);
  return problems;
}

const files = walk(src);
if (store) {
  const problems = storeProblems(files);
  if (problems.length) {
    console.error(`Not ready for the Chrome Web Store:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
}
const storeManifest = store && 'key' in manifest ? Buffer.from(JSON.stringify({ ...manifest, key: undefined }, null, 2) + '\n') : null;

const locals = [];
const central = [];
let offset = 0;
for (const file of files) {
  const rel = path.relative(src, file).split(path.sep).join('/');
  const name = Buffer.from(PREFIX + rel);
  const data = rel === 'manifest.json' && storeManifest ? storeManifest : fs.readFileSync(file);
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
