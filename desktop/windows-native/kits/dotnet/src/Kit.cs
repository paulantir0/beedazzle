// What the dotnet kit asks for: the frameworks in use, the element tree, styles with undo, acting on
// controls, reading properties. WPF and Windows Forms are reached through reflection only.
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;

namespace BeeDazzle.Kits.Dotnet
{
    // Reflection on types the app has loaded.
    static class R
    {
        const BindingFlags Instance = BindingFlags.Public | BindingFlags.Instance;
        const BindingFlags Static = BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy;
        static readonly Dictionary<string, Type> types = new Dictionary<string, Type>();

        public static Type Type(string fullName)
        {
            lock (types)
            {
                if (types.TryGetValue(fullName, out var known)) return known;
                foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
                {
                    Type found = null;
                    try { found = assembly.GetType(fullName, false); } catch (Exception) { }
                    if (found != null) { types[fullName] = found; return found; }
                }
                return null; // not cached: the assembly may load later
            }
        }
        public static bool Is(object o, string fullName) { var t = Type(fullName); return o != null && t != null && t.IsInstanceOfType(o); }

        // The most derived public instance property of that name (a "new" property hides its base's).
        public static PropertyInfo Property(Type type, string name)
        {
            for (var t = type; t != null; t = t.BaseType)
            {
                var p = t.GetProperties(Instance | BindingFlags.DeclaredOnly).FirstOrDefault(x => x.Name == name && x.GetIndexParameters().Length == 0);
                if (p != null) return p;
            }
            return null;
        }
        public static object Get(object o, string name) { var p = Property(o.GetType(), name); return p == null ? null : p.GetValue(o, null); }
        public static object TryGet(object o, string name) { try { return Get(o, name); } catch (Exception) { return null; } }
        public static object StaticGet(string type, string name)
        {
            var t = Type(type);
            if (t == null) return null;
            var p = t.GetProperty(name, Static);
            if (p != null) return p.GetValue(null, null);
            var f = t.GetField(name, Static);
            return f == null ? null : f.GetValue(null);
        }
        // Calls the public method whose parameters take these arguments. target is the object, or a
        // Type for a static method.
        public static object Call(object target, string name, params object[] args)
        {
            var isStatic = target is Type;
            var type = isStatic ? (Type)target : target.GetType();
            foreach (var m in type.GetMethods(isStatic ? Static : Instance | BindingFlags.FlattenHierarchy))
            {
                if (m.Name != name || m.IsGenericMethodDefinition) continue;
                var ps = m.GetParameters();
                if (ps.Length != args.Length) continue;
                var fits = true;
                for (int i = 0; i < ps.Length && fits; i++)
                    fits = args[i] == null ? !ps[i].ParameterType.IsValueType : ps[i].ParameterType.IsInstanceOfType(args[i]);
                if (fits) return m.Invoke(isStatic ? null : target, args);
            }
            throw new MissingMethodException(type.Name, name);
        }
        public static object CallStatic(string type, string name, params object[] args)
        {
            var t = Type(type) ?? throw new InvalidOperationException(type + " is not loaded in this app.");
            return Call(t, name, args);
        }
        public static object CallInterface(object o, string interfaceName, string method, params object[] args)
        {
            var i = o.GetType().GetInterfaces().FirstOrDefault(x => x.Name == interfaceName) ?? throw new InvalidOperationException("No " + interfaceName + ".");
            return i.GetMethod(method).Invoke(o, args);
        }
        public static double Number(object o, string name) => Convert.ToDouble(Get(o, name), CultureInfo.InvariantCulture);
    }

    // Stable ids for objects, without keeping them alive.
    static class Ids
    {
        static readonly ConditionalWeakTable<object, object> ids = new ConditionalWeakTable<object, object>();
        static readonly Dictionary<int, WeakReference> objects = new Dictionary<int, WeakReference>();
        static int next;
        public static string Of(object o)
        {
            lock (objects)
            {
                if (ids.TryGetValue(o, out var known)) return "d" + (int)known;
                var id = ++next;
                ids.Add(o, id);
                objects[id] = new WeakReference(o);
                return "d" + id;
            }
        }
        public static object Find(string id)
        {
            lock (objects)
            {
                if (id != null && id.StartsWith("d") && int.TryParse(id.Substring(1), out var n) && objects.TryGetValue(n, out var w) && w.Target != null) return w.Target;
            }
            throw new InvalidOperationException("No element " + id + " in this app any more. Read the tree again.");
        }
    }

