// BeeDazzle Fixture WPF (.NET 8): the same window as the Win32 fixture (../../README.md), built in
// code (no XAML). Each element's Name is its automation id; the swatch is a Border with no
// Background, so it shows the window's.
using System;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

namespace BeeDazzleFixture
{
    public static class Program
    {
        static T Place<T>(Canvas canvas, T element, string name, double x, double y, double width, double height) where T : FrameworkElement
        {
            element.Name = name;
            AutomationProperties.SetAutomationId(element, name);
            element.Width = width;
            element.Height = height;
            Canvas.SetLeft(element, x);
            Canvas.SetTop(element, y);
            canvas.Children.Add(element);
            return element;
        }

        [STAThread]
        public static void Main()
        {
            var canvas = new Canvas { Width = 480, Height = 360 };
            var label = Place(canvas, new TextBlock { Text = "Fixture label" }, "fixtureLabel", 16, 16, 300, 20);
            var button = Place(canvas, new Button { Content = "Fixture button" }, "fixtureButton", 16, 44, 140, 28);
            Place(canvas, new TextBox { Text = "Fixture text" }, "fixtureText", 16, 80, 300, 22);
            Place(canvas, new CheckBox { Content = "Fixture check" }, "fixtureCheck", 16, 110, 200, 22);
            var swatch = Place(canvas, new Border(), "fixtureSwatch", 16, 144, 448, 200);
            AutomationProperties.SetName(swatch, "Fixture swatch");
            var presses = 0;
            button.Click += (s, e) => label.Text = "Pressed " + ++presses;
            var window = new Window { Title = "BeeDazzle Fixture WPF", Content = canvas, SizeToContent = SizeToContent.WidthAndHeight, ResizeMode = ResizeMode.CanMinimize };
            new Application { ShutdownMode = ShutdownMode.OnMainWindowClose }.Run(window);
        }
    }
}
