import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Pictures a chat shows: the screenshots an agent takes while it works and the images people attach.
// They are kept as files in the data folder (media/), never inside chats.json, under a random name.
// Past MEDIA_LIMITS the oldest go first; a chat that still names one shows that it is no longer kept.
export const MEDIA_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;
export const MEDIA_LIMITS = { files: 400, bytes: 300 * 1024 * 1024 };
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const TYPE = Object.fromEntries(Object.entries(EXT).map(([mime, ext]) => [ext, mime]));
export const mediaType = mime => EXT[mime] ? mime : null;

export async function saveMedia(dir, data, mime, limits = MEDIA_LIMITS) {
  const ext = EXT[mime];
  if (!ext) throw new Error('Only PNG, JPEG, GIF and WebP pictures are kept.');
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'base64');
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('This picture is too large to keep.');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const name = `${randomUUID()}.${ext}`;
  await fs.writeFile(path.join(dir, name), bytes, { mode: 0o600, flag: 'wx' });
  await pruneMedia(dir, limits).catch(() => {});
  return name;
}

export async function pruneMedia(dir, { files, bytes } = MEDIA_LIMITS) {
  const list = [];
  for (const name of await fs.readdir(dir)) {
    if (!MEDIA_NAME.test(name)) continue;
    const s = await fs.stat(path.join(dir, name)).catch(() => null);
    if (s?.isFile()) list.push({ name, size: s.size, at: s.mtimeMs });
  }
  list.sort((a, b) => b.at - a.at);
  let total = 0;
  for (const [i, f] of list.entries()) {
    total += f.size;
    if (i >= files || total > bytes) await fs.rm(path.join(dir, f.name), { force: true });
  }
}

export async function readMedia(dir, name) {
  if (typeof name !== 'string' || !MEDIA_NAME.test(name)) throw Object.assign(new Error('Unknown picture.'), { expected: true });
  try { return { data: await fs.readFile(path.join(dir, name)), type: TYPE[name.split('.').pop()] }; }
  catch { throw Object.assign(new Error('This picture is no longer kept.'), { expected: true, status: 404 }); }
}