    static class Ui
    {
        // Runs work on the thread that owns o: a WPF DispatcherObject or a Windows Forms control.
        // Errors come back to the caller; nothing is ever thrown on the app's UI thread.
        public static object On(object o, Func<object> work)
        {
            Exception error = null;
            Func<object> safe = () => { try { return work(); } catch (Exception e) { error = Unwrap(e); return null; } };
            object result;
            if (R.Is(o, "System.Windows.Threading.DispatcherObject") && R.Get(o, "Dispatcher") is object dispatcher && !(bool)R.Call(dispatcher, "CheckAccess"))
            {
                var operation = R.Call(dispatcher, "BeginInvoke", (Delegate)safe, new object[0]);
                if (R.Call(operation, "Wait", TimeSpan.FromSeconds(10)).ToString() != "Completed") { R.Call(operation, "Abort"); throw Busy(); }
                result = R.Get(operation, "Result");
            }
            else if (R.Is(o, "System.Windows.Forms.Control") && (bool)R.Get(o, "InvokeRequired"))
            {
                var pending = (IAsyncResult)R.Call(o, "BeginInvoke", (Delegate)safe);
                if (!pending.AsyncWaitHandle.WaitOne(10000)) throw Busy();
                result = R.Call(o, "EndInvoke", pending);
            }
            else result = safe();
            if (error != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error).Throw();
            return result;
        }
        public static Exception Unwrap(Exception e)
        {
            while (e is TargetInvocationException && e.InnerException != null) e = e.InnerException;
            return e;
        }
        static Exception Busy() => new TimeoutException("The app's UI thread did not answer in 10 s; it may be busy or showing a dialog.");

        public static List<object> WpfRoots()
        {
            var roots = new List<object>();
            if (!(R.StaticGet("System.Windows.PresentationSource", "CurrentSources") is IEnumerable sources)) return roots;
            foreach (var source in sources.Cast<object>().ToList())
            {
                var root = On(source, () => R.TryGet(source, "RootVisual"));
                if (root != null) roots.Add(root);
            }
            return roots;
        }
        public static List<object> Forms()
        {
            if (!(R.StaticGet("System.Windows.Forms.Application", "OpenForms") is IEnumerable forms)) return new List<object>();
            return forms.Cast<object>().ToList();
        }
        public static bool IsWpf(object o) => R.Is(o, "System.Windows.DependencyObject");
    }

    static class Kit
    {
        static readonly Dictionary<int, List<Action>> styles = new Dictionary<int, List<Action>>();
        static int nextStyle;

        public static object Handle(Dictionary<string, object> request)
        {
            switch ((string)request["op"])
            {
                case "frameworks": return Frameworks();
                case "tree": return Tree(Convert.ToInt32(request["depth"]), Convert.ToInt32(request["limit"]), request.TryGetValue("all", out var all) && all is bool b && b);
                case "style": return Style((Dictionary<string, object>)request["spec"]);
                case "unstyle": return Unstyle(Convert.ToInt32(request["token"]));
                case "act": return Act((string)request["id"], (string)request["action"], request.TryGetValue("value", out var v) ? v : null);
                case "props": return Props((string)request["id"], ((List<object>)request["names"]).Cast<string>());
                default: throw new InvalidOperationException("Unknown operation.");
            }
        }

        static List<object> Frameworks()
        {
            var found = new List<object>();
            if (Ui.WpfRoots().Count > 0) found.Add("wpf");
            if (Ui.Forms().Count > 0) found.Add("winforms");
            return found;
        }

