// The hands of test/windows-foreground.windows.test.mjs: moves, sizes, minimizes and brings windows to
// the front, clicks, and takes pictures of the whole screen, as a person would. Compiled on the test
// machine with the .NET Framework's own csc.exe. Per-monitor DPI aware: every number is a physical
// pixel. One command per run, JSON out:
//   frame <hwnd>                  { x, y, width, height, dpi, monitor, work, minimized, foreground }
//                                 (DWM's visible frame; the DPI, rectangle and work area of its monitor)
//   main <pid>                    { hwnd, ...frame } of its largest visible window without an owner
//   windows <pid>                 [{ hwnd, cls, title, x, y, width, height, toolwindow, noactivate, topmost, appwindow }] (visible, top-level)
//   foreground                    { hwnd, pid, cls }
//   activate <hwnd>               brings it to the front (restored if minimized)
//   place <hwnd> x y w h          moves and sizes its visible frame to that rectangle
//   minimize <hwnd> | restore <hwnd>
//   desktop | taskbar             the desktop or the taskbar to the front
//   click x y                     a left click there
//   rclick x y                    a right click there
//   point x y                     the pointer moved there, no button
//   drag x1 y1 x2 y2              pressed at x1 y1, moved to x2 y2 in steps, released there
//   screen <png>                  the whole screen (every monitor) as a PNG
//   displays                      [{ name, x, y, width, height, dpi, scale, scales }] every active display: its scale
//                                 in percent and the ones Windows offers for it (Settings > Display > Scale)
//   scale <name> <percent>        sets a display's scale, as the Settings app does (applies at once)
//   mode <name> <width> <height> [save]  sets a display's resolution, until the next restart unless `save`
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Text; using System.Threading;

