// The side panels and companion use the same saved mods. A local key records
// provenance across edits. Hub and older paired installs can also be recognized
// by the actual packaged code, never by a name or domain alone.
import { featured, loadFeatured, previousGarden } from './featured/index.mjs';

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

// Only offer a one-click upgrade to a single, active, unmodified local
// Garden. Hub versions have their own update path and provenance.
async function priorGarden(key, mods, pack) {
  if (key !== 'orbit' || !pack) return;
  const matches = mods.filter(m => sameSite(m, pack) &&
    (m.featuredKey === key || m.name === pack.name || sameChange(m, pack)));
  if (matches.length !== 1) return;
  const [m] = matches;
  if (!m.id || m.name !== pack.name ||
      (m.featuredKey && m.featuredKey !== key) || sameChange(m, pack)) return;
  const bytes = new TextEncoder().encode(JSON.stringify([m.js ?? '', m.css ?? '']));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  return previousGarden.includes(digest) ? m : undefined;
}

function canUpdate(previous) {
  return previous && !previous.source && previous.enabled !== false;
}

export async function gardenUpdate(key, mods, pack) {
  const previous = await priorGarden(key, mods, pack);
  return canUpdate(previous) ? previous.id : undefined;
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
    const previous = await priorGarden(item.key, candidates, pack);
    if (previous) {
      installed.set(previous.id, item.key);
      if (canUpdate(previous)) available.push({ ...item, updateId: previous.id });
    } else if (!found) available.push(item);
  }
  return { available, installed };
}
