import test from 'node:test';
import assert from 'node:assert/strict';
import { AppMappings, parseMapping, resolveAccessibility } from '../desktop/mappings.mjs';
import { SharedEngines } from '../desktop/engines.mjs';
import { MacApps } from '../desktop/mac-apps.mjs';
import { InstalledApps } from '../desktop/installed.mjs';
import { captureRendererScope, allowedAppURL, bootSource } from '../desktop/cdp.mjs';
import vm from 'node:vm';

const app = 'mac:dev.unfamiliar.Editor';
const binding = { key: 'open_search', engine: 'accessibility', operation: 'press', locator: { role: 'AXButton', identifier: 'search' }, action: 'AXPress' };
const mapping = { schema: 1, bindings: [binding] };
const snapshot = () => ({ truncated: false, elements: [{ id: 'ephemeral-1', role: 'AXButton', identifier: 'search', title: 'Search', actions: ['AXPress'], enabled: true }] });
function fixture() {
  const state = { macApps: { [app]: { name: 'Unfamiliar Editor', enabled: true } }, installed: {}, mods: {}, history: {} }, actions = [], writes = [];
  const source = { snapshot: snapshot(), version: '1', pid: 100, failDisk: false };
  const host = async (name, args) => {
    if (name === 'engine-discover') return { bundleID: app.slice(4), runtime: 'native', version: source.version, build: '1', path: '/Applications/Unfamiliar.app', pid: source.pid, accessibility: true };
    if (name === 'mac-inspect_app') return structuredClone(source.snapshot);
    if (name === 'mac-perform_action' || name === 'mac-set_value') { actions.push({ name, args }); return { ok: true }; }
    return {};
  };
  const persist = async () => { if (source.failDisk) throw new Error('disk full'); writes.push(structuredClone(state)); };
  const engines = new SharedEngines({ state, persist, host, installed: { info: {} }, mods: {}, macApps: new MacApps({ state, persist, host }) });
  return { engines, state, actions, writes, source };
}
test('agent-generated mappings validate without clicks and resolve fresh handles after app relaunch', async () => {
  const { engines, source, actions, state } = fixture();
  const discovered = JSON.parse((await engines.invoke('discover_app', { app })).content);
  assert.equal(discovered.engines.dom.available, false); assert(discovered.engines.accessibility.available);
  assert(!(await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) })).isError);
  assert.equal(actions.length, 0); assert(!JSON.stringify(state.mappings).includes('ephemeral'));
  source.pid = 200; source.snapshot.elements[0].id = 'new-process-element';
  await engines.invoke('run_mapping', { app, key: 'open_search' });
  assert.equal(actions[0].args.element_id, 'new-process-element'); assert.equal(actions[0].args.app, app);
  await assert.rejects(engines.invoke('read_mapping', { app, key: 'open_search' }), /cannot perform/);
});
test('app updates, missing, ambiguous, disabled, protected and truncated controls block actions', async () => {
  const { engines, source, actions } = fixture();
  await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) });
  source.version = '2'; await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' }), /updated/); assert.equal(actions.length, 0);
  assert(!(await engines.invoke('verify_mapping', { app })).isError);
  for (const tree of [{elements:[]}, {elements:[...snapshot().elements,...snapshot().elements]}, {elements:[{...snapshot().elements[0],enabled:false}]}, {elements:[{...snapshot().elements[0],protected:true}]}, {...snapshot(),truncated:true}]) {
    source.snapshot = tree; await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' })); assert.equal(actions.length, 0);
  }
  assert((await engines.invoke('verify_mapping', { app })).isError);
  source.snapshot = snapshot(); await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' }), /verify_mapping/);
  assert(!(await engines.invoke('verify_mapping', { app })).isError); await engines.invoke('run_mapping', { app, key: 'open_search' }); assert.equal(actions.length, 1);
});
test('mapping edits preserve history, reject stale writers, and roll back disk errors', async () => {
  const { engines, source, state } = fixture();
  await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) });
  await assert.rejects(engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) }), /changed/);
  const before = structuredClone(state); source.failDisk = true;
  await assert.rejects(engines.invoke('save_mapping', { app, version: 1, mapping: JSON.stringify(mapping) }), /disk full/); assert.deepEqual(state, before);
  source.failDisk = false; await engines.invoke('save_mapping', { app, version: 1, mapping: JSON.stringify(mapping) });
  await engines.invoke('undo_mapping', { app }); assert.equal(state.mappings[app].version, 3);
  await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' }), /verify_mapping/);
  assert(!(await engines.invoke('verify_mapping', { app })).isError);
  state.macApps[app].enabled = false; await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' }), /Enable/);
});
test('native reconstruction persists a verified semantic region and survives relaunch with Undo', async () => {
  const { engines, source, state, actions, writes } = fixture();
  const region = { key: 'sidebar', engine: 'accessibility', operation: 'read', locator: { identifier: 'sidebar' } };
  source.snapshot.elements.push({ id: 'temporary-region', identifier: 'sidebar', role: 'AXGroup', frame: { x: 100, y: 150, width: 240, height: 500 } });
  await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify({ schema: 1, bindings: [binding, region] }) });
  const design = { app, version: 0, name: 'Compact sidebar', anchor: 'sidebar', html: '<button id="search">Search</button>', js: 'document.querySelector("#search").onclick=()=>BeeDazzle.run("open_search");' };
  await engines.invoke('save_surface', design);
  assert.equal(state.panels[app].mode, 'surface'); assert.equal(state.panels[app].anchor.identity.version, '1');
  assert.deepEqual(state.panels[app].anchor.locator, { identifier: 'sidebar' });
  assert(!JSON.stringify(state.panels[app]).includes('temporary-region')); assert(!('frame' in state.panels[app].anchor));
  assert.equal(actions.length, 0);
  const restored = new MacApps({ state: structuredClone(writes.at(-1)), persist: async () => {}, host: async () => ({}) });
  assert.equal(restored.get(app).panel.mode, 'surface');
  source.pid = 200; source.snapshot.elements.at(-1).id = 'new-region';
  await engines.invoke('save_surface', { ...design, version: 1, name: 'New sidebar' });
  await engines.invoke('undo_panel', { app }); assert.equal(state.panels[app].name, 'Compact sidebar');
  await engines.invoke('undo_panel', { app }); assert.equal(state.panels[app], null);
});
test('native reconstruction rejects missing bounds, action anchors, stale saves and app changes', async () => {
  const { engines, source, state } = fixture();
  await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) });
  const design = { app, version: 0, name: 'Rebuilt control', anchor: 'open_search', html: '<p>New design</p>' };
  await assert.rejects(engines.invoke('save_surface', design), /read mapping/);
  await engines.invoke('save_mapping', { app, version: 1, mapping: JSON.stringify({ schema: 1, bindings: [{ ...binding, key: 'region', operation: 'read', action: undefined }] }) });
  design.anchor = 'region';
  await assert.rejects(engines.invoke('save_surface', design), /bounds/);
  source.snapshot.elements[0].frame = { x: 0, y: 0, width: 300, height: 200 };
  await engines.invoke('save_surface', design);
  await assert.rejects(engines.invoke('save_surface', design), /design changed/);
  source.version = '2'; await assert.rejects(engines.invoke('save_surface', { ...design, version: 1 }), /updated/);
  assert.equal(state.panels[app].anchor.identity.version, '1');
  source.version = '1'; source.snapshot.truncated = true;
  await assert.rejects(engines.invoke('save_surface', { ...design, version: 1 }), /truncated/);
  source.snapshot.truncated = false; source.failDisk = true;
  await assert.rejects(engines.invoke('save_surface', { ...design, version: 1 }), /disk full/);
  assert.equal(state.panelVersions[app], 1);
});
test('an app restarting during resolution never receives a mapped action', async () => {
  const { engines, source, actions } = fixture(); await engines.invoke('save_mapping', { app, version: 0, mapping: JSON.stringify(mapping) });
  const probe = engines.mappings.probe;
  engines.mappings.probe = async (...args) => { const result = await probe(...args); source.pid++; return result; };
  await assert.rejects(engines.invoke('run_mapping', { app, key: 'open_search' }), /restarted/); assert.equal(actions.length, 0);
});
test('mapping schema rejects executable locators, broad roles, ephemeral IDs and duplicate keys', () => {
  assert.deepEqual(parseMapping(JSON.stringify(mapping)), mapping);
  for (const b of [{...binding,locator:{role:'AXButton'}}, {...binding,locator:{element_id:'old-id'}}, {...binding,locator:{identifier:'search'},script:'danger()'}, {...binding,operation:'shell'}, {...binding,scope:'system'}]) assert.throws(()=>parseMapping(JSON.stringify({schema:1,bindings:[b]})));
  assert.throws(()=>parseMapping(JSON.stringify({schema:1,bindings:[binding,binding]})));
  const tree = { elements: [{id:'parent',title:'Toolbar',role:'AXGroup'}, {...snapshot().elements[0],parent:'parent'}, {...snapshot().elements[0],id:'other',parent:'elsewhere'}] };
  assert.equal(resolveAccessibility(tree,{...binding,locator:{...binding.locator,ancestor:{title:'Toolbar'}}}).id,'ephemeral-1');
});
test('shared DOM scope supports unfamiliar app resources, HTTPS and custom origins without domain adapters', () => {
  const scope = captureRendererScope('/Applications/An App.app',[{type:'page',url:'file:///Applications/An%20App.app/Contents/Resources/app.asar/ui.html'},{type:'page',url:'https://unfamiliar.example/workspace'},{type:'page',url:'app://editor/index.html'}]);
  for(const url of ['file:///Applications/An%20App.app/Contents/Resources/app.asar/ui.html','https://unfamiliar.example/another','app://editor/next']) assert(allowedAppURL(scope,url));
  for(const url of ['file:///etc/passwd','file:///Applications/An%20App.app/Contents/Resources/../../secret','https://external.example/workspace','https://unfamiliar.example/login','https://unfamiliar.example/%6cogin','javascript:alert(1)','app://foreign/index.html']) assert(!allowedAppURL(scope,url));
  assert.throws(()=>captureRendererScope('/Applications/A.app',[{type:'page',url:'https://x.test/login'}]));
  assert.throws(()=>captureRendererScope('/tmp/../A.app',[]));
  const context=vm.createContext({URL,location:{href:'https://external.example/'},document:{readyState:'complete'}});context.window=context;context.top=context;
  vm.runInContext(bootSource(scope,'globalThis.injected=true;',[]),context);assert.equal(context.injected,undefined);
});
test('generic Electron enable/reopen uses the same lifecycle and retains its captured scope', async () => {
  const state={installed:{},macApps:{[app]:{enabled:true}}};let pid=100;const bindings=[],hostCalls=[];
  const lifecycle=new InstalledApps({state,persist:async()=>{},runtime:'',patches:()=>[],emit:()=>{},allocate:async()=>9393,host:async(name,input)=>{
    hostCalls.push({name,input});if(name==='inventory')return {apps:[{app,pid,path:'/Applications/Unfamiliar.app',installed:true}]};return {pid:++pid,path:'/Applications/Unfamiliar.app'};
  },endpoint:(key,binding,runtime,options)=>{bindings.push({key,binding});return {sync:async()=>{if(!binding.scope)await options.onScope({resources:binding.path+'/Contents/Resources/',origins:['https://unfamiliar.example']});return {};},invoke:async()=>({content:key}),close:async()=>{}};}});
  await lifecycle.enable(app);await lifecycle.refresh();assert.equal(lifecycle.info[app].status,'ready');assert.equal(lifecycle.info[app].app,app);
  assert.equal((await lifecycle.invoke(app+':installed','get_page',{})).content,app);
  pid++;await lifecycle.refresh();assert.equal(bindings.at(-1).binding.scope.origins[0],'https://unfamiliar.example');
  await lifecycle.disable(app);assert.equal(state.installed[app].enabled,false);
});
