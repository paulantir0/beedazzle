import { createHash } from 'node:crypto';

export const IMAGE_MARKER = 'beedazzle-attachment:image';
export const IMAGE_BACKGROUND_TOOL = {
  name: 'save_image_background',
  description: `Apply an attached image as a persistent background in this installed app or local demo, without copying any image bytes through the model. Inspect the relevant containers first, then pass attachment_id and CSS containing url("${IMAGE_MARKER}"). BeeDazzle inserts the actual image locally, preserves it for reloads, and supports Undo. Use id to replace an existing mod. Keep other surfaces transparent only where needed for the requested background and preserve readable text. Read list_mods to extend an existing image design using save_mod; retain its image marker. Unsupported for Chrome and native Cocoa surfaces in this version. Never reconstruct, transcribe or re-encode the attachment yourself.`,
  inputSchema: { type: 'object', additionalProperties: false, required: ['attachment_id', 'name', 'css'], properties: {
    attachment_id: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, css: { type: 'string' },
  } },
};
export const IMAGE_BACKGROUND_INSTRUCTIONS = `For an uploaded image background in an installed DOM app, inspect the relevant containers and existing mods briefly, call save_image_background with the attachment ID and CSS using url("${IMAGE_MARKER}"), verify once, and finish. Never read base64 chunks, copy image bytes, upload the file to a third-party host, or redraw the image. BeeDazzle handles the original file locally. For a simple color or font change, use the smallest CSS patch; do not create app mappings or reconstruct the entire UI. Stop after the requested change is verified; report a blocker instead of repeatedly retrying the same failing operation.`;

export function imageRecord(image) {
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(image.mime) || typeof image.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw new Error('Unsupported image data.');
  const bytes = Buffer.from(image.data, 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('Use an image up to 10 MB.');
  return { id: createHash('sha256').update(image.mime).update(bytes).digest('hex'), name: image.name, mime: image.mime, bytes: bytes.length };
}
export function materializeImages(mods, images = {}) {
  return mods.map(mod => {
    if (!mod.image) return mod;
    const asset = images[mod.image.id];
    if (!asset) throw new Error('This saved background image is missing. Attach it again.');
    return { ...mod, css: mod.css.split(IMAGE_MARKER).join(`data:${asset.mime};base64,${asset.data}`) };
  });
}
export function retainedImages(mods, history, images) {
  const ids = new Set([...Object.values(mods).flat(), ...Object.values(history).flat(2)].map(m => m.image?.id).filter(Boolean));
  return Object.fromEntries(Object.entries(images || {}).filter(([id]) => ids.has(id)));
}
