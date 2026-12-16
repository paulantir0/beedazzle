# Test-only diagnostic: how UI Automation sees a Win32 check box (env PROBE_PID), in this
# PowerShell's apartment, in an MTA runspace, and with UIA core's own proxies. Printed, never fails.
$ErrorActionPreference = 'Continue'
"PowerShell $($PSVersionTable.PSVersion) 64-bit=$([Environment]::Is64BitProcess) apartment=$([Threading.Thread]::CurrentThread.ApartmentState)"
$list = {
  param($procId)
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $A = [System.Windows.Automation.AutomationElement]
  $cond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$procId)
  foreach ($w in $A::RootElement.FindAll('Children', $cond)) {
    foreach ($e in $w.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)) {
      $c = $e.Current
      "  $($c.Name) | $($c.ControlType.ProgrammaticName) | class=$($c.ClassName) | patterns=$(($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ',')"
    }
  }
}
'--- this runspace'
& $list $env:PROBE_PID
'--- MTA runspace'
$rs = [runspacefactory]::CreateRunspace(); $rs.ApartmentState = 'MTA'; $rs.ThreadOptions = 'ReuseThread'; $rs.Open()
$p = [powershell]::Create(); $p.Runspace = $rs
[void]$p.AddScript("`"apartment=`$([Threading.Thread]::CurrentThread.ApartmentState)`"").AddStatement().AddScript($list).AddArgument($env:PROBE_PID)
try { $p.Invoke() } catch { "MTA run failed: $_" }
$rs.Close()
'--- after UiaRegisterProviderCallback(NULL)'
Add-Type -Namespace BeeDiag -Name Core -MemberDefinition '[DllImport("UIAutomationCore.dll")] public static extern void UiaRegisterProviderCallback(IntPtr callback);'
[BeeDiag.Core]::UiaRegisterProviderCallback([IntPtr]::Zero)
& $list $env:PROBE_PID
