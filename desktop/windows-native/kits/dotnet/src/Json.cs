// A small JSON reader and writer: objects become Dictionary<string, object>, arrays List<object>,
// numbers double. Enough for the kit's requests and answers, with no package to ship.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace BeeDazzle.Kits.Dotnet
{
    static class Json
    {
        public static object Parse(string text)
        {
            int at = 0;
            var value = Read(text, ref at);
            Skip(text, ref at);
            if (at != text.Length) throw new FormatException("Extra text after JSON.");
            return value;
        }

        static void Skip(string s, ref int at) { while (at < s.Length && char.IsWhiteSpace(s[at])) at++; }

        static object Read(string s, ref int at)
        {
            Skip(s, ref at);
            if (at >= s.Length) throw new FormatException("JSON ended early.");
            char c = s[at];
            if (c == '{')
            {
                var map = new Dictionary<string, object>();
                at++; Skip(s, ref at);
                if (s[at] == '}') { at++; return map; }
                while (true)
                {
                    Skip(s, ref at);
                    var key = (string)Read(s, ref at);
                    Skip(s, ref at);
                    if (s[at++] != ':') throw new FormatException("Expected ':'.");
                    map[key] = Read(s, ref at);
                    Skip(s, ref at);
                    if (s[at] == ',') { at++; continue; }
                    if (s[at++] == '}') return map;
                    throw new FormatException("Expected ',' or '}'.");
                }
            }
            if (c == '[')
            {
                var list = new List<object>();
                at++; Skip(s, ref at);
                if (s[at] == ']') { at++; return list; }
                while (true)
                {
                    list.Add(Read(s, ref at));
                    Skip(s, ref at);
                    if (s[at] == ',') { at++; continue; }
                    if (s[at++] == ']') return list;
                    throw new FormatException("Expected ',' or ']'.");
                }
            }
            if (c == '"')
            {
                var b = new StringBuilder();
                at++;
                while (s[at] != '"')
                {
                    char d = s[at++];
                    if (d != '\\') { b.Append(d); continue; }
                    char e = s[at++];
                    switch (e)
                    {
                        case 'n': b.Append('\n'); break;
                        case 'r': b.Append('\r'); break;
                        case 't': b.Append('\t'); break;
                        case 'b': b.Append('\b'); break;
                        case 'f': b.Append('\f'); break;
                        case 'u': b.Append((char)Convert.ToInt32(s.Substring(at, 4), 16)); at += 4; break;
                        default: b.Append(e); break;
                    }
                }
                at++;
                return b.ToString();
            }
            if (s.Substring(at).StartsWith("true")) { at += 4; return true; }
            if (s.Substring(at).StartsWith("false")) { at += 5; return false; }
            if (s.Substring(at).StartsWith("null")) { at += 4; return null; }
            int start = at;
            while (at < s.Length && "+-0123456789.eE".IndexOf(s[at]) >= 0) at++;
            if (start == at) throw new FormatException("Unexpected character in JSON.");
            return double.Parse(s.Substring(start, at - start), CultureInfo.InvariantCulture);
        }

        public static string Write(object value) { var b = new StringBuilder(); Write(b, value); return b.ToString(); }

        static void Write(StringBuilder b, object value)
        {
            switch (value)
            {
                case null: b.Append("null"); return;
                case string s: Quote(b, s); return;
                case bool v: b.Append(v ? "true" : "false"); return;
                case double d: b.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); return;
                case float f: Write(b, (double)f); return;
                case int i: b.Append(i.ToString(CultureInfo.InvariantCulture)); return;
                case long l: b.Append(l.ToString(CultureInfo.InvariantCulture)); return;
                case IDictionary<string, object> map:
                    b.Append('{');
                    bool first = true;
                    foreach (var pair in map) { if (!first) b.Append(','); first = false; Quote(b, pair.Key); b.Append(':'); Write(b, pair.Value); }
                    b.Append('}');
                    return;
                case IEnumerable list:
                    b.Append('[');
                    bool head = true;
                    foreach (var item in list) { if (!head) b.Append(','); head = false; Write(b, item); }
                    b.Append(']');
                    return;
                default: Quote(b, Convert.ToString(value, CultureInfo.InvariantCulture)); return;
            }
        }

        static void Quote(StringBuilder b, string s)
        {
            b.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': b.Append("\\\""); break;
                    case '\\': b.Append("\\\\"); break;
                    case '\n': b.Append("\\n"); break;
                    case '\r': b.Append("\\r"); break;
                    case '\t': b.Append("\\t"); break;
                    default:
                        if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c);
                        break;
                }
            }
            b.Append('"');
        }
    }
}