        // ---- the tree -------------------------------------------------------------------------
        static string Text(object o)
        {
            foreach (var name in new[] { "Text", "Title", "Content", "Header" })
                if (R.TryGet(o, name) is string s) return s.Length > 500 ? s.Substring(0, 500) + "…" : s;
            return "";
        }
        static Dictionary<string, object> Rect(double x1, double y1, double x2, double y2) => new Dictionary<string, object>
        {
            ["x"] = (int)Math.Round(Math.Min(x1, x2)), ["y"] = (int)Math.Round(Math.Min(y1, y2)),
            ["width"] = (int)Math.Round(Math.Abs(x2 - x1)), ["height"] = (int)Math.Round(Math.Abs(y2 - y1)),
        };
        static object WpfBounds(object o)
        {
            try
            {
                if (!R.Is(o, "System.Windows.UIElement") || !(bool)R.Get(o, "IsVisible")) return null;
                if (R.CallStatic("System.Windows.PresentationSource", "FromVisual", o) == null) return null;
                var size = R.Get(o, "RenderSize");
                var point = R.Type("System.Windows.Point");
                var a = R.Call(o, "PointToScreen", Activator.CreateInstance(point, 0.0, 0.0));
                var b = R.Call(o, "PointToScreen", Activator.CreateInstance(point, R.Number(size, "Width"), R.Number(size, "Height")));
                return Rect(R.Number(a, "X"), R.Number(a, "Y"), R.Number(b, "X"), R.Number(b, "Y"));
            }
            catch (Exception) { return null; }
        }
        static object FormsBounds(object o)
        {
            try
            {
                if (!(bool)R.Get(o, "Visible") || !(bool)R.Get(o, "IsHandleCreated")) return null;
                var parent = R.Get(o, "Parent");
                var r = parent == null ? R.Get(o, "Bounds") : R.Call(parent, "RectangleToScreen", R.Get(o, "Bounds"));
                return Rect(R.Number(r, "X"), R.Number(r, "Y"), R.Number(r, "X") + R.Number(r, "Width"), R.Number(r, "Y") + R.Number(r, "Height"));
            }
            catch (Exception) { return null; }
        }
        static Dictionary<string, object> Node(object o, bool wpf)
        {
            var node = new Dictionary<string, object>
            {
                ["id"] = Ids.Of(o), ["type"] = o.GetType().Name, ["fullType"] = o.GetType().FullName,
                ["name"] = R.TryGet(o, "Name") as string ?? "", ["text"] = Text(o),
                ["bounds"] = wpf ? WpfBounds(o) : FormsBounds(o), ["framework"] = wpf ? "wpf" : "winforms",
                ["children"] = new List<object>(),
            };
            var check = R.TryGet(o, wpf ? "IsChecked" : "Checked");
            if (check is bool c && (R.Is(o, "System.Windows.Controls.Primitives.ToggleButton") || R.Is(o, "System.Windows.Forms.ButtonBase"))) node["checked"] = c;
            return node;
        }
        static IEnumerable<object> Children(object o, bool wpf)
        {
            if (!wpf) return ((IEnumerable)R.Get(o, "Controls")).Cast<object>().ToList();
            if (!R.Is(o, "System.Windows.Media.Visual") && !R.Is(o, "System.Windows.Media.Media3D.Visual3D")) return Enumerable.Empty<object>();
            var helper = R.Type("System.Windows.Media.VisualTreeHelper");
            var count = (int)R.Call(helper, "GetChildrenCount", o);
            return Enumerable.Range(0, count).Select(i => R.Call(helper, "GetChild", o, i)).ToList();
        }
        static bool Visible(object o, bool wpf) { try { return (bool)R.Get(o, wpf ? "IsVisible" : "Visible"); } catch (Exception) { return true; } }

        static List<object> Tree(int depth, int limit, bool all)
        {
            var count = 0;
            var roots = new List<object>();
            Dictionary<string, object> Walk(object o, int level, bool wpf)
            {
                var node = Node(o, wpf); count++;
                if (level < depth)
                    foreach (var child in Children(o, wpf))
                    {
                        if (count >= limit) break;
                        if (child == null || (!all && !Visible(child, wpf))) continue;
                        ((List<object>)node["children"]).Add(Walk(child, level + 1, wpf));
                    }
                return node;
            }
            foreach (var root in Ui.WpfRoots()) { if (count >= limit) break; roots.Add(Ui.On(root, () => Walk(root, 0, true))); }
            foreach (var form in Ui.Forms()) { if (count >= limit) break; if (all || Visible(form, false)) roots.Add(Ui.On(form, () => Walk(form, 0, false))); }
            return roots;
        }