public static class Driver {
  delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string cls, string title);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);

  static int Main(string[] args) {
    try {
      try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) {}
      string c = args.Length > 0 ? args[0] : "";
      if (c == "frame") { Print(Frame(H(args[1]))); return 0; }
      if (c == "main") { Print(MainWindow(uint.Parse(args[1]))); return 0; }
      if (c == "windows") { Print(Windows(uint.Parse(args[1]))); return 0; }
      if (c == "foreground") { var h = GetForegroundWindow(); uint pid; GetWindowThreadProcessId(h, out pid); Print(Obj("hwnd", h.ToInt64().ToString(), "pid", (long)pid, "cls", Class(h))); return 0; }
      if (c == "activate") { Activate(H(args[1])); Print(Obj("foreground", GetForegroundWindow() == H(args[1]))); return 0; }
      if (c == "place") { Place(H(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5])); Print(Frame(H(args[1]))); return 0; }
      if (c == "minimize") { ShowWindow(H(args[1]), 6); Print(Obj("minimized", IsIconic(H(args[1])))); return 0; }
      if (c == "restore") { ShowWindow(H(args[1]), 9); Activate(H(args[1])); Print(Frame(H(args[1]))); return 0; }
      if (c == "desktop") { Activate(Desktop()); Print(Obj("cls", Class(GetForegroundWindow()))); return 0; }
      if (c == "taskbar") { Activate(FindWindowW("Shell_TrayWnd", null)); Print(Obj("cls", Class(GetForegroundWindow()))); return 0; }
      if (c == "click") { Click(int.Parse(args[1]), int.Parse(args[2])); Print(Obj("clicked", true)); return 0; }
      if (c == "rclick") { SetCursorPos(int.Parse(args[1]), int.Parse(args[2])); Thread.Sleep(50); mouse_event(0x0008, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(30); mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero); Print(Obj("clicked", true)); return 0; }
      if (c == "point") { SetCursorPos(int.Parse(args[1]), int.Parse(args[2])); Thread.Sleep(50); mouse_event(0x0001, 0, 0, 0, UIntPtr.Zero); Print(Obj("pointed", true)); return 0; }
      if (c == "drag") { Drag(int.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4])); Print(Obj("dragged", true)); return 0; }
      if (c == "screen") { Print(Screen(args[1])); return 0; }
      if (c == "displays") { Print(Displays()); return 0; }
      if (c == "scale") { SetScale(args[1], int.Parse(args[2])); Thread.Sleep(1500); Print(Displays()); return 0; }
      if (c == "mode") { SetMode(args[1], int.Parse(args[2]), int.Parse(args[3]), args.Length > 4 && args[4] == "save"); Thread.Sleep(1500); Print(Displays()); return 0; }
      Console.Error.WriteLine("Unknown driver command: " + c);
      return 2;
    } catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + ": " + e.Message); return 1; }
  }

  static IntPtr H(string s) { return new IntPtr(long.Parse(s)); }
  static string Class(IntPtr h) { var sb = new StringBuilder(256); GetClassNameW(h, sb, 255); return sb.ToString(); }
  static string Title(IntPtr h) { var sb = new StringBuilder(512); GetWindowTextW(h, sb, 511); return sb.ToString(); }
  static Rect Visible(IntPtr h) { Rect r; if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(Rect))) != 0 || r.Right <= r.Left) GetWindowRect(h, out r); return r; }
  static Dictionary<string, object> Frame(IntPtr h) {
    var r = Visible(h);
    var mon = MonitorFromWindow(h, 2); var mi = new MonitorInfo(); mi.Size = Marshal.SizeOf(typeof(MonitorInfo)); GetMonitorInfoW(mon, ref mi);
    uint dpi = 96, dy; try { if (GetDpiForMonitor(mon, 0, out dpi, out dy) != 0) dpi = 96; } catch (Exception) { dpi = 96; }
    return Obj("hwnd", h.ToInt64().ToString(), "x", (long)r.Left, "y", (long)r.Top, "width", (long)(r.Right - r.Left), "height", (long)(r.Bottom - r.Top), "dpi", (long)dpi,
      "monitor", Box(mi.Monitor), "work", Box(mi.Work), "minimized", IsIconic(h), "foreground", GetForegroundWindow() == h);
  }
  static Dictionary<string, object> Box(Rect r) { return Obj("x", (long)r.Left, "y", (long)r.Top, "width", (long)(r.Right - r.Left), "height", (long)(r.Bottom - r.Top));
  }
  static List<IntPtr> Top(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, d) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
  static Dictionary<string, object> MainWindow(uint pid) {
    IntPtr best = IntPtr.Zero; long area = -1;
    foreach (var h in Top(pid)) { if (GetWindow(h, 4) != IntPtr.Zero) continue; Rect r; GetWindowRect(h, out r); long a = (long)(r.Right - r.Left) * (r.Bottom - r.Top); if (a > area) { area = a; best = h; } }
    if (best == IntPtr.Zero) throw new Exception("process " + pid + " has no visible window");
    return Frame(best);
  }
  static List<object> Windows(uint pid) {
    var list = new List<object>();
    foreach (var h in Top(pid)) {
      var r = Visible(h); int ex = GetWindowLong(h, -20);
      list.Add(Obj("hwnd", h.ToInt64().ToString(), "cls", Class(h), "title", Title(h), "x", (long)r.Left, "y", (long)r.Top, "width", (long)(r.Right - r.Left), "height", (long)(r.Bottom - r.Top),
        "toolwindow", (ex & 0x80) != 0, "noactivate", (ex & 0x08000000) != 0, "topmost", (ex & 0x8) != 0, "appwindow", (ex & 0x40000) != 0, "minimized", IsIconic(h)));
    }
    return list;
  }
  // Windows lets a program take the foreground only in some cases: right after a key press of its
  // own is one, and sharing the input state with the current foreground thread another.
  static void Activate(IntPtr h) {
    if (h == IntPtr.Zero) throw new Exception("no such window");
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int i = 0; i < 10 && GetForegroundWindow() != h; i++) {
      uint fgPid; uint fg = GetWindowThreadProcessId(GetForegroundWindow(), out fgPid), me = GetCurrentThreadId();
      keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
      bool attached = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
      BringWindowToTop(h); SetForegroundWindow(h);
      if (attached) AttachThreadInput(me, fg, false);
      Thread.Sleep(100);
    }
  }
  // The visible frame to (x, y, w, h): SetWindowPos takes the outer rectangle, invisible borders included.
  static void Place(IntPtr h, int x, int y, int w, int hh) {
    if (IsIconic(h)) ShowWindow(h, 9);
    Rect outer, frame; GetWindowRect(h, out outer); frame = Visible(h);
    int l = frame.Left - outer.Left, t = frame.Top - outer.Top, rr = outer.Right - frame.Right, b = outer.Bottom - frame.Bottom;
    SetWindowPos(h, IntPtr.Zero, x - l, y - t, w + l + rr, hh + t + b, 0x0014); // SWP_NOZORDER | SWP_NOACTIVATE
  }
  static IntPtr Desktop() {
    var p = FindWindowW("Progman", null);
    IntPtr worker = IntPtr.Zero;
    EnumWindows((h, d) => { if (Class(h) == "WorkerW" && IsWindowVisible(h)) { worker = h; return false; } return true; }, IntPtr.Zero);
    return p != IntPtr.Zero ? p : worker;
  }
  static void Click(int x, int y) {
    SetCursorPos(x, y); Thread.Sleep(50);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(30); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
  // As a hand drags: pressed, then the pointer moved in 15 steps about 30 ms apart, then released.
  static void Drag(int x1, int y1, int x2, int y2) {
    SetCursorPos(x1, y1); Thread.Sleep(80);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(80);
    for (int i = 1; i <= 15; i++) { SetCursorPos(x1 + (x2 - x1) * i / 15, y1 + (y2 - y1) * i / 15); mouse_event(0x0001, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(30); }
    Thread.Sleep(80); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
  static Dictionary<string, object> Screen(string png) {
    int x = GetSystemMetrics(76), y = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79);
    using (var b = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
      b.Save(png, ImageFormat.Png);
    }
    return Obj("x", (long)x, "y", (long)y, "width", (long)w, "height", (long)h, "file", png);
  }

  // ---- display scale and resolution ----
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct MonitorInfoEx { public int Size; public Rect Monitor, Work; public uint Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DevMode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    public short SpecVersion, DriverVersion, Size, DriverExtra; public int Fields, PositionX, PositionY, DisplayOrientation, DisplayFixedOutput;
    public short Color, Duplex, YResolution, TTOption, Collate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
    public short LogPixels; public int BitsPerPel, PelsWidth, PelsHeight, DisplayFlags, DisplayFrequency, ICMMethod, ICMIntent, MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight;
  }
  delegate bool MonitorProc(IntPtr monitor, IntPtr hdc, IntPtr rect, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorProc proc, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfoEx info);
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] pathArray, ref uint modes, byte[] modeArray, IntPtr topology);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(byte[] packet);
  [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(byte[] packet);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref DevMode dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string device, ref DevMode dm, IntPtr hwnd, uint flags, IntPtr param);
  // The steps of Settings > Display > Scale. Windows counts them from the display's recommended one.
  static readonly int[] Scales = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };
  class Source { public byte[] Adapter = new byte[8]; public uint Id; public string Name; }
  static void Ok(int result, string what) { if (result != 0) throw new Exception(what + " failed: " + result); }
  // The active display sources, by GDI name (\\.\DISPLAY1): DISPLAYCONFIG_PATH_INFO is 72 bytes, the
  // source's adapter LUID and id first; DISPLAYCONFIG_MODE_INFO 64.
  static List<Source> Sources() {
    uint np, nm; Ok(GetDisplayConfigBufferSizes(2, out np, out nm), "GetDisplayConfigBufferSizes");
    var paths = new byte[np * 72]; var modes = new byte[nm * 64];
    Ok(QueryDisplayConfig(2, ref np, paths, ref nm, modes, IntPtr.Zero), "QueryDisplayConfig");
    var list = new List<Source>();
    for (int i = 0; i < np; i++) {
      var s = new Source(); Array.Copy(paths, i * 72, s.Adapter, 0, 8); s.Id = BitConverter.ToUInt32(paths, i * 72 + 8);
      var p = Packet(1, 20 + 64, s); Ok(DisplayConfigGetDeviceInfo(p), "the source name"); // DISPLAYCONFIG_SOURCE_DEVICE_NAME
      s.Name = Encoding.Unicode.GetString(p, 20, 64).TrimEnd('\0');
      if (!list.Exists(x => x.Name == s.Name)) list.Add(s);
    }
    return list;
  }
  static byte[] Packet(int type, int size, Source s) {
    var p = new byte[size];
    BitConverter.GetBytes(type).CopyTo(p, 0); BitConverter.GetBytes(size).CopyTo(p, 4); s.Adapter.CopyTo(p, 8); BitConverter.GetBytes(s.Id).CopyTo(p, 16);
    return p;
  }
  // DISPLAYCONFIG_SOURCE_DPI_SCALE_GET (-3): the lowest, current and highest step, relative to the recommended one.
  static int[] Steps(Source s) { var p = Packet(-3, 32, s); Ok(DisplayConfigGetDeviceInfo(p), "the scale"); return new int[] { BitConverter.ToInt32(p, 20), BitConverter.ToInt32(p, 24), BitConverter.ToInt32(p, 28) }; }
  static List<object> Displays() {
    var list = new List<object>(); var sources = Sources();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, hdc, r, d) => {
      var mi = new MonitorInfoEx(); mi.Size = Marshal.SizeOf(typeof(MonitorInfoEx)); GetMonitorInfoW(m, ref mi);
      uint dpi = 96, dy; try { if (GetDpiForMonitor(m, 0, out dpi, out dy) != 0) dpi = 96; } catch (Exception) {}
      var s = sources.Find(x => string.Equals(x.Name, mi.Device, StringComparison.OrdinalIgnoreCase));
      var offered = new List<object>(); long scale = 0;
      if (s != null) { var st = Steps(s); int rec = -st[0]; for (int i = 0; i <= st[2] - st[0] && i < Scales.Length; i++) offered.Add((long)Scales[i]); if (rec + st[1] >= 0 && rec + st[1] < Scales.Length) scale = Scales[rec + st[1]]; }
      list.Add(Obj("name", mi.Device, "x", (long)mi.Monitor.Left, "y", (long)mi.Monitor.Top, "width", (long)(mi.Monitor.Right - mi.Monitor.Left), "height", (long)(mi.Monitor.Bottom - mi.Monitor.Top),
        "primary", (mi.Flags & 1) != 0, "dpi", (long)dpi, "scale", scale, "scales", offered));
      return true;
    }, IntPtr.Zero);
    return list;
  }
  // DISPLAYCONFIG_SOURCE_DPI_SCALE_SET (-4): the step relative to the recommended one.
  static void SetScale(string name, int percent) {
    var s = Sources().Find(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase));
    if (s == null) throw new Exception("no display " + name);
    var st = Steps(s); int index = Array.IndexOf(Scales, percent), rel = index + st[0];
    if (index < 0 || rel < st[0] || rel > st[2]) throw new Exception("Windows doesn't offer " + percent + " % on " + name);
    var p = Packet(-4, 24, s); BitConverter.GetBytes(rel).CopyTo(p, 20);
    Ok(DisplayConfigSetDeviceInfo(p), "setting the scale");
  }
  static void SetMode(string name, int width, int height, bool save) {
    var dm = new DevMode(); dm.Size = (short)Marshal.SizeOf(typeof(DevMode));
    if (!EnumDisplaySettingsW(name, -1, ref dm)) throw new Exception("no display " + name);
    dm.PelsWidth = width; dm.PelsHeight = height; dm.Fields = 0x80000 | 0x100000;
    Ok(ChangeDisplaySettingsExW(name, ref dm, IntPtr.Zero, save ? 1u : 0u, IntPtr.Zero), "changing the resolution"); // CDS_UPDATEREGISTRY
  }

  static Dictionary<string, object> Obj(params object[] kv) { var d = new Dictionary<string, object>(); for (int i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1]; return d; }
  static void Print(object v) { var sb = new StringBuilder(); Json(sb, v); Console.Out.Write(sb.ToString()); Console.Out.Flush(); }
  static void Json(StringBuilder sb, object v) {
    if (v == null) { sb.Append("null"); return; }
    if (v is bool) { sb.Append((bool)v ? "true" : "false"); return; }
    if (v is long || v is int) { sb.Append(v.ToString()); return; }
    var s = v as string;
    if (s != null) {
      sb.Append('"');
      foreach (char ch in s) { if (ch == '"' || ch == '\\') sb.Append('\\').Append(ch); else if (ch < 0x20 || ch > 0x7e) sb.Append("\\u").Append(((int)ch).ToString("x4")); else sb.Append(ch); }
      sb.Append('"'); return;
    }
    var d = v as Dictionary<string, object>;
    if (d != null) { sb.Append('{'); bool first = true; foreach (var kv in d) { if (!first) sb.Append(','); first = false; Json(sb, kv.Key); sb.Append(':'); Json(sb, kv.Value); } sb.Append('}'); return; }
    var l = v as List<object>;
    if (l != null) { sb.Append('['); for (int i = 0; i < l.Count; i++) { if (i > 0) sb.Append(','); Json(sb, l[i]); } sb.Append(']'); return; }
    Json(sb, v.ToString());
  }
}
