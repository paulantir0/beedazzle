// BeeDazzle Fixture WinForms (.NET 8): the same window as the Win32 fixture (../../README.md).
// Control names are the automation ids; the swatch is a Panel with the default (inherited) BackColor.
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
            ApplicationConfiguration.Initialize();
            var form = new Form { Text = "BeeDazzle Fixture WinForms", ClientSize = new Size(480, 360), FormBorderStyle = FormBorderStyle.FixedSingle, MaximizeBox = false, StartPosition = FormStartPosition.WindowsDefaultLocation };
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