        // ---- changing -------------------------------------------------------------------------
        static object ConvertTo(Type type, object value)
        {
            if (value == null) return null;
            var plain = Nullable.GetUnderlyingType(type) ?? type;
            if (plain != typeof(object) && plain.IsInstanceOfType(value)) return value;
            var text = value is bool b ? (b ? "True" : "False") : Convert.ToString(value, CultureInfo.InvariantCulture);
            if (plain == typeof(object) || plain == typeof(string)) return text;
            var converter = TypeDescriptor.GetConverter(plain);
            if (converter != null && converter.CanConvertFrom(typeof(string))) return converter.ConvertFromInvariantString(text);
            return Convert.ChangeType(text, plain, CultureInfo.InvariantCulture);
        }
        static object Dependency(Type type, string name)
        {
            var dpType = R.Type("System.Windows.DependencyProperty");
            for (var t = type; t != null; t = t.BaseType)
            {
                var f = t.GetField(name + "Property", BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly);
                if (f != null && dpType.IsAssignableFrom(f.FieldType)) return f.GetValue(null);
            }
            return null;
        }
        // Sets a property; returns how to put it back (only if nobody changed it since).
        static Action Set(object o, string name, object value)
        {
            return (Action)Ui.On(o, () =>
            {
                var dp = Ui.IsWpf(o) ? Dependency(o.GetType(), name) : null;
                if (dp != null)
                {
                    var v = ConvertTo((Type)R.Get(dp, "PropertyType"), value);
                    var local = R.Call(o, "ReadLocalValue", dp);
                    var unset = R.StaticGet("System.Windows.DependencyProperty", "UnsetValue");
                    var binding = R.Is(local, "System.Windows.Data.BindingExpressionBase") ? R.Get(local, "ParentBindingBase") : null;
                    R.Call(o, "SetValue", dp, v);
                    return (Action)(() => Ui.On(o, () =>
                    {
                        if (!Equals(R.Call(o, "GetValue", dp), v)) return null;
                        if (binding != null) R.CallStatic("System.Windows.Data.BindingOperations", "SetBinding", o, dp, binding);
                        else if (ReferenceEquals(local, unset)) R.Call(o, "ClearValue", dp);
                        else R.Call(o, "SetValue", dp, local);
                        return null;
                    }));
                }
                var p = R.Property(o.GetType(), name);
                if (p == null || !p.CanWrite) throw new InvalidOperationException(o.GetType().Name + " has no property " + name + " to set.");
                var converted = ConvertTo(p.PropertyType, value);
                var old = p.GetValue(o, null);
                p.SetValue(o, converted, null);
                return (Action)(() => Ui.On(o, () => { if (Equals(p.GetValue(o, null), converted)) p.SetValue(o, old, null); return null; }));
            });
        }
        static object Application()
        {
            return R.StaticGet("System.Windows.Application", "Current") ?? throw new InvalidOperationException("This app has no WPF Application, so it has no app resources.");
        }
        static object ResourceValue(string key, object value)
        {
            if (value is Dictionary<string, object> typed)
            {
                var type = R.Type((string)typed["type"]) ?? throw new InvalidOperationException("Unknown type " + typed["type"] + ".");
                return ConvertTo(type, typed["value"]);
            }
            if (value is string s && s.StartsWith("#"))
                return ConvertTo(R.Type(key.EndsWith("Color") ? "System.Windows.Media.Color" : "System.Windows.Media.Brush"), s);
            return value;
        }

