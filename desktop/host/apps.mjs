// Helpers shared by the app lists of the Linux and Windows adapters (linux.mjs, windows.mjs; the
// contract is in PLATFORMS.md). No I/O here.

// Every app other than Discord and Notion is `app:<slug>`. The slug comes from the desktop file id
// (Linux) or the Start menu shortcut's name (Windows), so it stays the same from run to run.
export const APP_ID = /^app:[a-z0-9][a-z0-9._-]{0,80}$/;
export const isAppId = id => typeof id === 'string' && APP_ID.test(id);
const SLUG_MAX = 81;

// The longest data URL an icon may be. A 64 px PNG is a few kilobytes; larger files are scaled
// down first, and an icon that still does not fit is left out (null).
export const ICON_MAX = 40 * 1024;
export const ICON_SIZE = 64;

export const debugFlags = port => ['--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`];

export const DEBUG_SWITCH = /^--remote-debugging-(address|port)=/;

// Chromium stops reading switches at a bare `--` (what follows are URLs or files to open), so the
// debugging flags go before the first one after the program, else at the end. Debugging switches
// the command already has (a launcher BeeDazzle keeps, see linux.mjs) are replaced.
export function withFlags(argv, program, flags) {
  const end = argv.indexOf('--', program + 1);
  const keep = (a, i) => i <= program || (end >= 0 && i >= end) || !DEBUG_SWITCH.test(a);
  const clean = argv.filter(keep), at = clean.indexOf('--', program + 1);
  return at < 0 ? [...clean, ...flags] : [...clean.slice(0, at), ...flags, ...clean.slice(at)];
}

export function slug(text) {
  return String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, SLUG_MAX).replace(/[._-]+$/, '');
}

// `app:` ids for items already in a stable order: the second "foo" becomes foo-2, and so on.
export function assignIds(items, base) {
  const used = new Set();
  for (const item of items) {
    const root = base(item) || 'app';
    let id = root;
    for (let n = 2; used.has(id); n++) id = root.slice(0, SLUG_MAX - String(n).length - 1).replace(/[._-]+$/, '') + '-' + n;
    used.add(id);
    item.app = 'app:' + id;
  }
  return items;
}

export const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function sniffImage(bytes) {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  const head = bytes.subarray(0, 4096).toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

// A data URL for a PNG or SVG that fits in ICON_MAX, else null.
export function iconUrl(bytes) {
  const mime = Buffer.isBuffer(bytes) ? sniffImage(bytes) : null;
  if (!mime) return null;
  const url = `data:${mime};base64,${bytes.toString('base64')}`;
  return url.length <= ICON_MAX ? url : null;
}

// The `runtime` engines.mjs understands: a Chromium or CEF app is driven like a CEF one.
export const runtimeOf = engine => engine === 'electron' ? 'electron' : engine === 'chromium' ? 'cef' : 'native';

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export const notEngine = name => Object.assign(new Error(`${name} isn’t built on Electron or Chromium, so BeeDazzle can’t connect to it.`), { expected: true });
