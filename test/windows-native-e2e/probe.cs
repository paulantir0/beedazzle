// probe.exe: what the native-apps test rig sees and does from outside the apps (README.md).
// C# 5 for the .NET Framework compiler every Windows has (csc.exe in %WINDIR%\Microsoft.NET), so
// the rig needs nothing installed; lib.mjs compiles it on first use. Prints one JSON value.
//   probe elevation [pid]                     token elevation and integrity level (this process by default)
//   probe windows <pid>                       visible top-level windows of a process
//   probe find <title>                        processes with a visible top-level window of exactly this title
//   probe windows-of <exe path>               titled top-level windows of every process running that program
//   probe frames <pid>                        a UWP app's frame windows (ApplicationFrameHost's, holding its window)
//   probe close-frame <pid> <timeout ms>      WM_CLOSE to those frames, wait for the app to exit (never terminates)
//   probe activate <AUMID>                    start a packaged app as the Start menu does (with this process's
//                                             token, so run it through `start medium` for a person's level)
//   probe capture <pid> <png>                 the main window to PNGs (client area, and -window.png), plus the swatch colour
//   probe uia <pid>                           the main window's UI Automation tree, flattened
//   probe invoke <pid> <automation id|name>   invoke (or toggle) one element
//   probe close <pid> <timeout ms>            WM_CLOSE to its windows, wait for it to exit (never terminates)
//   probe wait <pid> <timeout ms>             wait for a process to exit on its own
//   probe pids <image name>                   the ids of the processes running that program
//   probe start <medium|normal> <wait|nowait> <folder|-> <exe> [args...]
//       starts a program; `medium` with this account's normal-user token at medium integrity (what
//       a person's apps get when the test itself runs elevated). `wait` passes on this process's
//       stdin/stdout/stderr and exits with the program's code; `nowait` prints {"pid":…}.
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

