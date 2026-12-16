// win32 kit: any classic Windows program (USER32 windows, dialogs and common controls). index.mjs
// wraps this file as `(THIS)(lib, ctx)`; lib is common.js. Works on every app with windows, so it
// is also the fallback for frameworks without a kit of their own (Delphi/VCL, wxWidgets, MFC, …).
(function (lib, ctx) {
  'use strict';
  const { api, NULL, P, wide } = lib;
  const user32 = api.user32, gdi32 = api.gdi32;
  const WM = {
    SETTEXT: 0x0c, ERASEBKGND: 0x14, SETFONT: 0x30, GETFONT: 0x31, NCDESTROY: 0x82, COMMAND: 0x111,
    CTLCOLOREDIT: 0x133, CTLCOLORLISTBOX: 0x134, CTLCOLORBTN: 0x135, CTLCOLORDLG: 0x136, CTLCOLORSTATIC: 0x138,
    THEMECHANGED: 0x31a, LBUTTONDOWN: 0x201, LBUTTONUP: 0x202,
  };
  // Window classes that paint themselves; everything else (the app's own classes, dialogs) gets
  // its background filled when `background` is set.
  const CONTROL = /^(Button|Edit|Static|ComboBox|ComboBoxEx32|ComboLBox|ListBox|ScrollBar|SysListView32|SysTreeView32|SysHeader32|msctls_\w+|ToolbarWindow32|ReBarWindow32|SysTabControl32|SysDateTimePick32|SysMonthCal32|SysLink|RichEdit\w*|RICHEDIT\w*|tooltips_class32|SysIPAddress32|SysPager|NativeFontCtl|SysAnimate32)$/i;
  // Controls that keep their text to themselves (the tree asks them, on their thread).
  const OWN_TEXT = /^(Edit|RichEdit\w*|RICHEDIT\w*|ComboBox|ComboBoxEx32)$/i;
  const SKIP_TOP = /^(#32768|tooltips_class32|IME|MSCTFIME UI)$/; // menus, tooltips, input methods
  const DARK_THEME = {
    Button: 'DarkMode_Explorer', ScrollBar: 'DarkMode_Explorer', SysListView32: 'DarkMode_Explorer',
    SysTreeView32: 'DarkMode_Explorer', SysHeader32: 'DarkMode_ItemsView', Edit: 'DarkMode_CFD',
    ComboBox: 'DarkMode_CFD', ComboBoxEx32: 'DarkMode_CFD', msctls_statusbar32: 'DarkMode_Explorer',
    ToolbarWindow32: 'DarkMode_Explorer', SysTabControl32: 'DarkMode_Explorer',
  };
  const SYSTEM_COLORS = {
    scrollbar: 0, desktop: 1, activecaption: 2, inactivecaption: 3, menu: 4, window: 5, windowframe: 6,
    menutext: 7, windowtext: 8, captiontext: 9, activeborder: 10, inactiveborder: 11, appworkspace: 12,
    highlight: 13, highlighttext: 14, btnface: 15, buttonface: 15, '3dface': 15, btnshadow: 16, graytext: 17,
    btntext: 18, buttontext: 18, inactivecaptiontext: 19, btnhighlight: 20, '3ddkshadow': 21, '3dlight': 22,
    infotext: 23, infobk: 24, hotlight: 26, gradientactivecaption: 27, gradientinactivecaption: 28,
    menuhilight: 29, menubar: 30,
  };

  function detect(modules) { return lib.detect('win32', modules); }

  // ---- reading ----------------------------------------------------------------------------------
  function describe(hwnd, top) {
    const control = top ? 0 : user32.GetDlgCtrlID(hwnd);
    const node = {
      id: hwnd.toString(), type: lib.className(hwnd), name: control ? String(control) : '',
      text: lib.clip(lib.storedText(hwnd)), bounds: lib.rect(hwnd),
      visible: user32.IsWindowVisible(hwnd) !== 0, enabled: user32.IsWindowEnabled(hwnd) !== 0, children: [],
    };
    if (node.type === 'Button' && ['check', 'radio'].includes(buttonKind(hwnd))) {
      const state = Memory.alloc(lib.P);
      if (!user32.SendMessageTimeoutW(hwnd, 0xf0 /* BM_GETCHECK */, NULL, NULL, 2, 500, state).isNull()) node.checked = state.readPointer().toInt32() === 1;
    }
    return node;
  }
  function windowText(hwnd) {
    const buffer = Memory.alloc(2 * 1026);
    const n = user32.GetWindowTextW(hwnd, buffer, 1025);
    return n > 0 ? buffer.readUtf16String(n) : '';
  }
  // The window tree of this app: its visible top-level windows and their child windows.
  // options: { depth = 8, limit = 500, all = false (include hidden windows), windows (selector) }.
  function tree(options = {}) {
    const { depth, limit } = lib.limits(options);
    return lib.physicalPixels(() => {
      let count = 0;
      const roots = [], ownText = [];
      for (const top of lib.topWindows({ all: options.all })) {
        if (count >= limit) break;
        const root = describe(top, true);
        if (SKIP_TOP.test(root.type) || !lib.matches(root, options.windows)) continue;
        roots.push(root); count++;
        const known = new Map([[top.toString(), { node: root, level: 0 }]]);
        if (OWN_TEXT.test(root.type)) ownText.push([top, root]);
        for (const child of lib.descendants(top)) {
          if (count >= limit) break;
          const parent = known.get(user32.GetAncestor(child, 1 /* GA_PARENT */).toString());
          if (!parent || parent.level >= depth) continue;
          if (!options.all && !user32.IsWindowVisible(child)) continue;
          const node = describe(child, false);
          parent.node.children.push(node); count++;
          known.set(child.toString(), { node, level: parent.level + 1 });
          if (OWN_TEXT.test(node.type)) ownText.push([child, node]);
        }
      }
      const byThread = new Map();
      for (const item of ownText) {
        const thread = lib.threadOf(item[0]);
        if (!byThread.has(thread)) byThread.set(thread, []);
        byThread.get(thread).push(item);
      }
      for (const items of byThread.values()) {
        try { lib.onThread(items[0][0], () => { for (const [hwnd, node] of items) node.text = lib.clip(windowText(hwnd)); }, 2000); } catch (e) {}
      }
      return roots;
    });
  }
  function windowOf(id) {
    if (typeof id !== 'string' || !/^0x[0-9a-f]+$/i.test(id)) throw new Error('Window ids look like "0x1a2b"; take one from tree().');
    const hwnd = ptr(id);
    if (!lib.ownProcess(hwnd)) throw new Error('No window ' + id + ' in this app any more. Read the tree again.');
    return hwnd;
  }
  function find(selector, options) { return lib.flatten(tree(Object.assign({ limit: 5000, depth: 64 }, options))).filter(n => lib.matches(n, selector)); }

  // ---- acting -----------------------------------------------------------------------------------
  function post(hwnd, message, wParam, lParam) { if (!user32.PostMessageW(hwnd, message, ptr(wParam), lParam)) throw new Error('The window did not accept the message.'); }
  function notifyParent(hwnd, code) {
    const parent = user32.GetParent(hwnd);
    if (parent.isNull()) return;
    post(parent, WM.COMMAND, ((code & 0xffff) << 16 | (user32.GetDlgCtrlID(hwnd) & 0xffff)) >>> 0, hwnd);
  }
  function buttonKind(hwnd) {
    const kind = user32.GetWindowLongW(hwnd, -16 /* GWL_STYLE */) & 0xf;
    if ([2, 3, 5, 6].includes(kind)) return 'check';
    if ([4, 9].includes(kind)) return 'radio';
    if (kind === 7) return 'group';
    return 'push';
  }
  function setBounds(hwnd, value) {
    const current = lib.rect(hwnd);
    if (!current) throw new Error('The window is gone.');
    const next = Object.assign({}, current, value);
    for (const key of ['x', 'y', 'width', 'height']) if (!Number.isFinite(next[key])) throw new Error('bounds needs numbers: { x, y, width, height }.');
    const point = Memory.alloc(8); point.writeS32(Math.round(next.x)); point.add(4).writeS32(Math.round(next.y));
    const parent = user32.GetAncestor(hwnd, 1);
    const desktop = user32.GetAncestor(parent, 1);
    if (!parent.isNull() && !desktop.isNull()) user32.MapWindowPoints(NULL, parent, point, 1); // child: parent's client coordinates
    user32.SetWindowPos(hwnd, NULL, point.readS32(), point.add(4).readS32(), Math.round(next.width), Math.round(next.height), 0x14 /* NOZORDER|NOACTIVATE */);
    return current;
  }
  // act(id, action, value): invoke (click), toggle, set-value, select, focus, show, hide, bounds.
  function act(id, name, value) {
    const action = lib.action(name);
    const hwnd = windowOf(id);
    const type = lib.className(hwnd);
    if (['invoke', 'toggle', 'set-value', 'select'].includes(action) && !user32.IsWindowEnabled(hwnd)) throw new Error('That control is disabled.');
    if (action === 'invoke') {
      if (type === 'Button' && buttonKind(hwnd) === 'push') { notifyParent(hwnd, 0 /* BN_CLICKED */); return { id, action, posted: true }; }
      if (type === 'Button' && buttonKind(hwnd) !== 'group') return act(id, 'toggle');
      const r = Memory.alloc(16); user32.GetClientRect(hwnd, r);
      const at = ptr((((r.add(12).readS32() >> 1) & 0xffff) << 16 | ((r.add(8).readS32() >> 1) & 0xffff)) >>> 0);
      post(hwnd, WM.LBUTTONDOWN, 1, at); post(hwnd, WM.LBUTTONUP, 0, at);
      return { id, action, posted: true };
    }
    if (action === 'toggle') {
      if (type !== 'Button' || !['check', 'radio'].includes(buttonKind(hwnd))) throw new Error('toggle works on check boxes and radio buttons; this is a ' + type + '.');
      const checked = lib.onThread(hwnd, () => {
        const was = user32.SendMessageW(hwnd, 0xf0 /* BM_GETCHECK */, NULL, NULL).toInt32();
        const now = buttonKind(hwnd) === 'radio' ? 1 : (was === 1 ? 0 : 1);
        user32.SendMessageW(hwnd, 0xf1 /* BM_SETCHECK */, ptr(now), NULL);
        return now;
      });
      notifyParent(hwnd, 0);
      return { id, action, checked: checked === 1 };
    }
    if (action === 'select') {
      const combo = /^ComboBox/.test(type), list = type === 'ListBox';
      if (!combo && !list) throw new Error('select works on combo boxes and list boxes; this is a ' + type + '.');
      const index = lib.onThread(hwnd, () => {
        let n = typeof value === 'number' ? value : user32.SendMessageW(hwnd, combo ? 0x158 : 0x1a2 /* FINDSTRINGEXACT */, ptr(0xffffffff >>> 0), wide(value)).toInt32();
        if (n < 0) throw new Error('No item ' + JSON.stringify(value) + '.');
        user32.SendMessageW(hwnd, combo ? 0x14e : 0x186 /* SETCURSEL */, ptr(n), NULL);
        return n;
      });
      notifyParent(hwnd, 1 /* CBN_SELCHANGE / LBN_SELCHANGE */);
      return { id, action, index };
    }
    if (action === 'set-value') {
      if (/^ComboBox/.test(type) && typeof value === 'number') return act(id, 'select', value);
      lib.onThread(hwnd, () => user32.SetWindowTextW(hwnd, wide(value === undefined ? '' : value)));
      return { id, action, value: String(value === undefined ? '' : value) };
    }
    if (action === 'focus') { lib.onThread(hwnd, () => user32.SetFocus(hwnd)); return { id, action }; }
    if (action === 'show' || action === 'hide') {
      lib.onThread(hwnd, () => user32.ShowWindow(hwnd, action === 'hide' ? 0 : 8 /* SW_SHOWNA */));
      return { id, action, visible: user32.IsWindowVisible(hwnd) !== 0 };
    }
    if (action === 'bounds') {
      lib.onThread(hwnd, () => lib.physicalPixels(() => setBounds(hwnd, value || {})));
      return { id, action, bounds: lib.physicalPixels(() => lib.rect(hwnd)) };
    }
  }

  // ---- styling ----------------------------------------------------------------------------------
  let darkApi = null;
  function darkFunctions() {
    if (darkApi) return darkApi;
    const build = lib.windowsBuild();
    darkApi = {};
    if (build >= 17763) {
      darkApi.allowWindow = lib.ordinal('uxtheme.dll', 133, 'int', ['pointer', 'int']);
      darkApi.appMode = lib.ordinal('uxtheme.dll', 135, 'int', ['int']); // 1809: AllowDarkModeForApp(bool); 1903+: SetPreferredAppMode(mode)
      darkApi.refresh = lib.ordinal('uxtheme.dll', 104, 'void', []);
      darkApi.flushMenus = build >= 18362 ? lib.ordinal('uxtheme.dll', 136, 'void', []) : null;
    }
    return darkApi;
  }
  function setTheme(hwnd, theme) { api.uxtheme.SetWindowTheme(hwnd, theme ? wide(theme) : NULL, NULL); }
  function dwmDark(hwnd, on) {
    const value = Memory.alloc(4); value.writeU32(on ? 1 : 0);
    for (const attribute of [20, 19]) if (api.dwmapi.DwmSetWindowAttribute(hwnd, attribute, value, 4) === 0) return attribute;
    return 0;
  }
  function dwmDarkNow(hwnd, attribute) {
    const value = Memory.alloc(4); value.writeU32(0);
    return api.dwmapi.DwmGetWindowAttribute(hwnd, attribute, value, 4) === 0 && value.readU32() !== 0;
  }
  function logFont(font) {
    const lf = Memory.alloc(92);
    if (font.isNull() || gdi32.GetObjectW(font, 92, lf) === 0) gdi32.GetObjectW(gdi32.GetStockObject(17 /* DEFAULT_GUI_FONT */), 92, lf);
    return lf;
  }
  function editFont(lf, font, hwnd) {
    if (font.size) {
      const dpi = lib.has('user32.dll', 'GetDpiForWindow') ? (user32.GetDpiForWindow(hwnd) || 96) : 96;
      lf.writeS32(-Math.round(font.size * dpi / 72)); lf.add(4).writeS32(0);
    }
    if (font.weight !== undefined) lf.add(16).writeS32(font.weight === 'bold' ? 700 : font.weight === 'normal' ? 400 : font.weight);
    if (font.italic !== undefined) lf.add(20).writeU8(font.italic ? 1 : 0);
    if (font.face) lf.add(28).writeUtf16String(String(font.face).slice(0, 31));
  }
  function systemColors(colors) {
    const table = {}, brushes = {};
    for (const key of Object.keys(colors)) {
      const index = /^\d+$/.test(key) ? Number(key) : SYSTEM_COLORS[key.toLowerCase()];
      if (index === undefined || index < 0 || index > 30) throw new Error('Unknown system colour ' + JSON.stringify(key) + '. Use ' + Object.keys(SYSTEM_COLORS).join(', ') + '.');
      table[index] = lib.color(colors[key]);
      brushes[index] = gdi32.CreateSolidBrush(table[index].ref);
    }
    const user = Process.getModuleByName('user32.dll');
    const color = Interceptor.attach(user.getExportByName('GetSysColor'), {
      onEnter(args) { this.c = table[args[0].toInt32()]; },
      onLeave(result) { if (this.c) result.replace(ptr(this.c.ref)); },
    });
    const brush = Interceptor.attach(user.getExportByName('GetSysColorBrush'), {
      onEnter(args) { this.b = brushes[args[0].toInt32()]; },
      onLeave(result) { if (this.b) result.replace(this.b); },
    });
    // The brushes are left alive: programs keep system brushes and never expect them to go away.
    return () => { color.detach(); brush.detach(); Interceptor.flush(); };
  }
  function fontEverywhere(font) {
    const gdi = Process.getModuleByName('gdi32.dll');
    const hooks = [['CreateFontIndirectW', 92], ['CreateFontIndirectExW', 420]].map(([name, size]) => {
      let address; try { address = gdi.getExportByName(name); } catch (e) { return null; }
      return Interceptor.attach(address, {
        onEnter(args) {
          if (args[0].isNull()) return;
          const copy = Memory.alloc(size); Memory.copy(copy, args[0], size);
          copy.add(28).writeUtf16String(String(font.face).slice(0, 31));
          args[0] = copy; this.copy = copy;
        },
      });
    }).filter(Boolean);
    return () => { for (const hook of hooks) hook.detach(); Interceptor.flush(); };
  }
  function normalise(spec) {
    if (!spec || typeof spec !== 'object') throw new Error('style() takes an object, e.g. { background: "#1E3A5F" }.');
    const known = ['background', 'foreground', 'fields', 'dark', 'colors', 'font', 'controls', 'windows', 'follow'];
    for (const key of Object.keys(spec)) if (!known.includes(key)) throw new Error('style() does not know ' + JSON.stringify(key) + '. It takes ' + known.join(', ') + '.');
    const dark = !!spec.dark, fields = spec.fields || {};
    const plan = {
      dark,
      background: lib.color(spec.background !== undefined ? spec.background : dark ? '#202020' : null),
      foreground: lib.color(spec.foreground !== undefined ? spec.foreground : dark ? '#E8E8E8' : null),
      fieldBackground: lib.color(fields.background !== undefined ? fields.background : dark ? '#2B2B2B' : null),
      fieldForeground: lib.color(fields.foreground !== undefined ? fields.foreground : dark ? '#E8E8E8' : null),
      colors: Object.assign({}, spec.colors || {}),
      font: spec.font || null, controls: spec.controls || [], windows: spec.windows, follow: spec.follow !== false,
    };
    if (dark && !spec.colors) Object.assign(plan.colors, { window: plan.fieldBackground.hex, windowText: plan.fieldForeground.hex, btnFace: plan.background.hex, btnText: plan.foreground.hex });
    if (plan.font && !plan.font.face && !plan.font.size && plan.font.weight === undefined && plan.font.italic === undefined) throw new Error('font takes { face, size (points), weight, italic, everywhere }.');
    if (!Array.isArray(plan.controls)) throw new Error('controls is a list: [{ match, hide, show, bounds, text, enabled }].');
    return plan;
  }

  // style(spec) changes every visible top-level window of the app (or those matching spec.windows)
  // and, while it lasts, windows that open later (spec.follow, default true). spec:
  //   background, foreground: '#RRGGBB' for windows, dialogs, labels, check boxes and group boxes
  //   fields: { background, foreground } for edit boxes and lists
  //   dark: true → dark title bars, scroll bars and common controls (Windows 10 1809+), with dark
  //         defaults for the colours above
  //   colors: { window, windowText, btnFace, btnText, highlight, … } → what the app gets from
  //         GetSysColor / GetSysColorBrush
  //   font: { face, size (points), weight (400, 700, 'bold'), italic, everywhere (also fonts the app
  //         creates later) }
  //   controls: [{ match: selector, hide, show, bounds: { x, y, width, height }, text, enabled }]
  // Returns a handle; handle.remove() puts everything back (also done by the script's cleanup).
  function style(spec) {
    const plan = normalise(spec);
    const brushes = {
      background: plan.background ? gdi32.CreateSolidBrush(plan.background.ref) : NULL,
      field: plan.fieldBackground ? gdi32.CreateSolidBrush(plan.fieldBackground.ref) : NULL,
    };
    const fonts = new Map(); // original font → ours
    const windows = new Map(); // hwnd → { paint }
    const seen = new Set(); // every window looked at, including those of other threads
    const groups = new Map(); // top-level hwnd → [undo steps, run on its thread]
    const global = []; // process-wide undo steps
    const colouring = plan.background || plan.foreground || plan.fieldBackground || plan.fieldForeground;
    const defProc = lib.fn('comctl32.dll', 'DefSubclassProc');
    let proc = null, removing = false;
    const callback = new NativeCallback((hwnd, message, wParam, lParam) => {
      const info = removing ? null : windows.get(hwnd.toString());
      if (!info) return defProc(hwnd, message, wParam, lParam);
      try {
        if (message === WM.NCDESTROY) {
          windows.delete(hwnd.toString());
          lib.fn('comctl32.dll', 'RemoveWindowSubclass')(hwnd, proc.address, ptr(1));
        } else if (message === WM.ERASEBKGND) {
          if (info.paint && plan.background) {
            const r = Memory.alloc(16); user32.GetClientRect(hwnd, r); user32.FillRect(wParam, r, brushes.background);
            return ptr(1);
          }
        } else if (message >= WM.CTLCOLOREDIT && message <= WM.CTLCOLORSTATIC) {
          const field = message === WM.CTLCOLOREDIT || message === WM.CTLCOLORLISTBOX;
          const back = field ? plan.fieldBackground : plan.background, text = field ? plan.fieldForeground : plan.foreground;
          if (message !== 0x137 /* scroll bars keep theirs */ && (back || text)) {
            const result = defProc(hwnd, message, wParam, lParam);
            if (text) gdi32.SetTextColor(wParam, text.ref);
            if (!back) return result;
            gdi32.SetBkColor(wParam, back.ref);
            return field ? brushes.field : brushes.background;
          }
        }
      } catch (e) {}
      return defProc(hwnd, message, wParam, lParam);
    }, 'pointer', ['pointer', 'uint32', 'pointer', 'pointer', 'pointer', 'pointer'], lib.abi);
    if (colouring) {
      proc = lib.guardedSubclassProc(callback, [[WM.ERASEBKGND, WM.ERASEBKGND], [WM.NCDESTROY, WM.NCDESTROY], [WM.CTLCOLOREDIT, WM.CTLCOLORSTATIC]]);
      proc.callback = callback; // keeps the callback alive as long as windows may call it
    }
    const dark = plan.dark ? darkFunctions() : null;
    if (plan.dark && !(dark && dark.allowWindow)) throw new Error('Dark mode for classic windows needs Windows 10 version 1809 or later.');

    // One window: subclass for colours, dark theme, font. Runs on the window's thread.
    function applyWindow(hwnd, top, steps) {
      const key = hwnd.toString();
      if (windows.has(key) || !user32.IsWindow(hwnd)) return;
      const type = lib.className(hwnd);
      windows.set(key, { paint: top || !CONTROL.test(type) });
      const guard = (step) => () => { if (user32.IsWindow(hwnd)) step(); };
      if (proc) {
        if (lib.fn('comctl32.dll', 'SetWindowSubclass')(hwnd, proc.address, ptr(1), NULL)) {
          steps.push(guard(() => { if (!lib.fn('comctl32.dll', 'RemoveWindowSubclass')(hwnd, proc.address, ptr(1))) proc.stuck = true; }));
        }
      }
      if (dark) {
        if (top) {
          const was = dwmDarkNow(hwnd, 20) || dwmDarkNow(hwnd, 19);
          if (dwmDark(hwnd, true)) steps.push(guard(() => dwmDark(hwnd, was)));
        }
        dark.allowWindow(hwnd, 1);
        const theme = top ? 'DarkMode_Explorer' : DARK_THEME[type];
        if (theme) setTheme(hwnd, theme);
        steps.push(guard(() => { dark.allowWindow(hwnd, 0); if (theme) setTheme(hwnd, null); user32.SendMessageW(hwnd, WM.THEMECHANGED, NULL, NULL); }));
        if (type === 'SysListView32' || type === 'SysTreeView32') {
          const list = type === 'SysListView32';
          const send = (m, v) => user32.SendMessageW(hwnd, m, NULL, ptr(v)).toUInt32();
          const was = list ? [send(0x1000, 0), send(0x1023, 0), send(0x1025, 0)] : [send(0x111f, 0), send(0x1120, 0)];
          if (list) { send(0x1001, plan.fieldBackground.ref); send(0x1024, plan.fieldForeground.ref); send(0x1026, plan.fieldBackground.ref); }
          else { send(0x111d, plan.fieldBackground.ref); send(0x111e, plan.fieldForeground.ref); }
          steps.push(guard(() => { if (list) { send(0x1001, was[0]); send(0x1024, was[1]); send(0x1026, was[2]); } else { send(0x111d, was[0]); send(0x111e, was[1]); } }));
        }
        user32.SendMessageW(hwnd, WM.THEMECHANGED, NULL, NULL);
      }
      if (plan.font) {
        const old = user32.SendMessageW(hwnd, WM.GETFONT, NULL, NULL);
        if (!top || !old.isNull()) {
          let mine = fonts.get(old.toString());
          if (!mine) { const lf = logFont(old); editFont(lf, plan.font, hwnd); mine = gdi32.CreateFontIndirectW(lf); fonts.set(old.toString(), mine); }
          user32.SendMessageW(hwnd, WM.SETFONT, mine, ptr(1));
          steps.push(guard(() => { if (user32.SendMessageW(hwnd, WM.GETFONT, NULL, NULL).equals(mine)) user32.SendMessageW(hwnd, WM.SETFONT, old, ptr(1)); }));
        }
      }
    }
    function applyControls(top, steps) {
      if (!plan.controls.length) return;
      const nodes = lib.flatten([lib.physicalPixels(() => describe(top, true))].concat(tree({ all: true, depth: 64, limit: 5000, windows: { id: top.toString() } }).flatMap(n => n.children)));
      for (const rule of plan.controls) {
        for (const node of nodes.filter(n => lib.matches(n, rule.match))) {
          const hwnd = ptr(node.id);
          const guard = (step) => () => { if (user32.IsWindow(hwnd)) step(); };
          if (rule.hide || rule.show) {
            const was = user32.IsWindowVisible(hwnd) !== 0;
            user32.ShowWindow(hwnd, rule.hide ? 0 : 8);
            steps.push(guard(() => { if ((user32.IsWindowVisible(hwnd) !== 0) !== was) user32.ShowWindow(hwnd, was ? 8 : 0); }));
          }
          if (rule.bounds) {
            const was = lib.physicalPixels(() => setBounds(hwnd, rule.bounds));
            steps.push(guard(() => lib.physicalPixels(() => setBounds(hwnd, was))));
          }
          if (rule.text !== undefined) {
            const was = windowText(hwnd);
            user32.SetWindowTextW(hwnd, wide(rule.text));
            steps.push(guard(() => { if (windowText(hwnd) === String(rule.text)) user32.SetWindowTextW(hwnd, wide(was)); }));
          }
          if (rule.enabled !== undefined) {
            const was = user32.IsWindowEnabled(hwnd) !== 0;
            user32.EnableWindow(hwnd, rule.enabled ? 1 : 0);
            steps.push(guard(() => user32.EnableWindow(hwnd, was ? 1 : 0)));
          }
        }
      }
    }
    function redraw(hwnd) { user32.RedrawWindow(hwnd, NULL, NULL, 0x0485 /* INVALIDATE|ERASE|ALLCHILDREN|FRAME */); }
    // A top-level window and everything in it, on its thread.
    function applyTop(top) {
      const key = top.toString();
      const steps = groups.get(key) || [];
      groups.set(key, steps);
      lib.onThread(top, () => {
        const mine = lib.threadOf(top);
        applyWindow(top, true, steps);
        for (const child of lib.descendants(top)) {
          seen.add(child.toString());
          if (lib.threadOf(child) === mine) applyWindow(child, false, steps);
        }
        if (!steps.controlsDone) { applyControls(top, steps); steps.controlsDone = true; }
        redraw(top);
      });
    }
    function wanted(top) {
      const type = lib.className(top);
      return !SKIP_TOP.test(type) && lib.matches({ id: top.toString(), type, name: '', text: lib.storedText(top) }, plan.windows);
    }

    try {
      if (Object.keys(plan.colors).length) global.push(systemColors(plan.colors));
      if (plan.font && plan.font.everywhere && plan.font.face) global.push(fontEverywhere(plan.font));
      if (dark) {
        const before = dark.appMode ? dark.appMode(2 /* ForceDark (1903+); true on 1809 */) : null;
        if (dark.refresh) dark.refresh();
        if (dark.flushMenus) dark.flushMenus();
        global.push(() => { if (dark.appMode) dark.appMode(before === null ? 0 : before); if (dark.refresh) dark.refresh(); if (dark.flushMenus) dark.flushMenus(); });
      }
      const tops = lib.topWindows().filter(wanted);
      if (!tops.length) throw new Error('This app has no visible window to change' + (plan.windows ? ' matching that selector' : '') + '.');
      for (const top of tops) applyTop(top);
    } catch (e) {
      removeAll();
      throw e;
    }
    // Windows that open later: a light sweep (no messages, no hooks) every 0.7 s.
    let timer = null;
    if (plan.follow) {
      timer = setInterval(() => {
        try {
          for (const top of lib.topWindows()) {
            if (!wanted(top)) continue;
            const known = groups.has(top.toString());
            if (!known || lib.descendants(top).some(c => !seen.has(c.toString()))) applyTop(top);
          }
        } catch (e) {}
      }, 700);
    }
    function removeAll() {
      if (timer) { clearInterval(timer); timer = null; }
      const failures = [];
      for (const [key, steps] of Array.from(groups.entries()).reverse()) {
        const top = ptr(key);
        try {
          if (user32.IsWindow(top)) lib.onThread(top, () => { lib.undoAll(steps); redraw(top); });
        } catch (e) { failures.push(e); if (proc) proc.stuck = true; }
      }
      groups.clear();
      try { lib.undoAll(global); } catch (e) { failures.push(e); }
      removing = true;
      windows.clear();
      if (proc) { if (proc.stuck) proc.disable(); else proc.free(); }
      for (const b of [brushes.background, brushes.field]) if (!b.isNull()) gdi32.DeleteObject(b);
      for (const font of fonts.values()) gdi32.DeleteObject(font);
      fonts.clear();
      if (failures.length) throw failures[0];
    }
    const summary = { windows: groups.size, background: plan.background && plan.background.hex, foreground: plan.foreground && plan.foreground.hex, dark: plan.dark };
    return lib.handle('win32.style', summary, removeAll);
  }

  return { name: 'win32', detect, tree, find, act, style, SYSTEM_COLORS: Object.keys(SYSTEM_COLORS) };
})
