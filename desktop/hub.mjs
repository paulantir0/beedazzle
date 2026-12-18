import { createHash } from 'node:crypto';

// The mod hub's desktop half in the companion (shared by macOS, Linux and Windows; docs/API.md, "The mod
// hub in the BeeDazzle app"). The shell (host/hub.mjs) talks to beedazzle.app; this side only:
// - reads one saved change as the files the hub keeps: style.css and script.js for an app changed through
//   its web frontend (Discord, Notion, app:<slug>), native.js for a Windows app changed while it runs;
// - installs a hub version the person confirmed as a saved change, exactly the files they were shown,
//   through the same paths as an agent's change, so Undo and the switches work as for any change;
// - remembers which saved change came from the hub (or was shared there) and at which version, in
//   state.hub[<mods key>][<change id>] = { id: "rep_…", handle, slug, version, own, at, versions: { <files hash>: version } }.
//   The files hash names the version a change holds now: after an update, Undo brings back the old
//   files and with them the old version; a change edited here matches none (`edited`).

export const HUB_FILES = ['style.css', 'script.js', 'native.js'];
const FILE_LIMIT = 100_000;
const HUB_ID = /^[A-Za-z0-9_-]{1,80}$/, PART = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const validMod = mod => mod && HUB_ID.test(mod.id || '') && PART.test(mod.handle || '') && PART.test(mod.slug || '') && Number.isInteger(mod.version) && mod.version >= 1;
const LOCAL_ID = /^[\w-]{1,80}$/;
const LINKS_PER_APP = 200;
const fail = text => Object.assign(new Error(text), { expected: true });

export function filesHash(files) {
  const entries = Object.entries(files).filter(([, text]) => typeof text === 'string' && text.trim()).sort(([a], [b]) => a < b ? -1 : 1);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 32);
}

// The files the hub sent, checked before anything is saved: known names only, text, 100 KB each, and either
// a web change (style.css and/or script.js) or a native one (native.js alone).
export function cleanFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw fail('This mod has no files BeeDazzle can use.');
  const out = {};
  for (const [name, text] of Object.entries(files)) {
    if (!HUB_FILES.includes(name)) continue; // a README or a manifest stays on the hub
    if (typeof text !== 'string' || text.length > FILE_LIMIT) throw fail(`${name} is too large to install (100 KB at most).`);
    if (text.trim()) out[name] = text;
  }
  if (out['native.js'] && (out['style.css'] || out['script.js'])) throw fail('This mod mixes a Windows app change with a web change. BeeDazzle can’t install it.');
  if (!Object.keys(out).length) throw fail('This mod has no files BeeDazzle can use.');
  return out;
}

const text = (value, max) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '';

