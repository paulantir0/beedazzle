// The shell sends an item key and the chosen product target. It cannot provide
// scripts, CSS, an install path, Chrome match patterns or a caller-selected tab.
import { createHash } from 'node:crypto';
import { feature } from '../extension/featured/index.mjs';
import { CHROME_APP } from './browser.mjs';
import { localFeatured, sameCode } from './featured-files.mjs';
import { appKey } from './host/hub.mjs';
import { isGenericAppId } from './generic-apps.mjs';
import { isMacApp } from './mac-apps.mjs';

// Only an exact, unmodified earlier release may be upgraded in place. A
// matching name alone never grants permission to replace somebody's edits.
const previousWeb = {
  needle: ['0746684dbab001ed3d6d7d6526cdc2c827a913e08765253f9249447108ee15dd', '3ac4e2178a1fe679c8aeca8acbd6e2747a7fbb0e9c94dbf5b0a44f8244b77649', '4d8083446d008871ce6122d48498145414842111661203f5f549e7aa98d99e0a'],
  orbit: ['a49fc6b9fdf6f6f55cf1ad0933a8ca9cba865abedae827b5f02ef596ee37587c', '173fc46ff91154b64abb3b4ec7efb311fc10893edd730645a2b483f73acfab9e', '5c1f935ce2463a62a45298a60af550b3cd0ecd24086b5597bc3f8a48cd47d78e', '0477899f43799f013207942ad35727c58dd6137c2a166b7725bd3bdd0b788c9c'],
};
function previousRelease(key, saved, item) {
  if (!saved?.id || saved.name !== item.name || saved.enabled === false || !previousWeb[key]) return false;
  const digest = createHash('sha256').update(JSON.stringify([saved.js ?? '', saved.css ?? ''])).digest('hex');
  return previousWeb[key].includes(digest);
}

function existing(list, item) {
  if (!Array.isArray(list)) throw new Error('Could not check existing changes. Try again.');
  const match = list.find(m => sameCode(m, item));
  if (match) return match;
  if (list.some(m => m.name === item.name)) {
    throw new Error('You already have a different change named “' + item.name + '”. Rename or remove it first.');
  }
}

function answer(result) {
  if (result?.isError) {
    let reason = result.content;
    try { reason = JSON.parse(reason)?.errors?.join(' ') || reason; } catch {}
    throw new Error(String(reason || 'Chrome could not save this change.').slice(0, 400));
  }
  try { return JSON.parse(result.content); }
  catch { throw new Error('Chrome did not confirm the change. Check the extension before trying again.'); }
}

export class FeaturedChanges {
  constructor({ browser, installed, mods, modsTarget, assertTarget, runningOn, noteChange, hubLinked }) {
    Object.assign(this, { browser, installed, mods, modsTarget, assertTarget, runningOn, noteChange, hubLinked });
    this.pending = new Map();
  }

  async install({ key, target }) {
    const entry = feature(key);
    if (typeof target !== 'string') throw new Error('Select an app or Chrome first.');
    const tag = target + '/' + entry.key;
    if (this.pending.has(tag)) return this.pending.get(tag);
    const job = target === CHROME_APP ? this.web(entry) : this.desktop(entry, target);
    this.pending.set(tag, job);
    try { return await job; }
    finally { this.pending.delete(tag); }
  }

  async web(entry) {
    const site = 'https://' + entry.host;
    const tab = await this.browser.resolve(CHROME_APP);
    if (tab.kind !== 'browser' || tab.origin !== site) throw new Error('Open ' + entry.host + ' in the active Chrome tab and try again.');
    if (this.runningOn(tab.key)) throw new Error('Wait for the current change on this tab to finish.');
    const item = localFeatured(entry.key);
    const list = answer(await this.browser.invoke(tab, 'list_mods', {}));
    if (!Array.isArray(list)) throw new Error('Chrome could not check this page’s changes.');
    const onSite = list.filter(m => m.matches?.length === 1 && m.matches[0] === item.matches[0]);
    const named = onSite.filter(m => m.name === item.name);
    const upgrade = named.length === 1 && previousRelease(entry.key, named[0], item) ? named[0] : undefined;
    const match = existing(onSite.filter(m => m !== upgrade), item);
    const result = { name: item.name, host: entry.host };
    if (match) {
      if (match.enabled !== false) return { ...result, status: 'already-on', id: match.id };
      const state = answer(await this.browser.invoke(tab, 'toggle_mod', { id: match.id, enabled: true }));
      if (state?.id !== match.id || state.enabled !== true) throw new Error('The extension did not enable this change.');
      return { ...result, status: 'enabled', id: match.id };
    }
    // Use the extension's existing, tab-pinned save. It checks the target a
    // second time and owns permission prompts, undo and registration. Do not
    // grant the agent tools a larger arbitrary code limit for packaged photos.
    if (!this.browser.connected()) throw new Error('Reconnect the BeeDazzle extension and try again.');
    const { name, description, css, js } = item;
    const saved = answer(await this.browser.relay.call('save_mod', { name, description, css, js, ...(upgrade ? { id: upgrade.id } : {}) }, tab));
    if (!saved?.saved || !saved.id || (upgrade && saved.id !== upgrade.id)) throw new Error('Chrome did not confirm that it saved the change.');
    return { ...result, status: 'added', id: saved.id, ...(saved.ranOnCurrentTab === false ? { reload: true } : {}) };
  }

  async desktop(entry, target) {
    if (!entry.app || !(target === 'discord:installed' || isGenericAppId(target) || isMacApp(target))) {
      throw new Error('This change is unavailable for the selected desktop app.');
    }
    this.assertTarget(target);
    const app = target.replace(/:installed$/, '');
    const slot = this.modsTarget(target);
    const info = this.installed.info[app];
    if (!info?.enabled || !['ready', 'closed'].includes(info.status) || this.installed.isNative(app) || slot !== app + ':installed') {
      throw new Error('Enable this app’s web frontend in BeeDazzle first.');
    }
    if (appKey(app, info.name || '') !== entry.app) throw new Error('This change belongs to a different app.');
    if (this.runningOn(app)) throw new Error('Wait for the current change to finish.');
    const item = localFeatured(entry.key);
    const match = existing(this.mods.list(slot), item);
    const result = { name: item.name };
    if (match && match.enabled !== false) return { ...result, status: 'already-on', id: match.id };
    if (match && this.hubLinked(slot, match.id)) throw new Error('Use the switch on the installed Hub change to turn it back on.');
    const { name, description, css, js } = item;
    const input = match ? { id: match.id, enabled: true } : { name, description, css, js };
    const op = match ? 'toggle_mod' : 'save_mod';
    const saveOnly = info.status === 'closed' ? async () => ({ content: 'Saved for the next start.' }) : undefined;
    const reply = await this.mods.change(slot, op, input, saveOnly);
    if (reply?.isError) throw new Error(reply.content);
    const saved = this.mods.list(slot).find(m => sameCode(m, item) && m.enabled !== false);
    if (!saved) throw new Error('The app did not confirm this change.');
    this.noteChange(target, op, input);
    const current = this.installed.info[app];
    if (current) this.installed.status(app, current.status, current.message);
    return { ...result, status: match ? 'enabled' : 'added', id: saved.id };
  }
}
