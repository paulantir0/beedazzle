# BeeDazzle uia kit: reads and drives any app's controls through Windows UI Automation, from
# outside the app (nothing is loaded into it). Run as -EncodedCommand by uia.mjs; every value comes
# from BEEDAZZLE_UIA_* environment variables and the answer is one line of JSON on stdout.
#   BEEDAZZLE_UIA_OP      tree | find | act
#   BEEDAZZLE_UIA_PID     the app's process id (verified by the caller)
#   BEEDAZZLE_UIA_DEPTH, BEEDAZZLE_UIA_LIMIT          tree size
#   BEEDAZZLE_UIA_MATCH   find: JSON { type, name, text } (exact strings)
#   BEEDAZZLE_UIA_ID, BEEDAZZLE_UIA_ACTION, BEEDAZZLE_UIA_VALUE                  act
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$work = {
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$appPid = [int]$env:BEEDAZZLE_UIA_PID
if ($appPid -le 0) { throw 'No process id.' }

$cache = New-Object System.Windows.Automation.CacheRequest
foreach ($p in @($A::NameProperty, $A::AutomationIdProperty, $A::ControlTypeProperty, $A::BoundingRectangleProperty,
  $A::IsEnabledProperty, $A::ProcessIdProperty, $A::ClassNameProperty, $A::IsOffscreenProperty,
  $A::IsValuePatternAvailableProperty, $A::IsTogglePatternAvailableProperty)) { $cache.Add($p) }
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

function Get-Roots {
  $condition = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $appPid)
  $handle = $cache.Activate()
  try { return @($A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)) }
  finally { $handle.Dispose() }
}
function Get-Id($element) { ($element.GetRuntimeId() | ForEach-Object { [string]$_ }) -join '.' }
function Get-Text($element) {
  $text = [string]$element.Cached.Name
  if ($element.GetCachedPropertyValue($A::IsValuePatternAvailableProperty) -eq $true -and @('ControlType.Edit', 'ControlType.Document', 'ControlType.ComboBox') -contains $element.Cached.ControlType.ProgrammaticName) {
    try { $value = $element.GetCurrentPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty); if ($value -is [string]) { $text = $value } } catch {}
  }
  if ($text.Length -gt 500) { $text = $text.Substring(0, 500) + [char]0x2026 }
  return $text
}
function Get-Node($element) {
  $r = $element.Cached.BoundingRectangle
  $bounds = $null
  if (-not $r.IsEmpty -and -not [double]::IsInfinity($r.X)) { $bounds = [ordered]@{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height } }
  $node = [ordered]@{
    id = Get-Id $element; type = ($element.Cached.ControlType.ProgrammaticName -replace '^ControlType\.', ''); name = [string]$element.Cached.AutomationId
    text = Get-Text $element; bounds = $bounds; enabled = [bool]$element.Cached.IsEnabled; className = [string]$element.Cached.ClassName
    children = (New-Object System.Collections.ArrayList)
  }
  if ($element.GetCachedPropertyValue($A::IsTogglePatternAvailableProperty) -eq $true) {
    try { $node.checked = ([string]$element.GetCurrentPropertyValue([System.Windows.Automation.TogglePattern]::ToggleStateProperty) -eq 'On') } catch {}
  }
  return $node
}
$script:count = 0
function Add-Children($element, $node, $level, $depth, $limit) {
  if ($level -ge $depth) { return }
  $child = $walker.GetFirstChild($element, $cache)
  while ($child -ne $null -and $script:count -lt $limit) {
    $script:count++
    $childNode = Get-Node $child
    [void]$node.children.Add($childNode)
    Add-Children $child $childNode ($level + 1) $depth $limit
    $child = $walker.GetNextSibling($child, $cache)
  }
}
function Find-Element($id) {
  $wanted = @($id -split '\.' | ForEach-Object { [int]$_ })
  $condition = New-Object System.Windows.Automation.PropertyCondition($A::RuntimeIdProperty, [int[]]$wanted)
  foreach ($root in Get-Roots) {
    if ((Get-Id $root) -eq $id) { return $root }
    $handle = $cache.Activate()
    try { $found = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition) } finally { $handle.Dispose() }
    if ($found -ne $null) { return $found }
  }
  throw "No element $id in this app any more. Read the tree again."
}
function Get-Pattern($element, $pattern, $what) {
  $value = $null
  if (-not $element.TryGetCurrentPattern($pattern, [ref]$value)) { throw "This element cannot $what." }
  return $value
}