        static object Style(Dictionary<string, object> spec)
        {
            var steps = new List<Action>();
            try
            {
                foreach (var pair in new[] { ("background", "Background", "BackColor"), ("foreground", "Foreground", "ForeColor") })
                {
                    if (!spec.TryGetValue(pair.Item1, out var color) || color == null) continue;
                    var windows = Ui.WpfRoots().Where(r => R.Is(r, "System.Windows.Controls.Control")).ToList();
                    foreach (var w in windows) steps.Add(Set(w, pair.Item2, color));
                    foreach (var f in Ui.Forms()) steps.Add(Set(f, pair.Item3, color));
                    if (windows.Count + Ui.Forms().Count == 0) throw new InvalidOperationException("This app has no window to colour.");
                }
                if (spec.TryGetValue("set", out var rules) && rules is List<object> list)
                    foreach (Dictionary<string, object> rule in list)
                        foreach (string id in (List<object>)rule["ids"])
                        {
                            var o = Ids.Find(id);
                            foreach (var prop in (Dictionary<string, object>)rule["props"]) steps.Add(Set(o, prop.Key, prop.Value));
                        }
                if (spec.TryGetValue("xaml", out var xaml) && xaml is string markup)
                {
                    var app = Application();
                    steps.Add((Action)Ui.On(app, () =>
                    {
                        var parsed = R.CallStatic("System.Windows.Markup.XamlReader", "Parse", markup);
                        if (!R.Is(parsed, "System.Windows.ResourceDictionary")) throw new InvalidOperationException("xaml must be a <ResourceDictionary>.");
                        var merged = (IList)R.Get(R.Get(app, "Resources"), "MergedDictionaries");
                        merged.Add(parsed);
                        return (Action)(() => Ui.On(app, () => { merged.Remove(parsed); return null; }));
                    }));
                }
                if (spec.TryGetValue("resources", out var resources) && resources is Dictionary<string, object> entries)
                {
                    var app = Application();
                    foreach (var entry in entries)
                        steps.Add((Action)Ui.On(app, () =>
                        {
                            var dictionary = (IDictionary)R.Get(app, "Resources");
                            var had = dictionary.Contains(entry.Key);
                            var old = had ? dictionary[entry.Key] : null;
                            var value = ResourceValue(entry.Key, entry.Value);
                            dictionary[entry.Key] = value;
                            return (Action)(() => Ui.On(app, () =>
                            {
                                if (!dictionary.Contains(entry.Key) || !ReferenceEquals(dictionary[entry.Key], value)) return null;
                                if (had) dictionary[entry.Key] = old; else dictionary.Remove(entry.Key);
                                return null;
                            }));
                        }));
                }
            }
            catch (Exception)
            {
                Undo(steps);
                throw;
            }
            lock (styles) { styles[++nextStyle] = steps; return new Dictionary<string, object> { ["token"] = nextStyle, ["changes"] = steps.Count }; }
        }
        static void Undo(List<Action> steps)
        {
            Exception first = null;
            for (int i = steps.Count - 1; i >= 0; i--) { try { steps[i](); } catch (Exception e) { first = first ?? e; } }
            if (first != null) throw first;
        }
        static object Unstyle(int token)
        {
            List<Action> steps;
            lock (styles) { if (!styles.TryGetValue(token, out steps)) return false; styles.Remove(token); }
            Undo(steps);
            return true;
        }

