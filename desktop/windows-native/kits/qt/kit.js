// qt kit: Qt 5 and Qt 6 Widgets apps, through Qt's own exported functions (style sheets, the
// QObject tree, buttons and line edits), always on Qt's GUI thread. index.mjs wraps this file as
// `(THIS)(lib, ctx)`; lib is common.js. Builds with MSVC (most Qt apps on Windows) and 64-bit MinGW
// are supported; the C++ calling details differ between the two and are handled below.
(function (lib, ctx) {
  'use strict';
  const { P, x86, NULL } = lib;
  // [MSVC name prefix, optional filter on the full MSVC name, MinGW (Itanium) name pattern]
  const SYMBOLS = {
    self: ['?self@QCoreApplication@@', null, /^_ZN16QCoreApplication4selfE$/],
    appSetStyleSheet: ['?setStyleSheet@QApplication@@', null, /^_ZN12QApplication13setStyleSheetERK7QString$/],
    appStyleSheet: ['?styleSheet@QApplication@@', null, /^_ZNK12QApplication10styleSheetEv$/],
    setStyleSheet: ['?setStyleSheet@QWidget@@', null, /^_ZN7QWidget13setStyleSheetERK7QString$/],
    styleSheet: ['?styleSheet@QWidget@@', null, /^_ZNK7QWidget10styleSheetEv$/],
    find: ['?find@QWidget@@', null, /^_ZN7QWidget4findE[yjm]$/],
    className: ['?className@QMetaObject@@', null, /^_ZNK11QMetaObject9classNameEv$/],
    objectName: ['?objectName@QObject@@', null, /^_ZNK7QObject10objectNameEv$/],
    frameGeometry: ['?frameGeometry@QWidget@@', null, /^_ZNK7QWidget13frameGeometryEv$/],
    mapToGlobal: ['?mapToGlobal@QWidget@@', n => !n.includes('QPointF'), /^_ZNK7QWidget11mapToGlobalERK6QPoint$/],
    mapFromGlobal: ['?mapFromGlobal@QWidget@@', n => !n.includes('QPointF'), /^_ZNK7QWidget13mapFromGlobalERK6QPoint$/],
    isVisibleTo: ['?isVisibleTo@QWidget@@', null, /^_ZNK7QWidget11isVisibleToEPKS_$/],
    windowTitle: ['?windowTitle@QWidget@@', null, /^_ZNK7QWidget11windowTitleEv$/],
    show: ['?show@QWidget@@', null, /^_ZN7QWidget4showEv$/],
    hide: ['?hide@QWidget@@', null, /^_ZN7QWidget4hideEv$/],
    setFocus: ['?setFocus@QWidget@@', n => n.includes('FocusReason'), /^_ZN7QWidget8setFocusEN2Qt11FocusReasonE$/],
    setGeometry: ['?setGeometry@QWidget@@', n => n.includes('QRect'), /^_ZN7QWidget11setGeometryERK5QRect$/],
    singleShot: ['?singleShot@QTimer@@SAX', n => /BVQObject@@P(E)?BD@Z$/.test(n) && !n.includes('TimerType'), /^_ZN6QTimer10singleShotE(i|NSt6chrono8durationI.*EE)PK7QObjectPKc$/],
    click: ['?click@QAbstractButton@@', null, /^_ZN15QAbstractButton5clickEv$/],
    isChecked: ['?isChecked@QAbstractButton@@', null, /^_ZNK15QAbstractButton9isCheckedEv$/],
    isCheckable: ['?isCheckable@QAbstractButton@@', null, /^_ZNK15QAbstractButton11isCheckableEv$/],
    buttonText: ['?text@QAbstractButton@@', null, /^_ZNK15QAbstractButton4textEv$/],
    labelText: ['?text@QLabel@@', null, /^_ZNK6QLabel4textEv$/],
    labelSetText: ['?setText@QLabel@@', null, /^_ZN6QLabel7setTextERK7QString$/],
    editText: ['?text@QLineEdit@@', null, /^_ZNK9QLineEdit4textEv$/],
    editSetText: ['?setText@QLineEdit@@', null, /^_ZN9QLineEdit7setTextERK7QString$/],
    comboSetIndex: ['?setCurrentIndex@QComboBox@@', null, /^_ZN9QComboBox15setCurrentIndexEi$/],
    fromUtf16: ['?fromUtf16@QString@@', null, /^_ZN7QString9fromUtf16E/],
    deallocate: ['?deallocate@QArrayData@@', null, /^_ZN10QArrayData10deallocateE/],
  };
  const QT_WINDOW = /^Qt\d*QWindow/; // class names of Qt's top-level windows: Qt5QWindowIcon, Qt6100QWindowIcon, …
  let qt = null;

  function detect(modules) { return lib.detect('qt', modules); }

  function load() {
    if (qt) return qt;
    const modules = Process.enumerateModules();
    const core = modules.find(m => /^qt([56])core(d)?([._-]\w+)?\.dll$/i.test(m.name));
    const widgets = modules.find(m => /^qt([56])widgets(d)?([._-]\w+)?\.dll$/i.test(m.name));
    if (!core || !widgets) throw new Error('This app does not use Qt Widgets (no Qt5Widgets or Qt6Widgets loaded). Qt Quick apps have no widgets to change; use ctx.kit.win32 for their window.');
    const version = Number(/^qt([56])/i.exec(core.name)[1]);
    const exported = core.enumerateExports().concat(widgets.enumerateExports());
    const msvc = exported.some(e => e.name.charAt(0) === '?');
    if (!msvc && x86) throw new Error('32-bit MinGW builds of Qt are not supported; ctx.kit.win32 still works on this app.');
    const found = {};
    const address = (key) => {
      if (found[key]) return found[key];
      const [prefix, filter, gnu] = SYMBOLS[key];
      const hits = exported.filter(e => msvc ? e.name.startsWith(prefix) && (!filter || filter(e.name)) : gnu.test(e.name));
      // Qt 6 has one fromUtf16 taking char16_t (_S); prefer it should an older overload remain.
      const hit = hits.find(e => key !== 'fromUtf16' || version === 5 || /_S|Ds/.test(e.name)) || hits[0];
      if (!hit) throw new Error('This Qt build does not export ' + key + '.');
      return found[key] = hit;
    };
    const member = x86 ? 'thiscall' : 'default';
    const calls = {};
    const call = (key, ret, args, abi) => {
      const id = [key, ret, args.join(), abi || member].join('|');
      return calls[id] || (calls[id] = new NativeFunction(address(key).address, ret, args, { abi: abi || member }));
    };
    qt = { version, msvc, address, call, member, core, widgets };
    return qt;
  }

  // ---- C++ glue ---------------------------------------------------------------------------------
  // Member function returning a class by value: MSVC passes this first, then the hidden return
  // pointer; MinGW passes the return pointer first.
  function returning(key, self, size, args = [], values = []) {
    const q = load();
    const out = Memory.alloc(Math.max(size, 4 * P));
    const f = q.call(key, 'pointer', ['pointer', 'pointer'].concat(args));
    if (q.msvc) f(self, out, ...values); else f(out, self, ...values);
    return out;
  }
  function readString(s) {
    const q = load();
    if (q.version === 5) {
      const d = s.readPointer();
      if (d.isNull()) return '';
      const size = d.add(4).readS32();
      return size > 0 ? d.add(d.add(P === 8 ? 16 : 12).readPointer()).readUtf16String(size) : '';
    }
    const data = s.add(P).readPointer();
    const size = P === 8 ? s.add(2 * P).readS64().valueOf() : s.add(2 * P).readS32();
    return size > 0 && !data.isNull() ? data.readUtf16String(Number(size)) : '';
  }
  // Drops our reference to a QString we were given (QString's destructor, which is inline).
  function release(s) {
    const q = load();
    const d = s.readPointer();
    if (d.isNull()) return;
    const ref = d.readS32();
    if (q.version === 5 && ref === -1) return; // static data
    if (ref > 1) { d.writeS32(ref - 1); return; }
    q.call('deallocate', 'void', ['pointer', 'pointer', 'pointer'], 'default')(d, ptr(2), ptr(P === 8 ? 8 : 4));
  }
  function takeString(s) { try { return readString(s); } finally { release(s); } }
  // A real QString owned by Qt, made with QString::fromUtf16; release() it after use.
  function makeString(text) {
    const q = load();
    const value = String(text);
    const units = Memory.allocUtf16String(value);
    const out = Memory.alloc(4 * P);
    const sized = q.version === 6 && P === 8 ? 'int64' : 'int';
    q.call('fromUtf16', 'pointer', ['pointer', 'pointer', sized], 'default')(out, units, value.length);
    return out;
  }
  function withString(text, use) { const s = makeString(text); try { return use(s); } finally { release(s); } }
  const virtuals = {};
  function virtualCall(object, slot, ret, args) {
    const address = object.readPointer().add(slot * P).readPointer();
    const key = address.toString() + ':' + ret + args.join();
    return virtuals[key] || (virtuals[key] = new NativeFunction(address, ret, ['pointer'].concat(args), { abi: load().member }));
  }
  const names = {};
  function cName(text) { return names[text] || (names[text] = Memory.allocUtf8String(text)); }
  function className(object) {
    const meta = virtualCall(object, 0, 'pointer', [])(object); // QObject::metaObject()
    return load().call('className', 'pointer', ['pointer'])(meta).readUtf8String();
  }
  function inherits(object, name) { return !virtualCall(object, 1, 'pointer', ['pointer'])(object, cName(name)).isNull(); } // qt_metacast
  function children(object) {
    const d = object.add(P).readPointer(); // QObject::d_ptr → QObjectData
    const out = [];
    if (load().version === 5) {
      const list = d.add(3 * P).readPointer(); // QList<QObject*> → QListData::Data
      const begin = list.add(8).readS32(), end = list.add(12).readS32();
      for (let n = begin; n < end && n - begin < 100000; n++) out.push(list.add(16 + n * P).readPointer());
    } else {
      const items = d.add(4 * P).readPointer();
      const size = Number(P === 8 ? d.add(5 * P).readS64().valueOf() : d.add(5 * P).readS32());
      for (let n = 0; n < size && n < 100000; n++) out.push(items.add(n * P).readPointer());
    }
    return out;
  }

  // ---- the GUI thread and the widgets -----------------------------------------------------------
  function guiWindow() {
    const hwnd = lib.topWindows().find(h => QT_WINDOW.test(lib.className(h))) || lib.topWindows({ all: true }).find(h => QT_WINDOW.test(lib.className(h)));
    if (!hwnd) throw new Error('This Qt app has no window open.');
    return hwnd;
  }
  function onGui(work, timeout) { load(); return lib.onThread(guiWindow(), work, timeout); }
  // Top-level widgets with a window on screen (run on the GUI thread).
  function topWidgets() {
    const find = load().call('find', 'pointer', ['pointer'], 'default'); // QWidget::find(WId), WId is pointer-sized
    const seen = new Set(), out = [];
    for (const hwnd of lib.topWindows()) {
      if (!QT_WINDOW.test(lib.className(hwnd))) continue;
      const widget = find(hwnd);
      if (!widget.isNull() && !seen.has(widget.toString())) { seen.add(widget.toString()); out.push(widget); }
    }
    return out;
  }
  function allWidgets(cap = 20000) {
    const out = new Set();
    const walk = (w) => { if (out.size >= cap || out.has(w.toString())) return; out.add(w.toString()); for (const c of children(w)) if (inherits(c, 'QWidget')) walk(c); };
    for (const w of topWidgets()) walk(w);
    return out;
  }
  function widgetOf(id) {
    if (typeof id !== 'string' || !/^0x[0-9a-f]+$/i.test(id)) throw new Error('Widget ids look like "0x1a2b3c"; take one from tree().');
    if (!allWidgets().has(ptr(id).toString())) throw new Error('No widget ' + id + ' in this app any more. Read the tree again.');
    return ptr(id);
  }
  function rectOf(widget, top) {
    const r = returning('frameGeometry', widget, 16);
    const x1 = r.readS32(), y1 = r.add(4).readS32(), x2 = r.add(8).readS32(), y2 = r.add(12).readS32();
    const size = { width: x2 - x1 + 1, height: y2 - y1 + 1 };
    if (top) return Object.assign({ x: x1, y: y1 }, size);
    const origin = globalPoint(widget, 0, 0);
    return Object.assign(origin, size);
  }
  function globalPoint(widget, x, y, key = 'mapToGlobal') {
    const q = load();
    const point = Memory.alloc(8); point.writeS32(x); point.add(4).writeS32(y);
    if (q.msvc) { const out = returning(key, widget, 8, ['pointer'], [point]); return { x: out.readS32(), y: out.add(4).readS32() }; }
    const packed = q.call(key, 'uint64', ['pointer', 'pointer'])(widget, point); // MinGW x64: an 8-byte QPoint comes back in RAX
    const low = Number(packed.and(0xffffffff).valueOf()), high = Number(packed.shr(32).valueOf());
    return { x: low | 0, y: high | 0 };
  }
  function text(widget, top) {
    if (top) return takeString(returning('windowTitle', widget, 4 * P));
    if (inherits(widget, 'QLabel')) return takeString(returning('labelText', widget, 4 * P));
    if (inherits(widget, 'QAbstractButton')) return takeString(returning('buttonText', widget, 4 * P));
    if (inherits(widget, 'QLineEdit')) return takeString(returning('editText', widget, 4 * P));
    return '';
  }
  function visible(widget) { return load().call('isVisibleTo', 'uint8', ['pointer', 'pointer'])(widget, NULL) !== 0; } // C++ bool comes back in AL
  function describe(widget, top) {
    return {
      id: widget.toString(), type: className(widget), name: takeString(returning('objectName', widget, 4 * P)),
      text: lib.clip(text(widget, top)), bounds: rectOf(widget, top), visible: visible(widget), children: [],
    };
  }

  // tree({ depth = 8, limit = 500, all = false }): Qt's widgets, from each window down.
  function tree(options = {}) {
    const { depth, limit } = lib.limits(options);
    return onGui(() => {
      let count = 0;
      const walk = (widget, level, top) => {
        const node = describe(widget, top); count++;
        if (level < depth) {
          for (const child of children(widget)) {
            if (count >= limit) break;
            if (!inherits(child, 'QWidget') || (!options.all && !visible(child))) continue;
            node.children.push(walk(child, level + 1, false));
          }
        }
        return node;
      };
      const roots = [];
      for (const widget of topWidgets()) { if (count >= limit) break; roots.push(walk(widget, 0, true)); }
      return roots;
    });
  }
  function find(selector) { return lib.flatten(tree({ depth: 64, limit: 5000 })).filter(n => lib.matches(n, selector)); }

  // The app-wide style sheet as it is now.
  function styleSheet() { return onGui(() => takeString(returning('appStyleSheet', load().address('self').address.readPointer(), 4 * P))); }

  function marked(id, css) { return '\n/* beedazzle:' + id + ' */\n' + css + '\n/* /beedazzle:' + id + ' */\n'; }
  function unmark(sheet, id) {
    const start = sheet.indexOf('\n/* beedazzle:' + id + ' */\n'), endMark = '\n/* /beedazzle:' + id + ' */\n';
    const end = sheet.indexOf(endMark, start);
    return start < 0 || end < 0 ? null : sheet.slice(0, start) + sheet.slice(end + endMark.length);
  }
  function app() {
    const self = load().address('self').address.readPointer();
    if (self.isNull() || !inherits(self, 'QApplication')) throw new Error('This Qt app has no QApplication (it may be a Qt Quick app).');
    return self;
  }
  // style(spec): adds Qt style sheet rules and takes them out again on remove().
  //   css: rules for the whole app ("QPushButton { … }"); they also reach windows opened later
  //   match: a selector ({ type, name, text } or id): put css on those widgets only
  //   background, foreground: '#RRGGBB' for window backgrounds and text
  function style(spec) {
    if (!spec || typeof spec !== 'object') throw new Error('style() takes an object, e.g. { css: "QPushButton { color: red; }" }.');
    for (const key of Object.keys(spec)) if (!['css', 'match', 'background', 'foreground'].includes(key)) throw new Error('style() does not know ' + JSON.stringify(key) + '. It takes css, match, background, foreground.');
    const background = lib.color(spec.background), foreground = lib.color(spec.foreground);
    let css = spec.css ? String(spec.css) : '';
    if (/\/\* \/?beedazzle:/.test(css)) throw new Error('css may not contain BeeDazzle\'s own markers.');
    const id = 'bd' + Math.random().toString(36).slice(2, 10);
    const targets = [];
    onGui(() => {
      if (background || foreground) {
        const tops = Array.from(new Set(topWidgets().map(className))).filter(n => /^[A-Za-z_][\w]*$/.test(n)).map(n => '.' + n);
        const windows = tops.concat(['QMainWindow', 'QDialog', '.QWidget', '.QFrame']).join(', ');
        if (background) css += '\n' + windows + ' { background-color: ' + background.hex + '; }';
        if (foreground) css += '\n' + windows + ', QLabel, QCheckBox, QRadioButton, QGroupBox { color: ' + foreground.hex + '; }';
      }
      if (!css.trim()) throw new Error('Nothing to style: give css, background or foreground.');
      const block = marked(id, css);
      if (spec.match !== undefined) {
        const all = lib.flatten(tree({ depth: 64, limit: 5000, all: true })).filter(n => lib.matches(n, spec.match));
        if (!all.length) throw new Error('No widget matches that selector.');
        for (const node of all) {
          const widget = ptr(node.id);
          const was = takeString(returning('styleSheet', widget, 4 * P));
          withString(was + block, s => load().call('setStyleSheet', 'void', ['pointer', 'pointer'])(widget, s));
          targets.push(widget);
        }
      } else {
        const self = app();
        const was = takeString(returning('appStyleSheet', self, 4 * P));
        withString(was + block, s => load().call('appSetStyleSheet', 'void', ['pointer', 'pointer'])(self, s));
        targets.push(null);
      }
    }, 15000);
    return lib.handle('qt.style', { id, widgets: targets.filter(Boolean).length, app: targets.includes(null) }, () => onGui(() => {
      const alive = targets.some(Boolean) ? allWidgets() : null;
      for (const widget of targets) {
        if (widget === null) {
          const self = app();
          const next = unmark(takeString(returning('appStyleSheet', self, 4 * P)), id);
          if (next !== null) withString(next, s => load().call('appSetStyleSheet', 'void', ['pointer', 'pointer'])(self, s));
        } else if (alive.has(widget.toString())) {
          const next = unmark(takeString(returning('styleSheet', widget, 4 * P)), id);
          if (next !== null) withString(next, s => load().call('setStyleSheet', 'void', ['pointer', 'pointer'])(widget, s));
        }
      }
    }, 15000));
  }

  // Calls a slot after the current event: a button that opens a dialog must not block us.
  function later(widget, slot) {
    let singleShot = null;
    try { singleShot = load().address('singleShot'); } catch (e) {}
    if (!singleShot) return false;
    const wide = /duration|chrono/.test(singleShot.name);
    load().call('singleShot', 'void', [wide ? 'int64' : 'int', 'pointer', 'pointer'], 'default')(0, widget, cName('1' + slot));
    return true;
  }
  // act(id, action, value): invoke (click), toggle, set-value, select, focus, show, hide, bounds.
  function act(id, name, value) {
    const action = lib.action(name);
    return onGui(() => {
      const widget = widgetOf(id);
      const q = load();
      const button = inherits(widget, 'QAbstractButton');
      if (action === 'invoke' || action === 'toggle') {
        if (!button) throw new Error(action + ' works on buttons and check boxes; this is a ' + className(widget) + '.');
        if (action === 'toggle' && !q.call('isCheckable', 'uint8', ['pointer'])(widget)) throw new Error('That button cannot be checked.');
        const checked = q.call('isChecked', 'uint8', ['pointer'])(widget) !== 0;
        if (!later(widget, 'click()')) q.call('click', 'void', ['pointer'])(widget);
        return action === 'toggle' ? { id, action, checked: !checked } : { id, action, queued: true };
      }
      if (action === 'set-value') {
        const setter = inherits(widget, 'QLineEdit') ? 'editSetText' : inherits(widget, 'QLabel') ? 'labelSetText' : null;
        if (!setter) throw new Error('set-value works on line edits and labels; this is a ' + className(widget) + '.');
        withString(value === undefined ? '' : value, s => q.call(setter, 'void', ['pointer', 'pointer'])(widget, s));
        return { id, action, value: String(value === undefined ? '' : value) };
      }
      if (action === 'select') {
        if (!inherits(widget, 'QComboBox') || typeof value !== 'number') throw new Error('select takes a combo box and an item number.');
        q.call('comboSetIndex', 'void', ['pointer', 'int'])(widget, value);
        return { id, action, index: value };
      }
      if (action === 'focus') { q.call('setFocus', 'void', ['pointer', 'int'])(widget, 7 /* Qt::OtherFocusReason */); return { id, action }; }
      if (action === 'show' || action === 'hide') { q.call(action, 'void', ['pointer'])(widget); return { id, action, visible: visible(widget) }; }
      if (action === 'bounds') {
        const now = rectOf(widget, false), next = Object.assign({}, now, value || {});
        const parent = widget.add(P).readPointer().add(2 * P).readPointer(); // d_ptr->parent
        const origin = parent.isNull() ? next : globalPoint(parent, next.x, next.y, 'mapFromGlobal');
        const r = Memory.alloc(16);
        r.writeS32(origin.x); r.add(4).writeS32(origin.y); r.add(8).writeS32(origin.x + next.width - 1); r.add(12).writeS32(origin.y + next.height - 1);
        q.call('setGeometry', 'void', ['pointer', 'pointer'])(widget, r);
        return { id, action, bounds: rectOf(widget, false) };
      }
    });
  }

  return { name: 'qt', detect, tree, find, style, act, styleSheet, version: () => load().version };
})
