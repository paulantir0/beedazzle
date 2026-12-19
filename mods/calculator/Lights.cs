using System;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace KeyLights;

// The colored layer has no keyboard, mouse, hotkey, or accessibility actions.
// Input passes straight through to the native buttons, including touch input.
internal sealed class Lights : Window
{
    const int ExStyle = -20;
    const long Transparent = 0x20, ToolWindow = 0x80, Layered = 0x80000, NoActivate = 0x08000000;
    const uint NoActivation = 0x0010, KeepOwnerZOrder = 0x0200;

    [DllImport("user32", EntryPoint = "GetWindowLongPtrW")]
    static extern nint GetStyle(nint hwnd, int index);
    [DllImport("user32", EntryPoint = "SetWindowLongPtrW")]
    static extern nint SetStyle(nint hwnd, int index, nint value);
    [DllImport("user32")] static extern bool SetWindowPos(nint hwnd, nint order,
        int left, int top, int width, int height, uint flags);

    readonly nint hwnd;
    readonly Surface face = new();
    Box previous;
    nint previousWindow;
    double begin;

    internal Lights()
    {
        Title = "BeeDazzle Key Lights";
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        IsHitTestVisible = ShowInTaskbar = ShowActivated = Focusable = false;
        Topmost = true;
        Width = Height = 1;
        Content = face;
        hwnd = new WindowInteropHelper(this).EnsureHandle();
        SetPassive();
    }

    void SetPassive()
    {
        if (IsPassive()) return;
        long style = GetStyle(hwnd, ExStyle);
        SetStyle(hwnd, ExStyle, (nint)(style | Transparent | NoActivate | ToolWindow));
        if (!IsPassive()) throw new InvalidOperationException("Windows could not create a click-through layer.");
    }

    internal bool IsPassive()
    {
        const long passive = Layered | Transparent | NoActivate;
        return ((long)GetStyle(hwnd, ExStyle) & passive) == passive;
    }

    internal void Light(Frame frame, Keypad pad, double seconds, bool animate)
    {
        var box = pad.Area with {
            Left = frame.Bounds.Left + pad.Area.Left, Top = frame.Bounds.Top + pad.Area.Top
        };
        bool starting = !IsVisible || frame.Handle != previousWindow;
        if (starting) {
            Opacity = 0;
            Show();
            SetPassive();
            begin = seconds;
            previousWindow = frame.Handle;
        }
        if (starting || previous != box) {
            if (!IsPassive() || !SetWindowPos(hwnd, (nint)(-1), box.Left, box.Top, box.Width, box.Height,
                    NoActivation | KeepOwnerZOrder)) {
                Hide();
                return;
            }
            previous = box;
        }
        face.Tick(pad, seconds - begin, animate);
        if (starting) Opacity = 1;
    }

    sealed class Surface : FrameworkElement
    {
        readonly RadialGradientBrush[] colors = Enumerable.Range(0, 24).Select(i => {
            Color tint = Color.FromRgb(Wave.Channel(i, 16), Wave.Channel(i, 8), Wave.Channel(i, 0));
            // Let the native label and its focus/press states show through the centre.
            var paint = new RadialGradientBrush { RadiusX = 0.57, RadiusY = 0.68 };
            Color At(byte a) => Color.FromArgb(a, tint.R, tint.G, tint.B);
            paint.GradientStops.Add(new GradientStop(At(50), 0));
            paint.GradientStops.Add(new GradientStop(At(74), 0.20));
            paint.GradientStops.Add(new GradientStop(At(246), 0.58));
            paint.GradientStops.Add(new GradientStop(At(255), 1));
            return paint;
        }).ToArray();

        Keypad? layout;
        bool motion;

        internal void Tick(Keypad pad, double time, bool animate)
        {
            if (pad == layout && !animate && !motion) return;
            layout = pad;
            motion = animate;
            for (int i = 0; i < colors.Length; i++)
                colors[i].Opacity = Wave.Alpha * Wave.Brightness(i, time, animate);
            InvalidateVisual();
        }

        protected override void OnRender(DrawingContext dc)
        {
            if (layout == null) return;
            double dx = ActualWidth / layout.Area.Width, dy = ActualHeight / layout.Area.Height;
            for (int i = 0; i < layout.Keys.Length; i++) {
                var k = layout.Keys[i];
                var r = new Rect(k.Left * dx, k.Top * dy, k.Width * dx, k.Height * dy);
                double inset = Math.Min(1.5, Math.Min(r.Width, r.Height) * 0.05);
                r.Inflate(-inset, -inset);
                dc.DrawRoundedRectangle(colors[i], null, r, 4, 4);
            }
        }
    }
}
