// xaml kit: UWP, WinUI 2, XAML Islands and WinUI 3 apps (Windows 11's own apps included), through
// XAML diagnostics, the documented interface Visual Studio's Live Visual Tree uses. index.mjs wraps this
// file as `(THIS)(lib, ctx)`; lib is common.js. The work is done by beedazzle-xaml.dll (src/), which
// the kit loads into the app once; it keeps the element tree and sets or restores properties.
// Property calls run on each element's UI thread; acting goes through UI Automation off it.
(function (lib, ctx) {
  'use strict';
  const TEXT_TYPES = /^(TextBlock|TextBox|RichEditBox|PasswordBox|Button|ToggleButton|RepeatButton|HyperlinkButton|CheckBox|RadioButton|ToggleSwitch|ComboBox|ComboBoxItem|ListViewItem|ListBoxItem|NavigationViewItem|AppBarButton|AppBarToggleButton|MenuFlyoutItem|TabViewItem|InfoBar|Expander|NumberBox|AutoSuggestBox|ContentDialog|Page)$/;
  const LAYOUT_TYPES = /^(Page|Grid|StackPanel|RelativePanel|Canvas|UserControl|Border|SwapChainPanel|ScrollViewer|Frame)$/;
  let helper = null;

  function detect(modules) { return lib.detect('xaml', modules); }
  function usesXaml() { return !!(Process.findModuleByName('Windows.UI.Xaml.dll') || Process.findModuleByName('Microsoft.UI.Xaml.dll')); }
  // 'system' (Windows.UI.Xaml: UWP, WinUI 2, XAML Islands) or 'winui3' (the Windows App SDK). Once
  // connected, the helper says which framework answered; before, the loaded modules suggest it. A
  // Microsoft.UI.Xaml.dll alone proves nothing: WinUI 2's controls library has the same name.
  function framework() {
    if (helper && helper.ready && helper.framework) { const f = helper.framework(); if (f === 3) return 'winui3'; if (f === 1) return 'system'; }
    if (Process.findModuleByName('Microsoft.Internal.FrameworkUdk.dll')) return 'winui3';
    if (Process.findModuleByName('Windows.UI.Xaml.dll')) return 'system';
    return Process.findModuleByName('Microsoft.UI.Xaml.dll') ? 'winui3' : null;
  }
  const hex = hr => '0x' + (hr >>> 0).toString(16).padStart(8, '0');
  function errorText() { const buffer = Memory.alloc(4096); const n = helper.error(buffer, 2048); return n > 1 && n <= 2048 ? buffer.readUtf16String() : ''; }
  function check(hr, what) { if (hr < 0) throw new Error(what + ': ' + (errorText() || 'error ' + hex(hr)) + '.'); return hr; }
  function wide(text) { return Memory.allocUtf16String(String(text)); }

  function raw() {
    let size = 1 << 16;
    for (let n = 0; n < 6; n++) {
      const buffer = Memory.alloc(size * 2);
      const needed = helper.tree(buffer, size);
      if (needed <= size) return JSON.parse(buffer.readUtf16String());
      size = needed + 4096;
    }
    throw new Error('The XAML tree keeps changing; try again.');
  }
  function load() {
    if (helper && helper.ready) return helper;
    if (!usesXaml()) throw new Error('This app does not use XAML (no Windows.UI.Xaml.dll or Microsoft.UI.Xaml.dll loaded).');
    const file = lib.env.helpers.xaml;
    if (!file) throw new Error('This BeeDazzle build has no XAML helper for ' + Process.arch + '.');
    let dll = Process.findModuleByName('beedazzle-xaml.dll');
    if (!dll) {
      try { dll = Module.load(file); }
      catch (error) {
        if (/0x0*5\b|access/i.test(error.message)) throw new Error('Windows did not let this sandboxed app (AppContainer) read BeeDazzle\'s XAML helper (' + error.message + '). BeeDazzle opens its helper folder to sandboxed apps before attaching; that fails when BeeDazzle is installed in a folder it does not own.');
        throw error;
      }
    }
    const f = (name, ret, args) => new NativeFunction(dll.getExportByName(name), ret, args);
    const optional = (name, ret, args) => { const at = dll.findExportByName(name); return at ? new NativeFunction(at, ret, args) : null; };
    helper = {
      start: f('BdXamlStart', 'int', ['pointer', 'pointer']), state: f('BdXamlState', 'int', []), error: f('BdXamlError', 'int', ['pointer', 'int']),
      tree: f('BdXamlTree', 'int', ['pointer', 'int']), get: f('BdXamlGet', 'int', ['uint64', 'pointer', 'pointer', 'int']),
      set: f('BdXamlSet', 'int', ['uint64', 'pointer', 'pointer', 'pointer']), restore: f('BdXamlRestore', 'int', ['int']),
      addResource: f('BdXamlAddResource', 'int', ['pointer', 'pointer', 'pointer', 'pointer']), removeResource: f('BdXamlRemoveResource', 'int', ['int']),
      act: f('BdXamlAct', 'int', ['pointer', 'pointer', 'pointer', 'pointer', 'pointer', 'pointer']),
      framework: optional('BdXamlFramework', 'int', []), // absent in a helper an older BeeDazzle left loaded
    };
    check(helper.start(wide(file), wide('')), 'XAML diagnostics did not start');
    const end = Date.now() + 15000;
    while (helper.state() === 1 && Date.now() < end) Thread.sleep(0.05);
    if (helper.state() !== 2) throw new Error('XAML diagnostics did not connect: ' + (errorText() || 'no answer in 15 s') + '.');
    // The framework reports the existing tree in bursts; wait until it stops growing.
    let size = -1;
    for (let n = 0; n < 40; n++) {
      const now = raw().nodes.length;
      if (now > 0 && now === size) break;
      size = now;
      Thread.sleep(0.15);
    }
    helper.ready = true;
    return helper;
  }

  // ---- reading ----------------------------------------------------------------------------------
  function snapshot() {
    const data = raw();
    const byId = new Map(data.nodes.map(n => [n.h, n]));
    return { roots: data.roots.map(String).filter(h => byId.has(h)), byId };
  }
  function shortType(type) { return type.slice(type.lastIndexOf('.') + 1); }
  // Effective property values as strings: { Text: '…', 'Text@type': 'String' }. Must run on the
  // element's thread; getProps gets there itself.
  function readProps(node, names) {
    const size = 16384, buffer = Memory.alloc(size * 2);
    const n = helper.get(uint64(node.h), wide(names.join('|')), buffer, size);
    return n > 0 && n <= size ? JSON.parse(buffer.readUtf16String()) : {};
  }
  function getProps(node, names) { return lib.onThreadId(node.th, () => readProps(node, names)); }
  const TEXT_PROPS = ['Text', 'Content', 'Header', 'Title'];
  function textFrom(props) {
    for (const key of TEXT_PROPS) if (props[key] !== undefined && /String$/i.test(props[key + '@type'] || '')) return props[key];
    return '';
  }
  function textOf(node) { return TEXT_TYPES.test(shortType(node.t)) ? textFrom(getProps(node, TEXT_PROPS)) : ''; }
  // Texts of many elements: one trip to each UI thread.
  function fillTexts(pairs) {
    const byThread = new Map();
    for (const pair of pairs) { if (!byThread.has(pair[0].th)) byThread.set(pair[0].th, []); byThread.get(pair[0].th).push(pair); }
    for (const [thread, list] of byThread) {
      try { lib.onThreadId(thread, () => { for (const [n, node] of list) { try { node.text = lib.clip(textFrom(readProps(n, TEXT_PROPS))); } catch (e) {} } }, 15000); } catch (e) {}
    }
  }
  // tree({ depth = 12, limit = 500, text = true }): the visual tree. type is the short XAML type
  // ("Button"), fullType the whole name; name is x:Name; bounds come from UI Automation when the
  // element is visible to it, else null.
  function tree(options = {}) {
    load();
    const { depth, limit } = lib.limits(Object.assign({ depth: 12 }, options));
    const { roots, byId } = snapshot();
    let count = 0;
    const texts = [];
    const walk = (h, level) => {
      const n = byId.get(h);
      count++;
      const node = { id: h, type: shortType(n.t), fullType: n.t, name: n.n, text: '', bounds: null, children: [] };
      if (options.text !== false && TEXT_TYPES.test(node.type)) texts.push([n, node]);
      if (level < depth) for (const c of n.c) { if (count >= limit) break; if (byId.has(c)) node.children.push(walk(c, level + 1)); }
      return node;
    };
    const out = [];
    for (const r of roots) { if (count >= limit) break; out.push(walk(r, 0)); }
    fillTexts(texts);
    return out;
  }
  function find(selector) {
    const needsText = selector && typeof selector === 'object' && selector.text !== undefined;
    return lib.flatten(tree({ depth: 64, limit: 5000, text: needsText })).filter(n => lib.matches(n, selector));
  }
  function nodeOf(id) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('XAML element ids look like "1234567"; take one from tree().');
    load();
    const node = snapshot().byId.get(id);
    if (!node) throw new Error('No element ' + id + ' in this app any more. Read the tree again.');
    return node;
  }

  // ---- changing ---------------------------------------------------------------------------------
  function value(v) {
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (typeof v !== 'string') throw new Error('Property values are strings, numbers or booleans.');
    return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v) ? lib.color(v).hex : v;
  }
  // Sets one property; returns an undo step. Runs on the element's thread.
  function setProp(node, name, text) {
    return lib.onThreadId(node.th, () => {
      const token = Memory.alloc(4);
      check(helper.set(uint64(node.h), wide(name), wide(value(text)), token), 'Could not set ' + name + ' on ' + shortType(node.t));
      const t = token.readS32();
      return () => lib.onThreadId(node.th, () => check(helper.restore(t), 'Could not restore ' + name));
    });
  }
  function resourceType(key, v) {
    if (v && typeof v === 'object') return [v.type, value(v.value)];
    const ns = framework() === 'winui3' ? 'Microsoft.UI.Xaml' : 'Windows.UI.Xaml';
    if (typeof v === 'number') return ['Double', String(v)];
    if (/^#/.test(v) && /Brush$/.test(key)) return [ns + '.Media.SolidColorBrush', value(v)];
    if (/^#/.test(v)) return ['Windows.UI.Color', value(v)];
    return ['String', String(v)];
  }
  // The full-window layers (root panels, the page, the content grid): what `background` paints.
  function windowLayers(byId, roots) {
    const found = [];
    const walk = (h, level) => {
      const n = byId.get(h);
      if (!n || level > 12) return;
      if (LAYOUT_TYPES.test(shortType(n.t))) found.push(n);
      for (const c of n.c) walk(c, level + 1);
    };
    roots.forEach(r => walk(r, 0));
    const sized = found.map(n => ({ n, w: 0, h: 0, local: false }));
    for (const thread of new Set(found.map(n => n.th))) {
      try {
        lib.onThreadId(thread, () => {
          for (const s of sized) {
            if (s.n.th !== thread) continue;
            const p = readProps(s.n, ['ActualWidth', 'ActualHeight', 'Background']);
            s.w = Number(p.ActualWidth) || 0; s.h = Number(p.ActualHeight) || 0; s.local = p['Background@source'] === 'local';
          }
        }, 15000);
      } catch (e) {}
    }
    const byThread = new Map();
    for (const s of sized) byThread.set(s.n.th, Math.max(byThread.get(s.n.th) || 0, s.w * s.h));
    const full = sized.filter(s => s.w > 0 && s.h > 0 && s.w * s.h >= 0.8 * byThread.get(s.n.th));
    // Layers whose background the framework or the app set themselves (a theme resource, often) are
    // left alone when others can carry the colour: those come back exactly on undo.
    const free = full.filter(s => !s.local);
    return (free.length ? free : full).map(s => s.n);
  }

  // Win32 text areas hosted in the app's windows beside its XAML (Notepad's editor is a RichEdit
  // window between XAML islands for the tabs, menu and status bar): `background` colours them too,
  // with EM_SETBKGNDCOLOR, which hands back the colour it replaces.
  const RICH_EDIT = /^(RICHEDIT|RichEdit)\w*$/;
  function richEdits() {
    const user32 = lib.api.user32, out = [];
    for (const top of lib.topWindows()) for (const hwnd of lib.descendants(top)) if (RICH_EDIT.test(lib.className(hwnd)) && user32.IsWindowVisible(hwnd)) out.push(hwnd);
    return out;
  }
  function colourRichEdit(hwnd, color) {
    const user32 = lib.api.user32;
    const SET = 0x443; // EM_SETBKGNDCOLOR: wParam 1 = the system colour, else lParam
    const set = (system, ref) => user32.SendMessageW(hwnd, SET, ptr(system ? 1 : 0), ptr(system ? 0 : ref)).toUInt32();
    const was = lib.onThread(hwnd, () => { const old = set(false, color.ref); user32.InvalidateRect(hwnd, lib.NULL, 1); return old; });
    const system = was === user32.GetSysColor(5 /* COLOR_WINDOW */);
    return () => {
      if (!user32.IsWindow(hwnd)) return;
      lib.onThread(hwnd, () => {
        const now = set(system, was);
        if (now !== color.ref) set(false, now); // the app has changed it since: keep the app's colour
        user32.InvalidateRect(hwnd, lib.NULL, 1);
      });
    };
  }

  // style(spec): XAML properties and app resources, all restored on remove().
  //   background, foreground: '#RRGGBB' for the window's full-size layers and its text
  //   set: [{ match: { type, name, text } or id, props: { Background: '#1E3A5F', FontSize: 16, Visibility: 'Collapsed' } }]
  //   resources: { SystemAccentColor: '#FFB000', MyBrush: '#1E3A5F', Key: { type: 'Windows.UI.Color', value: '#FFB000' } }
  function style(spec) {
    if (!spec || typeof spec !== 'object') throw new Error('style() takes an object, e.g. { background: "#1E3A5F" }.');
    for (const key of Object.keys(spec)) if (!['background', 'foreground', 'set', 'resources'].includes(key)) throw new Error('style() does not know ' + JSON.stringify(key) + '. It takes background, foreground, set, resources.');
    load();
    const undo = [], coloured = [];
    let count = 0;
    try {
      const { roots, byId } = snapshot();
      if (spec.background !== undefined || spec.foreground !== undefined) {
        const layers = windowLayers(byId, roots);
        if (spec.background !== undefined) {
          for (const n of layers) { try { undo.push(setProp(n, 'Background', lib.color(spec.background).hex)); count++; coloured.push(shortType(n.t)); } catch (e) {} }
          for (const hwnd of richEdits()) { try { undo.push(colourRichEdit(hwnd, lib.color(spec.background))); count++; coloured.push(lib.className(hwnd)); } catch (e) {} }
        }
        if (spec.foreground !== undefined) {
          const color = lib.color(spec.foreground).hex;
          for (const n of byId.values()) {
            if (!/^(TextBlock|Page|UserControl|ContentPresenter)$/.test(shortType(n.t))) continue;
            try { undo.push(setProp(n, 'Foreground', color)); count++; } catch (e) {}
          }
        }
        if (!count) throw new Error('Could not colour this window: ' + (errorText() || 'no element took the colour') + '.');
      }
      for (const rule of spec.set || []) {
        const nodes = typeof rule.match === 'string' ? [nodeOf(rule.match)] : find(rule.match).map(n => byId.get(n.id)).filter(Boolean);
        if (!nodes.length) throw new Error('No element matches ' + JSON.stringify(rule.match) + '.');
        for (const n of nodes) for (const [name, v] of Object.entries(rule.props || {})) { undo.push(setProp(n, name, v)); count++; }
      }
      const resources = Object.entries(spec.resources || {});
      if (resources.length) {
        const thread = byId.get(roots[0]).th;
        for (const [key, v] of resources) {
          const [type, text] = resourceType(key, v);
          const t = lib.onThreadId(thread, () => { const token = Memory.alloc(4); check(helper.addResource(wide(key), wide(type), wide(text), token), 'Could not add the resource ' + key); return token.readS32(); });
          undo.push(() => lib.onThreadId(thread, () => check(helper.removeResource(t), 'Could not remove the resource ' + key)));
          count++;
        }
      }
    } catch (e) {
      try { lib.undoAll(undo); } catch (ignored) {}
      throw e;
    }
    return lib.handle('xaml.style', { changes: count, coloured }, () => lib.undoAll(undo));
  }

  // The window UI Automation starts from for an element: WinUI 3's top-level window, or a UWP app's CoreWindow.
  function hostWindow(node) {
    // A UWP app's content is its CoreWindow; an island (Paint) or a WinUI 3 window is a top-level window.
    if (framework() === 'system') return lib.threadWindow(node.th, 'Windows.UI.Core.CoreWindow') || lib.threadWindow(node.th);
    return lib.topWindows().find(h => lib.threadOf(h) === node.th) || lib.threadWindow(node.th);
  }
  // act(id, action, value): invoke, toggle, set-value, select, focus (UI Automation), show, hide (Visibility).
  function act(id, name, v) {
    const action = lib.action(name);
    const node = nodeOf(id);
    if (action === 'show' || action === 'hide') { setProp(node, 'Visibility', action === 'hide' ? 'Collapsed' : 'Visible'); return { id, action }; }
    if (action === 'bounds') throw new Error('XAML lays elements out itself; set Width, Height or Margin with style({ set }) instead.');
    const text = node.n ? '' : textOf(node);
    if (!node.n && !text) throw new Error('UI Automation can only find elements with an x:Name or text; this ' + shortType(node.t) + ' has neither.');
    const hwnd = hostWindow(node);
    if (!hwnd) throw new Error('This element has no window.');
    const state = Memory.alloc(4); state.writeS32(-1);
    check(helper.act(hwnd, wide(node.n), wide(text), wide(action), wide(v === undefined ? '' : value(v)), state), 'Could not ' + action + ' that ' + shortType(node.t));
    const result = { id, action };
    if (action === 'toggle') result.checked = state.readS32() === 1;
    if (action === 'set-value') result.value = String(v);
    return result;
  }

  // Effective values of some properties of one element, as strings: props(id, ['FontSize', 'Background']).
  // With details, also '<name>@type' (the value's type) and '<name>@source' ('local' or 'other').
  function props(id, names, details) {
    const all = getProps(nodeOf(id), [].concat(names));
    return details ? all : Object.fromEntries(Object.entries(all).filter(([k]) => !k.includes('@')));
  }

  return { name: 'xaml', detect, tree, find, style, act, props, framework: () => (usesXaml() ? framework() : null) };
})