export class HubMods {
  // modsKey(target): where a web change of the shell's target lives (discord:installed, app:x:installed);
  // isNative(target): a Windows app changed through injection (state.runtimeMods[target]).
  // save(key, input): saves a web change like the window's switches do (applied now when the app is
  // connected, kept for its next start otherwise) and answers the list after.
  constructor({ state, persist, mods, injection, modsKey, isNative, save, emit = () => {}, now = Date.now }) {
    Object.assign(this, { state, persist, mods, injection, modsKey, isNative, save, emit, now });
    this.state.hub ||= {};
    this.published = '';
  }
  where(target) {
    if (this.isNative(target)) return { native: true, key: target };
    return { native: false, key: this.modsKey(target) };
  }
  // The change as hub files, with its name and description.
  read(target, id) {
    if (typeof id !== 'string' || !LOCAL_ID.test(id)) throw fail('Unknown change.');
    const { native, key } = this.where(target);
    if (native) {
      const mod = this.injection.record(key).mods.find(m => m.id === id);
      if (!mod) throw fail('This change was already deleted.');
      return { native, key, mod, name: text(mod.name, 120), description: '', files: { 'native.js': mod.code } };
    }
    const mod = this.mods.list(key).find(m => m.id === id);
    if (!mod) throw fail('This change was already deleted.');
    const files = {};
    if (typeof mod.css === 'string' && mod.css.trim()) files['style.css'] = mod.css;
    if (typeof mod.js === 'string' && mod.js.trim()) files['script.js'] = mod.js;
    return { native, key, mod, name: text(mod.name, 120) || 'A change', description: text(mod.description, 500), files };
  }
  // For "Share publicly" and for an update's before-and-after.
  files(target, id) {
    const { native, key, mod, name, description, files } = this.read(target, id);
    if (!native && mod.image) throw fail('Changes with a picture background can’t be shared yet.');
    if (!Object.keys(files).length) throw fail('This change has no code to share.');
    for (const [file, body] of Object.entries(files)) if (body.length > FILE_LIMIT) throw fail(`${file} is over 100 KB, the most a shared mod can hold.`);
    const link = this.state.hub[key]?.[id];
    return { name, description, files, native, ...(link ? { link: this.linkView(link, files) } : {}) };
  }
  linkView(link, files) {
    const version = link.versions?.[filesHash(files)];
    return { id: link.id, handle: link.handle, slug: link.slug, version: version ?? link.version, own: !!link.own, edited: version === undefined };
  }
  // Installs one hub version (already confirmed in the window) into the shell's target. An update replaces
  // the change installed from the same mod; anything else becomes a new change.
  async install(target, { mod, files }) {
    if (!validMod(mod)) throw fail('Unknown mod.');
    const clean = cleanFiles(files), { native, key } = this.where(target);
    if (native !== !!clean['native.js']) throw fail(native ? 'This mod changes an app through its web frontend; this app is changed while it runs. It can’t be installed here.' : 'This mod is for a Windows app changed while it runs. It can’t be installed here.');
    const name = text(mod.name, 120) || 'A mod', description = text(mod.description, 500);
    const links = this.state.hub[key] || {};
    let id = Object.entries(links).find(([local, l]) => l.id === mod.id && !l.own && this.exists(native, key, local))?.[0];
    if (native) {
      id ||= `hub-${mod.id}`.slice(0, 80);
      await this.saveNative(key, { id, name, code: clean['native.js'] });
    } else {
      const result = await this.save(key, { ...(id ? { id } : {}), name, description, css: clean['style.css'] || '', js: clean['script.js'] || '' });
      if (result?.isError) throw fail(result.content);
      if (!id) id = JSON.parse(result.content).at(-1)?.id;
      if (!id) throw fail('The change was saved but BeeDazzle lost track of it. Open the app’s changes to check it.');
    }
    await this.remember(key, id, { ...mod, own: false }, clean);
    return { id, native };
  }
  exists(native, key, id) { return native ? this.injection.record(key).mods.some(m => m.id === id) : this.mods.list(key).some(m => m.id === id); }
  // A Windows app's change: through its live session when it runs, else into its saved set, which comes back
  // when the app starts (like Undo on a closed app, injection.mjs).
  async saveNative(app, { id, name, code }) {
    if (this.injection.sessions?.has(app)) {
      await this.injection.invoke('save_runtime_mod', { app, id, name, code, version: this.injection.record(app).version });
      return;
    }
    await this.injection.serial(async () => {
      const record = this.injection.record(app);
      this.state.runtimeMods ||= {};
      this.state.runtimeMods[app] = { ...record, history: [...record.history, record.mods].slice(-20), mods: [...record.mods.filter(m => m.id !== id), { id, name, code, savedAt: this.now() }], version: record.version + 1 };
      await this.persist();
    });
  }
  // After "Share publicly": the change is this person's mod on the hub, at that version.
  async shared(target, id, { mod }) {
    if (!validMod(mod)) throw fail('The hub sent an unexpected answer.');
    const { key, files } = this.read(target, id);
    await this.remember(key, id, { ...mod, own: true }, files);
  }
  async remember(key, id, { id: hubId, handle, slug, version, own }, files) {
    const before = this.state.hub[key]?.[id];
    const versions = before?.id === hubId ? before.versions || {} : {};
    const kept = Object.entries({ ...versions, [filesHash(files)]: version }).slice(-20);
    const links = { ...(this.state.hub[key] || {}), [id]: { id: hubId, handle, slug, version, own, at: this.now(), versions: Object.fromEntries(kept) } };
    const entries = Object.entries(links);
    this.state.hub = { ...this.state.hub, [key]: Object.fromEntries(entries.slice(-LINKS_PER_APP)) };
    await this.persist();
    this.publish();
  }
  // What the shell shows: per app, each saved change that came from the hub or was shared there.
  view() {
    const out = {};
    for (const [key, links] of Object.entries(this.state.hub || {})) {
      const app = key.replace(/:installed$/, ''), native = !key.endsWith(':installed');
      for (const [id, link] of Object.entries(links)) {
        let files;
        try {
          if (native) { const mod = this.injection?.record(key).mods.find(m => m.id === id); if (!mod) continue; files = { 'native.js': mod.code }; }
          else { const mod = this.mods.list(key).find(m => m.id === id); if (!mod) continue; files = { 'style.css': mod.css || '', 'script.js': mod.js || '' }; }
        } catch { continue; }
        (out[app] ||= {})[id] = this.linkView(link, files);
      }
    }
    return out;
  }
  // Sends the view when it changed (the companion calls this on its 2 s app check and after each change).
  publish() {
    const links = this.view(), line = JSON.stringify(links);
    if (line === this.published) return;
    this.published = line;
    this.emit('hub-links', { links });
  }
  // The shell's requests (`hub-files`, `hub-install`, `hub-shared`); the answer goes back as request-result's value.
  async handle(m, assertTarget) {
    assertTarget(m.target);
    if (m.type === 'hub-files') return this.files(m.target, m.id);
    if (m.type === 'hub-install') return this.install(m.target, { mod: m.mod, files: m.files });
    if (m.type === 'hub-shared') { await this.shared(m.target, m.id, { mod: m.mod }); return { ok: true }; }
    throw fail('Unknown hub request.');
  }
}
