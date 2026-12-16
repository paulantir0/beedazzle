// BeeDazzle's .NET helper (BeeDazzle.DotnetKit.dll), loaded by the dotnet kit into WPF and Windows
// Forms apps. netstandard2.0 and reflection only, so one file runs on .NET Framework 4.6.2+ (through
// the CLR hosting API) and on .NET Core 3.1 / .NET 5+ (through hostfxr) without referencing WPF or
// Windows Forms. Requests and answers are JSON; every UI call runs on the element's own UI thread.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

namespace BeeDazzle.Kits.Dotnet
{
    public static class Entry
    {
        // .NET Framework: ICLRRuntimeHost::ExecuteInDefaultAppDomain needs static int Method(string).
        public static int RunFramework(string request) => Answer(request);

        // .NET Core / .NET 5+: the default component entry point, int (IntPtr args, int sizeBytes);
        // args is the request in UTF-16.
        public static int RunCore(IntPtr args, int sizeBytes) => Answer(Marshal.PtrToStringUni(args, sizeBytes / 2));

        // The request carries where the answer goes: "out" (an address) and "cap" (UTF-16 units).
        // Returns the answer's length, or minus the length needed when "cap" is too small.
        static int Answer(string text)
        {
            Dictionary<string, object> request;
            try { request = (Dictionary<string, object>)Json.Parse(text); }
            catch (Exception) { return 0; }
            string answer;
            try { answer = Json.Write(new Dictionary<string, object> { ["ok"] = Kit.Handle(request) }); }
            catch (Exception e)
            {
                while (e is System.Reflection.TargetInvocationException && e.InnerException != null) e = e.InnerException;
                answer = Json.Write(new Dictionary<string, object> { ["error"] = e.Message });
            }
            var output = new IntPtr(Convert.ToInt64(request["out"]));
            var capacity = Convert.ToInt32(request["cap"]);
            if (answer.Length + 1 > capacity) return -(answer.Length + 1);
            Marshal.Copy((answer + "\0").ToCharArray(), 0, output, answer.Length + 1);
            return answer.Length;
        }
    }
}