        // ---- acting ---------------------------------------------------------------------------
        static object Pattern(object o, string name)
        {
            var peer = R.CallStatic("System.Windows.Automation.Peers.UIElementAutomationPeer", "CreatePeerForElement", o);
            if (peer == null) return null;
            return R.Call(peer, "GetPattern", Enum.Parse(R.Type("System.Windows.Automation.Peers.PatternInterface"), name));
        }
        static object Act(string id, string action, object value)
        {
            var o = Ids.Find(id);
            var result = new Dictionary<string, object> { ["id"] = id, ["action"] = action };
            if (Ui.IsWpf(o))
            {
                Ui.On(o, () =>
                {
                    switch (action)
                    {
                        case "invoke":
                            var invoke = Pattern(o, "Invoke") ?? throw new InvalidOperationException("This " + o.GetType().Name + " cannot be invoked.");
                            R.CallInterface(invoke, "IInvokeProvider", "Invoke");
                            result["queued"] = true;
                            break;
                        case "toggle":
                            var toggle = Pattern(o, "Toggle") ?? throw new InvalidOperationException("This " + o.GetType().Name + " cannot be toggled.");
                            R.CallInterface(toggle, "IToggleProvider", "Toggle");
                            result["checked"] = R.Get(o, "IsChecked");
                            break;
                        case "set-value":
                            var text = Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
                            var p = R.Property(o.GetType(), "Text");
                            if (p != null && p.CanWrite) p.SetValue(o, text, null);
                            else R.CallInterface(Pattern(o, "Value") ?? throw new InvalidOperationException("This element takes no value."), "IValueProvider", "SetValue", text);
                            result["value"] = text;
                            break;
                        case "select":
                            if (value is double index && R.Is(o, "System.Windows.Controls.Primitives.Selector")) R.Property(o.GetType(), "SelectedIndex").SetValue(o, (int)index, null);
                            else R.CallInterface(Pattern(o, "SelectionItem") ?? throw new InvalidOperationException("This element cannot be selected."), "ISelectionItemProvider", "Select");
                            break;
                        case "focus": result["focused"] = R.Call(o, "Focus"); break;
                        case "show":
                        case "hide":
                            R.Call(o, "SetValue", Dependency(o.GetType(), "Visibility"), Enum.Parse(R.Type("System.Windows.Visibility"), action == "hide" ? "Collapsed" : "Visible"));
                            break;
                        default: throw new InvalidOperationException("WPF lays elements out itself; set Width, Height or Margin with style({ set }) instead.");
                    }
                    return null;
                });
                return result;
            }
            if (!R.Is(o, "System.Windows.Forms.Control")) throw new InvalidOperationException("That is neither a WPF element nor a Windows Forms control.");
            if (action == "invoke")
            {
                if (o.GetType().GetInterfaces().All(i => i.Name != "IButtonControl")) throw new InvalidOperationException("This " + o.GetType().Name + " is not a button.");
                R.Call(o, "BeginInvoke", (Delegate)new Action(() => R.Call(o, "PerformClick"))); // a click that opens a dialog must not block us
                result["queued"] = true;
                return result;
            }
            Ui.On(o, () =>
            {
                switch (action)
                {
                    case "toggle":
                        if (!(R.TryGet(o, "Checked") is bool was)) throw new InvalidOperationException("This " + o.GetType().Name + " cannot be toggled.");
                        R.Property(o.GetType(), "Checked").SetValue(o, !was, null);
                        result["checked"] = !was;
                        break;
                    case "set-value": R.Property(o.GetType(), "Text").SetValue(o, Convert.ToString(value, CultureInfo.InvariantCulture) ?? "", null); result["value"] = value; break;
                    case "select":
                        var selected = R.Property(o.GetType(), "SelectedIndex") ?? throw new InvalidOperationException("This " + o.GetType().Name + " has no items to select.");
                        selected.SetValue(o, Convert.ToInt32(value, CultureInfo.InvariantCulture), null);
                        break;
                    case "focus": result["focused"] = R.Call(o, "Focus"); break;
                    case "show":
                    case "hide": R.Property(o.GetType(), "Visible").SetValue(o, action == "show", null); break;
                    default: throw new InvalidOperationException("Use style({ set: [{ match, props: { Location, Size } }] }) to move Windows Forms controls.");
                }
                return null;
            });
            return result;
        }

        static object Props(string id, IEnumerable<string> names)
        {
            var o = Ids.Find(id);
            return Ui.On(o, () =>
            {
                var values = new Dictionary<string, object>();
                foreach (var name in names)
                {
                    object v = null;
                    var dp = Ui.IsWpf(o) ? Dependency(o.GetType(), name) : null;
                    if (dp != null) v = R.Call(o, "GetValue", dp);
                    else { var p = R.Property(o.GetType(), name); if (p == null) continue; v = p.GetValue(o, null); }
                    if (v == null) { values[name] = null; continue; }
                    var converter = TypeDescriptor.GetConverter(v.GetType());
                    values[name] = converter != null && converter.CanConvertTo(typeof(string)) ? converter.ConvertToInvariantString(v) : v.ToString();
                }
                return values;
            });
        }
    }
}
