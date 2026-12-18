// The window in front, for the floating bee (desktop/host/windows.mjs, watchForeground). Compiled by
// windows-foreground.ps1 with Add-Type (Windows PowerShell 5.1: C# 5, so no $"", ?. or out var).
// A long-lived helper: it prints one JSON line (ASCII, every other character \u-escaped) whenever
// what it reports changes, and exits when its stdin closes (BeeDazzle quit). It only reads: no
// window is moved, raised, restored or sent input, and no other process is opened for more than
// PROCESS_QUERY_LIMITED_INFORMATION and its token for TOKEN_QUERY.
//
// Events: SetWinEventHook out of context for the foreground, minimize/restore, move/size, desktop
// switches and cloaking (every process), and for location, title, show/hide and destroy (only the
// process that owns the reported window, hooked again when it changes). A 250 ms timer checks again
// in case an event was missed. With BEEDAZZLE_FOREGROUND_MOVES=0 (the floating bee, which only needs which
// app is in front) location and title events aren't hooked, and a line that differs from the last only in
// place, size or title isn't written. Coordinates are physical pixels: this thread is per-monitor DPI
// aware (v2), and DWM's extended frame bounds (the visible frame, without the invisible resize border
// and shadow) are physical anyway.
//
// Lines:
//   {"type":"ready","pid":…,"integrity":…,"elevated":…,"user":"S-1-5-…","session":…}
//   {"type":"window","focus":"<hwnd>","hwnd":"<hwnd>","class":…,"title":…,"pid":…,"windowPid":…,"frame":…,
//    "exe":…,"started":…,"parent":…,"parentExe":…,"integrity":…,"elevated":…,"user":…,"session":…,
//    "x":…,"y":…,"width":…,"height":…,"monitor":{x,y,width,height},"work":{…},"dpi":…,
//    "visible":…,"minimized":…,"maximized":…,"fullscreen":…,"cloaked":…,"moving":…}
//   {"type":"none","reason":"secure"|"none"}      no window, or another desktop has the input (UAC,
//                                                 the lock screen's sign-in, Ctrl+Alt+Del)
//   {"type":"error","message":…}
// stdin: "check" asks for a line now even if nothing changed (tests); end of input quits.
using System; using System.Collections.Generic; using System.IO; using System.Runtime.InteropServices; using System.Text; using System.Text.RegularExpressions; using System.Threading;

