import { createHash } from 'node:crypto';
import { isMacApp, MAC_TOOLS } from './mac-apps.mjs';
import { AppMappings, MAPPING_TOOLS, resolveAccessibility } from './mappings.mjs';

export class SharedEngines {
  constructor({ state, persist, host, installed, mods, macApps }) {
    Object.assign(this, { state, persist, host, installed, mods, macApps });
    this.mappings = new AppMappings({ state, persist, assertApp: app => this.assert(app), discover: app => this.discover(app), probe: (...args) => this.probe(...args), execute: (...args) => this.execute(...args) });
  }
  assert(app) {
    if (isMacApp(app)) return this.macApps.assert(app);
    if (!['discord', 'notion'].includes(app) || !this.state.installed?.[app]?.enabled) throw new Error('Enable this app from BeeDazzle first.');
  }
  async discover(app) {
    this.assert(app);
    const metadata = await this.host('engine-discover', { app });
    if (typeof metadata.bundleID !== 'string' || !['electron', 'native'].includes(metadata.runtime)) throw new Error('The installed app could not be identified.');
    if (isMacApp(app) && metadata.bundleID !== app.slice(4)) throw new Error('The discovered bundle does not match the selected app.');
    const renderer = this.installed.info[app], scope = this.state.installed?.[app]?.binding?.scope || null;
    const fingerprint = createHash('sha256').update(JSON.stringify([metadata.bundleID, metadata.version, metadata.build, metadata.path, metadata.runtime, scope])).digest('hex');
    return { app, ...metadata, fingerprint, engines: {
      dom: { available: metadata.runtime === 'electron', connected: renderer?.status === 'ready', status: renderer?.message || (metadata.runtime === 'electron' ? 'Enable & reopen the frontend engine from the side toggle.' : 'No injectable web renderer is exposed by this app.'), scope },
      accessibility: { available: isMacApp(app), permission: !!metadata.accessibility },
      panel: { available: isMacApp(app) },
    }, mapping: { version: this.mappings.get(app).version, verified: this.mappings.get(app).fingerprint === fingerprint && this.mappings.get(app).validation?.ok === true } };
  }
  async dom(app, name, args) {
    this.assert(app);
    if (!this.state.installed?.[app]?.enabled) throw new Error('Enable & reopen this app’s shared frontend engine from the side toggle, or use its Accessibility/panel engine.');
    const target = app + ':installed';
    if (name === 'list_mods') return { content: JSON.stringify(this.mods.list(target)) };
    if (['save_mod', 'toggle_mod', 'delete_mod'].includes(name)) return this.mods.change(target, name, args);
    if (name === 'undo') { await this.mods.undo(target); return { content: 'Restored the previous frontend.' }; }
    if (name === 'restore_original') { await this.mods.reset(target); return { content: 'Restored the original frontend.' }; }
    return this.installed.invoke(target, name, args);
  }
  async invoke(name, input) {
    const { app, ...args } = input; this.assert(app);
    if (MAPPING_TOOLS.some(t => t.name === name)) return this.mappings.invoke(name, input);
    if (MAC_TOOLS.some(t => t.name === name)) return this.macApps.invoke(name, input);
    if (name === 'focus_app') {
      if (isMacApp(app)) return this.macApps.invoke(name, input);
      await this.host('focus-installed', { app }); return { content: 'Focused ' + app };
    }
    return this.dom(app, name, args);
  }
  async probe(app, binding, cache = new Map()) {
    this.assert(app);
    if (binding.engine === 'accessibility') {
      if (!isMacApp(app)) throw new Error('Enable this app’s native controls with the side toggle and use its mac: bundle target for Accessibility mappings.');
      const scope = binding.scope || 'window', key = 'ax:' + scope;
      if (!cache.has(key)) cache.set(key, this.host('mac-inspect_app', { app, scope, depth: 12, max_elements: 400 }));
      return resolveAccessibility(await cache.get(key), binding);
    }
    const result = await this.dom(app, 'run_js', { code: `
      const nodes=document.querySelectorAll(${JSON.stringify(binding.locator.selector)});
      if(nodes.length!==1) throw Error('Mapping selector must resolve to exactly one control; found '+nodes.length);
      const el=nodes[0],r=el.getBoundingClientRect(),s=getComputedStyle(el);
      if(el.matches('input[type="password"]')||el.closest('[data-private="true"]')) throw Error('Protected control cannot be mapped');
      if(!r.width||!r.height||s.visibility==='hidden'||s.display==='none'||el.disabled||el.getAttribute('aria-disabled')==='true') throw Error('Mapped control is hidden or disabled');
      if(${JSON.stringify(binding.operation)}==='type'&&!el.matches('input,textarea,[contenteditable="true"]')) throw Error('Mapped control is not editable');
      return {text:(el.innerText||el.textContent||'').slice(0,2000),role:el.getAttribute('role')||el.tagName,value:typeof el.value==='string'?el.value.slice(0,2000):null};` });
    if (result.isError) throw new Error(result.content);
    return JSON.parse(result.content).result;
  }
  async execute(app, binding, resolved, value) {
    this.assert(app);
    if (binding.engine === 'accessibility') {
      const result = await this.host(binding.operation === 'press' ? 'mac-perform_action' : 'mac-set_value', { app, element_id: resolved.id, ...(binding.operation === 'press' ? { action: binding.action } : { value }) });
      return { content: JSON.stringify(result) };
    }
    return this.dom(app, 'act', { operation: binding.operation, selector: binding.locator.selector, ...(binding.operation === 'type' ? { text: value } : {}) });
  }
}
