using System;
using System.Collections.Generic;
using System.Linq;

namespace KeyLights;

internal readonly record struct Box(int Left, int Top, int Width, int Height)
{
    internal int Right => Left + Width;
    internal int Bottom => Top + Height;
    internal bool Contains(Box b) => b.Left >= Left && b.Top >= Top && b.Right <= Right && b.Bottom <= Bottom;
    internal Box RelativeTo(Box parent) => this with { Left = Left - parent.Left, Top = Top - parent.Top };
}

internal sealed record Keypad(Box Area, Box[] Keys)
{
    // UI Automation identifiers are independent of display language. Only style
    // the Standard layout. The compact and scientific keypads need other maps.
    internal static readonly string[] Ids = [
        "percentButton", "clearEntryButton", "clearButton", "backSpaceButton",
        "invertButton", "xpower2Button", "squareRootButton", "divideButton",
        "num7Button", "num8Button", "num9Button", "multiplyButton",
        "num4Button", "num5Button", "num6Button", "minusButton",
        "num1Button", "num2Button", "num3Button", "plusButton",
        "negateButton", "num0Button", "decimalSeparatorButton", "equalButton"
    ];

    internal static Keypad? Locate(Box window, IReadOnlyDictionary<string, Box> buttons)
    {
        if (Ids.Any(id => !buttons.ContainsKey(id))) return null;
        var keys = Ids.Select(id => buttons[id]).ToArray();
        bool reversed = keys[0].Left > keys[1].Left;
        for (int i = 0; i < keys.Length; i++) {
            var b = keys[i];
            if (b.Width < 16 || b.Height < 12 || !window.Contains(b)) return null;
            if (i % 4 > 0) {
                var prev = keys[i-1];
                int gap = reversed ? prev.Left - b.Right : b.Left - prev.Right;
                if (gap < -2 || gap > b.Width / 3 || Math.Abs(b.Top - prev.Top) > 3 ||
                    Math.Abs(b.Bottom - prev.Bottom) > 3) return null;
            }
            if (i >= 4) {
                var above = keys[i-4];
                int gap = b.Top - above.Bottom;
                if (gap < -2 || gap > b.Height / 3 || Math.Abs(b.Left - above.Left) > 3 ||
                    Math.Abs(b.Right - above.Right) > 3) return null;
            }
        }
        int x = keys.Min(b => b.Left), y = keys.Min(b => b.Top);
        var area = new Box(x, y, keys.Max(b => b.Right) - x, keys.Max(b => b.Bottom) - y);
        return new(area.RelativeTo(window), keys.Select(b => b.RelativeTo(area)).ToArray());
    }
}

internal static class Wave
{
    // From the Standard keypad at 64.15 seconds in the launch film. The two native
    // dark key shades and blue equals key need separate alpha compensation.
    internal static readonly int[] Colors = [
        0x831b48, 0x862525, 0x84501c, 0x7b7b1c,
        0x83451c, 0x7e6f1c, 0x60851e, 0x358c22,
        0x70891f, 0x418823, 0x1a8b2f, 0x189065,
        0x218929, 0x1b8b57, 0x188a8a, 0x1a659f,
        0x1a8376, 0x186b93, 0x28439f, 0x4425a7,
        0x1c4693, 0x28179b, 0x732aa6, 0x7e74cf
    ];

    internal static int Background(int key) => key == 23 ? 0x60c9fd :
        key >= 8 && key % 4 != 3 ? 0x383741 : 0x302f38;

    internal const double Alpha = 0.61;
    internal static byte Channel(int key, int shift)
    {
        double target = (Colors[key] >> shift) & 255;
        double native = (Background(key) >> shift) & 255;
        return (byte)Math.Clamp(Math.Round((target - native * (1 - Alpha)) / Alpha), 0, 255);
    }

    internal static double Brightness(int key, double time, bool animate)
    {
        if (!animate) return 1;
        double delay = (key % 4) * 0.090 + (key / 4) * 0.102;
        double t = Math.Clamp((time - delay) / 0.42, 0, 1);
        double reveal = t*t*(3 - 2*t);
        // A restrained travelling highlight keeps the settled colors legible.
        double phase = 2*Math.PI*(time - 1.6 - 1.28*delay)/4.4;
        double swell = Math.Pow((1 + Math.Cos(phase)) * 0.5, 7);
        return reveal*(0.966 + 0.076*swell);
    }
}