$op = $env:BEEDAZZLE_UIA_OP
if ($op -eq 'tree' -or $op -eq 'find') {
  $depth = [Math]::Max(0, [Math]::Min(64, [int]$env:BEEDAZZLE_UIA_DEPTH))
  $limit = [Math]::Max(1, [Math]::Min(5000, [int]$env:BEEDAZZLE_UIA_LIMIT))
  $roots = New-Object System.Collections.ArrayList
  foreach ($root in Get-Roots) {
    if ($script:count -ge $limit) { break }
    $script:count++
    $node = Get-Node $root
    Add-Children $root $node 0 $depth $limit
    [void]$roots.Add($node)
  }
  if ($op -eq 'tree') { ConvertTo-Json -InputObject $roots -Depth 100 -Compress; return }
  $match = $env:BEEDAZZLE_UIA_MATCH | ConvertFrom-Json
  $found = New-Object System.Collections.ArrayList
  $queue = New-Object System.Collections.Queue
  foreach ($r in $roots) { $queue.Enqueue($r) }
  while ($queue.Count -gt 0) {
    $n = $queue.Dequeue()
    $ok = $true
    foreach ($key in @('type', 'name', 'text', 'id')) { if ($match.$key -ne $null -and [string]$n[$key] -ne [string]$match.$key) { $ok = $false } }
    if ($ok) { $copy = [ordered]@{}; foreach ($k in $n.Keys) { if ($k -ne 'children') { $copy[$k] = $n[$k] } }; [void]$found.Add($copy) }
    foreach ($c in $n.children) { $queue.Enqueue($c) }
  }
  ConvertTo-Json -InputObject $found -Depth 10 -Compress; return
}
if ($op -eq 'act') {
  $element = Find-Element $env:BEEDAZZLE_UIA_ID
  $action = $env:BEEDAZZLE_UIA_ACTION
  $value = $env:BEEDAZZLE_UIA_VALUE
  $P = [System.Windows.Automation.AutomationPattern]
  $result = [ordered]@{ id = $env:BEEDAZZLE_UIA_ID; action = $action }
  switch ($action) {
    'invoke' { (Get-Pattern $element ([System.Windows.Automation.InvokePattern]::Pattern) 'be invoked').Invoke() }
    'toggle' { $t = Get-Pattern $element ([System.Windows.Automation.TogglePattern]::Pattern) 'be toggled'; $t.Toggle(); $result.checked = ($t.Current.ToggleState -eq 'On') }
    'set-value' { (Get-Pattern $element ([System.Windows.Automation.ValuePattern]::Pattern) 'take a value').SetValue([string]$value); $result.value = [string]$value }
    'select' { (Get-Pattern $element ([System.Windows.Automation.SelectionItemPattern]::Pattern) 'be selected').Select() }
    'expand' { (Get-Pattern $element ([System.Windows.Automation.ExpandCollapsePattern]::Pattern) 'expand').Expand() }
    'collapse' { (Get-Pattern $element ([System.Windows.Automation.ExpandCollapsePattern]::Pattern) 'collapse').Collapse() }
    'focus' { $element.SetFocus() }
    'bounds' {
      $b = $value | ConvertFrom-Json
      $t = Get-Pattern $element ([System.Windows.Automation.TransformPattern]::Pattern) 'be moved or resized'
      if ($b.x -ne $null -and $b.y -ne $null) { $t.Move([double]$b.x, [double]$b.y) }
      if ($b.width -ne $null -and $b.height -ne $null) { $t.Resize([double]$b.width, [double]$b.height) }
    }
    default { throw "Unknown action $action. UI Automation can invoke, toggle, set-value, select, expand, collapse, focus and bounds (windows)." }
  }
  ConvertTo-Json -InputObject $result -Compress; return
}
throw "Unknown operation $op."
}
# Windows PowerShell runs single-threaded (STA); there the managed client's Win32 proxies fail to
# load and classic controls show up as bare panes without patterns. The work runs in an MTA runspace.
if ([Threading.Thread]::CurrentThread.ApartmentState -eq 'MTA') { & $work; exit 0 }
$runspace = [runspacefactory]::CreateRunspace()
$runspace.ApartmentState = 'MTA'
$runspace.Open()
$shell = [powershell]::Create()
$shell.Runspace = $runspace
[void]$shell.AddScript($work.ToString())
try { $shell.Invoke() | ForEach-Object { $_ } }
catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; throw $e.Message }
finally { $runspace.Close() }