static class Probe
{
    static int Main(string[] args)
    {
        try
        {
            string command = args.Length > 0 ? args[0] : "";
            if (command == "elevation") { Print(Elevation(args.Length > 1 ? int.Parse(args[1]) : Process.GetCurrentProcess().Id)); return 0; }
            if (command == "windows") { Print(Windows(int.Parse(args[1]))); return 0; }
            if (command == "find") { Print(Find(args[1])); return 0; }
            if (command == "windows-of") { Print(WindowsOf(args[1])); return 0; }
            if (command == "activate") { Print(Activate(args[1])); return 0; }
            if (command == "frames") { var f = Frames(int.Parse(args[1])); var l = new List<object>(); foreach (var h in f) l.Add(h.ToInt64()); Print(l); return 0; }
            if (command == "close-frame") { Print(CloseFrame(int.Parse(args[1]), int.Parse(args[2]))); return 0; }
            if (command == "capture") { Print(Capture(int.Parse(args[1]), args[2])); return 0; }
            if (command == "uia") { Print(Tree(int.Parse(args[1]))); return 0; }
            if (command == "invoke") { Print(Invoke(int.Parse(args[1]), args[2])); return 0; }
            if (command == "close") { Print(Close(int.Parse(args[1]), int.Parse(args[2]))); return 0; }
            if (command == "pids") { Print(Pids(args[1])); return 0; }
            if (command == "wait") { Print(Wait(int.Parse(args[1]), int.Parse(args[2]))); return 0; }
            if (command == "start") return Start(args);
            Console.Error.WriteLine("Unknown probe command: " + command);
            return 2;
        }
        catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + ": " + e.Message); return 1; }
    }

    // ---- JSON out ----
    static void Print(object value) { var sb = new StringBuilder(); Json(sb, value); Console.Out.Write(sb.ToString()); Console.Out.Flush(); }
    static void Json(StringBuilder sb, object v)
    {
        if (v == null) { sb.Append("null"); return; }
        if (v is string) { var s = (string)v; sb.Append('"'); foreach (var c in s) { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 0x20 || c > 0x7e) sb.Append("\\u").Append(((int)c).ToString("x4")); else sb.Append(c); } sb.Append('"'); return; }
        if (v is bool) { sb.Append((bool)v ? "true" : "false"); return; }
        if (v is int || v is long || v is uint) { sb.Append(Convert.ToString(v, CultureInfo.InvariantCulture)); return; }
        if (v is double) { var d = (double)v; sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); return; }
        if (v is IDictionary<string, object>) { sb.Append('{'); var first = true; foreach (var kv in (IDictionary<string, object>)v) { if (!first) sb.Append(','); first = false; Json(sb, kv.Key); sb.Append(':'); Json(sb, kv.Value); } sb.Append('}'); return; }
        if (v is IEnumerable) { sb.Append('['); var first = true; foreach (var x in (IEnumerable)v) { if (!first) sb.Append(','); first = false; Json(sb, x); } sb.Append(']'); return; }
        Json(sb, v.ToString());
    }
    static Dictionary<string, object> Obj(params object[] kv) { var d = new Dictionary<string, object>(); for (var i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1]; return d; }
    static Dictionary<string, object> Rect(int x, int y, int w, int h) { return Obj("x", x, "y", y, "width", w, "height", h); }

    // ---- Win32 ----
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    delegate bool EnumProc(IntPtr hwnd, IntPtr lp);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lp);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr lp);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    const uint GW_OWNER = 4, WM_CLOSE = 0x10, PW_RENDERFULLCONTENT = 2;

    static string Text(IntPtr hwnd) { var sb = new StringBuilder(512); GetWindowTextW(hwnd, sb, sb.Capacity); return sb.ToString(); }
    static string Class(IntPtr hwnd) { var sb = new StringBuilder(256); GetClassNameW(hwnd, sb, sb.Capacity); return sb.ToString(); }

    static List<IntPtr> TopWindows(int pid)
    {
        var found = new List<IntPtr>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lp)
        {
            int owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner == pid && IsWindowVisible(hwnd) && GetWindow(hwnd, GW_OWNER) == IntPtr.Zero) found.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static RECT Client(IntPtr hwnd) { RECT r; GetClientRect(hwnd, out r); var p = new POINT(); ClientToScreen(hwnd, ref p); return new RECT { Left = p.X, Top = p.Y, Right = p.X + r.Right, Bottom = p.Y + r.Bottom }; }

    // The app's main window: its largest visible, unowned, titled top-level window.
    static IntPtr MainWindow(int pid)
    {
        IntPtr best = IntPtr.Zero; long area = -1;
        foreach (var hwnd in TopWindows(pid))
        {
            if (Text(hwnd).Length == 0) continue;
            var c = Client(hwnd); long a = (long)(c.Right - c.Left) * (c.Bottom - c.Top);
            if (a > area) { area = a; best = hwnd; }
        }
        if (best == IntPtr.Zero) throw new Exception("Process " + pid + " has no visible window.");
        return best;
    }

    static List<object> Windows(int pid)
    {
        var list = new List<object>();
        foreach (var hwnd in TopWindows(pid))
        {
            RECT w; GetWindowRect(hwnd, out w); var c = Client(hwnd);
            list.Add(Obj("hwnd", hwnd.ToInt64(), "title", Text(hwnd), "class", Class(hwnd), "rect", Rect(w.Left, w.Top, w.Right - w.Left, w.Bottom - w.Top), "client", Rect(c.Left, c.Top, c.Right - c.Left, c.Bottom - c.Top)));
        }
        return list;
    }

    // Every visible top-level window with exactly this title, in any process (a launcher may hand
    // the window to another process than the one it started).
    static List<object> Find(string title)
    {
        var list = new List<object>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lp)
        {
            if (IsWindowVisible(hwnd) && Text(hwnd) == title) { int pid; GetWindowThreadProcessId(hwnd, out pid); list.Add(Obj("pid", pid, "hwnd", hwnd.ToInt64())); }
            return true;
        }, IntPtr.Zero);
        return list;
    }

    // The visible, unowned, titled top-level windows of every process running exactly this program
    // file (a launcher's child, or a packaged app started through the shell).
    static List<object> WindowsOf(string exe)
    {
        var list = new List<object>();
        var paths = new Dictionary<int, string>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lp)
        {
            if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) != IntPtr.Zero || Text(hwnd).Length == 0) return true;
            int pid; GetWindowThreadProcessId(hwnd, out pid);
            string path;
            if (!paths.TryGetValue(pid, out path)) paths[pid] = path = ImagePath(pid);
            if (path != null && string.Equals(path, exe, StringComparison.OrdinalIgnoreCase)) list.Add(Obj("pid", pid, "hwnd", hwnd.ToInt64(), "title", Text(hwnd)));
            return true;
        }, IntPtr.Zero);
        return list;
    }

    // A process's program file, or null when it can't be read.
    static string ImagePath(int pid)
    {
        var process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (process == IntPtr.Zero) return null;
        try { var sb = new StringBuilder(1024); int size = sb.Capacity; return QueryFullProcessImageNameW(process, 0, sb, ref size) ? sb.ToString(0, size) : null; }
        finally { CloseHandle(process); }
    }

    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IApplicationActivationManager
    {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint processId);
    }
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager { }

    static Dictionary<string, object> Activate(string aumid)
    {
        var manager = (IApplicationActivationManager)new ApplicationActivationManager();
        uint pid;
        var hr = manager.ActivateApplication(aumid, null, 0, out pid);
        if (hr != 0) throw new Exception("ActivateApplication failed: 0x" + hr.ToString("X8"));
        return Obj("pid", (long)pid);
    }

    // ---- pixels ----
    // The whole window, frame and title bar included: PrintWindow (it works for covered windows and
    // GPU-drawn content), or with `screen` a copy of the screen after bringing it to the front.
    static Bitmap WindowImage(IntPtr hwnd, bool screen)
    {
        RECT w; GetWindowRect(hwnd, out w);
        int ww = w.Right - w.Left, wh = w.Bottom - w.Top;
        if (ww <= 0 || wh <= 0) throw new Exception("The window has no size (minimized?).");
        var image = new Bitmap(ww, wh, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(image))
        {
            if (screen)
            {
                keybd_event(0x12 /* Alt: lets this process bring a window forward */, 0, 0, UIntPtr.Zero);
                SetForegroundWindow(hwnd);
                keybd_event(0x12, 0, 2 /* KEYEVENTF_KEYUP */, UIntPtr.Zero);
                System.Threading.Thread.Sleep(400);
                g.CopyFromScreen(w.Left, w.Top, 0, 0, new Size(ww, wh));
                return image;
            }
            var hdc = g.GetHdc();
            var ok = PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT);
            g.ReleaseHdc(hdc);
            if (ok) return image;
        }
        image.Dispose();
        return null;
    }

    static Bitmap ClientPart(IntPtr hwnd, Bitmap whole)
    {
        RECT w; GetWindowRect(hwnd, out w); var c = Client(hwnd);
        var area = Rectangle.Intersect(new Rectangle(c.Left - w.Left, c.Top - w.Top, c.Right - c.Left, c.Bottom - c.Top), new Rectangle(0, 0, whole.Width, whole.Height));
        if (area.Width <= 0 || area.Height <= 0) throw new Exception("The window has no client area (minimized?).");
        return whole.Clone(area, PixelFormat.Format32bppArgb);
    }

    static bool Blank(Bitmap b)
    {
        var first = b.GetPixel(0, 0).ToArgb();
        for (var y = 0; y < b.Height; y += 7) for (var x = 0; x < b.Width; x += 7) if (b.GetPixel(x, y).ToArgb() != first) return false;
        return true;
    }

    static string Hex(Color c) { return "#" + c.R.ToString("X2") + c.G.ToString("X2") + c.B.ToString("X2"); }

    // The swatch colour: the most common of nine points around (50 %, 75 %) of the client area,
    // inside every fixture's swatch at any scale.
    static string Swatch(Bitmap b)
    {
        var counts = new Dictionary<string, int>();
        int cx = b.Width / 2, cy = b.Height * 3 / 4;
        for (var dy = -8; dy <= 8; dy += 8) for (var dx = -8; dx <= 8; dx += 8)
        {
            var h = Hex(b.GetPixel(Math.Min(b.Width - 1, Math.Max(0, cx + dx)), Math.Min(b.Height - 1, Math.Max(0, cy + dy))));
            int n; counts.TryGetValue(h, out n); counts[h] = n + 1;
        }
        string best = null; var most = 0;
        foreach (var kv in counts) if (kv.Value > most) { most = kv.Value; best = kv.Key; }
        return best;
    }

    // Saves the client area as <png> and the whole window as <png minus .png>-window.png.
    static Dictionary<string, object> Capture(int pid, string png)
    {
        var hwnd = MainWindow(pid);
        var method = "PrintWindow";
        var whole = WindowImage(hwnd, false);
        var client = whole != null ? ClientPart(hwnd, whole) : null;
        if (client == null || Blank(client))
        {
            if (whole != null) whole.Dispose();
            if (client != null) client.Dispose();
            whole = WindowImage(hwnd, true); client = ClientPart(hwnd, whole); method = "screen";
        }
        using (whole) using (client)
        {
            client.Save(png, ImageFormat.Png);
            whole.Save(png.EndsWith(".png") ? png.Substring(0, png.Length - 4) + "-window.png" : png + "-window.png", ImageFormat.Png);
            return Obj("hwnd", hwnd.ToInt64(), "title", Text(hwnd), "width", client.Width, "height", client.Height, "swatch", Swatch(client), "method", method);
        }
    }

    // ---- UI Automation ----
    static AutomationElement Root(int pid) { return AutomationElement.FromHandle(MainWindow(pid)); }

    static object Pattern(AutomationElement e, AutomationPattern p) { object o; return e.TryGetCurrentPattern(p, out o) ? o : null; }

    static List<object> Tree(int pid)
    {
        var list = new List<object>();
        Walk(Root(pid), 0, list);
        return list;
    }

    static void Walk(AutomationElement e, int depth, List<object> list)
    {
        if (list.Count >= 800 || depth > 14) return;
        try
        {
            var c = e.Current;
            var value = Pattern(e, ValuePattern.Pattern) as ValuePattern;
            var toggle = Pattern(e, TogglePattern.Pattern) as TogglePattern;
            var r = c.BoundingRectangle;
            list.Add(Obj("depth", depth, "name", c.Name, "id", c.AutomationId, "type", c.ControlType.ProgrammaticName.Replace("ControlType.", ""), "class", c.ClassName,
                "value", value != null ? value.Current.Value : null, "toggle", toggle != null ? toggle.Current.ToggleState.ToString() : null,
                "rect", r.IsEmpty ? null : Rect((int)r.X, (int)r.Y, (int)r.Width, (int)r.Height)));
        }
        catch (ElementNotAvailableException) { return; }
        var walker = TreeWalker.ControlViewWalker;
        AutomationElement child = null;
        try { child = walker.GetFirstChild(e); } catch (ElementNotAvailableException) { }
        while (child != null)
        {
            Walk(child, depth + 1, list);
            try { child = walker.GetNextSibling(child); } catch (ElementNotAvailableException) { child = null; }
        }
    }

    static Dictionary<string, object> Invoke(int pid, string key)
    {
        var condition = new OrCondition(new PropertyCondition(AutomationElement.AutomationIdProperty, key), new PropertyCondition(AutomationElement.NameProperty, key));
        var e = Root(pid).FindFirst(TreeScope.Descendants, condition);
        if (e == null) throw new Exception("No element named " + key + ".");
        var invoke = Pattern(e, InvokePattern.Pattern) as InvokePattern;
        if (invoke != null) { invoke.Invoke(); return Obj("invoked", e.Current.Name); }
        var toggle = Pattern(e, TogglePattern.Pattern) as TogglePattern;
        if (toggle != null) { toggle.Toggle(); return Obj("toggled", e.Current.Name); }
        throw new Exception(key + " can't be invoked.");
    }

    // ---- processes ----
    static Dictionary<string, object> Close(int pid, int timeout)
    {
        Process p;
        try { p = Process.GetProcessById(pid); } catch (ArgumentException) { return Obj("exited", true, "code", null); }
        using (p)
        {
            Hold(p);
            var windows = TopWindows(pid);
            foreach (var hwnd in windows) PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            var exited = p.WaitForExit(timeout);
            object code = null;
            if (exited) { try { code = p.ExitCode; } catch (Exception) { } }
            return Obj("exited", exited, "code", code, "windows", windows.Count);
        }
    }

    // A UWP app's visible window belongs to ApplicationFrameHost: the frame (ApplicationFrameWindow)
    // that holds a window of this process. WM_CLOSE to that frame closes this app only.
    static List<IntPtr> Frames(int pid)
    {
        var frames = new List<IntPtr>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lp)
        {
            if (Class(hwnd) != "ApplicationFrameWindow") return true;
            var ours = false;
            EnumChildWindows(hwnd, delegate (IntPtr child, IntPtr lp2) { int owner; GetWindowThreadProcessId(child, out owner); if (owner == pid) { ours = true; return false; } return true; }, IntPtr.Zero);
            if (ours) frames.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        return frames;
    }

    static Dictionary<string, object> CloseFrame(int pid, int timeout)
    {
        Process p;
        try { p = Process.GetProcessById(pid); } catch (ArgumentException) { return Obj("exited", true, "code", null); }
        using (p)
        {
            Hold(p);
            var frames = Frames(pid);
            foreach (var hwnd in frames) PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            var exited = p.WaitForExit(timeout);
            object code = null;
            if (exited) { try { code = p.ExitCode; } catch (Exception) { } }
            return Obj("exited", exited, "code", code, "frames", frames.Count);
        }
    }

    // A Process from GetProcessById only reads ExitCode if it opened a handle before the exit.
    static void Hold(Process p) { try { var h = p.Handle; } catch (Exception) { } }

    static List<object> Pids(string image)
    {
        var list = new List<object>();
        foreach (var p in Process.GetProcessesByName(image.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? image.Substring(0, image.Length - 4) : image)) { list.Add(p.Id); p.Dispose(); }
        return list;
    }

    static Dictionary<string, object> Wait(int pid, int timeout)
    {
        Process p;
        try { p = Process.GetProcessById(pid); } catch (ArgumentException) { return Obj("exited", true, "code", null); }
        using (p)
        {
            Hold(p);
            var exited = p.WaitForExit(timeout);
            object code = null;
            if (exited) { try { code = p.ExitCode; } catch (Exception) { } }
            return Obj("exited", exited, "code", code);
        }
    }

    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct TOKEN_MANDATORY_LABEL { public SID_AND_ATTRIBUTES Label; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved, lpDesktop, lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref int size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int length, out int returned);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int cls, IntPtr info, int length);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SaferCreateLevel(uint scope, uint level, uint flags, out IntPtr handle, IntPtr reserved);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SaferComputeTokenFromLevel(IntPtr level, IntPtr input, out IntPtr output, uint flags, IntPtr reserved);
    [DllImport("advapi32.dll")] static extern bool SaferCloseLevel(IntPtr level);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSidW(string sid, out IntPtr psid);
    [DllImport("advapi32.dll")] static extern int GetLengthSid(IntPtr sid);
    [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
    [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 8, HANDLE_FLAG_INHERIT = 1, INFINITE = 0xFFFFFFFF, STARTF_USESTDHANDLES = 0x100;
    const int TokenElevation = 20, TokenIntegrityLevel = 25;

    static Exception Win32(string what) { return new Exception(what + ": " + new Win32Exception(Marshal.GetLastWin32Error()).Message); }

    static Dictionary<string, object> Elevation(int pid)
    {
        var process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (process == IntPtr.Zero) throw Win32("OpenProcess");
        IntPtr token;
        try { if (!OpenProcessToken(process, TOKEN_QUERY, out token)) throw Win32("OpenProcessToken"); }
        finally { CloseHandle(process); }
        var buffer = Marshal.AllocHGlobal(256);
        try
        {
            int n;
            if (!GetTokenInformation(token, TokenElevation, buffer, 4, out n)) throw Win32("TokenElevation");
            var elevated = Marshal.ReadInt32(buffer) != 0;
            if (!GetTokenInformation(token, TokenIntegrityLevel, buffer, 256, out n)) throw Win32("TokenIntegrityLevel");
            var sid = Marshal.ReadIntPtr(buffer);
            var count = Marshal.ReadByte(GetSidSubAuthorityCount(sid));
            var rid = (uint)Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(count - 1)));
            var level = rid >= 0x4000 ? "System" : rid >= 0x3000 ? "High" : rid >= 0x2000 ? "Medium" : rid >= 0x1000 ? "Low" : "Untrusted";
            return Obj("pid", pid, "elevated", elevated, "integrity", level, "rid", (long)rid);
        }
        finally { Marshal.FreeHGlobal(buffer); CloseHandle(token); }
    }

    // This account's normal-user token (Administrators deny-only, no admin privileges) at medium integrity.
    static IntPtr MediumToken()
    {
        IntPtr level, token, sid;
        if (!SaferCreateLevel(2 /* SAFER_SCOPEID_USER */, 0x20000 /* SAFER_LEVELID_NORMALUSER */, 1 /* SAFER_LEVEL_OPEN */, out level, IntPtr.Zero)) throw Win32("SaferCreateLevel");
        try { if (!SaferComputeTokenFromLevel(level, IntPtr.Zero, out token, 0, IntPtr.Zero)) throw Win32("SaferComputeTokenFromLevel"); }
        finally { SaferCloseLevel(level); }
        if (!ConvertStringSidToSidW("S-1-16-8192", out sid)) throw Win32("ConvertStringSidToSid");
        var label = new TOKEN_MANDATORY_LABEL { Label = new SID_AND_ATTRIBUTES { Sid = sid, Attributes = 0x20 /* SE_GROUP_INTEGRITY */ } };
        var size = Marshal.SizeOf(label);
        var buffer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(label, buffer, false);
            if (!SetTokenInformation(token, TokenIntegrityLevel, buffer, size + GetLengthSid(sid))) throw Win32("SetTokenInformation");
        }
        finally { Marshal.FreeHGlobal(buffer); LocalFree(sid); }
        return token;
    }

    // The Windows command-line quoting that CommandLineToArgvW and the C runtime undo.
    static string Quote(string arg)
    {
        if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return arg;
        var sb = new StringBuilder("\"");
        for (var i = 0; i < arg.Length; i++)
        {
            var slashes = 0;
            while (i < arg.Length && arg[i] == '\\') { slashes++; i++; }
            if (i == arg.Length) { sb.Append('\\', slashes * 2); break; }
            if (arg[i] == '"') sb.Append('\\', slashes * 2 + 1).Append('"');
            else sb.Append('\\', slashes).Append(arg[i]);
        }
        return sb.Append('"').ToString();
    }

    static int Start(string[] args)
    {
        if (args.Length < 5) throw new Exception("probe start <medium|normal> <wait|nowait> <folder|-> <exe> [args...]");
        var medium = args[1] == "medium"; var wait = args[2] == "wait"; var dir = args[3] == "-" ? null : args[3];
        var cmd = new StringBuilder();
        for (var i = 4; i < args.Length; i++) { if (i > 4) cmd.Append(' '); cmd.Append(Quote(args[i])); }
        var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si);
        if (wait)
        {
            si.dwFlags = (int)STARTF_USESTDHANDLES;
            si.hStdInput = GetStdHandle(-10); si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);
            foreach (var h in new[] { si.hStdInput, si.hStdOutput, si.hStdError }) if (h != IntPtr.Zero && h != new IntPtr(-1)) SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        }
        PROCESS_INFORMATION pi;
        if (medium)
        {
            var token = MediumToken();
            try { if (!CreateProcessAsUserW(token, args[4], cmd, IntPtr.Zero, IntPtr.Zero, wait, 0, IntPtr.Zero, dir, ref si, out pi)) throw Win32("CreateProcessAsUser"); }
            finally { CloseHandle(token); }
        }
        else if (!CreateProcessW(args[4], cmd, IntPtr.Zero, IntPtr.Zero, wait, 0, IntPtr.Zero, dir, ref si, out pi)) throw Win32("CreateProcess");
        CloseHandle(pi.hThread);
        if (!wait) { CloseHandle(pi.hProcess); Print(Obj("pid", pi.dwProcessId)); return 0; }
        WaitForSingleObject(pi.hProcess, INFINITE);
        uint code; GetExitCodeProcess(pi.hProcess, out code); CloseHandle(pi.hProcess);
        return (int)code;
    }
}
