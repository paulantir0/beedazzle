// Shared by every in-process kit (Frida 17 JavaScript, runs inside the app). index.mjs wraps this
// file as `const lib = (THIS)(ctx, env);`. It holds: Windows API calls, colours, selectors, change
// handles, running code on the thread that owns a window, and window procedures that stay safe
// after the script is gone.
(function (ctx, env) {
  'use strict';
  const P = Process.pointerSize;
  const x86 = Process.arch === 'ia32';
  const abi = x86 ? 'stdcall' : 'default';
  const NULL = ptr(0);

  // ---- Windows API ------------------------------------------------------------------------------
  // [return, [arguments]] per export. WPARAM/LPARAM/LRESULT are pointer-sized, so 'pointer'.
  const p = 'pointer', u = 'uint32', i = 'int';
  const SIGNATURES = {
    'user32.dll': {
      EnumWindows: [i, [p, p]], EnumChildWindows: [i, [p, p, p]], GetWindowThreadProcessId: [u, [p, p]],
      GetClassNameW: [i, [p, p, i]], InternalGetWindowText: [i, [p, p, i]], GetWindowTextW: [i, [p, p, i]],
      SetWindowTextW: [i, [p, p]], SendMessageW: [p, [p, u, p, p]], PostMessageW: [i, [p, u, p, p]],
      SendMessageTimeoutW: [p, [p, u, p, p, u, u, p]], GetWindowRect: [i, [p, p]], GetClientRect: [i, [p, p]],
      IsWindow: [i, [p]], IsWindowVisible: [i, [p]], IsWindowEnabled: [i, [p]], EnableWindow: [i, [p, i]],
      GetAncestor: [p, [p, u]], GetDlgCtrlID: [i, [p]], SetWindowsHookExW: [p, [i, p, p, u]],
      UnhookWindowsHookEx: [i, [p]], CallNextHookEx: [p, [p, i, p, p]], RegisterWindowMessageW: [u, [p]],
      ShowWindow: [i, [p, i]], SetWindowPos: [i, [p, p, i, i, i, i, u]], SetFocus: [p, [p]],
      MapWindowPoints: [i, [p, p, p, u]], FillRect: [i, [p, p, p]], InvalidateRect: [i, [p, p, i]],
      RedrawWindow: [i, [p, p, p, u]], GetSysColor: [u, [i]], GetSysColorBrush: [p, [i]],
      GetDpiForWindow: [u, [p]], SetThreadDpiAwarenessContext: [p, [p]], GetWindowLongW: [i, [p, i]],
      GetParent: [p, [p]], FindWindowExW: [p, [p, p, p, p]],
    },
    'gdi32.dll': {
      CreateSolidBrush: [p, [u]], DeleteObject: [i, [p]], SetTextColor: [u, [p, u]], SetBkColor: [u, [p, u]],
      SetBkMode: [i, [p, i]], CreateFontIndirectW: [p, [p]], GetObjectW: [i, [p, i, p]], GetStockObject: [p, [i]],
    },
    'comctl32.dll': {
      SetWindowSubclass: [i, [p, p, p, p]], RemoveWindowSubclass: [i, [p, p, p]], DefSubclassProc: [p, [p, u, p, p]],
    },
    'uxtheme.dll': { SetWindowTheme: [i, [p, p, p]] },
    'dwmapi.dll': { DwmSetWindowAttribute: [i, [p, u, p, u]], DwmGetWindowAttribute: [i, [p, u, p, u]] },
    'kernel32.dll': {
      VirtualAlloc: [p, [p, p, u, u]], VirtualProtect: [i, [p, p, u, p]], VirtualFree: [i, [p, p, u]],
      FlushInstructionCache: [i, [p, p, p]], GetCurrentProcess: [p, []], GetProcAddress: [p, [p, p]],
      GetModuleHandleW: [p, [p]], LoadLibraryW: [p, [p]], GetLastError: [u, []],
    },
    'ntdll.dll': { RtlGetVersion: [i, [p]] },
  };
  const loaded = {};
  function module(name) {
    if (loaded[name]) return loaded[name];
    let m = Process.findModuleByName(name);
    // comctl32: SetWindowSubclass lives in version 6; prefer the copy the app already uses.
    if (name === 'comctl32.dll') m = Process.enumerateModules().filter(x => x.name.toLowerCase() === 'comctl32.dll').sort((a, b) => v6(b) - v6(a))[0] || m;
    return loaded[name] = m || Module.load(name);
  }
  function v6(m) { return /common-controls[^\\]*_6\.0\./i.test(m.path) ? 1 : 0; }
  const functions = {};
  function fn(dll, name) {
    const key = dll + '!' + name;
    if (functions[key]) return functions[key];
    const [ret, args] = SIGNATURES[dll][name];
    return functions[key] = new NativeFunction(module(dll).getExportByName(name), ret, args, { abi });
  }
  function has(dll, name) { try { fn(dll, name); return true; } catch (e) { return false; } }
  const api = {};
  for (const dll of Object.keys(SIGNATURES)) {
    const table = api[dll.replace(/\.dll$/, '')] = {};
    for (const name of Object.keys(SIGNATURES[dll])) Object.defineProperty(table, name, { enumerable: true, get: () => fn(dll, name) });
  }
  const { user32, gdi32, kernel32 } = api;

  function wide(text) { return Memory.allocUtf16String(String(text)); }
  function lresult(value) { return value.toInt32(); }
  // A pointer's bytes, lowest first (for code we write ourselves).
  function bytesOf(value, size = P) { const slot = Memory.alloc(8); slot.writeU64(uint64(ptr(value.toString()).toString())); return Array.from(new Uint8Array(slot.readByteArray(size))); }
  let build = 0;
  function windowsBuild() {
    if (build) return build;
    const info = Memory.alloc(284); info.writeU32(284);
    if (api.ntdll.RtlGetVersion(info) === 0) build = info.add(12).readU32();
    return build;
  }
  // An export by ordinal (uxtheme's dark mode functions have no names).
  function ordinal(dll, number, ret, args) {
    const handle = kernel32.GetModuleHandleW(wide(dll)).isNull() ? kernel32.LoadLibraryW(wide(dll)) : kernel32.GetModuleHandleW(wide(dll));
    const address = kernel32.GetProcAddress(handle, ptr(number));
    return address.isNull() ? null : new NativeFunction(address, ret, args, { abi });
  }

  // ---- windows ----------------------------------------------------------------------------------
  const buffer = Memory.alloc(1024);
  function className(hwnd) { const n = user32.GetClassNameW(hwnd, buffer, 256); return n > 0 ? buffer.readUtf16String(n) : ''; }
  // The window's own title or caption, read without sending it a message.
  function storedText(hwnd) { const n = user32.InternalGetWindowText(hwnd, buffer, 512); return n > 0 ? buffer.readUtf16String(n) : ''; }
  function threadOf(hwnd) { return user32.GetWindowThreadProcessId(hwnd, NULL); }
  function ownProcess(hwnd) {
    const pid = Memory.alloc(4);
    return user32.IsWindow(hwnd) !== 0 && user32.GetWindowThreadProcessId(hwnd, pid) !== 0 && pid.readU32() === Process.id;
  }
  function rect(hwnd) {
    const r = Memory.alloc(16);
    if (!user32.GetWindowRect(hwnd, r)) return null;
    const left = r.readS32(), top = r.add(4).readS32();
    return { x: left, y: top, width: r.add(8).readS32() - left, height: r.add(12).readS32() - top };
  }
  // Visible top-level windows of this process, in Z order. Windows of input methods are left out.
  function topWindows({ all = false } = {}) {
    const found = [];
    const pid = Memory.alloc(4);
    const callback = new NativeCallback((hwnd) => {
      if (user32.GetWindowThreadProcessId(hwnd, pid) && pid.readU32() === Process.id && (all || user32.IsWindowVisible(hwnd))) {
        const type = className(hwnd);
        if (all || !/^(IME|MSCTFIME UI|tooltips_class32|Default IME)$/.test(type)) found.push(hwnd);
      }
      return 1;
    }, 'int', ['pointer', 'pointer'], abi);
    user32.EnumWindows(callback, NULL);
    return found;
  }
  // Every descendant of a window, parents before their children.
  function descendants(hwnd) {
    const found = [];
    const callback = new NativeCallback((child) => { found.push(child); return 1; }, 'int', ['pointer', 'pointer'], abi);
    user32.EnumChildWindows(hwnd, callback, NULL);
    return found;
  }
  // Screen pixels on any monitor, whatever DPI mode the app runs in, like UI Automation.
  function physicalPixels(work) {
    let previous = NULL;
    try { previous = user32.SetThreadDpiAwarenessContext(ptr(x86 ? '0xfffffffc' : '0xfffffffffffffffc')); } catch (e) {} // PER_MONITOR_AWARE_V2
    try { return work(); } finally { if (!previous.isNull()) user32.SetThreadDpiAwarenessContext(previous); }
  }

  // ---- the app's UI thread ----------------------------------------------------------------------
  // Runs work() on the thread that owns hwnd and returns its result. A thread hook that only exists
  // for this call sees our registered message before the window does; the window itself is not
  // changed. Calls from that thread run directly.
  let runMessage = 0;
  const jobs = new Map();
  let runHook = null;
  function onThread(hwnd, work, timeout = 5000) {
    hwnd = ptr(hwnd);
    const thread = threadOf(hwnd);
    if (!thread) throw new Error('That window is gone.');
    if (thread === Process.getCurrentThreadId()) return work();
    runMessage ||= user32.RegisterWindowMessageW(wide('BeeDazzleKitRun'));
    runHook ||= new NativeCallback((code, wParam, lParam) => {
      if (code >= 0 && lParam.add(2 * P).readU32() === runMessage) {
        const job = jobs.get(lParam.add(P).readPointer().toString());
        if (job && job.state === 0 && lParam.add(3 * P).readPointer().equals(job.hwnd)) {
          job.state = 1;
          try { job.result = job.work(); } catch (e) { job.error = e; }
          job.state = 2;
        }
      }
      return user32.CallNextHookEx(NULL, code, wParam, lParam);
    }, 'pointer', ['int', 'pointer', 'pointer'], abi);
    const cookie = ptr(Math.floor(Math.random() * 0x7fffffff) + 1);
    const job = { hwnd, work, state: 0 };
    jobs.set(cookie.toString(), job);
    const hook = user32.SetWindowsHookExW(4 /* WH_CALLWNDPROC */, runHook, NULL, thread);
    if (hook.isNull()) { jobs.delete(cookie.toString()); throw new Error('Could not reach the app’s UI thread.'); }
    try { user32.SendMessageTimeoutW(hwnd, runMessage, cookie, NULL, 2 /* SMTO_ABORTIFHUNG */, timeout, Memory.alloc(P)); }
    finally { user32.UnhookWindowsHookEx(hook); jobs.delete(cookie.toString()); }
    if (job.state === 0) throw new Error('The app’s window did not respond in time; it may be busy or showing a dialog.');
    if (job.state === 1) throw new Error('The change is still running on the app’s UI thread (a dialog may be open).');
    if (job.error) throw job.error;
    return job.result;
  }

  // A window owned by a thread: one of its top-level windows, a message-only window, or a child of
  // another process's window (a UWP app's CoreWindow sits inside ApplicationFrameHost's frame).
  // With wanted (a window class), only a window of that class.
  function threadWindow(thread, wanted) {
    const fits = (hwnd) => threadOf(hwnd) === thread && (!wanted || className(hwnd) === wanted);
    for (const hwnd of topWindows({ all: true })) if (fits(hwnd)) return hwnd;
    const messageOnly = ptr(x86 ? '0xfffffffd' : '0xfffffffffffffffd'); // HWND_MESSAGE
    let hwnd = NULL;
    for (let n = 0; n < 10000; n++) {
      hwnd = user32.FindWindowExW(messageOnly, hwnd, NULL, NULL);
      if (hwnd.isNull()) break;
      if (fits(hwnd)) return hwnd;
    }
    let found = null;
    const callback = new NativeCallback((top) => {
      for (const child of descendants(top)) if (fits(child)) { found = child; return 0; }
      return 1;
    }, 'int', ['pointer', 'pointer'], abi);
    user32.EnumWindows(callback, NULL);
    return found;
  }
  // onThread for a thread id (for frameworks that report the thread of each element).
  function onThreadId(thread, work, timeout) {
    if (thread === Process.getCurrentThreadId()) return work();
    const hwnd = threadWindow(thread);
    if (!hwnd) throw new Error('Could not reach that UI thread: it owns no window.');
    return onThread(hwnd, work, timeout);
  }

  // ---- window procedures that outlive the script --------------------------------------------------
  // A SUBCLASSPROC whose code we allocate ourselves and never let Frida free. While enabled, the
  // listed messages go to the JavaScript callback; everything else (and everything, once disabled)
  // jumps straight to DefSubclassProc, so a window still subclassed after the script is gone keeps
  // working. ranges: [[low, high], ...] message numbers, inclusive.
  function guardedSubclassProc(callback, ranges) {
    const pass = module('comctl32.dll').getExportByName('DefSubclassProc');
    const base = kernel32.VirtualAlloc(NULL, ptr(0x2000), 0x3000 /* MEM_COMMIT|RESERVE */, 0x04 /* PAGE_READWRITE */);
    if (base.isNull()) throw new Error('Could not allocate a window procedure.');
    const flag = base.add(0x1000);
    flag.writeU32(1);
    const code = assemble(Process.arch, flag, callback, pass, ranges);
    base.writeByteArray(code);
    const old = Memory.alloc(4);
    if (!kernel32.VirtualProtect(base, ptr(0x1000), 0x20 /* PAGE_EXECUTE_READ */, old)) {
      kernel32.VirtualFree(base, NULL, 0x8000);
      throw new Error('This app does not allow new code pages (code integrity guard).');
    }
    kernel32.FlushInstructionCache(kernel32.GetCurrentProcess(), base, ptr(code.length));
    return {
      address: base,
      disable() { flag.writeU32(0); },
      free() { flag.writeU32(0); kernel32.VirtualFree(base, NULL, 0x8000 /* MEM_RELEASE */); },
    };
  }
  function assemble(arch, flag, target, pass, ranges) {
    if (arch === 'arm64') return assembleArm64(flag, target, pass, ranges);
    const P = arch === 'ia32' ? 4 : 8;
    const bytes = [], fixups = [], labels = {};
    const emit = (...b) => bytes.push(...b);
    const imm32 = (v) => emit(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    const address = (v) => emit(...bytesOf(v, P));
    const jump = (opcode, label) => { emit(...opcode); fixups.push([bytes.length, label]); imm32(0); };
    const movAddress = (v) => { if (P === 8) emit(0x48, 0xb8); else emit(0xb8); address(v); }; // mov rax/eax, imm
    movAddress(flag);
    emit(0x80, 0x38, 0x00); // cmp byte [rax], 0
    jump([0x0f, 0x84], 'pass'); // je pass
    if (P === 4) emit(0x8b, 0x44, 0x24, 0x08); // mov eax, [esp+8]  (uMsg)
    ranges.forEach(([low, high], n) => {
      if (P === 8) emit(0x81, 0xfa); else emit(0x3d); imm32(low); // cmp edx/eax, low
      jump([0x0f, 0x82], 'next' + n); // jb next
      if (P === 8) emit(0x81, 0xfa); else emit(0x3d); imm32(high);
      jump([0x0f, 0x86], 'call'); // jbe call
      labels['next' + n] = bytes.length;
    });
    jump([0xe9], 'pass');
    labels.call = bytes.length; movAddress(target); emit(0xff, 0xe0); // jmp rax
    labels.pass = bytes.length;
    if (P === 8) { movAddress(pass); emit(0xff, 0xe0); } // jmp: the caller cleans the stack on x64
    else {
      // stdcall: a SUBCLASSPROC pops 6 arguments, DefSubclassProc only 4, so no tail jump. Push
      // hwnd, msg, wParam, lParam again, call it, and return popping our 24 bytes.
      for (let n = 0; n < 4; n++) emit(0xff, 0x74, 0x24, 0x10); // push dword [esp+16]
      movAddress(pass); emit(0xff, 0xd0);                       // call eax
      emit(0xc2, 0x18, 0x00);                                   // ret 24
    }
    for (const [at, label] of fixups) {
      const rel = labels[label] - (at + 4);
      bytes[at] = rel & 0xff; bytes[at + 1] = (rel >>> 8) & 0xff; bytes[at + 2] = (rel >>> 16) & 0xff; bytes[at + 3] = (rel >>> 24) & 0xff;
    }
    return bytes;
  }
  function assembleArm64(flag, target, pass, ranges) {
    const words = [], fixups = [], labels = {};
    const put = (w, label, kind) => { if (label) fixups.push([words.length, label, kind]); words.push(w >>> 0); };
    put(0x58000010, 'lit_flag', 'ldr');       // ldr x16, lit_flag
    put(0x39400211);                          // ldrb w17, [x16]
    put(0x34000011, 'pass', 'imm19');         // cbz w17, pass
    ranges.forEach(([low, high], n) => {
      put(0x52800011 | (low << 5));           // movz w17, #low
      put(0x6b11003f);                        // cmp w1, w17
      put(0x54000003, 'next' + n, 'imm19');   // b.lo next
      put(0x52800011 | (high << 5));          // movz w17, #high
      put(0x6b11003f);
      put(0x54000009, 'call', 'imm19');       // b.ls call
      labels['next' + n] = words.length;
    });
    put(0x14000000, 'pass', 'imm26');         // b pass
    labels.call = words.length; put(0x58000010, 'lit_target', 'ldr'); put(0xd61f0200); // ldr x16, lit; br x16
    labels.pass = words.length; put(0x58000010, 'lit_pass', 'ldr'); put(0xd61f0200);
    if (words.length % 2) put(0xd503201f);    // nop, so the literals are 8-byte aligned
    const literal = (name, value) => { labels[name] = words.length; const b = bytesOf(value, 8); words.push((b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0, (b[4] | b[5] << 8 | b[6] << 16 | b[7] << 24) >>> 0); };
    literal('lit_flag', flag); literal('lit_target', target); literal('lit_pass', pass);
    for (const [at, label, kind] of fixups) {
      const delta = labels[label] - at;
      if (kind === 'imm26') words[at] = (words[at] | (delta & 0x3ffffff)) >>> 0;
      else words[at] = (words[at] | ((delta & 0x7ffff) << 5)) >>> 0;
    }
    const bytes = [];
    for (const w of words) bytes.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
    return bytes;
  }

  // ---- colours, selectors, handles -------------------------------------------------------------------
  // '#RGB', '#RRGGBB', 'rgb(r, g, b)' or { r, g, b } → { r, g, b, ref } (ref is a Windows COLORREF).
  function color(value) {
    if (value === undefined || value === null || value === false) return null;
    let r, g, b, m;
    if (typeof value === 'object') ({ r, g, b } = value);
    else if ((m = /^#([0-9a-f]{3})$/i.exec(value))) [r, g, b] = [...m[1]].map(c => parseInt(c + c, 16));
    else if ((m = /^#([0-9a-f]{6})$/i.exec(value))) [r, g, b] = [0, 2, 4].map(k => parseInt(m[1].substr(k, 2), 16));
    else if ((m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(value))) [r, g, b] = m.slice(1).map(Number);
    if (![r, g, b].every(c => Number.isInteger(c) && c >= 0 && c <= 255)) throw new Error('Colours are written #RRGGBB, #RGB or rgb(r, g, b); got ' + JSON.stringify(value) + '.');
    const hex = '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
    return { r, g, b, hex, ref: (r | (g << 8) | (b << 16)) >>> 0 };
  }
  // A selector is an id string, a function(node), or { id, type, name, text } where each value is
  // a string (exact) or a RegExp.
  function test(value, want) {
    if (want === undefined || want === null) return true;
    if (want instanceof RegExp) return want.test(value === undefined || value === null ? '' : String(value));
    if (typeof want === 'function') return !!want(value);
    return String(value) === String(want);
  }
  function matches(node, selector) {
    if (selector === undefined || selector === null) return true;
    if (typeof selector === 'string') return node.id === selector;
    if (typeof selector === 'function') return !!selector(node);
    return ['id', 'type', 'name', 'text'].every(key => test(node[key], selector[key]));
  }
  function flatten(nodes, out = []) { for (const n of nodes) { out.push(n); if (n.children) flatten(n.children, out); } return out; }
  // A change that can be undone: remove() runs once; cleanup of the script runs it too.
  function handle(kind, details, undo) {
    let done = false;
    const result = Object.assign({ kind }, details, {
      remove() { if (done) return false; done = true; undo(); return true; },
      toJSON() { return Object.assign({ kind, removed: done }, details); },
    });
    ctx.onCleanup(() => result.remove());
    return result;
  }
  // Runs every undo step even when one fails, newest first, then reports the first failure.
  function undoAll(steps) {
    let failure = null;
    while (steps.length) { const step = steps.pop(); try { step(); } catch (e) { failure = failure || e; } }
    if (failure) throw failure;
  }
  const ACTIONS = { click: 'invoke', 'set-text': 'set-value', set: 'set-value' };
  function action(name) {
    const canonical = ACTIONS[name] || name;
    if (!['invoke', 'toggle', 'set-value', 'focus', 'show', 'hide', 'bounds', 'select'].includes(canonical)) throw new Error('Unknown action ' + JSON.stringify(name) + '. Use invoke, toggle, set-value, focus, show, hide, bounds or select.');
    return canonical;
  }
  function limits(options) {
    const depth = Math.max(0, Math.min(64, options && options.depth !== undefined ? options.depth : 8));
    const limit = Math.max(1, Math.min(5000, options && options.limit !== undefined ? options.limit : 500));
    return { depth, limit };
  }
  function clip(text, n = 500) { return text && text.length > n ? text.slice(0, n) + '…' : (text || ''); }
  function moduleNames(modules) { return (modules || Process.enumerateModules()).map(m => (typeof m === 'string' ? m : m.name).toLowerCase()); }
  // Whether a kit's rule (index.mjs KIT_RULES) matches the loaded modules.
  function detect(kit, modules) { const names = moduleNames(modules); return env.rules[kit].some(rule => names.some(name => rule.test(name))); }

  return {
    P, x86, abi, NULL, env, api, fn, has, module, wide, lresult, windowsBuild, ordinal,
    className, storedText, threadOf, ownProcess, rect, topWindows, descendants, physicalPixels, onThread, onThreadId, threadWindow,
    guardedSubclassProc, assemble, color, matches, flatten, handle, undoAll, action, limits, clip, moduleNames, detect,
  };
})
