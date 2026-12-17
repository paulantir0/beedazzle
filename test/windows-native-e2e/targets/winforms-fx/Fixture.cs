// BeeDazzle Fixture WinForms Fx: the WinForms fixture on the .NET Framework 4.x every Windows has, the
// same window as the others (../../README.md). C# 5 for Windows' own csc.exe: e2e.test.mjs compiles it
// on each run, x64 (Framework64) and x86 (Framework, /define:X86), so nothing is built in CI.
using System;
using System.Drawing;
using System.Windows.Forms;

namespace BeeDazzleFixture
{
    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
#if X86
            const string title = "BeeDazzle Fixture WinForms Fx x86";
#else
            const string title = "BeeDazzle Fixture WinForms Fx";
#endif
            var form = new Form { Text = title, ClientSize = new Size(480, 360), FormBorderStyle = FormBorderStyle.FixedSingle, MaximizeBox = false, StartPosition = FormStartPosition.WindowsDefaultLocation };
            var label = new Label { Name = "fixtureLabel", Text = "Fixture label", Location = new Point(16, 16), Size = new Size(300, 20) };
            var button = new Button { Name = "fixtureButton", Text = "Fixture button", Location = new Point(16, 44), Size = new Size(140, 28) };
            var text = new TextBox { Name = "fixtureText", Text = "Fixture text", Location = new Point(16, 80), Size = new Size(300, 22) };
            var check = new CheckBox { Name = "fixtureCheck", Text = "Fixture check", Location = new Point(16, 110), Size = new Size(200, 22) };
            var swatch = new Panel { Name = "fixtureSwatch", AccessibleName = "Fixture swatch", Location = new Point(16, 144), Size = new Size(448, 200) };
            var presses = 0;
            button.Click += (s, e) => label.Text = "Pressed " + ++presses;
            form.Controls.AddRange(new Control[] { label, button, text, check, swatch });
            Application.Run(form);
        }
    }
}
