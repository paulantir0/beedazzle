// The side panels and companion use the same saved mods. A local key records
// provenance across edits. Hub and older paired installs can also be recognized
// by the actual packaged code, never by a name or domain alone.
import { featured, loadFeatured } from './featured/index.mjs';

export function forTab(tab) {
  if (!Number.isInteger(tab?.id) || tab.id < 0) return [];
  try {
    const url = new URL(tab.url);
    if (url.username || url.password || url.protocol !== 'https:') return [];
    return featured.filter((item) => url.origin === 'https://' + item.host);
  } catch { return []; }
}

export function sameSite(a, b) {
  return a.matches?.length === 1 && b.matches?.length === 1 && a.matches[0] === b.matches[0];
}

export function sameChange(mod, packaged) {
  return !!packaged && sameSite(mod, packaged) && (mod.css || '') === (packaged.css || '') && (mod.js || '') === (packaged.js || '');
}

// Load only on sites with an existing save to compare or on an explicit Add.
// Cache packaged files per extension context, never tab state or user changes.
const cache = new Map();
export function packagedChange(key) {
  if (!cache.has(key)) cache.set(key, loadFeatured(key).catch((error) => {
    cache.delete(key);
    throw error;
  }));
  return cache.get(key);
}

// The picker may have been updated since the save. Keep normal edit and
// removal working even if the stored version is no longer in this build.
export async function isPackaged(mod, key) {
  return sameChange(mod, await packagedChange(key).catch(() => null));
}

export async function availableChanges(tab, mods) {
  const installed = new Map(), available = [];
  for (const item of forTab(tab)) {
    const candidates = mods.filter((mod) => sameSite(mod, { matches: ['https://' + item.host + '/*'] }));
    const pack = candidates.length ? await packagedChange(item.key).catch(() => null) : null;
    let found = false;
    for (const mod of candidates) {
      if (mod.featuredKey !== item.key && !sameChange(mod, pack)) continue;
      installed.set(mod.id, item.key);
      found = true;
    }
    if (!found) available.push(item);
  }
  return { available, installed };
}
