# The native engine's look at an app's own windows, from outside the app (host/windows.mjs runs it as
# -EncodedCommand; values come in environment variables):
#   BEEDAZZLE_PID      the app's process (identified by the adapter, never chosen by an agent)
#   BEEDAZZLE_WINDOW   optional: the window to capture (a handle from the list), else the app's main one
#   BEEDAZZLE_LIST     1: only list the windows
#   BEEDAZZLE_MAX      the longest side of the image, in pixels (it is scaled down to fit)
# Prints one JSON object: { windows: [{ id, title, x, y, width, height, owned, minimized, frame }], id,
# title, width, height, image } with image a base64 PNG of that window as the app itself draws it
# (PrintWindow with PW_RENDERFULLCONTENT, which includes DirectX and XAML content), even behind other
# windows. A UWP app's windows are ApplicationFrameHost's frames that hold its CoreWindow (frame: true).
# Only reads: no window is moved, raised, restored or sent input.
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
$source = @'
using System; using System.Collections.Generic; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging; using System.IO; using System.Runtime.InteropServices; using System.Text;
public static class BeeDazzleCapture {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);

  // Real pixels, not the scaled ones Windows shows a program that is not DPI aware.
  public static void Aware() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) {}
    try { SetProcessDPIAware(); } catch (EntryPointNotFoundException) {}
  }
  // The window's visible frame (without the invisible resize border and shadow), else its rectangle.
  static Rect Frame(IntPtr hwnd) {
    Rect r;
    if (DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(Rect))) == 0 && r.Right > r.Left) return r;
    GetWindowRect(hwnd, out r); return r;
  }
  // A UWP app (Calculator, Photos…) shows its window through ApplicationFrameHost.exe: a top-level
  // frame of class ApplicationFrameWindow that belongs to that process and holds the app's
  // Windows.UI.Core.CoreWindow as a child. Such a frame counts as the app's window.
  static bool HoldsWindowOf(IntPtr frame, uint pid) {
    var name = new StringBuilder(64); GetClassNameW(frame, name, 63);
    if (name.ToString() != "ApplicationFrameWindow") return false;
    bool held = false;
    EnumChildWindows(frame, (child, data) => { uint owner; GetWindowThreadProcessId(child, out owner); if (owner == pid) { held = true; return false; } return true; }, IntPtr.Zero);
    return held;
  }
  public static List<Dictionary<string, object>> Windows(uint pid) {
    var found = new List<Dictionary<string, object>>();
    EnumWindows((hwnd, data) => {
      uint owner;
      GetWindowThreadProcessId(hwnd, out owner);
      if (!IsWindowVisible(hwnd)) return true;
      bool frame = owner != pid && HoldsWindowOf(hwnd, pid);
      if (owner != pid && !frame) return true;
      var r = Frame(hwnd); var text = new StringBuilder(512); GetWindowTextW(hwnd, text, 511);
      if (r.Right - r.Left < 2 || r.Bottom - r.Top < 2) return true;
      found.Add(new Dictionary<string, object> { { "id", hwnd.ToInt64().ToString() }, { "title", text.ToString() }, { "x", r.Left }, { "y", r.Top },
        { "width", r.Right - r.Left }, { "height", r.Bottom - r.Top }, { "owned", GetWindow(hwnd, 4) != IntPtr.Zero }, { "minimized", IsIconic(hwnd) }, { "frame", frame } });
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Capture(long id, int max, out int width, out int height) {
    var hwnd = new IntPtr(id);
    Rect outer; GetWindowRect(hwnd, out outer);
    var frame = Frame(hwnd);
    int w = outer.Right - outer.Left, h = outer.Bottom - outer.Top;
    using (var full = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(full)) {
        var hdc = g.GetHdc();
        try { if (!PrintWindow(hwnd, hdc, 2) && !PrintWindow(hwnd, hdc, 0)) throw new Exception("Windows could not draw this window into a picture."); }
        finally { g.ReleaseHdc(hdc); }
      }
      // Only the visible frame, not the transparent border around it.
      var crop = new Rectangle(Math.Max(0, frame.Left - outer.Left), Math.Max(0, frame.Top - outer.Top), 0, 0);
      crop.Width = Math.Min(frame.Right - frame.Left, w - crop.X); crop.Height = Math.Min(frame.Bottom - frame.Top, h - crop.Y);
      if (crop.Width <= 0 || crop.Height <= 0) crop = new Rectangle(0, 0, w, h);
      double scale = Math.Min(1.0, (double)max / Math.Max(crop.Width, crop.Height));
      width = Math.Max(1, (int)Math.Round(crop.Width * scale)); height = Math.Max(1, (int)Math.Round(crop.Height * scale));
      using (var image = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
        using (var g = Graphics.FromImage(image)) {
          g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(full, new Rectangle(0, 0, width, height), crop, GraphicsUnit.Pixel);
        }
        using (var stream = new MemoryStream()) { image.Save(stream, ImageFormat.Png); return Convert.ToBase64String(stream.ToArray()); }
      }
    }
  }
}
'@
try { Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies System.Drawing }
catch { throw "Screenshots of this app need PowerShell's Add-Type, which this computer's policy does not allow." }
[BeeDazzleCapture]::Aware()
$windows = @([BeeDazzleCapture]::Windows([uint32]$env:BEEDAZZLE_PID))
$out = [ordered]@{ windows = $windows }
if ($env:BEEDAZZLE_LIST -ne '1') {
  if (-not $windows.Count) { throw 'This app has no window open to capture.' }
  $pick = $null
  if ($env:BEEDAZZLE_WINDOW) { $pick = $windows | Where-Object { $_['id'] -eq $env:BEEDAZZLE_WINDOW } | Select-Object -First 1; if (-not $pick) { throw 'That window is not one of this app''s open windows. Call list_windows.' } }
  else {
    # The main window: the largest one that is not minimized and has no owner (a dialog has one).
    $pick = $windows | Where-Object { -not $_['owned'] -and -not $_['minimized'] } | Sort-Object { $_['width'] * $_['height'] } -Descending | Select-Object -First 1
    if (-not $pick) { $pick = $windows | Where-Object { -not $_['minimized'] } | Select-Object -First 1 }
    if (-not $pick) { throw 'This app''s window is minimized. Restore it, then take the screenshot again.' }
  }
  if ($pick['minimized']) { throw 'That window is minimized. Restore it, then take the screenshot again.' }
  $max = 1568; if ($env:BEEDAZZLE_MAX) { $max = [int]$env:BEEDAZZLE_MAX }
  $w = 0; $h = 0
  $out.image = [BeeDazzleCapture]::Capture([long]$pick['id'], $max, [ref]$w, [ref]$h)
  $out.id = $pick['id']; $out.title = $pick['title']; $out.width = $w; $out.height = $h
}
$out | ConvertTo-Json -Compress -Depth 4
