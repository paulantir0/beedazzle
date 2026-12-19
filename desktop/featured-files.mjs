// All three installers ship extension/ next to desktop/. Keep the one source of
// assets in the package. No network, downloaded code, accounts or install paths.
import { readFileSync } from 'node:fs';
import { contentFor, featured, partsFor } from '../extension/featured/index.mjs';

const cache = new Map();

export function localFeatured(key) {
  if (!cache.has(key)) {
    const parts = Object.fromEntries(partsFor(key).map(part => {
      const url = new URL('../extension/featured/' + key + '/' + part, import.meta.url);
      return [part, readFileSync(url, part === 'photo.avif' ? 'base64' : 'utf8')];
    }));
    const item = contentFor(key, parts);
    Object.freeze(item.matches);
    cache.set(key, Object.freeze(item));
  }
  return cache.get(key);
}

export function sameCode(saved, original) {
  return (saved.js ?? '') === original.js && (saved.css ?? '') === original.css;
}

// Identify an unchanged packaged change by content. Editing it never confers a
// stock label or lets a later installation overwrite it based on its title.
export function appFeatureKey(mod) {
  const item = featured.find(f => f.app && f.name === mod.name);
  if (!item) return;
  try {
    if (sameCode(mod, localFeatured(item.key))) return item.key;
  } catch {
    // A missing asset must not prevent the user managing existing changes.
  }
}

// The rendered set contains only mesh buffers and image textures. Keep it out
// of mod history, chat, summaries, browser storage and every unrelated app.
export function recordRoomBytes() {
  const data = readFileSync(new URL('../extension/featured/needle/record-room.bin', import.meta.url));
  if (data.toString('ascii', 0, 4) !== 'BDR1' || data.length > 16 * 1024 * 1024) throw new Error('The Record room set is incomplete.');
  return data.toString('base64');
}
