# Test-only diagnostic: how UI Automation sees a Win32 check box (env PROBE_PID). Printed, never fails.
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
"PowerShell $($PSVersionTable.PSVersion) 64-bit=$([Environment]::Is64BitProcess) CLR=$([Environment]::Version)"
try {
  $a = [System.Reflection.Assembly]::Load('UIAutomationClientsideProviders, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
  "loaded $($a.FullName) from $($a.Location)"
  [System.Windows.Automation.ClientSettings]::RegisterClientSideProviderAssembly($a.GetName())
  'registered client-side providers'
} catch { "registration failed: $($_.Exception.GetType().FullName): $($_.Exception.Message)" }
$A = [System.Windows.Automation.AutomationElement]
$cond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$env:PROBE_PID)
foreach ($w in $A::RootElement.FindAll('Children', $cond)) {
  foreach ($e in $w.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)) {
    $c = $e.Current
    "$($c.Name) | $($c.ControlType.ProgrammaticName) | class=$($c.ClassName) | framework=$($c.FrameworkId) | hwnd=$($c.NativeWindowHandle) | patterns=$(($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ',')"
  }
}
