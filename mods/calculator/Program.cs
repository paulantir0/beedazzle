using System;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace KeyLights;

internal sealed class Program : IDisposable
{
    const string Product = "BeeDazzle Key Lights";
    readonly Lights layer = new();
    readonly Forms.ContextMenuStrip menu = new();
    readonly Forms.NotifyIcon icon = new();
    readonly Drawing.Icon? keyIcon;
    readonly Forms.ToolStripMenuItem enabled = new("Light up the keys") { Checked = true, CheckOnClick = true };
    readonly Forms.ToolStripMenuItem motion = new("Animate the wave") { Checked = true, CheckOnClick = true };
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly DispatcherTimer timer = new(DispatcherPriority.Background);
    readonly EventWaitHandle stop;
    readonly bool verifying;
    Frame previous;
    Keypad? pad;
    bool checking;
    double nextRead, lastSuccess, nextPaint, verifyFrom = -1;
    string message = "";

    [STAThread]
    static int Main(string[] args)
    {
        Forms.Application.SetHighDpiMode(Forms.HighDpiMode.PerMonitorV2);
        Forms.Application.EnableVisualStyles();
        bool verify = args is ["--verify"];
        if (args.Length != 0 && !verify) return 2;
        using var stop = new EventWaitHandle(false, EventResetMode.AutoReset,
            @"Local\BeeDazzle.KeyLights.Stop", out bool first);
        if (!first) {
            if (verify) return 3;
            stop.Set();
            return 0;
        }
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        try {
            using var watch = new Program(stop, verify);
            return app.Run();
        }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) {
            if (!verify) MessageBox.Show(e.Message, Product, MessageBoxButton.OK, MessageBoxImage.Warning);
            return 4;
        }
    }

    Program(EventWaitHandle stop, bool verifying)
    {
        this.stop = stop;
        this.verifying = verifying;
        if (!verifying) {
            menu.Items.AddRange([enabled, motion, new Forms.ToolStripSeparator()]);
            menu.Items.Add("Open Calculator", null, (_, _) => OpenCalculator());
            menu.Items.Add("Exit Key Lights", null, (_, _) => Application.Current.Shutdown());
            keyIcon = Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
            icon.Icon = keyIcon ?? Drawing.SystemIcons.Application;
            icon.ContextMenuStrip = menu;
            icon.Text = Product;
            icon.MouseClick += (_, e) => {
                if (e.Button == Forms.MouseButtons.Left) enabled.Checked = !enabled.Checked;
            };
            icon.Visible = true;
            icon.ShowBalloonTip(3000, Product, "Use Calculator in Standard mode. Click this icon to toggle or start Key Lights again to exit.",
                Forms.ToolTipIcon.Info);
            var existing = Process.GetProcessesByName("CalculatorApp");
            foreach (var app in existing) app.Dispose();
            if (existing.Length == 0) OpenCalculator();
        }
        timer.Interval = TimeSpan.FromMilliseconds(40);
        timer.Tick += Update;
        timer.Start();
    }

    static void OpenCalculator()
    {
        try {
            string exe = System.IO.Path.Combine(Environment.SystemDirectory, "calc.exe");
            using var child = Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) {
            MessageBox.Show("Open Windows Calculator manually, then choose Standard mode.", Product);
        }
    }

    void Status(string text)
    {
        if (message == text || verifying) return;
        icon.Text = Product + "  ·  " + text;
        message = text;
    }

    void Clear()
    {
        pad = null;
        verifyFrom = -1;
        if (layer.IsVisible) layer.Hide();
    }

    void Update(object? sender, EventArgs e)
    {
        if (stop.WaitOne(0)) { Application.Current.Shutdown(); return; }
        double now = clock.Elapsed.TotalSeconds;
        if (verifying && now > 15) { Application.Current.Shutdown(5); return; }
        if (!enabled.Checked || SystemParameters.HighContrast) {
            Clear();
            Status(enabled.Checked ? "High contrast" : "Off");
            timer.Interval = TimeSpan.FromMilliseconds(200);
            return;
        }
        Frame frame = Calculator.Foreground();
        if (!previous.SameSize(frame)) {
            Clear();
            nextRead = now;
        }
        previous = frame;
        if (frame.Handle == 0 || now - lastSuccess > 1.5) Clear();
        if (!checking && frame.Handle != 0 && now >= nextRead) Read(frame);
        timer.Interval = TimeSpan.FromMilliseconds(pad == null ? 120 : 16);
        if (pad == null || now < nextPaint) return;
        nextPaint = now + 0.025;
        layer.Light(frame, pad, now, motion.Checked && SystemParameters.ClientAreaAnimation);
        if (!layer.IsVisible || !layer.IsPassive()) {
            Clear();
            Status("Could not create the layer");
            return;
        }
        if (verifying && frame == Calculator.Foreground()) {
            // Keep the surface up long enough to validate a second UIA sample.
            if (verifyFrom < 0) verifyFrom = now;
            if (now - verifyFrom > 0.65 && lastSuccess > verifyFrom) Application.Current.Shutdown();
        }
    }

    async void Read(Frame frame)
    {
        checking = true;
        try {
            var read = await Task.Run(() => Calculator.Read(frame));
            if (frame != Calculator.Foreground() || !enabled.Checked) return;
            double now = clock.Elapsed.TotalSeconds;
            if (read.Pad != null) {
                lastSuccess = now;
                pad = read.Pad;
                Status("Standard");
            } else {
                Clear();
                Status(read.IsCalculator ? "Select Standard mode" : "Focus Calculator");
            }
            nextRead = now + (read.IsCalculator ? 0.42 : 2.0);
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException
            or System.Windows.Automation.ElementNotAvailableException or InvalidOperationException
            or ArgumentException or UnauthorizedAccessException or TimeoutException) {
            Clear();
            nextRead = clock.Elapsed.TotalSeconds + 0.75;
            Status("Waiting for Calculator");
        }
        finally {
            checking = false;
        }
    }

    public void Dispose()
    {
        timer.Stop();
        icon.Visible = false;
        icon.Dispose();
        keyIcon?.Dispose();
        menu.Dispose();
        layer.Close();
    }
}
