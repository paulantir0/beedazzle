// BeeDazzle Fixture WinUI (WinUI 3, Windows App SDK): the same window as the Win32 fixture
// (../../README.md), built in code. x:Name equivalents are Name and the automation id; the swatch
// is a Grid with no Background under the root, so it shows the window's.
using System;
using System.Threading;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.XamlTypeInfo;

namespace BeeDazzleFixture
{
    // With no App.xaml there is no generated type information, so the controls' own provider answers.
    public class App : Application, IXamlMetadataProvider
    {
        readonly XamlControlsXamlMetaDataProvider provider = new XamlControlsXamlMetaDataProvider();
        public IXamlType GetXamlType(Type type) => provider.GetXamlType(type);
        public IXamlType GetXamlType(string fullName) => provider.GetXamlType(fullName);
        public XmlnsDefinition[] GetXmlnsDefinitions() => provider.GetXmlnsDefinitions();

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

        protected override void OnLaunched(LaunchActivatedEventArgs args)
        {
            Resources.MergedDictionaries.Add(new XamlControlsResources());
            var canvas = new Canvas { Width = 480, Height = 360 };
            var label = Place(canvas, new TextBlock { Text = "Fixture label" }, "fixtureLabel", 16, 16, 300, 20);
            var button = Place(canvas, new Button { Content = "Fixture button" }, "fixtureButton", 16, 44, 140, 32);
            Place(canvas, new TextBox { Text = "Fixture text" }, "fixtureText", 16, 80, 300, 32);
            Place(canvas, new CheckBox { Content = "Fixture check" }, "fixtureCheck", 16, 112, 200, 32);
            var swatch = Place(canvas, new Grid(), "fixtureSwatch", 16, 152, 448, 192);
            AutomationProperties.SetName(swatch, "Fixture swatch");
            var presses = 0;
            button.Click += (s, e) => label.Text = "Pressed " + ++presses;
            var window = new Window { Title = "BeeDazzle Fixture WinUI", Content = canvas };
            window.AppWindow.ResizeClient(new Windows.Graphics.SizeInt32(480, 360));
            window.Activate();
        }
    }

    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            WinRT.ComWrappersSupport.InitializeComWrappers();
            Application.Start(p =>
            {
                SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
                new App();
            });
        }
    }
}
