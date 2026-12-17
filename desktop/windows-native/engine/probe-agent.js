// The engine's own script inside the target (Frida 17 JavaScript), loaded once per session by
// frida-host.mjs before any change. It reports what the process is (pid, executable, start time,
// architecture, modules), says when the app has its first window, and tells the engine how the
// process ends: a normal exit is announced as { type: 'exit', code }; a crash or a kill from
// outside ends the session with no such message (injection.mjs's crash-loop guard reads both).
'use strict';
const windows = Process.platform === 'windows';
const exportOf = (module, name) => { try { return Process.getModuleByName(module).findExportByName(name); } catch { return null; } };
const fn = (module, name, ret, args) => { const address = exportOf(module, name); return address ? new NativeFunction(address, ret, args) : null; };

// Process creation time, ms since 1970 (Windows: GetProcessTimes; elsewhere null).
function startedAt() {
  if (!windows) return null;
  const times = fn('kernel32.dll', 'GetProcessTimes', 'int', ['pointer', 'pointer', 'pointer', 'pointer', 'pointer']);
  const self = fn('kernel32.dll', 'GetCurrentProcess', 'pointer', []);
  if (!times || !self) return null;
  const buffer = Memory.alloc(32);
  if (!times(self(), buffer, buffer.add(8), buffer.add(16), buffer.add(24))) return null;
  const filetime = buffer.readU64().toNumber();
  return Math.round((filetime - 116444736000000000) / 10000);
}

// Whether the process shows a window yet: a visible, unowned top-level one of its own, or (a UWP app)
// a visible ApplicationFrameHost frame holding one of its windows.
const enumWindows = windows && fn('user32.dll', 'EnumWindows', 'int', ['pointer', 'pointer']);
const enumChildren = windows && fn('user32.dll', 'EnumChildWindows', 'int', ['pointer', 'pointer', 'pointer']);
const windowPid = windows && fn('user32.dll', 'GetWindowThreadProcessId', 'uint32', ['pointer', 'pointer']);
const visible = windows && fn('user32.dll', 'IsWindowVisible', 'int', ['pointer']);
const owner = windows && fn('user32.dll', 'GetWindow', 'pointer', ['pointer', 'uint32']);
const className = windows && fn('user32.dll', 'GetClassNameW', 'int', ['pointer', 'pointer', 'int']);
function hasWindow() {
  if (!enumWindows || !windowPid || !visible || !owner) return true;
  const out = Memory.alloc(4), name = Memory.alloc(128);
  const ours = hwnd => { windowPid(hwnd, out); return out.readU32() === Process.id; };
  let found = false, held = false;
  const child = new NativeCallback(hwnd => { if (ours(hwnd)) { held = true; return 0; } return 1; }, 'int', ['pointer', 'pointer']);
  const callback = new NativeCallback(hwnd => {
    if (!visible(hwnd)) return 1;
    if (ours(hwnd)) { if (owner(hwnd, 4).isNull()) { found = true; return 0; } return 1; }
    if (className && enumChildren && className(hwnd, name, 64) && name.readUtf16String() === 'ApplicationFrameWindow') {
      held = false; enumChildren(hwnd, child, NULL);
      if (held) { found = true; return 0; }
    }
    return 1;
  }, 'int', ['pointer', 'pointer']);
  enumWindows(callback, NULL);
  return found;
}

// A normal exit goes through RtlExitUserProcess (ExitProcess) on Windows and exit() elsewhere. The
// short sleep lets Frida's own thread deliver the message before the process is gone.
const exits = windows ? [exportOf('ntdll.dll', 'RtlExitUserProcess')] : [Module.findGlobalExportByName('exit'), Module.findGlobalExportByName('_exit')];
for (const address of exits.filter(Boolean)) {
  Interceptor.attach(address, { onEnter(args) { send({ type: 'exit', code: args[0].toUInt32() }); Thread.sleep(0.15); } });
}

rpc.exports = {
  status() {
    return { pid: Process.id, runtime: 'native', inProcess: true, architecture: Process.arch, platform: Process.platform, executable: Process.mainModule.path, startedAt: startedAt() };
  },
  modules() { return Process.enumerateModules().map(m => ({ name: m.name, size: m.size, path: m.path })); },
  inspect(name) { return Process.getModuleByName(name).enumerateExports().slice(0, 500).map(s => ({ name: s.name, type: s.type, address: s.address.toString() })); },
  ready() { return hasWindow(); },
};
