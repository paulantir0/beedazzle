# Test-only: what a window really shows. Renders the process's main window with PrintWindow
# (PW_RENDERFULLCONTENT, so it works when covered), answers the colour at screen point X,Y and
# optionally saves a PNG. Env: PROBE_PID, PROBE_X, PROBE_Y, PROBE_SHOT (path or empty).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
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
ConvertTo-Json -InputObject $out -Compress
