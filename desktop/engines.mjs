import { INJECTION_TOOLS } from './injection.mjs';
import { createHash } from 'node:crypto';
import { assertOriginalWindowTool } from './native-policy.mjs';
import { requireBrowserExtension } from './browser.mjs';
import { isMacApp, MAC_TOOLS } from './mac-apps.mjs';
import { AppMappings, MAPPING_TOOLS, resolveAccessibility } from './mappings.mjs';
import { isGenericApp, isGenericAppId, GENERIC_ON_MAC } from './generic-apps.mjs';
import { UIA_TOOLS, uiaTool } from './windows-native/engine/uia.mjs';

export class SharedEngines {
  constructor({ state, persist, host, installed, mods, macApps, injection, platform = process.platform, uia = uiaTool, uiaTools = UIA_TOOLS }) {
    Object.assign(this, { state, persist, host, installed, mods, macApps, injection, platform, uia, uiaTools });
    this.mappings = new AppMappings({ state, persist, assertApp: app => this.assert(app), discover: app => this.discover(app), probe: (...args) => this.probe(...args), execute: (...args) => this.execute(...args) });
  }
  assert(app) {
    if (isMacApp(app)) return this.macApps.assert(app);
    // app:<slug>: Linux/Windows only, and only while enabled in BeeDazzle.
    if (isGenericAppId(app) && !isGenericApp(app, this.platform)) throw new Error(GENERIC_ON_MAC);
    if (isGenericApp(app, this.platform)) { if (!this.state.installed?.[app]?.enabled) throw new Error('Turn on BeeDazzle for this app first.'); return; }
    if (!['discord', 'notion'].includes(app) || !this.state.installed?.[app]?.enabled) throw new Error('Enable this app from BeeDazzle first.');
  }
  async discover(app) {
    requireBrowserExtension(app);
    this.assert(app);
    const metadata = await this.host('engine-discover', { app });
    if (typeof metadata.bundleID !== 'string' || !['electron', 'cef', 'native', 'jvm'].includes(metadata.runtime)) throw new Error('The installed app could not be identified.');
    if (isMacApp(app) && metadata.bundleID !== app.slice(4)) throw new Error('The discovered bundle does not match the selected app.');
    if (isGenericApp(app, this.platform)) {
      if (metadata.bundleID !== app) throw new Error('The discovered app does not match the selected app.');
      // No web frontend: the Windows adapter's native discovery (framework, kits) or nothing.
      if (!['electron', 'cef'].includes(metadata.runtime) && !(metadata.runtime === 'native' && typeof metadata.framework === 'string')) throw new Error('This app does not expose a supported Electron or CEF frontend.');
    }
    const renderer = this.installed.info[app], scope = this.state.installed?.[app]?.binding?.scope || null;
    const fingerprint = createHash('sha256').update(JSON.stringify([metadata.bundleID, metadata.version, metadata.build, metadata.path, metadata.runtime, scope])).digest('hex');
    return { app, ...metadata, fingerprint, engines: {
      dom: { available: ['electron', 'cef'].includes(metadata.runtime), connected: renderer?.status === 'ready', status: renderer?.message || (['electron', 'cef'].includes(metadata.runtime) ? 'Enable & reopen the frontend engine from the side toggle.' : 'No injectable web renderer is exposed by this app.'), scope },
      accessibility: { available: isMacApp(app), permission: !!metadata.accessibility },
      injection: this.injection ? await this.injection.capabilities(metadata) : { available: false },
      panel: { available: false },
      native_styling: { available: false, status: 'Accessibility exposes app controls, not arbitrary native colors or view styling. Only appearance settings actually offered by the app can change its original window.' },
      reconstruction: { available: false, permission: !!metadata.accessibility, mode: 'attached_region', same_window: false, status: 'Overlay reconstruction is disabled. Changes must use the original app window. Native view internals are not modified.' },
    }, mapping: { version: this.mappings.get(app).version, verified: this.mappings.get(app).fingerprint === fingerprint && this.mappings.get(app).validation?.ok === true } };
  }
  async dom(app, name, args) {
    this.assert(app);
    if (this.state.installed?.[app]?.native) throw new Error('This app has no web frontend: BeeDazzle changes it inside its process. Use discover_app, attach_runtime, run_native_code and save_runtime_mod.');
    if (!this.state.installed?.[app]?.enabled) throw new Error('Enable & reopen this app’s shared frontend engine from the side toggle, to change its original interface.');
    const target = app + ':installed';
    if (name === 'list_mods') return { content: JSON.stringify(this.mods.list(target)) };
    if (['save_mod', 'toggle_mod', 'delete_mod'].includes(name)) return this.mods.change(target, name, args);
    if (name === 'undo') { await this.mods.undo(target); return { content: 'Restored the previous frontend.' }; }
    if (name === 'restore_original') { await this.mods.reset(target); return { content: 'Restored the original frontend.' }; }
    return this.installed.invoke(target, name, args);
  }
  async invoke(name, input) {
    assertOriginalWindowTool(name);
    const { app, ...args } = input; this.assert(app);
    if (INJECTION_TOOLS.some(t => t.name === name)) { if (!this.injection) throw new Error('Runtime injection is unavailable.'); return this.injection.invoke(name, input); }
    if (name === 'discover_app') return { content: JSON.stringify(await this.discover(app)) };
    if (this.uiaTools.some(t => t.name === name)) return this.automation(app, name, args);
    if (['screenshot_app', 'list_windows'].includes(name) && isGenericApp(app, this.platform) && this.state.installed?.[app]?.native) return this.windows(app, name, args);
    if (MAPPING_TOOLS.some(t => t.name === name)) return this.mappings.invoke(name, input);
    if (name === 'save_surface') {
      const metadata = await this.discover(app);
      if (!isMacApp(app) || metadata.runtime !== 'native') throw new Error('Use the browser/Electron frontend engine for this app. Attached reconstruction is for native apps.');
      if (!metadata.accessibility) throw new Error('Allow BeeDazzle in macOS Accessibility settings before reconstructing a native region.');
      if (!metadata.engines.reconstruction.available || !metadata.accessibility) throw new Error('Native reconstruction requires an enabled native app and macOS Accessibility permission. Use the browser/DOM engine for web apps.');
      const mapping = this.mappings.get(app);
      const binding = mapping.mapping?.bindings.find(b => b.key === args.anchor);
      if (!binding || binding.engine !== 'accessibility' || binding.operation !== 'read' || (binding.scope || 'window') !== 'window') throw new Error('Save a verified accessibility read mapping in window scope for the region to reconstruct.');
      const result = JSON.parse((await this.mappings.invoke('read_mapping', { app, key: args.anchor })).content);
      if (!result.frame || !['x', 'y', 'width', 'height'].every(k => Number.isFinite(result.frame[k])) || result.frame.width < 20 || result.frame.height < 20) throw new Error('The mapped region has no usable accessibility bounds. Inspect and choose an exposed region.');
      const after = await this.discover(app);
      if (metadata.fingerprint !== after.fingerprint || metadata.pid !== after.pid || mapping !== this.mappings.get(app)) throw new Error('The app or mapping changed during reconstruction. Inspect and retry.');
      return this.macApps.saveSurface(app, args, { key: args.anchor, locator: structuredClone(binding.locator), identity: { bundleID: metadata.bundleID, version: metadata.version, build: metadata.build, path: metadata.path } });
    }
    if (MAC_TOOLS.some(t => t.name === name)) {
      if (isGenericApp(app, this.platform)) throw new Error('Accessibility controls and panels are available in the Mac app only. Use discover_app and the DOM tools for this app.');
      return this.macApps.invoke(name, input);
    }
    if (name === 'focus_app') {
      if (isMacApp(app)) return this.macApps.invoke(name, input);
      await this.host('focus-installed', { app, port: this.installed?.keptPort?.(app) || 0 }); return { content: 'Focused ' + app };
    }
    return this.dom(app, name, args);
  }
  // UI Automation (the uia kit) on a Windows app the native engine knows: the process is the one the
  // adapter identified (or the engine verified from inside), and refused apps stay refused.
  async automation(app, name, args) {
    if (!this.uia || !isGenericApp(app, this.platform) || !this.state.installed?.[app]?.native) throw new Error('UI Automation tools are for Windows apps without a web frontend.');
    const meta = await this.host('engine-discover', { app });
    const refusal = meta.native?.refusal;
    if (refusal && refusal.code !== 'architecture') throw new Error(refusal.message);
    if (!Number.isInteger(meta.pid) || meta.pid <= 0) throw new Error(`Open ${meta.name || 'the app'} first.`);
    return this.uia(name, args, { pid: meta.pid });
  }
  // A Windows app without a web frontend: its own windows, captured from outside (PrintWindow).
  async windows(app, name, args) {
    const meta = await this.host('engine-discover', { app });
    const refusal = meta.native?.refusal;
    if (refusal && refusal.code !== 'architecture') throw new Error(refusal.message);
    if (!Number.isInteger(meta.pid) || meta.pid <= 0) throw new Error(`Open ${meta.name || 'the app'} first.`);
    const found = await this.host('native-capture', { app, pid: meta.pid, list: name === 'list_windows', ...(typeof args.window_id === 'string' && args.window_id ? { window: args.window_id } : {}) });
    const windows = (found.windows || []).map(w => ({ window_id: w.id, title: w.title, bounds: { x: w.x, y: w.y, width: w.width, height: w.height }, ...(w.owned ? { dialog: true } : {}), ...(w.minimized ? { minimized: true } : {}) }));
    if (name === 'list_windows') return { content: JSON.stringify(windows) };
    if (typeof found.image !== 'string' || !found.image) throw new Error('The screenshot came back empty.');
    return { content: [{ type: 'image', mimeType: 'image/png', data: found.image },
      { type: 'text', text: JSON.stringify({ window_id: found.id, title: found.title, width: found.width, height: found.height, windows: windows.length }) }] };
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
