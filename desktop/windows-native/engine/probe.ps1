# The native engine's look at BeeDazzle and at one running process before it attaches
# (windows-native/engine/inspect.mjs runs it as -EncodedCommand; values come in environment variables):
#   BEEDAZZLE_PID          the process to look at (none: BeeDazzle only)
#   BEEDAZZLE_ANTICHEAT    a pattern; running Windows services and drivers whose name matches it are listed
# Prints one JSON object: { method, self, target, services }. self and target carry the account
# (user SID), integrity level (0x2000 medium, 0x3000 high), elevation, session and, for the target,
# its program file, protection, architecture and module names. Only reads: the process is opened for query and read
# access, never for writing or debugging.
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
# Without UTF-8 output (constrained language mode refuses it) the JSON goes out as ASCII, other
# characters escaped as \uXXXX, so names and paths still arrive intact.
$utf8 = $true; try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { $utf8 = $false }
function Out-Json([string]$text) { if ($utf8) { return $text }; -join ($text.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { [string]$_ } else { '\u{0:x4}' -f [int]$_ } }) }
$out = [ordered]@{ method = 'full'; self = $null; target = $null; services = @() }
$source = @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Security.Principal; using System.Text;
public static class BeeDazzleProbe {
  const uint QueryLimited = 0x1000, QueryInformation = 0x0400, VmRead = 0x0010, TokenQuery = 0x0008;
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern int GetCurrentProcessId();
  [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(int pid, out int session);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessInformation(IntPtr process, int cls, out uint value, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool IsWow64Process2(IntPtr process, out ushort processMachine, out ushort nativeMachine);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int length, out int returned);
  [DllImport("psapi.dll", SetLastError = true)] static extern bool EnumProcessModulesEx(IntPtr process, [Out] IntPtr[] modules, int bytes, out int needed, uint filter);
  [DllImport("psapi.dll", CharSet = CharSet.Unicode)] static extern uint GetModuleBaseNameW(IntPtr process, IntPtr module, StringBuilder name, int size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageNameW(IntPtr process, int flags, StringBuilder name, ref int size);

  static void Read(IntPtr token, int cls, Action<IntPtr> use) {
    int size; GetTokenInformation(token, cls, IntPtr.Zero, 0, out size);
    if (size <= 0) return;
    IntPtr buffer = Marshal.AllocHGlobal(size);
    try { if (GetTokenInformation(token, cls, buffer, size, out size)) use(buffer); } finally { Marshal.FreeHGlobal(buffer); }
  }
  // TokenUser (1) and TokenIntegrityLevel (25) start with a SID pointer; TokenElevation (20) is a DWORD.
  static void Token(IntPtr process, Dictionary<string, object> into) {
    IntPtr token;
    if (!OpenProcessToken(process, TokenQuery, out token)) { into["tokenError"] = Marshal.GetLastWin32Error(); return; }
    try {
      Read(token, 1, p => { into["user"] = new SecurityIdentifier(Marshal.ReadIntPtr(p)).Value; });
      Read(token, 25, p => { string sid = new SecurityIdentifier(Marshal.ReadIntPtr(p)).Value; into["integrity"] = int.Parse(sid.Substring(sid.LastIndexOf('-') + 1)); });
      Read(token, 20, p => { into["elevated"] = Marshal.ReadInt32(p) != 0; });
    } finally { CloseHandle(token); }
  }
  public static Dictionary<string, object> Self() {
    var result = new Dictionary<string, object>();
    int session; if (ProcessIdToSessionId(GetCurrentProcessId(), out session)) result["session"] = session;
    Token(GetCurrentProcess(), result);
    return result;
  }
  public static Dictionary<string, object> Process(int pid) {
    var result = new Dictionary<string, object>();
    result["pid"] = pid;
    int session; if (ProcessIdToSessionId(pid, out session)) result["session"] = session;
    IntPtr handle = OpenProcess(QueryLimited, false, pid);
    if (handle == IntPtr.Zero) { result["openError"] = Marshal.GetLastWin32Error(); return result; }
    try {
      var path = new StringBuilder(32768); int length = path.Capacity;
      if (QueryFullProcessImageNameW(handle, 0, path, ref length)) result["path"] = path.ToString(0, length);
      Token(handle, result);
      uint level;
      try { if (GetProcessInformation(handle, 7, out level, 4)) result["protected"] = level != 0xFFFFFFFE; } catch (EntryPointNotFoundException) {}
      ushort processMachine, nativeMachine;
      try { if (IsWow64Process2(handle, out processMachine, out nativeMachine)) result["machine"] = (int)(processMachine == 0 ? nativeMachine : processMachine); } catch (EntryPointNotFoundException) {}
    } finally { CloseHandle(handle); }
    IntPtr reader = OpenProcess(QueryInformation | VmRead, false, pid);
    if (reader == IntPtr.Zero) { result["modulesError"] = Marshal.GetLastWin32Error(); return result; }
    try {
      var modules = new IntPtr[2048]; int needed;
      if (!EnumProcessModulesEx(reader, modules, modules.Length * IntPtr.Size, out needed, 3)) { result["modulesError"] = Marshal.GetLastWin32Error(); return result; }
      var names = new List<string>(); var name = new StringBuilder(260);
      for (int i = 0; i < Math.Min(needed / IntPtr.Size, modules.Length); i++) { name.Length = 0; if (GetModuleBaseNameW(reader, modules[i], name, name.Capacity) > 0) names.Add(name.ToString()); }
      result["modules"] = names.ToArray();
    } finally { CloseHandle(reader); }
    return result;
  }
}
'@
$target = 0
if ($env:BEEDAZZLE_PID) { $target = [int]$env:BEEDAZZLE_PID }
try {
  Add-Type -TypeDefinition $source -Language CSharp
  $out.self = [BeeDazzleProbe]::Self()
  if ($target -gt 0) { $out.target = [BeeDazzleProbe]::Process($target) }
} catch {
  # No Add-Type here (constrained language mode, or no compiler): what PowerShell, whoami and CIM
  # can tell, using only what constrained language allows (cmdlets, properties, no .NET calls).
  $out.method = 'basic'
  $self = [ordered]@{}
  try { $self.user = [string](@(whoami.exe /user /fo csv /nh | ConvertFrom-Csv -Header Name, Sid)[0].Sid) } catch {}
  try { $self.session = (Get-Process -Id $PID).SessionId } catch {}
  try {
    $label = @(whoami.exe /groups /fo csv /nh | ConvertFrom-Csv -Header Name, Type, Sid, Attributes | Where-Object { $_.Sid -like 'S-1-16-*' })[0]
    if ($label) { $self.integrity = [int](($label.Sid -split '-')[-1]) }
  } catch {}
  $out.self = $self
  if ($target -gt 0) {
    $t = [ordered]@{ pid = $target }
    try {
      $p = Get-Process -Id $target
      $t.session = $p.SessionId
      try { $t.modules = @($p.Modules | ForEach-Object { $_.ModuleName }) }
      catch {
        # Access denied (5) is what a process above BeeDazzle's level answers.
        $code = -1; $e = $_.Exception
        while ($e) { if ($null -ne $e.NativeErrorCode) { $code = [int]$e.NativeErrorCode; break }; $e = $e.InnerException }
        if ($code -eq -1 -and [string]$_ -match 'denied') { $code = 5 }
        $t.modulesError = $code
      }
      $row = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId=" + $target)
      if ($row.ExecutablePath) { $t.path = [string]$row.ExecutablePath }
      $owner = Invoke-CimMethod -InputObject $row -MethodName GetOwnerSid
      if ($owner.Sid) { $t.user = [string]$owner.Sid }
    } catch { $t.openError = -1 }
    $out.target = $t
  }
}
if ($env:BEEDAZZLE_ANTICHEAT) {
  try {
    $names = @(Get-CimInstance -ClassName Win32_SystemDriver -Filter "State='Running'" | ForEach-Object { $_.Name }) + @(Get-CimInstance -ClassName Win32_Service -Filter "State='Running'" | ForEach-Object { $_.Name })
    $out.services = @($names | Where-Object { $_ -match $env:BEEDAZZLE_ANTICHEAT } | Select-Object -Unique)
  } catch {}
}
Out-Json ($out | ConvertTo-Json -Compress -Depth 4)
