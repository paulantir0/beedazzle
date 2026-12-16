// dotnet kit: WPF and Windows Forms apps on .NET Framework 4.x and .NET Core 3.1 / .NET 5+. index.mjs
// wraps this file as `(THIS)(lib, ctx)`; lib is common.js. The kit runs BeeDazzle.DotnetKit.dll
// (src/, reflection only) inside the app's own runtime: through the CLR hosting API
// (ExecuteInDefaultAppDomain) on .NET Framework, through hostfxr on .NET Core. It talks JSON; the
// helper does every UI call on the element's own UI thread.
(function (lib, ctx) {
  'use strict';
  const { P, x86, NULL } = lib;
  const winapi = x86 ? 'stdcall' : 'default';
  const GUIDS = {
    CLSID_CLRMetaHost: '9280188d-0e8e-4867-b30c-7fa83884e8de', IID_ICLRMetaHost: 'd332db9e-b9b3-4125-8207-a14884f53216',
    IID_ICLRRuntimeInfo: 'bd39d1d2-ba2f-486a-89b0-b4b0cb466891',
    CLSID_CLRRuntimeHost: '90f1a06e-7712-4762-86b5-7a5eba6bdb02', IID_ICLRRuntimeHost: '90f1a06c-7712-4762-86b5-7a5eba6bdb02',
  };
  let bridge = null;

  function detect(modules) { return lib.detect('dotnet', modules); }
  function runtime() {
    if (Process.findModuleByName('coreclr.dll')) return 'core';
    if (Process.findModuleByName('clr.dll')) return 'framework';
    if (Process.findModuleByName('mscorwks.dll')) return 'framework2';
    return null;
  }
  function wide(text) { return Memory.allocUtf16String(String(text)); }
  function guid(text) {
    const hex = text.replace(/-/g, ''), g = Memory.alloc(16);
    g.writeU32(parseInt(hex.slice(0, 8), 16)); g.add(4).writeU16(parseInt(hex.slice(8, 12), 16)); g.add(6).writeU16(parseInt(hex.slice(12, 16), 16));
    for (let n = 0; n < 8; n++) g.add(8 + n).writeU8(parseInt(hex.substr(16 + n * 2, 2), 16));
    return g;
  }
  // A COM method: slot in the object's vtable.
  function method(object, slot, args) { return new NativeFunction(object.readPointer().add(slot * P).readPointer(), 'int', ['pointer'].concat(args), { abi: winapi }); }
  function check(code, what) { if (code < 0) throw new Error(what + ' (0x' + (code >>> 0).toString(16).padStart(8, '0') + ').'); return code; }

  // .NET Framework 4: ICLRMetaHost → ICLRRuntimeInfo (v4, loaded) → ICLRRuntimeHost.ExecuteInDefaultAppDomain.
  function viaFramework(file) {
    const create = new NativeFunction(Process.getModuleByName('mscoree.dll').getExportByName('CLRCreateInstance'), 'int', ['pointer', 'pointer', 'pointer'], { abi: winapi });
    const out = Memory.alloc(P);
    check(create(guid(GUIDS.CLSID_CLRMetaHost), guid(GUIDS.IID_ICLRMetaHost), out), 'The .NET Framework did not open its hosting interface');
    const meta = out.readPointer();
    check(method(meta, 3, ['pointer', 'pointer', 'pointer'])(meta, wide('v4.0.30319'), guid(GUIDS.IID_ICLRRuntimeInfo), out), 'This app does not run on .NET Framework 4');
    const info = out.readPointer();
    const loaded = Memory.alloc(4);
    check(method(info, 5, ['pointer', 'pointer'])(info, lib.api.kernel32.GetCurrentProcess(), loaded), 'Could not ask .NET which runtime is loaded');
    if (!loaded.readU32()) throw new Error('This app runs .NET Framework 2.0 or 3.5, which BeeDazzle does not support.');
    check(method(info, 9, ['pointer', 'pointer', 'pointer'])(info, guid(GUIDS.CLSID_CLRRuntimeHost), guid(GUIDS.IID_ICLRRuntimeHost), out), 'The .NET Framework did not give its runtime host');
    const host = out.readPointer();
    const execute = method(host, 11, ['pointer', 'pointer', 'pointer', 'pointer', 'pointer']);
    const path = wide(file), type = wide('BeeDazzle.Kits.Dotnet.Entry'), name = wide('RunFramework');
    return (request) => {
      const result = Memory.alloc(4);
      check(execute(host, path, type, name, wide(request), result), 'The .NET helper did not run');
      return result.readS32();
    };
  }
  // .NET Core 3.1 / .NET 5+: hostfxr gives load_assembly_and_get_function_pointer for the running runtime.
  function viaCore(file) {
    const fxr = Process.findModuleByName('hostfxr.dll');
    if (!fxr) throw new Error('This .NET app was published as a single file, so BeeDazzle cannot reach its runtime.');
    const initialize = new NativeFunction(fxr.getExportByName('hostfxr_initialize_for_runtime_config'), 'int', ['pointer', 'pointer', 'pointer']);
    const getDelegate = new NativeFunction(fxr.getExportByName('hostfxr_get_runtime_delegate'), 'int', ['pointer', 'int', 'pointer']);
    const close = new NativeFunction(fxr.getExportByName('hostfxr_close'), 'int', ['pointer']);
    const handle = Memory.alloc(P);
    // Ours asks for any .NET from 3.1 up; a self-contained app may only accept its own.
    const configs = [file.replace(/\.dll$/i, '.runtimeconfig.json'), Process.enumerateModules()[0].path.replace(/\.exe$/i, '.runtimeconfig.json')];
    let code = -1;
    for (const config of configs) { code = initialize(wide(config), NULL, handle); if (code >= 0) break; }
    check(code, 'This app\'s .NET runtime would not take the BeeDazzle helper');
    const slot = Memory.alloc(P);
    try { check(getDelegate(handle.readPointer(), 5 /* hdt_load_assembly_and_get_function_pointer */, slot), 'This app\'s .NET runtime would not load assemblies'); }
    finally { close(handle.readPointer()); }
    const load = new NativeFunction(slot.readPointer(), 'int', ['pointer', 'pointer', 'pointer', 'pointer', 'pointer', 'pointer'], { abi: winapi });
    check(load(wide(file), wide('BeeDazzle.Kits.Dotnet.Entry, BeeDazzle.DotnetKit'), wide('RunCore'), NULL, NULL, slot), 'The .NET runtime did not load the BeeDazzle helper');
    const entry = new NativeFunction(slot.readPointer(), 'int', ['pointer', 'int'], { abi: winapi });
    return (request) => entry(Memory.allocUtf16String(request), request.length * 2);
  }
  function connect() {
    const kind = runtime();
    if (!kind) throw new Error('This app does not run on .NET.');
    if (kind === 'framework2') throw new Error('This app runs .NET Framework 2.0 or 3.5, which BeeDazzle does not support.');
    const file = lib.env.helpers.dotnet;
    if (!file) throw new Error('This BeeDazzle build has no .NET helper.');
    return kind === 'core' ? viaCore(file) : viaFramework(file);
  }
  // One request to the helper; the answer comes back in a buffer we give it.
  function call(op, args) {
    bridge = bridge || connect();
    let capacity = 1 << 18;
    for (let n = 0; n < 4; n++) {
      const out = Memory.alloc(capacity * 2);
      const length = bridge(JSON.stringify(Object.assign({ op }, args, { out: parseInt(out.toString(), 16), cap: capacity })));
      if (length > 0) {
        const answer = JSON.parse(out.readUtf16String(length));
        if (answer.error) throw new Error(answer.error);
        return answer.ok;
      }
      if (length === 0) throw new Error('The .NET helper did not understand the request.');
      capacity = -length + 1024;
    }
    throw new Error('The .NET helper\'s answer keeps growing; ask for a smaller tree.');
  }

  // Which UI frameworks have windows open: ['wpf'], ['winforms'] or both.
  function frameworks() { return call('frameworks', {}); }
  // tree({ depth = 12, limit = 500, all = false }): WPF's visual tree and Windows Forms' controls,
  // [{ id, type, fullType, name, text, bounds (screen pixels), framework, checked?, children }].
  function tree(options = {}) {
    const { depth, limit } = lib.limits(Object.assign({ depth: 12 }, options));
    return call('tree', { depth, limit, all: !!options.all });
  }
  function find(selector) { return lib.flatten(tree({ depth: 64, limit: 5000 })).filter(n => lib.matches(n, selector)); }
  // style(spec), all restored on remove():
  //   background, foreground: '#RRGGBB' for every window (WPF Background/Foreground, Forms BackColor/ForeColor)
  //   set: [{ match: selector or id, props: { Background: '#1E3A5F', FontSize: 16, Margin: '8', Visibility: 'Collapsed' } }]
  //   xaml: '<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation">…</ResourceDictionary>' (WPF)
  //   resources: { AccentBrush: '#FFB000', Key: { type: 'System.Windows.Media.SolidColorBrush', value: '#FFB000' } } (WPF)
  function style(spec) {
    if (!spec || typeof spec !== 'object') throw new Error('style() takes an object, e.g. { background: "#1E3A5F" }.');
    for (const key of Object.keys(spec)) if (!['background', 'foreground', 'set', 'xaml', 'resources'].includes(key)) throw new Error('style() does not know ' + JSON.stringify(key) + '. It takes background, foreground, set, xaml, resources.');
    const plain = {};
    if (spec.background !== undefined) plain.background = lib.color(spec.background).hex;
    if (spec.foreground !== undefined) plain.foreground = lib.color(spec.foreground).hex;
    if (spec.xaml !== undefined) plain.xaml = String(spec.xaml);
    if (spec.resources !== undefined) plain.resources = spec.resources;
    if (spec.set !== undefined) {
      plain.set = [].concat(spec.set).map(rule => {
        const ids = typeof rule.match === 'string' ? [rule.match] : find(rule.match).map(n => n.id);
        if (!ids.length) throw new Error('No element matches ' + JSON.stringify(rule.match) + '.');
        const props = {};
        for (const [k, v] of Object.entries(rule.props || {})) props[k] = typeof v === 'string' && /^#[0-9a-f]{3}$/i.test(v) ? lib.color(v).hex : v;
        return { ids, props };
      });
    }
    const result = call('style', { spec: plain });
    return lib.handle('dotnet.style', { changes: result.changes }, () => call('unstyle', { token: result.token }));
  }
  // act(id, action, value): invoke, toggle, set-value, select, focus, show, hide.
  function act(id, action, value) { return call('act', { id, action: lib.action(action), value }); }
  // Current values of some properties of one element, as strings.
  function props(id, names) { return call('props', { id, names: [].concat(names) }); }

  return { name: 'dotnet', detect, runtime, frameworks, tree, find, style, act, props };
})