public static class BeeDazzleForeground {
  public delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
  public delegate void TimerProc(IntPtr hwnd, uint msg, IntPtr id, uint time);
  delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
  [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr Hwnd; public uint Message; public IntPtr WParam, LParam; public uint Time; public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct BasicInfo { public IntPtr Reserved1, PebBase, Reserved2a, Reserved2b, UniqueProcessId, InheritedFromUniqueProcessId; }

  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEventProc proc, uint pid, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr hwnd, IntPtr id, uint ms, TimerProc proc);
  [DllImport("user32.dll")] static extern int GetMessageW(out Msg msg, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref Msg msg);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Msg msg);
  [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint thread, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr obj, int index, StringBuilder info, int size, out int needed);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(uint pid, out uint session);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int cls, ref BasicInfo info, int size, out int length);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int size, out int needed);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr text);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr mem);

  const uint WM_QUIT = 0x0012, WM_APP = 0x8000;
  const uint EVENT_SYSTEM_FOREGROUND = 0x0003, EVENT_SYSTEM_MOVESIZESTART = 0x000A, EVENT_SYSTEM_MOVESIZEEND = 0x000B,
    EVENT_SYSTEM_MINIMIZESTART = 0x0016, EVENT_SYSTEM_MINIMIZEEND = 0x0017, EVENT_SYSTEM_DESKTOPSWITCH = 0x0020,
    EVENT_OBJECT_DESTROY = 0x8001, EVENT_OBJECT_HIDE = 0x8003, EVENT_OBJECT_LOCATIONCHANGE = 0x800B, EVENT_OBJECT_NAMECHANGE = 0x800C,
    EVENT_OBJECT_CLOAKED = 0x8017, EVENT_OBJECT_UNCLOAKED = 0x8018;
  const uint OUTOFCONTEXT_SKIPOWN = 0x0002;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 0x0008;
  const int TOKEN_USER = 1, TOKEN_ELEVATION = 20, TOKEN_INTEGRITY = 25;
  const int WS_CAPTION = 0x00C00000;

  static StreamWriter output;
  static uint mainThread;
  static readonly List<WinEventProc> keep = new List<WinEventProc>();
  static WinEventProc onEvent;
  static TimerProc onTimer;
  static IntPtr[] processHooks = new IntPtr[0];
  static uint hookedPid;
  static IntPtr current = IntPtr.Zero, currentFocus = IntPtr.Zero, moving = IntPtr.Zero;
  static string last = null;
  // BEEDAZZLE_FOREGROUND_MOVES=0: moves, resizes and title changes are left out.
  static readonly bool moves = Environment.GetEnvironmentVariable("BEEDAZZLE_FOREGROUND_MOVES") != "0";
  static readonly Regex place = new Regex(@"""(?:x|y|width|height|moving|title)"":(?:""(?:[^""\\]|\\.)*""|[^,}]*),?");
  static readonly Dictionary<string, Proc> processes = new Dictionary<string, Proc>();

  class Proc { public string Exe = ""; public long Started; public uint Parent; public string ParentExe = ""; public int Integrity = -1; public string Elevated = "null"; public string User = ""; public uint Session; }

  public static void Run() {
    output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    output.AutoFlush = true;
    // Physical pixels on every monitor: per-monitor v2 for this thread, which runs every call below.
    if (SafeAware(new IntPtr(-4)) == IntPtr.Zero && SafeAware(new IntPtr(-3)) == IntPtr.Zero) { try { SetProcessDPIAware(); } catch (EntryPointNotFoundException) {} }
    mainThread = GetCurrentThreadId();
    onEvent = new WinEventProc(OnEvent); onTimer = new TimerProc(OnTimer);
    keep.Add(onEvent);
    foreach (var range in new uint[][] { new uint[] { EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND }, new uint[] { EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND },
      new uint[] { EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND }, new uint[] { EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_DESKTOPSWITCH }, new uint[] { EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED } }) {
      if (SetWinEventHook(range[0], range[1], IntPtr.Zero, onEvent, 0, 0, OUTOFCONTEXT_SKIPOWN) == IntPtr.Zero) Write("{\"type\":\"error\",\"message\":\"SetWinEventHook failed\"}");
    }
    SetTimer(IntPtr.Zero, IntPtr.Zero, 250, onTimer);
    var self = ReadProcess(GetCurrentProcess(), (uint)System.Diagnostics.Process.GetCurrentProcess().Id);
    Write("{\"type\":\"ready\",\"pid\":" + System.Diagnostics.Process.GetCurrentProcess().Id + ",\"integrity\":" + self.Integrity + ",\"elevated\":" + self.Elevated + ",\"user\":" + Json(self.User) + ",\"session\":" + self.Session + "}");
    var reader = new Thread(ReadInput); reader.IsBackground = true; reader.Start();
    Check(false);
    Msg msg;
    while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.Hwnd == IntPtr.Zero && msg.Message == WM_APP) { Check(true); continue; }
      TranslateMessage(ref msg); DispatchMessageW(ref msg);
    }
  }
  static IntPtr SafeAware(IntPtr context) { try { return SetThreadDpiAwarenessContext(context); } catch (EntryPointNotFoundException) { return IntPtr.Zero; } }

  // stdin: "check" for a line now; the end of input (BeeDazzle quit or closed the pipe) ends the helper.
  static void ReadInput() {
    try {
      var input = new StreamReader(Console.OpenStandardInput());
      string line;
      while ((line = input.ReadLine()) != null) if (line.Trim() == "check") PostThreadMessageW(mainThread, WM_APP, IntPtr.Zero, IntPtr.Zero);
    } catch {}
    PostThreadMessageW(mainThread, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
    Thread.Sleep(2000);
    Environment.Exit(0);
  }

  static void Write(string line) { try { output.WriteLine(line); } catch { Environment.Exit(0); } }

  static void OnTimer(IntPtr hwnd, uint msg, IntPtr id, uint time) { Check(false); }
  static void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time) {
    if (ev == EVENT_SYSTEM_MOVESIZESTART) moving = hwnd;
    else if (ev == EVENT_SYSTEM_MOVESIZEEND && moving == hwnd) moving = IntPtr.Zero;
    // Object events only for the reported window itself (not its children, the caret or the cursor).
    if (ev >= 0x8000 && (idObject != 0 || idChild != 0 || (hwnd != current && hwnd != currentFocus))) return;
    Check(false);
  }

  // The line for what is in front now; written when it differs from the last one (or when asked).
  static void Check(bool always) {
    string line;
    try { line = Describe(); } catch (Exception e) { line = "{\"type\":\"error\",\"message\":" + Json(e.Message) + "}"; }
    var key = moves ? line : place.Replace(line, "");
    if (!always && key == last) return;
    last = key;
    Write(line);
  }

  static string Describe() {
    // The input is on another desktop: UAC's secure desktop, the lock screen's sign-in, Ctrl+Alt+Del,
    // or the session is not the active one. OpenInputDesktop fails there (access denied).
    var desk = OpenInputDesktop(0, false, 0x0001);
    if (desk == IntPtr.Zero) { Track(IntPtr.Zero, IntPtr.Zero); return "{\"type\":\"none\",\"reason\":\"secure\"}"; }
    var dn = new StringBuilder(64); int needed;
    GetUserObjectInformationW(desk, 2, dn, 128, out needed);
    CloseDesktop(desk);
    if (!string.Equals(dn.ToString(), "Default", StringComparison.OrdinalIgnoreCase)) { Track(IntPtr.Zero, IntPtr.Zero); return "{\"type\":\"none\",\"reason\":\"secure\"}"; }

    var focus = GetForegroundWindow();
    if (focus == IntPtr.Zero || !IsWindow(focus)) { Track(IntPtr.Zero, IntPtr.Zero); return "{\"type\":\"none\",\"reason\":\"none\"}"; }
    var root = GetAncestor(focus, 2); if (root != IntPtr.Zero) focus = root;
    uint focusPid; GetWindowThreadProcessId(focus, out focusPid);
    // A dialog: the window it belongs to (its visible owner in the same process) is the app's window.
    var hwnd = focus;
    for (int i = 0; i < 8; i++) {
      var owner = GetWindow(hwnd, 4); uint ownerPid;
      if (owner == IntPtr.Zero || !IsWindowVisible(owner)) break;
      GetWindowThreadProcessId(owner, out ownerPid);
      Rect or; GetWindowRect(owner, out or);
      if (ownerPid != focusPid || or.Right - or.Left < 2 || or.Bottom - or.Top < 2) break;
      hwnd = owner;
    }
    uint windowPid; GetWindowThreadProcessId(hwnd, out windowPid);
    Track(hwnd, focus, windowPid);
    var cls = new StringBuilder(256); GetClassNameW(hwnd, cls, 255);
    var title = new StringBuilder(512); InternalGetWindowText(hwnd, title, 511);
    // A UWP app's window is ApplicationFrameHost's frame holding the app's CoreWindow: the app is the
    // CoreWindow's process. Until the CoreWindow is inside (starting, suspended), it is the frame's.
    uint pid = windowPid; bool frame = false;
    if (cls.ToString() == "ApplicationFrameWindow") {
      uint inner = 0;
      EnumChildWindows(hwnd, (child, data) => { uint owner; GetWindowThreadProcessId(child, out owner); if (owner != windowPid) { inner = owner; return false; } return true; }, IntPtr.Zero);
      if (inner != 0) { pid = inner; frame = true; }
    }
    var proc = Info(pid);
    Rect r;
    if (DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(Rect))) != 0 || r.Right <= r.Left) GetWindowRect(hwnd, out r);
    var mon = MonitorFromWindow(hwnd, 2);
    var mi = new MonitorInfo(); mi.Size = Marshal.SizeOf(typeof(MonitorInfo));
    GetMonitorInfoW(mon, ref mi);
    uint dpi = 96, dy;
    try { if (GetDpiForMonitor(mon, 0, out dpi, out dy) != 0) dpi = 96; } catch (DllNotFoundException) {} catch (EntryPointNotFoundException) {}
    int cloaked = 0; DwmGetWindowAttribute(hwnd, 14, out cloaked, 4);
    bool minimized = IsIconic(hwnd), maximized = IsZoomed(hwnd), caption = (GetWindowLong(hwnd, -16) & WS_CAPTION) == WS_CAPTION;
    // Full screen: covers its whole monitor and is not just a maximized window with a title bar (with
    // an auto-hidden taskbar the work area is the whole monitor).
    bool fullscreen = !minimized && r.Left <= mi.Monitor.Left && r.Top <= mi.Monitor.Top && r.Right >= mi.Monitor.Right && r.Bottom >= mi.Monitor.Bottom && !(maximized && caption);
    var s = new StringBuilder(640);
    s.Append("{\"type\":\"window\",\"focus\":\"").Append(focus.ToInt64()).Append("\",\"hwnd\":\"").Append(hwnd.ToInt64()).Append("\",\"class\":").Append(Json(cls.ToString()))
      .Append(",\"title\":").Append(Json(title.ToString())).Append(",\"pid\":").Append(pid).Append(",\"windowPid\":").Append(windowPid).Append(",\"frame\":").Append(frame ? "true" : "false")
      .Append(",\"exe\":").Append(Json(proc.Exe)).Append(",\"started\":").Append(proc.Started).Append(",\"parent\":").Append(proc.Parent).Append(",\"parentExe\":").Append(Json(proc.ParentExe))
      .Append(",\"integrity\":").Append(proc.Integrity).Append(",\"elevated\":").Append(proc.Elevated).Append(",\"user\":").Append(Json(proc.User)).Append(",\"session\":").Append(proc.Session)
      .Append(",\"x\":").Append(r.Left).Append(",\"y\":").Append(r.Top).Append(",\"width\":").Append(r.Right - r.Left).Append(",\"height\":").Append(r.Bottom - r.Top)
      .Append(",\"monitor\":").Append(Box(mi.Monitor)).Append(",\"work\":").Append(Box(mi.Work)).Append(",\"dpi\":").Append(dpi)
      .Append(",\"visible\":").Append(IsWindowVisible(hwnd) ? "true" : "false").Append(",\"minimized\":").Append(minimized ? "true" : "false").Append(",\"maximized\":").Append(maximized ? "true" : "false")
      .Append(",\"fullscreen\":").Append(fullscreen ? "true" : "false").Append(",\"cloaked\":").Append(cloaked != 0 ? "true" : "false").Append(",\"moving\":").Append(moving != IntPtr.Zero && moving == hwnd ? "true" : "false").Append("}");
    return s.ToString();
  }
  static string Box(Rect r) { return "{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"width\":" + (r.Right - r.Left) + ",\"height\":" + (r.Bottom - r.Top) + "}"; }

  // Location, title, hide and destroy events come only from the process that owns the reported window.
  static void Track(IntPtr hwnd, IntPtr focus, uint pid = 0) {
    current = hwnd; currentFocus = focus;
    if (pid == hookedPid) return;
    foreach (var h in processHooks) UnhookWinEvent(h);
    processHooks = new IntPtr[0]; hookedPid = pid;
    if (pid == 0) return;
    processHooks = moves ? new IntPtr[] {
      SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, IntPtr.Zero, onEvent, pid, 0, OUTOFCONTEXT_SKIPOWN),
      SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE, IntPtr.Zero, onEvent, pid, 0, OUTOFCONTEXT_SKIPOWN),
    } : new IntPtr[] { SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, IntPtr.Zero, onEvent, pid, 0, OUTOFCONTEXT_SKIPOWN) };
  }

  // A process: program file, start time, parent, and its token's integrity level, elevation, account
  // and session. Kept by pid and start time (a pid can be reused). A token BeeDazzle may not read
  // (a process above it, another account's) leaves integrity -1 and elevated null.
  static Proc Info(uint pid) {
    var h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h == IntPtr.Zero) { var none = new Proc(); uint ses; if (ProcessIdToSessionId(pid, out ses)) none.Session = ses; return none; }
    try {
      long created, x1, x2, x3; GetProcessTimes(h, out created, out x1, out x2, out x3);
      string key = pid + "|" + created;
      Proc found;
      if (processes.TryGetValue(key, out found)) return found;
      if (processes.Count > 256) processes.Clear();
      found = ReadProcess(h, pid);
      found.Started = created > 0 ? (created - 116444736000000000L) / 10000 : 0;
      var bi = new BasicInfo(); int len;
      if (NtQueryInformationProcess(h, 0, ref bi, Marshal.SizeOf(typeof(BasicInfo)), out len) == 0) {
        uint parent = (uint)bi.InheritedFromUniqueProcessId.ToInt64();
        var ph = parent != 0 ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, parent) : IntPtr.Zero;
        if (ph != IntPtr.Zero) {
          long pc; GetProcessTimes(ph, out pc, out x1, out x2, out x3);
          // Only a parent that started before it: the parent's pid may since belong to another process.
          if (pc != 0 && pc <= created) { found.Parent = parent; found.ParentExe = Image(ph); }
          CloseHandle(ph);
        }
      }
      processes[key] = found;
      return found;
    } finally { CloseHandle(h); }
  }
  static string Image(IntPtr h) { var name = new StringBuilder(1024); int size = name.Capacity; return QueryFullProcessImageNameW(h, 0, name, ref size) ? name.ToString() : ""; }
  static Proc ReadProcess(IntPtr h, uint pid) {
    var p = new Proc(); p.Exe = Image(h);
    uint ses; if (ProcessIdToSessionId(pid, out ses)) p.Session = ses;
    IntPtr token;
    if (!OpenProcessToken(h, TOKEN_QUERY, out token)) return p;
    try {
      var level = TokenInfo(token, TOKEN_INTEGRITY);
      if (level != IntPtr.Zero) {
        var sid = Marshal.ReadIntPtr(level);
        int count = Marshal.ReadByte(GetSidSubAuthorityCount(sid));
        if (count > 0) p.Integrity = Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(count - 1)));
        Marshal.FreeHGlobal(level);
      }
      var elevation = TokenInfo(token, TOKEN_ELEVATION);
      if (elevation != IntPtr.Zero) { p.Elevated = Marshal.ReadInt32(elevation) != 0 ? "true" : "false"; Marshal.FreeHGlobal(elevation); }
      var user = TokenInfo(token, TOKEN_USER);
      if (user != IntPtr.Zero) {
        IntPtr text;
        if (ConvertSidToStringSidW(Marshal.ReadIntPtr(user), out text)) { p.User = Marshal.PtrToStringUni(text); LocalFree(text); }
        Marshal.FreeHGlobal(user);
      }
    } finally { CloseHandle(token); }
    return p;
  }
  static IntPtr TokenInfo(IntPtr token, int cls) {
    int size;
    GetTokenInformation(token, cls, IntPtr.Zero, 0, out size);
    if (size <= 0) return IntPtr.Zero;
    var buffer = Marshal.AllocHGlobal(size);
    if (GetTokenInformation(token, cls, buffer, size, out size)) return buffer;
    Marshal.FreeHGlobal(buffer); return IntPtr.Zero;
  }

  // A JSON string, ASCII only: whatever code page the pipe has, the line arrives intact.
  public static string Json(string value) {
    var s = new StringBuilder(value.Length + 2); s.Append('"');
    foreach (char c in value) {
      if (c == '"') s.Append("\\\""); else if (c == '\\') s.Append("\\\\");
      else if (c < 0x20 || c > 0x7e) s.Append("\\u").Append(((int)c).ToString("x4"));
      else s.Append(c);
    }
    return s.Append('"').ToString();
  }
}
