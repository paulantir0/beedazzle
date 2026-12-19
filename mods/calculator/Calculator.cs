using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
using Microsoft.Win32.SafeHandles;

namespace KeyLights;

internal readonly record struct Frame(nint Handle, Box Bounds, uint Dpi)
{
    internal bool SameSize(Frame other) => Handle == other.Handle && Dpi == other.Dpi &&
        Bounds.Width == other.Bounds.Width && Bounds.Height == other.Bounds.Height;
}

internal static class Calculator
{
    const string Family = "Microsoft.WindowsCalculator_8wekyb3d8bbwe";
    const uint QueryLimitedInformation = 0x1000;

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowBounds { internal int Left, Top, Right, Bottom; }

    private delegate bool ChildWindow(nint hwnd, nint parameter);

    [DllImport("user32")] static extern nint GetForegroundWindow();
    [DllImport("user32")] static extern bool IsIconic(nint hwnd);
    [DllImport("user32")] static extern bool GetWindowRect(nint hwnd, out WindowBounds bounds);
    [DllImport("user32")] static extern uint GetDpiForWindow(nint hwnd);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern int GetClassName(nint hwnd, StringBuilder name, int maxLength);
    [DllImport("user32")] static extern bool EnumChildWindows(nint hwnd, ChildWindow callback, nint data);
    [DllImport("kernel32")] static extern SafeProcessHandle OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int GetPackageFamilyName(SafeProcessHandle process, ref uint length, StringBuilder buffer);

    internal static Frame Foreground()
    {
        nint hwnd = GetForegroundWindow();
        if (hwnd == 0 || IsIconic(hwnd) || !GetWindowRect(hwnd, out var r)) return default;
        return new Frame(hwnd, new Box(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top), GetDpiForWindow(hwnd));
    }

    // Query package identity only. No process memory access or changes.
    static bool OurWindow(nint hwnd)
    {
        if (GetWindowThreadProcessId(hwnd, out uint pid) == 0) return false;
        using var process = OpenProcess(QueryLimitedInformation, false, pid);
        if (process.IsInvalid) return false;
        uint length = 128;
        var family = new StringBuilder((int)length);
        return GetPackageFamilyName(process, ref length, family) == 0 &&
               string.Equals(family.ToString(), Family, StringComparison.OrdinalIgnoreCase);
    }

    static nint ContentWindow(nint hwnd)
    {
        if (OurWindow(hwnd)) return hwnd;
        // Some releases host Store apps in a separate ApplicationFrameHost frame.
        var kind = new StringBuilder(128);
        GetClassName(hwnd, kind, kind.Capacity);
        if (kind.ToString() != "ApplicationFrameWindow") return 0;
        nint child = 0;
        EnumChildWindows(hwnd, (candidate, _) => {
            if (!OurWindow(candidate)) return true;
            child = candidate;
            return false;
        }, 0);
        return child;
    }

    // This runs on one worker at a time. Fetch geometry in one UIA request,
    // without retrieving displayed expressions, names, history, or results.
    internal static (bool IsCalculator, Keypad? Pad) Read(Frame frame)
    {
        nint content = ContentWindow(frame.Handle);
        if (content == 0 || frame != Foreground()) return (false, null);
        var window = AutomationElement.FromHandle(frame.Handle);
        var request = new CacheRequest {
            TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None
        };
        request.Add(AutomationElement.AutomationIdProperty);
        request.Add(AutomationElement.BoundingRectangleProperty);
        request.Add(AutomationElement.IsOffscreenProperty);
        var matches = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
        var buttons = new Dictionary<string, Box>(StringComparer.Ordinal);
        using (request.Activate()) {
            foreach (AutomationElement button in window.FindAll(TreeScope.Descendants, matches)) {
                var current = button.Cached;
                string id = current.AutomationId;
                if (current.IsOffscreen || Array.IndexOf(Keypad.Ids, id) < 0) continue;
                var rect = current.BoundingRectangle;
                if (rect.IsEmpty) continue;
                int x = (int)Math.Round(rect.Left), y = (int)Math.Round(rect.Top);
                var bounds = new Box(x, y, (int)Math.Round(rect.Right) - x, (int)Math.Round(rect.Bottom) - y);
                if (!buttons.TryAdd(id, bounds)) return (true, null);
            }
        }
        if (frame != Foreground() || !OurWindow(content)) return (false, null);
        return (true, Keypad.Locate(frame.Bounds, buttons));
    }
}
