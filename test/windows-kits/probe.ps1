# Test-only: what a window really shows. Renders the process's main window with PrintWindow
# (PW_RENDERFULLCONTENT, so it works when covered), answers the colour at screen point X,Y and
# optionally saves a PNG. Env: PROBE_PID, PROBE_X, PROBE_Y, PROBE_SHOT (path or empty).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BeeProbe {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  // Pixels within `tolerance` of r,g,b, and pixels differing from `other` (same size) by more than 8.
  public static int[] Count(System.Drawing.Bitmap b, int r, int g, int bl, int tolerance, System.Drawing.Bitmap other) {
    int near = 0, differ = 0;
    for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++) {
      var c = b.GetPixel(x, y);
      if (Math.Abs(c.R - r) <= tolerance && Math.Abs(c.G - g) <= tolerance && Math.Abs(c.B - bl) <= tolerance) near++;
      if (other != null && x < other.Width && y < other.Height) { var o = other.GetPixel(x, y); if (Math.Max(Math.Abs(c.R - o.R), Math.Max(Math.Abs(c.G - o.G), Math.Abs(c.B - o.B))) > 8) differ++; }
    }
    return new int[] { near, differ, b.Width * b.Height };
  }
  public static IntPtr Biggest(uint pid) {
    IntPtr best = IntPtr.Zero; long area = 0;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); RECT r;
      if (p == pid && IsWindowVisible(h) && GetWindowRect(h, out r)) { long a = (long)(r.Right - r.Left) * (r.Bottom - r.Top); if (a > area) { area = a; best = h; } }
      return true; }, IntPtr.Zero);
    return best;
  }
}
'@
[void][BeeProbe]::SetProcessDPIAware()
$hwnd = [BeeProbe]::Biggest([uint32]$env:PROBE_PID)
if ($hwnd -eq [IntPtr]::Zero) { throw 'No window.' }
$r = New-Object BeeProbe+RECT
[void][BeeProbe]::GetWindowRect($hwnd, [ref]$r)
$bitmap = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
$g = [System.Drawing.Graphics]::FromImage($bitmap)
$dc = $g.GetHdc()
[void][BeeProbe]::PrintWindow($hwnd, $dc, 2)
$g.ReleaseHdc($dc); $g.Dispose()
if ($env:PROBE_SHOT) { $bitmap.Save($env:PROBE_SHOT, [System.Drawing.Imaging.ImageFormat]::Png) }
$x = [int]$env:PROBE_X - $r.Left; $y = [int]$env:PROBE_Y - $r.Top
$c = if ($x -ge 0 -and $y -ge 0 -and $x -lt $bitmap.Width -and $y -lt $bitmap.Height) { $bitmap.GetPixel($x, $y) } else { $null }
$out = [ordered]@{ window = [ordered]@{ x = $r.Left; y = $r.Top; width = $bitmap.Width; height = $bitmap.Height } }
if ($c) { $out.color = '#{0:X2}{1:X2}{2:X2}' -f $c.R, $c.G, $c.B }
# PROBE_COUNT=#RRGGBB: how many pixels have that colour; PROBE_COMPARE=<png>: how many differ from it.
if ($env:PROBE_COUNT) {
  $want = [Convert]::ToInt32($env:PROBE_COUNT.TrimStart('#'), 16)
  $other = if ($env:PROBE_COMPARE -and (Test-Path $env:PROBE_COMPARE)) { New-Object System.Drawing.Bitmap $env:PROBE_COMPARE } else { $null }
  $n = [BeeProbe]::Count($bitmap, ($want -shr 16) -band 255, ($want -shr 8) -band 255, $want -band 255, 10, $other)
  $out.near = $n[0]; $out.differ = $n[1]; $out.pixels = $n[2]
}
ConvertTo-Json -InputObject $out -Compress
